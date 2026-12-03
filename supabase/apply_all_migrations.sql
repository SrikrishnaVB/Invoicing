-- Ledgerly Invoicing App — Consolidated Supabase Setup Script
-- Idempotent single-file schema, triggers, RPC, indexes, RLS policies, and grants.
-- Safe to run on a fresh database or an existing Ledgerly database.

create extension if not exists pgcrypto;

-- ============================================================
-- 1. Trigger Helper Function
-- ============================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- 2. Tables, Columns, Indexes, and Triggers
-- ============================================================

-- Companies
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  address text not null default '',
  contact_email text not null default '',
  contact_phone text not null default '',
  gstin text not null default '',
  msme_number text not null default '',
  qr_code_url text not null default '',
  invoice_prefix text not null default 'INV-',
  invoice_padding integer not null default 3 check (invoice_padding between 1 and 8),
  default_currency text not null check (char_length(trim(default_currency)) between 3 and 10),
  payment_instructions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.companies
  add column if not exists gstin text not null default '',
  add column if not exists msme_number text not null default '',
  add column if not exists qr_code_url text not null default '',
  add column if not exists invoice_prefix text not null default 'INV-',
  add column if not exists invoice_padding integer not null default 3 check (invoice_padding between 1 and 8);

drop trigger if exists trg_companies_updated_at on public.companies;
create trigger trg_companies_updated_at
before update on public.companies
for each row
execute function public.set_updated_at();

-- Customers
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  billing_address text not null default '',
  contact_person text not null default '',
  phone text not null default '',
  email text not null default '',
  gstin text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_company_name on public.customers(company_id, name);

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
before update on public.customers
for each row
execute function public.set_updated_at();

-- Invoices
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  invoice_number text not null check (char_length(trim(invoice_number)) > 0),
  status text not null default 'draft' check (
    status in ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled')
  ),
  invoice_date date not null,
  payment_terms text not null default '',
  due_date date not null,
  eway_bill_number text not null default '',
  vehicle_number text not null default '',
  place_of_supply text not null default '',
  currency_code text not null default 'INR',
  gst_mode text not null default 'cgst_sgst' check (
    gst_mode in ('none', 'cgst_sgst', 'igst')
  ),
  seller_name text not null default '',
  seller_address text not null default '',
  seller_gstin text not null default '',
  seller_msme_number text not null default '',
  seller_qr_code_url text not null default '',
  seller_contact text not null default '',
  seller_payment_instructions text not null default '',
  buyer_name text not null default '',
  buyer_billing_address text not null default '',
  buyer_contact_person text not null default '',
  buyer_phone text not null default '',
  buyer_email text not null default '',
  buyer_gstin text not null default '',
  ship_to_name text not null default '',
  ship_to_address text not null default '',
  notes text not null default '',
  subtotal numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  taxable_total numeric(14,2) not null default 0,
  cgst_total numeric(14,2) not null default 0,
  sgst_total numeric(14,2) not null default 0,
  igst_total numeric(14,2) not null default 0,
  gst_total numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  issued_at timestamptz,
  archived_at timestamptz,
  irn text not null default '',
  ack_no text not null default '',
  ack_date text not null default '',
  signed_qr_code text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.invoices
  add column if not exists amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  add column if not exists seller_msme_number text not null default '',
  add column if not exists seller_qr_code_url text not null default '',
  add column if not exists ship_to_name text not null default '',
  add column if not exists ship_to_address text not null default '',
  add column if not exists archived_at timestamptz,
  add column if not exists irn text not null default '',
  add column if not exists ack_no text not null default '',
  add column if not exists ack_date text not null default '',
  add column if not exists signed_qr_code text not null default '';

create index if not exists idx_invoices_company_date on public.invoices(company_id, invoice_date desc);
create index if not exists idx_invoices_company_archived on public.invoices(company_id, archived_at);
create index if not exists idx_invoices_company_status on public.invoices(company_id, status);
create index if not exists idx_invoices_customer_id on public.invoices(customer_id);
create unique index if not exists idx_invoices_active_number_unique
  on public.invoices (company_id, invoice_number)
  where status <> 'cancelled';

drop trigger if exists trg_invoices_updated_at on public.invoices;
create trigger trg_invoices_updated_at
before update on public.invoices
for each row
execute function public.set_updated_at();

-- Invoice line items
create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  sort_order integer not null default 0,
  description text not null check (char_length(trim(description)) > 0),
  hsn_sac text not null default '',
  quantity numeric(12,3) not null default 1 check (quantity >= 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  discount_amount numeric(14,2) not null default 0 check (discount_amount >= 0),
  gst_rate numeric(6,3) not null default 0 check (gst_rate >= 0),
  taxable_amount numeric(14,2) not null default 0,
  gst_amount numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0
);

alter table public.invoice_items
  add column if not exists hsn_sac text not null default '';

create index if not exists idx_invoice_items_invoice on public.invoice_items(invoice_id, sort_order);
create index if not exists idx_invoice_items_company on public.invoice_items(company_id);

-- Invoice payments
create table if not exists public.invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  payment_date date not null,
  payment_method text not null check (char_length(trim(payment_method)) > 0),
  reference text not null default '',
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_invoice_payments_invoice on public.invoice_payments(invoice_id, payment_date desc);
create index if not exists idx_invoice_payments_company on public.invoice_payments(company_id, payment_date desc);
create index if not exists idx_invoice_payments_created_by on public.invoice_payments(created_by);

-- Invoice activities
create table if not exists public.invoice_activities (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  action text not null,
  description text not null,
  changes jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.invoice_activities
  add column if not exists changes jsonb not null default '{}'::jsonb;

create index if not exists idx_invoice_activities_invoice on public.invoice_activities(invoice_id, created_at desc);
create index if not exists idx_invoice_activities_company on public.invoice_activities(company_id, created_at desc);
create index if not exists idx_invoice_activities_created_by on public.invoice_activities(created_by);

-- ============================================================
-- 3. Single-Company Initialization RPC
-- ============================================================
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

  perform pg_advisory_xact_lock(hashtext('ledgerly_single_company_init'));

  if exists (select 1 from public.companies) then
    raise exception 'A company profile has already been initialized.';
  end if;

  insert into public.companies (
    name,
    address,
    contact_email,
    contact_phone,
    default_currency,
    payment_instructions
  )
  values (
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

revoke all on function public.create_single_company(text, text, text, text, text, text) from public, anon;
grant execute on function public.create_single_company(text, text, text, text, text, text) to authenticated;

-- ============================================================
-- 4. Row Level Security & Policies (Authenticated Single-Company)
-- ============================================================
alter table public.companies enable row level security;
alter table public.customers enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.invoice_payments enable row level security;
alter table public.invoice_activities enable row level security;

-- Companies
drop policy if exists "Authenticated users can view company" on public.companies;
create policy "Authenticated users can view company"
on public.companies
for select
to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can update company" on public.companies;
create policy "Authenticated users can update company"
on public.companies
for update
to authenticated
using ((select auth.uid()) is not null)
with check ((select auth.uid()) is not null);

-- Customers
drop policy if exists "Authenticated users can view customers" on public.customers;
create policy "Authenticated users can view customers"
on public.customers
for select
to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can insert customers" on public.customers;
create policy "Authenticated users can insert customers"
on public.customers
for insert
to authenticated
with check ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can update customers" on public.customers;
create policy "Authenticated users can update customers"
on public.customers
for update
to authenticated
using ((select auth.uid()) is not null)
with check ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can delete customers" on public.customers;
create policy "Authenticated users can delete customers"
on public.customers
for delete
to authenticated
using ((select auth.uid()) is not null);

-- Invoices
drop policy if exists "Authenticated users can view invoices" on public.invoices;
create policy "Authenticated users can view invoices"
on public.invoices
for select
to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can insert invoices" on public.invoices;
create policy "Authenticated users can insert invoices"
on public.invoices
for insert
to authenticated
with check ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can update invoices" on public.invoices;
create policy "Authenticated users can update invoices"
on public.invoices
for update
to authenticated
using ((select auth.uid()) is not null)
with check (
  (select auth.uid()) is not null
  and status in ('draft', 'sent', 'partially_paid', 'overdue', 'paid', 'cancelled')
);

drop policy if exists "Authenticated users can delete invoices" on public.invoices;
create policy "Authenticated users can delete invoices"
on public.invoices
for delete
to authenticated
using ((select auth.uid()) is not null);

-- Invoice line items
drop policy if exists "Authenticated users can manage non-cancelled invoice items" on public.invoice_items;
create policy "Authenticated users can manage non-cancelled invoice items"
on public.invoice_items
for all
to authenticated
using (
  (select auth.uid()) is not null
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id and i.status <> 'cancelled'
  )
)
with check (
  (select auth.uid()) is not null
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id and i.status <> 'cancelled'
  )
);

-- Invoice payments
drop policy if exists "Authenticated users can view payments" on public.invoice_payments;
create policy "Authenticated users can view payments"
on public.invoice_payments
for select
to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can record payments" on public.invoice_payments;
create policy "Authenticated users can record payments"
on public.invoice_payments
for insert
to authenticated
with check (
  (select auth.uid()) is not null
  and exists (
    select 1 from public.invoices i
    where i.id = invoice_id
      and i.company_id = invoice_payments.company_id
      and i.status in ('sent', 'partially_paid', 'overdue')
  )
);

-- Invoice activities
drop policy if exists "Authenticated users can view invoice activities" on public.invoice_activities;
create policy "Authenticated users can view invoice activities"
on public.invoice_activities
for select
to authenticated
using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users can insert invoice activities" on public.invoice_activities;
create policy "Authenticated users can insert invoice activities"
on public.invoice_activities
for insert
to authenticated
with check ((select auth.uid()) is not null);

-- ============================================================
-- 5. Grants & PostgREST Schema Cache Reload
-- ============================================================
revoke all on table public.companies from anon;
revoke all on table public.customers from anon;
revoke all on table public.invoices from anon;
revoke all on table public.invoice_items from anon;
revoke all on table public.invoice_payments from anon;
revoke all on table public.invoice_activities from anon;

grant usage on schema public to authenticated;
grant select, update on table public.companies to authenticated;
grant select, insert, update, delete on table public.customers to authenticated;
grant select, insert, update, delete on table public.invoices to authenticated;
grant select, insert, update, delete on table public.invoice_items to authenticated;
grant select, insert on table public.invoice_payments to authenticated;
grant select, insert on table public.invoice_activities to authenticated;

notify pgrst, 'reload schema';
