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


