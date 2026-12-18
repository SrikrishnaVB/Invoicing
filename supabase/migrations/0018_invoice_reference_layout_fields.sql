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
