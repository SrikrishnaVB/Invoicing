# Agent Context — BillMint Invoicing App (`d:\Invoicing`)

## 1. Project Overview
- **Stack**: Vite 6, React 19, TypeScript (`~5.7.2`), React Router v7, `@supabase/supabase-js`, `jspdf`, `html2canvas`, `qrcode`, `lucide-react`.
- **Target Backend & Hosting**: Supabase (Auth + Postgres with Row Level Security) and Cloudflare Pages (`npm run build` -> `dist/`).
- **OS / Shell**: Windows PowerShell 5.1. Use `npm.cmd` instead of `npm` if PowerShell execution policy blocks `.ps1` scripts, and use `;` instead of `&&` / `||` in PowerShell 5.1.

## 2. Key Architecture & Files

### Configuration & Auth
- `src/config/auth.ts`: `AUTH_ENABLED = true` (uses Supabase Auth + RLS as the source of truth).
- `src/config/env.ts`: Reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (`supabaseConfig`). Never put `service_role` keys or server secrets in `VITE_*` variables.
- `src/lib/supabase.ts`: Browser Supabase client.
- `src/contexts/AuthContext.tsx`: Per-account company loader (`AuthProvider`, `useAuth`). Loads the company where `owner_id = user.id` after sign-in (`ready` -> Dashboard, or `needs_company_setup` -> `CompanySetupPage`). Never falls back to loading another account's company. No `company_members` or role system.
- `src/App.tsx`: Routes (`/`, `/invoices`, `/customers`, `/settings`) and auth/setup/error states.
- `src/pages/SignInPage.tsx`: Email/password sign-in (no public sign-up form).
- `src/pages/CompanySetupPage.tsx`: Initializes the single company via `create_single_company` RPC when `public.companies` is empty.

### Pages & Components
- `src/components/layout/AppShell.tsx` & `src/components/layout/navItems.ts`: Responsive sidebar + topbar with Sign Out.
- `src/pages/DashboardPage.tsx`: INR KPI totals (paid, unpaid, partially paid, overdue) and recent invoices search/filter.
- `src/pages/CustomersPage.tsx` & `src/services/customersService.ts`: Searchable customer CRUD (`create`, `view`, `edit`, `delete`) with optional GSTIN.
- `src/pages/InvoicesPage.tsx` & `src/services/invoicesService.ts`:
  - Draft create/edit/delete, deliberate issued invoice editing (with confirmation + `invoice_activities` change log), payment recording (`RecordPaymentModal.tsx`), cancel, reversible archive/restore, and permanent deletion (with confirmation, cascading child records).
  - Enforces payment-floor check (`grand_total >= amount_paid`) on issued edits.
  - Enforces active invoice number uniqueness (`assertNoDuplicateActiveNumber` + Postgres `23505` handling) while reusing numbers released by cancelled or permanently deleted invoices (`getNextInvoiceNumber` in `src/utils/invoiceTotals.ts`).
- `src/components/invoices/InvoiceForm.tsx`: Invoice editor (GST mode `none` / `cgst_sgst` / `igst`, HSN/SAC, E-Way Bill, Vehicle No., Place of Supply, Bill To / Ship To, line items).
- `src/pages/SettingsPage.tsx`: Single-company profile, GSTIN, MSME/Udyam, static payment QR URL, invoice number prefix/padding, and payment instructions.

### A4 Invoice Preview, Print & PDF
- `src/components/invoices/InvoicePreview.tsx`: On-screen A4 invoice preview, Recorded Payments, Activity History, `Download PDF`, and `Print`.
- `src/utils/invoicePdf.ts`: Shared renderer (`buildInvoicePdf`, `downloadInvoicePdf`, `printInvoicePdf`) producing identical A4 portrait (`210 × 297 mm`) PDFs for both Download and Print (hidden `1px × 1px` iframe print) with no browser headers/footers/URLs/page numbers.
- `src/index.css`: Contains all app styles, mobile responsive breakpoints (`<=1024px`, `<=960px`, `<=900px`, `<=767px`, `<=640px`), `.a4-*` invoice layout, `.a4-pdf-single-page`, and `@media print`.

## 3. Supabase Database (`supabase/apply_all_migrations.sql`)
All schema, RLS, RPC, index, and security migrations (`0001` through `0011`) are merged into a single file: `supabase/apply_all_migrations.sql`.
1. `0001_companies_and_members.sql` — initial `companies` table & triggers.
2. `0002_customers_and_invoices.sql` — `customers`, `invoices`, `invoice_items`, GSTIN.
3. `0003_payments_and_activity.sql` — `invoice_payments`, `invoice_activities`, `amount_paid`.
4. `0004_invoice_pdf_fields.sql` — `msme_number`, `qr_code_url`, `ship_to_*`, `hsn_sac`.
5. `0005_issued_invoice_edits.sql` — `invoice_activities.changes` and issued-edit RLS.
6. `0006_archive_and_number_reuse.sql` — `archived_at`, `invoice_prefix`, `invoice_padding`, partial unique index `idx_invoices_active_number_unique` (`where status <> 'cancelled'`).
7. `0007_permanent_delete_policy.sql` — delete policy for company invoices (cascades to items, payments, activities).
8. `0008_supabase_storage_polish.sql` — optional IRP fields (`irn`, `ack_no`, `ack_date`, `signed_qr_code`) and query indexes.
9. `0009_company_members_self_select.sql` — intermediate membership policy.
10. `0010_single_company_auth.sql` — `create_single_company` RPC, single-company `authenticated` RLS across all tables, drops `company_members` and old role/membership functions, grants table permissions to `authenticated`, and runs `notify pgrst, 'reload schema';`.
11. `0011_company_owner_isolation.sql` — adds `owner_id` on `companies`, `create_owned_company` RPC, `owns_company(company_id)` RLS policies across all tables and Storage (`invoices` bucket), and immutability triggers preventing `owner_id`/`company_id` changes on `UPDATE`.
12. `0012_create_single_company_invoker.sql` — adds `SECURITY INVOKER` `public.create_single_company(...)` RPC (subject to RLS, granted only to `authenticated`, sets `owner_id = auth.uid()` and blocks duplicate companies per user), plus `notify pgrst, 'reload schema';`.
13. `0013_company_gst_rates.sql` — adds `gst_rates numeric[]` column on `public.companies` for configurable GST slab dropdown options.
14. `0014_zoho_workdrive_integration.sql` — adds per-account `zoho_workdrive_connections` (RLS `owner_id = auth.uid()`) and server-only `zoho_workdrive_tokens`, plus `cloud_*` columns on `invoices`, paired with same-origin Vercel API routes (`api/cloud-storage.ts`, `api/zoho/connect.ts`, `api/zoho/callback.ts`, `api/_zohoWorkdrive.ts`).
15. `0015_invoice_item_units.sql` — adds `unit` column to `public.invoice_items`.

## 4. Non-Negotiable Constraints
- **PDF/Print Layout**: The A4 portrait PDF/Print layout is already solved — do not redesign or alter it unless explicitly requested.
- **Official E-Invoice QR**: Never fabricate an IRN, acknowledgement number, or signed QR. Render the official e-invoice QR only when `invoice.irn` and `invoice.signed_qr_code` are present from an authorized IRP; otherwise show the unavailable placeholder.
- **Security & RLS**: Never disable RLS, never open company tables to `anon`/`public`, and never put `service_role` keys or server secrets in browser code or `VITE_*` env vars.
- **Out-of-Scope Features**: Do not add Google Drive / Google OAuth / Drive uploads or deletion, estimates, recurring invoices, reminders, expenses, or a customer payment portal unless explicitly asked.

## 5. Commands & Verification
- Typecheck: `npm.cmd run lint` (`tsc --noEmit`)
- Production build: `npm.cmd run build` (`tsc -b && vite build`)
- Local dev server: `npm.cmd run dev` (Vite on `http://localhost:5173/`)

## 6. Current Environment State
- `npm.cmd run lint` and `npm.cmd run build` pass cleanly.
- Connected Supabase project (`https://vkcpfivbozsxndqajizk.supabase.co` in `.env.local`) still requires `supabase/apply_all_migrations.sql` (migrations `0001`–`0010`) to be executed in the Supabase SQL Editor, and public sign-ups disabled in **Authentication → Sign In / Providers → Email**.
