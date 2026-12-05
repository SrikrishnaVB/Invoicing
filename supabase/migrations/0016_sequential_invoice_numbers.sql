-- Phase 13: Sequential per-company invoice numbering with concurrency safety
-- Apply this migration after 0015_invoice_item_units.sql.

alter table public.companies
  add column if not exists last_issued_invoice_seq integer not null default 0,
  add column if not exists last_issued_invoice_number text not null default '';

alter table public.invoices
  add column if not exists was_issued boolean not null default false;

-- Mark any existing non-draft invoices as issued so their numbers remain consumed.
update public.invoices
set was_issued = true
where status <> 'draft'
  and was_issued = false;

-- Extract (prefix, numeric_sequence, pad_width) from trailing digits of an invoice number.
create or replace function public.parse_invoice_number_parts(p_invoice_number text)
returns table(prefix text, seq integer, pad_width integer)
language plpgsql
immutable
as $$
declare
  v_trimmed text;
  v_match text[];
begin
  v_trimmed := trim(coalesce(p_invoice_number, ''));
  if v_trimmed = '' then
    return;
  end if;

  v_match := regexp_match(v_trimmed, '^(.*?)(\d+)$');
  if v_match is null then
    return;
  end if;

  prefix := v_match[1];
  seq := v_match[2]::integer;
  pad_width := length(v_match[2]);
  return next;
end;
$$;

-- Format the next sequential invoice number while preserving the company's format.
create or replace function public.format_next_invoice_number(
  p_last_issued_number text,
  p_default_prefix text,
  p_default_padding integer,
  p_next_seq integer
)
returns text
language plpgsql
immutable
as $$
declare
  v_parsed record;
  v_prefix text;
  v_pad integer;
  v_seq_text text;
begin
  select * into v_parsed
  from public.parse_invoice_number_parts(p_last_issued_number)
  limit 1;

  if found and v_parsed.seq is not null then
    v_prefix := coalesce(v_parsed.prefix, '');
    v_pad := greatest(1, least(8, coalesce(v_parsed.pad_width, 1)));
  else
    v_prefix := coalesce(nullif(p_default_prefix, ''), 'INV-');
    v_pad := greatest(1, least(8, coalesce(p_default_padding, 3)));
  end if;

  v_seq_text := p_next_seq::text;
  if length(v_seq_text) < v_pad then
    v_seq_text := lpad(v_seq_text, v_pad, '0');
  end if;

  return v_prefix || v_seq_text;
end;
$$;

-- Backfill each company's last_issued_invoice_seq and last_issued_invoice_number
-- from its most recently issued invoice.
do $$
declare
  v_company record;
  v_latest record;
  v_parsed record;
begin
  for v_company in select id from public.companies loop
    select i.invoice_number
    into v_latest
    from public.invoices i
    where i.company_id = v_company.id
      and (i.was_issued = true or i.status <> 'draft')
    order by coalesce(i.issued_at, i.created_at) desc, i.created_at desc
    limit 1;

    if found then
      select * into v_parsed
      from public.parse_invoice_number_parts(v_latest.invoice_number)
      limit 1;

      update public.companies
      set last_issued_invoice_seq = greatest(last_issued_invoice_seq, coalesce(v_parsed.seq, 0)),
          last_issued_invoice_number = case
            when coalesce(last_issued_invoice_number, '') = '' then v_latest.invoice_number
            else last_issued_invoice_number
          end
      where id = v_company.id;
    end if;
  end loop;
end $$;

-- Enforce uniqueness across all issued invoices (even if later cancelled).
create unique index if not exists idx_invoices_issued_number_unique
  on public.invoices (company_id, lower(trim(invoice_number)))
  where (was_issued = true);

-- Preview/suggest the next sequential invoice number for a company without consuming it.
create or replace function public.get_next_invoice_number(p_company_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company public.companies;
  v_seq integer;
  v_candidate text;
begin
  if not public.owns_company(p_company_id) then
    raise exception 'Access denied.';
  end if;

  select * into v_company
  from public.companies
  where id = p_company_id;

  if not found then
    raise exception 'Company not found.';
  end if;

  v_seq := coalesce(v_company.last_issued_invoice_seq, 0) + 1;

  loop
    v_candidate := public.format_next_invoice_number(
      v_company.last_issued_invoice_number,
      v_company.invoice_prefix,
      v_company.invoice_padding,
      v_seq
    );

    exit when not exists (
      select 1
      from public.invoices i
      where i.company_id = p_company_id
        and (i.status <> 'cancelled' or i.was_issued = true)
        and lower(trim(i.invoice_number)) = lower(trim(v_candidate))
    );

    v_seq := v_seq + 1;
  end loop;

  return v_candidate;
end;
$$;

revoke all on function public.get_next_invoice_number(uuid) from public;
grant execute on function public.get_next_invoice_number(uuid) to authenticated;

-- Atomically assign and advance invoice numbers on insert/issue so concurrent requests
-- cannot receive duplicate numbers and drafts never consume a sequence number.
create or replace function public.assign_and_advance_invoice_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company public.companies;
  v_is_issuing boolean;
  v_parsed record;
  v_seq integer;
  v_candidate text;
  v_final_seq integer;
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
      v_has_collision := new.invoice_number = '' or exists (
        select 1
        from public.invoices i
        where i.company_id = new.company_id
          and (i.status <> 'cancelled' or i.was_issued = true)
          and lower(trim(i.invoice_number)) = lower(trim(new.invoice_number))
      );

      if v_has_collision then
        select * into v_company
        from public.companies
        where id = new.company_id
        for update;

        v_seq := coalesce(v_company.last_issued_invoice_seq, 0) + 1;
        loop
          v_candidate := public.format_next_invoice_number(
            v_company.last_issued_invoice_number,
            v_company.invoice_prefix,
            v_company.invoice_padding,
            v_seq
          );

          exit when not exists (
            select 1
            from public.invoices i
            where i.company_id = new.company_id
              and (i.status <> 'cancelled' or i.was_issued = true)
              and lower(trim(i.invoice_number)) = lower(trim(v_candidate))
          );

          v_seq := v_seq + 1;
        end loop;

        new.invoice_number := v_candidate;
      end if;
    end if;

    return new;
  end if;

  -- Issuing an invoice: lock the company row so concurrent issuances serialize safely.
  select * into v_company
  from public.companies
  where id = new.company_id
  for update;

  new.was_issued := true;

  select * into v_parsed
  from public.parse_invoice_number_parts(new.invoice_number)
  limit 1;

  v_has_collision := new.invoice_number = '' or exists (
    select 1
    from public.invoices i
    where i.company_id = new.company_id
      and i.id <> new.id
      and (i.status <> 'cancelled' or i.was_issued = true)
      and lower(trim(i.invoice_number)) = lower(trim(new.invoice_number))
  );

  if v_has_collision or (v_parsed.seq is not null and v_parsed.seq <= coalesce(v_company.last_issued_invoice_seq, 0)) then
    v_seq := coalesce(v_company.last_issued_invoice_seq, 0) + 1;
    loop
      v_candidate := public.format_next_invoice_number(
        v_company.last_issued_invoice_number,
        v_company.invoice_prefix,
        v_company.invoice_padding,
        v_seq
      );

      exit when not exists (
        select 1
        from public.invoices i
        where i.company_id = new.company_id
          and i.id <> new.id
          and (i.status <> 'cancelled' or i.was_issued = true)
          and lower(trim(i.invoice_number)) = lower(trim(v_candidate))
      );

      v_seq := v_seq + 1;
    end loop;

    new.invoice_number := v_candidate;
    v_final_seq := v_seq;
  else
    v_final_seq := coalesce(v_parsed.seq, coalesce(v_company.last_issued_invoice_seq, 0) + 1);
  end if;

  update public.companies
  set last_issued_invoice_seq = greatest(coalesce(last_issued_invoice_seq, 0), v_final_seq),
      last_issued_invoice_number = new.invoice_number
  where id = new.company_id;

  return new;
end;
$$;

drop trigger if exists trg_invoices_assign_and_advance_number on public.invoices;
create trigger trg_invoices_assign_and_advance_number
before insert or update on public.invoices
for each row
execute function public.assign_and_advance_invoice_number();

notify pgrst, 'reload schema';
