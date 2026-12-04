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
