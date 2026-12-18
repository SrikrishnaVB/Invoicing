-- Phase 14: Reconcile company invoice counters, reuse released numbers, and scope by prefix/period
-- Apply this migration after 0016_sequential_invoice_numbers.sql.

-- Helper: resolve the active (prefix, pad_width) for a company.
create or replace function public.resolve_company_invoice_format(p_company_id uuid)
returns table(prefix text, pad_width integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_company public.companies;
  v_latest_number text;
  v_parsed record;
begin
  select * into v_company
  from public.companies
  where id = p_company_id;

  if not found then
    prefix := 'INV-';
    pad_width := 3;
    return next;
    return;
  end if;

  prefix := coalesce(nullif(v_company.invoice_prefix, ''), 'INV-');
  pad_width := greatest(1, least(8, coalesce(v_company.invoice_padding, 3)));

  -- If the company still has the default 'INV-' prefix and has no 'INV-' invoices,
  -- preserve the format of its most recently issued/saved invoice if present.
  if prefix = 'INV-' and not exists (
    select 1
    from public.invoices i
    where i.company_id = p_company_id
      and (i.status <> 'cancelled' or i.was_issued = true)
      and i.invoice_number ~* '^INV-\d+$'
  ) then
    select i.invoice_number into v_latest_number
    from public.invoices i
    where i.company_id = p_company_id
      and (i.status <> 'cancelled' or i.was_issued = true)
    order by coalesce(i.issued_at, i.created_at) desc, i.created_at desc
    limit 1;

    if v_latest_number is not null then
      select * into v_parsed
      from public.parse_invoice_number_parts(v_latest_number)
      limit 1;

      if found and v_parsed.seq is not null then
        prefix := coalesce(v_parsed.prefix, '');
        pad_width := greatest(1, least(8, coalesce(v_parsed.pad_width, pad_width)));
      end if;
    end if;
  end if;

  return next;
end;
$$;

-- Helper: compute the next available sequential invoice number for a company and its active prefix.
-- Reuses released numbers (from deleted drafts or permanently deleted issued invoices) before
-- assigning a higher number, while respecting any existing baseline start number in that period.
create or replace function public.compute_next_available_invoice_number(
  p_company_id uuid,
  p_exclude_invoice_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fmt record;
  v_prefix text;
  v_pad integer;
  v_min_seq integer;
  v_seq integer;
  v_seq_text text;
  v_candidate text;
  v_occupied integer[];
begin
  select * into v_fmt
  from public.resolve_company_invoice_format(p_company_id)
  limit 1;

  v_prefix := coalesce(v_fmt.prefix, 'INV-');
  v_pad := greatest(1, least(8, coalesce(v_fmt.pad_width, 3)));

  select array_agg(seq_val order by seq_val)
  into v_occupied
  from (
    select distinct
      substring(trim(i.invoice_number) from length(v_prefix) + 1)::integer as seq_val
    from public.invoices i
    where i.company_id = p_company_id
      and (p_exclude_invoice_id is null or i.id <> p_exclude_invoice_id)
      and (i.status <> 'cancelled' or i.was_issued = true)
      and length(trim(i.invoice_number)) > length(v_prefix)
      and lower(left(trim(i.invoice_number), length(v_prefix))) = lower(v_prefix)
      and substring(trim(i.invoice_number) from length(v_prefix) + 1) ~ '^\d+$'
  ) sub;

  if v_occupied is null or array_length(v_occupied, 1) is null then
    v_seq := 1;
  else
    v_min_seq := v_occupied[1];
    v_seq := greatest(1, v_min_seq);
    while v_seq = any(v_occupied) loop
      v_seq := v_seq + 1;
    end loop;
  end if;

  v_seq_text := v_seq::text;
  if length(v_seq_text) < v_pad then
    v_seq_text := lpad(v_seq_text, v_pad, '0');
  end if;

  v_candidate := v_prefix || v_seq_text;
  return v_candidate;
end;
$$;

-- Read-only RPC to preview the next available number when opening "New Invoice"
-- without consuming or reserving any number.
create or replace function public.get_next_invoice_number(p_company_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.owns_company(p_company_id) then
    raise exception 'Access denied.';
  end if;

  return public.compute_next_available_invoice_number(p_company_id, null);
end;
$$;

revoke all on function public.get_next_invoice_number(uuid) from public;
grant execute on function public.get_next_invoice_number(uuid) to authenticated;

-- Reconcile a company's last_issued_invoice_seq and last_issued_invoice_number
-- against actual issued rows in public.invoices.
create or replace function public.reconcile_company_invoice_counter_for(p_company_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fmt record;
  v_prefix text;
  v_latest_number text;
  v_max_seq integer;
begin
  select * into v_fmt
  from public.resolve_company_invoice_format(p_company_id)
  limit 1;

  v_prefix := coalesce(v_fmt.prefix, 'INV-');

  select i.invoice_number
  into v_latest_number
  from public.invoices i
  where i.company_id = p_company_id
    and i.was_issued = true
    and length(trim(i.invoice_number)) > length(v_prefix)
    and lower(left(trim(i.invoice_number), length(v_prefix))) = lower(v_prefix)
    and substring(trim(i.invoice_number) from length(v_prefix) + 1) ~ '^\d+$'
  order by substring(trim(i.invoice_number) from length(v_prefix) + 1)::integer desc,
           coalesce(i.issued_at, i.created_at) desc
  limit 1;

  select max(substring(trim(i.invoice_number) from length(v_prefix) + 1)::integer)
  into v_max_seq
  from public.invoices i
  where i.company_id = p_company_id
    and i.was_issued = true
    and length(trim(i.invoice_number)) > length(v_prefix)
    and lower(left(trim(i.invoice_number), length(v_prefix))) = lower(v_prefix)
    and substring(trim(i.invoice_number) from length(v_prefix) + 1) ~ '^\d+$';

  update public.companies
  set last_issued_invoice_seq = coalesce(v_max_seq, 0),
      last_issued_invoice_number = coalesce(v_latest_number, '')
  where id = p_company_id;
end;
$$;

-- Trigger: atomically assign numbers on insert/issue without blocking released number reuse.
create or replace function public.assign_and_advance_invoice_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_issuing boolean;
  v_has_collision boolean;
begin
  new.invoice_number := trim(coalesce(new.invoice_number, ''));

  if tg_op = 'UPDATE' and old.was_issued = true then
    new.was_issued := true;
    return new;
  end if;

  v_is_issuing :=
    (tg_op = 'INSERT' and new.status <> 'draft' and new.status <> 'cancelled')
    or (
      tg_op = 'UPDATE'
      and old.was_issued = false
      and old.status = 'draft'
      and new.status <> 'draft'
      and new.status <> 'cancelled'
    );

  if not v_is_issuing then
    new.was_issued := false;

    if tg_op = 'INSERT' and new.status = 'draft' then
      -- Lock company row so simultaneous draft saves serialize atomically.
      perform 1 from public.companies where id = new.company_id for update;

      v_has_collision := new.invoice_number = '' or exists (
        select 1
        from public.invoices i
        where i.company_id = new.company_id
          and (i.status <> 'cancelled' or i.was_issued = true)
          and lower(trim(i.invoice_number)) = lower(trim(new.invoice_number))
      );

      if v_has_collision then
        new.invoice_number := public.compute_next_available_invoice_number(new.company_id, null);
      end if;
    end if;

    return new;
  end if;

  -- Issuing an invoice: lock the company row so concurrent issuances serialize atomically.
  perform 1 from public.companies where id = new.company_id for update;

  new.was_issued := true;

  v_has_collision := new.invoice_number = '' or exists (
    select 1
    from public.invoices i
    where i.company_id = new.company_id
      and i.id <> new.id
      and (i.status <> 'cancelled' or i.was_issued = true)
      and lower(trim(i.invoice_number)) = lower(trim(new.invoice_number))
  );

  if v_has_collision then
    new.invoice_number := public.compute_next_available_invoice_number(new.company_id, new.id);
  end if;

  return new;
end;
$$;

-- After trigger to keep companies.last_issued_invoice_seq/number reconciled after insert, update, or permanent delete.
create or replace function public.sync_company_invoice_counter_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.reconcile_company_invoice_counter_for(old.company_id);
    return old;
  else
    perform public.reconcile_company_invoice_counter_for(new.company_id);
    return new;
  end if;
end;
$$;

drop trigger if exists trg_invoices_assign_and_advance_number on public.invoices;
create trigger trg_invoices_assign_and_advance_number
before insert or update on public.invoices
for each row
execute function public.assign_and_advance_invoice_number();

drop trigger if exists trg_invoices_sync_company_counter on public.invoices;
create trigger trg_invoices_sync_company_counter
after insert or update or delete on public.invoices
for each row
execute function public.sync_company_invoice_counter_after_change();

-- Repair all existing company counters now.
do $$
declare
  v_company record;
begin
  for v_company in select id from public.companies loop
    perform public.reconcile_company_invoice_counter_for(v_company.id);
  end loop;
end $$;

notify pgrst, 'reload schema';
