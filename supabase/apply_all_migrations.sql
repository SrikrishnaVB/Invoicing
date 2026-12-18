-- Combined Supabase setup script (0001 through 0015)
-- Paste and run once in Supabase Dashboard -> SQL Editor

-- ============================================================
-- 0011_company_owner_isolation.sql
-- ============================================================
-- Phase 7: Per-Account Company Data Isolation (owner_id on companies + strict RLS)
-- Apply this migration after 0010_single_company_auth.sql.

-- 1. Add owner_id to public.companies (referencing auth.users)
alter table public.companies
  add column if not exists owner_id uuid references auth.users(id) on delete cascade;

-- 2. Safely assign any existing unowned company to its current owner without
--    dropping or overwriting existing company data.
--    Prefer the user who recorded activity/payments on that company; otherwise
--    fall back to the earliest existing auth.users account.
do $$
declare
  v_company record;
  v_owner_id uuid;
begin
  for v_company in
    select id from public.companies where owner_id is null order by created_at asc
  loop
    select ia.created_by into v_owner_id
    from public.invoice_activities ia
    where ia.company_id = v_company.id and ia.created_by is not null
    order by ia.created_at asc
    limit 1;

    if v_owner_id is null then
      select ip.created_by into v_owner_id
      from public.invoice_payments ip
      where ip.company_id = v_company.id and ip.created_by is not null
      order by ip.created_at asc
      limit 1;
    end if;

    if v_owner_id is null then
      select u.id into v_owner_id
      from auth.users u
      where not exists (
        select 1 from public.companies c where c.owner_id = u.id
      )
      order by u.created_at asc
      limit 1;
    end if;

    if v_owner_id is not null then
      update public.companies
      set owner_id = v_owner_id
      where id = v_company.id and owner_id is null;
    end if;
  end loop;
end $$;

-- Ensure each account can own at most one company
create unique index if not exists idx_companies_owner_id_unique
  on public.companies(owner_id)
  where owner_id is not null;

-- 3. Immutability triggers to prevent changing owner_id or company_id on UPDATE
create or replace function public.prevent_company_owner_change()
returns trigger
language plpgsql
as $$
begin
  if old.owner_id is not null and new.owner_id is distinct from old.owner_id then
    raise exception 'Company owner_id cannot be changed.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_companies_prevent_owner_change on public.companies;
create trigger trg_companies_prevent_owner_change
before update on public.companies
for each row
execute function public.prevent_company_owner_change();

create or replace function public.prevent_company_id_change()
returns trigger
language plpgsql
as $$
begin
  if new.company_id is distinct from old.company_id then
    raise exception 'company_id cannot be changed.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_customers_prevent_company_change on public.customers;
create trigger trg_customers_prevent_company_change
before update on public.customers
for each row
execute function public.prevent_company_id_change();

drop trigger if exists trg_invoices_prevent_company_change on public.invoices;
create trigger trg_invoices_prevent_company_change
before update on public.invoices
for each row
execute function public.prevent_company_id_change();

drop trigger if exists trg_invoice_items_prevent_company_change on public.invoice_items;
create trigger trg_invoice_items_prevent_company_change
before update on public.invoice_items
for each row
execute function public.prevent_company_id_change();

drop trigger if exists trg_invoice_payments_prevent_company_change on public.invoice_payments;
create trigger trg_invoice_payments_prevent_company_change
before update on public.invoice_payments
for each row
execute function public.prevent_company_id_change();

drop trigger if exists trg_invoice_activities_prevent_company_change on public.invoice_activities;
create trigger trg_invoice_activities_prevent_company_change
before update on public.invoice_activities
for each row
execute function public.prevent_company_id_change();

-- 4. Ownership helper for RLS policies (no company_members table or roles)
create or replace function public.owns_company(target_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.companies c
    where c.id = target_company_id
      and c.owner_id = auth.uid()
  );
$$;

-- 5. Per-account company creation RPC (one company per signed-in user)
create or replace function public.create_owned_company(
  p_name text,
  p_address text default '',
  p_contact_email text default '',
  p_contact_phone text default '',
  p_default_currency text default '',
  p_payment_instructions text default ''
)
returns public.companies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_company public.companies;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required to create a company.';
  end if;

  if char_length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Company name is required.';
  end if;

  if char_length(trim(coalesce(p_default_currency, ''))) not between 3 and 10 then
    raise exception 'A valid default currency code is required.';
  end if;

  perform pg_advisory_xact_lock(hashtext('ledgerly_owner_company_' || v_user_id::text));

  if exists (select 1 from public.companies where owner_id = v_user_id) then
    raise exception 'This account already owns a company profile.';
  end if;

  insert into public.companies (
    owner_id,
    name,
    address,
    contact_email,
    contact_phone,
    default_currency,
    payment_instructions
  )
  values (
    v_user_id,
    trim(p_name),
    trim(coalesce(p_address, '')),
    trim(coalesce(p_contact_email, '')),
    trim(coalesce(p_contact_phone, '')),
    upper(trim(p_default_currency)),
    trim(coalesce(p_payment_instructions, ''))
  )
  returning * into v_company;

  return v_company;
end;
$$;

revoke all on function public.create_owned_company(text, text, text, text, text, text) from public;
grant execute on function public.create_owned_company(text, text, text, text, text, text) to authenticated;

drop function if exists public.create_single_company(text, text, text, text, text, text);

-- 6. Strict Owner-Scoped RLS Policies on all tables
-- Companies
alter table public.companies enable row level security;

drop policy if exists "Authenticated users can view company" on public.companies;
drop policy if exists "Authenticated users can update company" on public.companies;
drop policy if exists "Owners can view own company" on public.companies;
drop policy if exists "Owners can insert own company" on public.companies;
drop policy if exists "Owners can update own company" on public.companies;
drop policy if exists "Owners can delete own company" on public.companies;

create policy "Owners can view own company"
on public.companies
for select
to authenticated
using (owner_id = auth.uid());

create policy "Owners can insert own company"
on public.companies
for insert
to authenticated
with check (owner_id = auth.uid());

create policy "Owners can update own company"
on public.companies
for update
to authenticated
using (owner_id = auth.uid())
with check (owner_id = auth.uid());

create policy "Owners can delete own company"
on public.companies
for delete
to authenticated
using (owner_id = auth.uid());

-- Customers
alter table public.customers enable row level security;

drop policy if exists "Authenticated users can view customers" on public.customers;
drop policy if exists "Authenticated users can insert customers" on public.customers;
drop policy if exists "Authenticated users can update customers" on public.customers;
drop policy if exists "Authenticated users can delete customers" on public.customers;
drop policy if exists "Owners can view own customers" on public.customers;
drop policy if exists "Owners can insert own customers" on public.customers;
drop policy if exists "Owners can update own customers" on public.customers;
drop policy if exists "Owners can delete own customers" on public.customers;

create policy "Owners can view own customers"
on public.customers
for select
to authenticated
using (public.owns_company(company_id));

create policy "Owners can insert own customers"
on public.customers
for insert
to authenticated
with check (public.owns_company(company_id));

create policy "Owners can update own customers"
on public.customers
for update
to authenticated
using (public.owns_company(company_id))
with check (public.owns_company(company_id));

create policy "Owners can delete own customers"
on public.customers
for delete
to authenticated
using (public.owns_company(company_id));

-- Invoices
alter table public.invoices enable row level security;

drop policy if exists "Authenticated users can view invoices" on public.invoices;
drop policy if exists "Authenticated users can insert invoices" on public.invoices;
drop policy if exists "Authenticated users can update invoices" on public.invoices;
drop policy if exists "Authenticated users can delete invoices" on public.invoices;
drop policy if exists "Owners can view own invoices" on public.invoices;
drop policy if exists "Owners can insert own invoices" on public.invoices;
drop policy if exists "Owners can update own invoices" on public.invoices;
drop policy if exists "Owners can delete own invoices" on public.invoices;

create policy "Owners can view own invoices"
on public.invoices
for select
to authenticated
using (public.owns_company(company_id));

create policy "Owners can insert own invoices"
on public.invoices
for insert
to authenticated
with check (public.owns_company(company_id));

create policy "Owners can update own invoices"
on public.invoices
for update
to authenticated
using (public.owns_company(company_id))
with check (
  public.owns_company(company_id)
  and status in ('draft', 'sent', 'partially_paid', 'overdue', 'paid', 'cancelled')
);

create policy "Owners can delete own invoices"
on public.invoices
for delete
to authenticated
using (public.owns_company(company_id));

-- Invoice line items
alter table public.invoice_items enable row level security;

drop policy if exists "Authenticated users can manage non-cancelled invoice items" on public.invoice_items;
drop policy if exists "Owners can view own invoice items" on public.invoice_items;
drop policy if exists "Owners can insert own non-cancelled invoice items" on public.invoice_items;
drop policy if exists "Owners can update own non-cancelled invoice items" on public.invoice_items;
drop policy if exists "Owners can delete own non-cancelled invoice items" on public.invoice_items;

create policy "Owners can view own invoice items"
on public.invoice_items
for select
to authenticated
using (public.owns_company(company_id));

create policy "Owners can insert own non-cancelled invoice items"
on public.invoice_items
for insert
to authenticated
with check (
  public.owns_company(company_id)
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id
      and i.company_id = company_id
      and i.status <> 'cancelled'
  )
);

create policy "Owners can update own non-cancelled invoice items"
on public.invoice_items
for update
to authenticated
using (
  public.owns_company(company_id)
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id
      and i.company_id = company_id
      and i.status <> 'cancelled'
  )
)
with check (
  public.owns_company(company_id)
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id
      and i.company_id = company_id
      and i.status <> 'cancelled'
  )
);

create policy "Owners can delete own non-cancelled invoice items"
on public.invoice_items
for delete
to authenticated
using (
  public.owns_company(company_id)
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id
      and i.company_id = company_id
      and i.status <> 'cancelled'
  )
);

-- Invoice payments
alter table public.invoice_payments enable row level security;

drop policy if exists "Authenticated users can view payments" on public.invoice_payments;
drop policy if exists "Authenticated users can record payments" on public.invoice_payments;
drop policy if exists "Owners can view own payments" on public.invoice_payments;
drop policy if exists "Owners can insert own payments" on public.invoice_payments;

create policy "Owners can view own payments"
on public.invoice_payments
for select
to authenticated
using (public.owns_company(company_id));

create policy "Owners can insert own payments"
on public.invoice_payments
for insert
to authenticated
with check (
  public.owns_company(company_id)
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id
      and i.company_id = company_id
      and i.status in ('sent', 'partially_paid', 'overdue')
  )
);

-- Invoice activities
alter table public.invoice_activities enable row level security;

drop policy if exists "Authenticated users can view invoice activities" on public.invoice_activities;
drop policy if exists "Authenticated users can insert invoice activities" on public.invoice_activities;
drop policy if exists "Owners can view own invoice activities" on public.invoice_activities;
drop policy if exists "Owners can insert own invoice activities" on public.invoice_activities;

create policy "Owners can view own invoice activities"
on public.invoice_activities
for select
to authenticated
using (public.owns_company(company_id));

create policy "Owners can insert own invoice activities"
on public.invoice_activities
for insert
to authenticated
with check (public.owns_company(company_id));

-- 7. Company-scoped Supabase Storage bucket & RLS policies (path: <company_id>/<filename>)
insert into storage.buckets (id, name, public)
values ('invoices', 'invoices', false)
on conflict (id) do nothing;

drop policy if exists "Owners can view own company invoice files" on storage.objects;
create policy "Owners can view own company invoice files"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'invoices'
  and exists (
    select 1 from public.companies c
    where c.id::text = (storage.foldername(name))[1]
      and c.owner_id = auth.uid()
  )
);

drop policy if exists "Owners can upload own company invoice files" on storage.objects;
create policy "Owners can upload own company invoice files"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'invoices'
  and exists (
    select 1 from public.companies c
    where c.id::text = (storage.foldername(name))[1]
      and c.owner_id = auth.uid()
  )
);

drop policy if exists "Owners can update own company invoice files" on storage.objects;
create policy "Owners can update own company invoice files"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'invoices'
  and exists (
    select 1 from public.companies c
    where c.id::text = (storage.foldername(name))[1]
      and c.owner_id = auth.uid()
  )
)
with check (
  bucket_id = 'invoices'
  and exists (
    select 1 from public.companies c
    where c.id::text = (storage.foldername(name))[1]
      and c.owner_id = auth.uid()
  )
);

drop policy if exists "Owners can delete own company invoice files" on storage.objects;
create policy "Owners can delete own company invoice files"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'invoices'
  and exists (
    select 1 from public.companies c
    where c.id::text = (storage.foldername(name))[1]
      and c.owner_id = auth.uid()
  )
);

-- 8. Grants & schema cache reload
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.companies to authenticated;
grant select, insert, update, delete on table public.customers to authenticated;
grant select, insert, update, delete on table public.invoices to authenticated;
grant select, insert, update, delete on table public.invoice_items to authenticated;
grant select, insert on table public.invoice_payments to authenticated;
grant select, insert on table public.invoice_activities to authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- 0012_create_single_company_invoker.sql
-- ============================================================
-- Phase 8: SECURITY INVOKER create_single_company RPC matching app call signature
-- Apply this migration after 0011_company_owner_isolation.sql.

create or replace function public.create_single_company(
  p_name text,
  p_address text default '',
  p_contact_email text default '',
  p_contact_phone text default '',
  p_default_currency text default '',
  p_payment_instructions text default ''
)
returns public.companies
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid;
  v_company public.companies;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required to create a company.';
  end if;

  if char_length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Company name is required.';
  end if;

  if char_length(trim(coalesce(p_default_currency, ''))) not between 3 and 10 then
    raise exception 'A valid default currency code is required.';
  end if;

  perform pg_advisory_xact_lock(hashtext('ledgerly_owner_company_' || v_user_id::text));

  if exists (select 1 from public.companies where owner_id = v_user_id) then
    raise exception 'This account already owns a company profile.';
  end if;

  insert into public.companies (
    owner_id,
    name,
    address,
    contact_email,
    contact_phone,
    default_currency,
    payment_instructions
  )
  values (
    v_user_id,
    trim(p_name),
    trim(coalesce(p_address, '')),
    trim(coalesce(p_contact_email, '')),
    trim(coalesce(p_contact_phone, '')),
    upper(trim(p_default_currency)),
    trim(coalesce(p_payment_instructions, ''))
  )
  returning * into v_company;

  return v_company;
end;
$$;

revoke all on function public.create_single_company(text, text, text, text, text, text) from public;
revoke all on function public.create_single_company(text, text, text, text, text, text) from anon;
grant execute on function public.create_single_company(text, text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- 0013_company_gst_rates.sql
-- ============================================================
-- Phase 9: Persist configurable company GST rate slabs on public.companies
-- Apply this migration after 0012_create_single_company_invoker.sql.

alter table public.companies
  add column if not exists gst_rates numeric[] not null default array[0, 5, 12, 18, 28]::numeric[];

notify pgrst, 'reload schema';


-- ============================================================
-- 0014_zoho_workdrive_integration.sql
-- ============================================================
-- Phase 11: Per-Account Zoho WorkDrive Integration
-- Apply this migration after 0013_company_gst_rates.sql.

-- 1. Account-scoped Zoho WorkDrive connection metadata (protected by Supabase RLS)
create table if not exists public.zoho_workdrive_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  account_label text not null default '',
  accounts_domain text not null default 'https://accounts.zoho.in',
  folder_id text not null default '',
  folder_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id)
);

create index if not exists idx_zoho_workdrive_connections_owner
  on public.zoho_workdrive_connections(owner_id);

drop trigger if exists trg_zoho_workdrive_connections_updated_at on public.zoho_workdrive_connections;
create trigger trg_zoho_workdrive_connections_updated_at
before update on public.zoho_workdrive_connections
for each row
execute function public.set_updated_at();

alter table public.zoho_workdrive_connections enable row level security;

drop policy if exists "Owners can view own WorkDrive connection" on public.zoho_workdrive_connections;
create policy "Owners can view own WorkDrive connection"
on public.zoho_workdrive_connections
for select
to authenticated
using (owner_id = auth.uid() and public.owns_company(company_id));

drop policy if exists "Owners can update own WorkDrive connection" on public.zoho_workdrive_connections;
create policy "Owners can update own WorkDrive connection"
on public.zoho_workdrive_connections
for update
to authenticated
using (owner_id = auth.uid() and public.owns_company(company_id))
with check (owner_id = auth.uid() and public.owns_company(company_id));

drop policy if exists "Owners can delete own WorkDrive connection" on public.zoho_workdrive_connections;
create policy "Owners can delete own WorkDrive connection"
on public.zoho_workdrive_connections
for delete
to authenticated
using (owner_id = auth.uid() and public.owns_company(company_id));

-- 2. Server-only OAuth tokens table (RLS enabled with NO browser policies; service_role only)
create table if not exists public.zoho_workdrive_tokens (
  connection_id uuid primary key references public.zoho_workdrive_connections(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  access_token text not null default '',
  refresh_token text not null default '',
  expires_at timestamptz,
  api_domain text not null default '',
  workdrive_base text not null default '',
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_zoho_workdrive_tokens_updated_at on public.zoho_workdrive_tokens;
create trigger trg_zoho_workdrive_tokens_updated_at
before update on public.zoho_workdrive_tokens
for each row
execute function public.set_updated_at();

alter table public.zoho_workdrive_tokens enable row level security;

-- 3. Zoho WorkDrive upload metadata on invoices
alter table public.invoices
  add column if not exists cloud_provider text check (cloud_provider in ('zoho_workdrive')),
  add column if not exists cloud_file_id text not null default '',
  add column if not exists cloud_file_url text not null default '',
  add column if not exists cloud_folder_id text not null default '',
  add column if not exists cloud_folder_name text not null default '',
  add column if not exists cloud_upload_status text not null default 'none' check (cloud_upload_status in ('none', 'pending', 'uploaded', 'failed')),
  add column if not exists cloud_upload_error text not null default '',
  add column if not exists cloud_uploaded_at timestamptz;

grant select, update, delete on table public.zoho_workdrive_connections to authenticated;

notify pgrst, 'reload schema';


-- ============================================================
-- 0015_invoice_item_units.sql
-- ============================================================
-- Phase 12: Add optional Unit column to invoice_items (e.g., Nos, Pcs, Hrs, Kg)
-- Apply this migration after 0014_zoho_workdrive_integration.sql.

alter table public.invoice_items
  add column if not exists unit text not null default '';

notify pgrst, 'reload schema';



-- ============================================================
-- 0016_sequential_invoice_numbers.sql
-- ============================================================
-- Phase 13: Sequential per-company invoice numbering with concurrency safety
-- Apply this migration after 0015_invoice_item_units.sql.

alter table public.companies
  add column if not exists last_issued_invoice_seq integer not null default 0,
  add column if not exists last_issued_invoice_number text not null default '';

alter table public.invoices
  add column if not exists was_issued boolean not null default false;

update public.invoices
set was_issued = true
where status <> 'draft'
  and was_issued = false;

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

create unique index if not exists idx_invoices_issued_number_unique
  on public.invoices (company_id, lower(trim(invoice_number)))
  where (was_issued = true);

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

-- ============================================================
-- 0017_fix_sequential_invoice_numbering.sql
-- ============================================================
-- Phase 14: Reconcile company invoice counters, reuse released numbers, and scope by prefix/period
-- Apply this migration after 0016_sequential_invoice_numbers.sql.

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

do $$
declare
  v_company record;
begin
  for v_company in select id from public.companies loop
    perform public.reconcile_company_invoice_counter_for(v_company.id);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ============================================================
-- 0018_invoice_reference_layout_fields.sql
-- ============================================================
-- Phase 15: Add company business subtitle and optional invoice dispatch/PO fields
-- Apply this migration after 0017_fix_sequential_invoice_numbering.sql.

alter table public.companies
  add column if not exists business_subtitle text not null default '';

alter table public.invoices
  add column if not exists seller_business_subtitle text not null default '',
  add column if not exists po_number text not null default '',
  add column if not exists po_date text not null default '',
  add column if not exists dispatched_through text not null default '',
  add column if not exists destination text not null default '';

notify pgrst, 'reload schema';
