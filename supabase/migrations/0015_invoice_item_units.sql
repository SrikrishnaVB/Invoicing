-- Phase 12: Add optional Unit column to invoice_items (e.g., Nos, Pcs, Hrs, Kg)
-- Apply this migration after 0014_zoho_workdrive_integration.sql.

alter table public.invoice_items
  add column if not exists unit text not null default '';

notify pgrst, 'reload schema';
