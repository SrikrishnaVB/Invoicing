-- Phase 9: Persist configurable company GST rate slabs on public.companies
-- Apply this migration after 0012_create_single_company_invoker.sql.

alter table public.companies
  add column if not exists gst_rates numeric[] not null default array[0, 5, 12, 18, 28]::numeric[];

notify pgrst, 'reload schema';
