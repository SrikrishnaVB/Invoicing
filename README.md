# BillMint — Small Company Invoicing App (Phases 1–5)

A responsive small-company invoicing web application built with **Vite**, **React**, and **TypeScript**, designed for **Supabase** (Auth, Postgres with Row Level Security) and **Cloudflare Pages**.

## Implemented Features

- **Dashboard**: Paid, unpaid, partially paid, and overdue totals in INR (`₹`), plus searchable and filterable recent invoices.
- **Customers**: Searchable customer directory with Create, View, Edit, and Delete, including optional GSTIN.
- **Invoices**: Draft creation/editing/deletion, deliberate editing of issued invoices with change-history logging and payment-floor protection, reversible archiving (`Archive` / `Restore`), permanent deletion with confirmation, configurable invoice numbering with automatic reuse on cancel/permanent delete, configurable GST (`CGST + SGST`, `IGST`, or `No GST`), HSN/SAC codes, E-Way Bill & vehicle numbers, optional Place of Supply, and `Bill To` / `Ship To` sections.
- **Payments & Statuses**: Full and partial payment recording (`sent`, `partially_paid`, `paid`, `overdue`, `cancelled`, `draft`), remaining balance calculation, and invoice activity history.
- **A4 Portrait Print / PDF**: Print-ready A4 portrait `TAX INVOICE` layout with GST breakdown, total in words, bank details, optional notes, optional static payment QR, and signature area.

## Authentication & Supabase Data Storage

- Supabase Auth and Row Level Security (RLS) are enabled (`AUTH_ENABLED = true` in `src/config/auth.ts`).
- Supabase is the source of truth for all company data: company profile & settings, customers, invoices, line items, payments, invoice statuses, and invoice edit history.
- All company data is protected by Postgres RLS policies (`owner_id = auth.uid()` on `companies` and `public.owns_company(company_id)` on all child tables and Storage) and loaded strictly for the signed-in account's own company across devices and sessions.
- Disable public self-sign-ups in Supabase **Authentication → Sign In / Providers → Email** so only users deliberately added by the company can sign in.
- Never place `service_role` keys or server secrets in `VITE_*` variables or browser code.

## Supabase Setup Checklist

Run `supabase/apply_all_migrations.sql` in the Supabase **SQL Editor** (combines schema, RLS, RPCs, indexes, and security polish in one file).

When enabling authentication (`AUTH_ENABLED = true`):
- Disable public self-sign-ups in **Authentication → Sign In / Providers → Email** so only users deliberately added by the company can log in.
- Create/invite users in **Authentication → Users** and sign in to complete **Company Setup** if no company profile exists yet.
- Copy your **Project URL** (`VITE_SUPABASE_URL`) and **Publishable key** (`VITE_SUPABASE_PUBLISHABLE_KEY`) from **Project Settings → API**. Never put `service_role` keys in frontend code.

## Running Locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

*(In Windows PowerShell where `npm.ps1` is blocked by execution policy, use `npm.cmd install` and `npm.cmd run dev`.)*

To type-check and build for production:

```bash
npm run build
```

## Deploying to Cloudflare Pages

1. Push the repository to GitHub or GitLab (ensure `.env` and `.env.local` are never committed).
2. In Cloudflare **Workers & Pages → Create → Pages → Connect to Git**:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Under **Settings → Environment variables** (Production & Preview), set:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
4. In Supabase **Authentication → URL Configuration**, add your Cloudflare Pages URL to **Site URL** and **Redirect URLs** before enabling `AUTH_ENABLED = true`.
