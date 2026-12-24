import { getSupabaseClient } from '../lib/supabase';
import type {
  CompanyProfile,
  Customer,
  Invoice,
  InvoiceActivity,
  InvoiceFormInput,
  InvoiceLineItem,
  InvoicePayment,
  InvoiceStatus,
  PaymentFormInput,
} from '../types/domain';
import { formatCurrency } from '../utils/currency';
import { formatInvoiceDate } from '../utils/dateFormat';
import {
  calculateInvoiceTotals,
  getEffectiveInvoiceStatus,
  getNextInvoiceNumber,
  getRemainingBalance,
  parseInvoiceNumberParts,
} from '../utils/invoiceTotals';

const DEV_STORAGE_KEY = 'ledgerly_dev_invoices_v1';
const DEV_SEQ_KEY_PREFIX = 'ledgerly_dev_invoice_seq_';

interface DevSeqState {
  lastIssuedSeq: number;
  lastIssuedNumber: string;
}

function readDevSeqState(companyId: string): DevSeqState {
  try {
    const raw = localStorage.getItem(`${DEV_SEQ_KEY_PREFIX}${companyId}`);
    if (!raw) return { lastIssuedSeq: 0, lastIssuedNumber: '' };
    const parsed = JSON.parse(raw) as Partial<DevSeqState>;
    return {
      lastIssuedSeq: Number(parsed.lastIssuedSeq) || 0,
      lastIssuedNumber: typeof parsed.lastIssuedNumber === 'string' ? parsed.lastIssuedNumber : '',
    };
  } catch {
    return { lastIssuedSeq: 0, lastIssuedNumber: '' };
  }
}

function advanceDevSeqState(company: CompanyProfile, issuedNumber: string): void {
  const prev = readDevSeqState(company.id);
  const parsed = parseInvoiceNumberParts(issuedNumber);
  const nextSeq = Math.max(prev.lastIssuedSeq, parsed?.seq ?? prev.lastIssuedSeq + 1);
  localStorage.setItem(
    `${DEV_SEQ_KEY_PREFIX}${company.id}`,
    JSON.stringify({
      lastIssuedSeq: nextSeq,
      lastIssuedNumber: issuedNumber,
    }),
  );
}

function resolveDevIssuedNumber(
  company: CompanyProfile,
  existing: Invoice[],
  requestedNumber: string,
  excludeInvoiceId?: string,
): string {
  const trimmed = requestedNumber.trim();
  const others = existing.filter((inv) => inv.id !== excludeInvoiceId);
  const hasConflict =
    !trimmed ||
    others.some(
      (inv) =>
        (inv.status !== 'cancelled' || Boolean(inv.was_issued)) &&
        inv.invoice_number.trim().toUpperCase() === trimmed.toUpperCase(),
    );

  if (!hasConflict) {
    return trimmed;
  }

  return getNextInvoiceNumber(
    others,
    company.invoice_prefix ?? 'INV-',
    company.invoice_padding ?? 3,
  );
}

function readDevInvoices(): Invoice[] {
  try {
    const raw = localStorage.getItem(DEV_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as Invoice[]).map((inv) => ({
          ...inv,
          amount_paid: Number(inv.amount_paid) || 0,
          payments: inv.payments ?? [],
          activities: inv.activities ?? [],
        }))
      : [];
  } catch {
    return [];
  }
}

function writeDevInvoices(invoices: Invoice[]): void {
  localStorage.setItem(DEV_STORAGE_KEY, JSON.stringify(invoices));
}

function buildSellerContact(company: CompanyProfile): string {
  return [company.contact_email, company.contact_phone].filter(Boolean).join(' · ');
}

function assertNoDuplicateActiveNumber(
  invoices: Invoice[],
  invoiceNumber: string,
  excludeInvoiceId?: string,
): void {
  const normalized = invoiceNumber.trim().toUpperCase();
  const conflict = invoices.find(
    (inv) =>
      inv.id !== excludeInvoiceId &&
      (inv.status !== 'cancelled' || Boolean(inv.was_issued)) &&
      inv.invoice_number.trim().toUpperCase() === normalized,
  );
  if (conflict) {
    throw new Error(
      `Invoice number "${invoiceNumber.trim()}" is already in use by an active invoice.`,
    );
  }
}

function formatInvoiceWriteError(
  error: { code?: string; message: string },
  invoiceNumber: string,
): Error {
  if (
    error.code === '23505' ||
    error.message.includes('idx_invoices_active_number_unique') ||
    error.message.toLowerCase().includes('duplicate key')
  ) {
    return new Error(
      `Invoice number "${invoiceNumber.trim()}" is already in use by an active invoice. Please choose a different number.`,
    );
  }
  return new Error(error.message);
}

function makeActivity(
  invoiceId: string,
  companyId: string,
  action: string,
  description: string,
  changes?: Record<string, unknown>,
): InvoiceActivity {
  return {
    id: crypto.randomUUID(),
    invoice_id: invoiceId,
    company_id: companyId,
    action,
    description,
    changes: changes ?? {},
    created_at: new Date().toISOString(),
  };
}

function buildInvoiceRecordPayload(
  company: CompanyProfile,
  customer: Customer | null,
  input: InvoiceFormInput,
  status: InvoiceStatus,
) {
  const totals = calculateInvoiceTotals(input.items, input.gstMode);

  return {
    totals,
    row: {
      company_id: company.id,
      customer_id: customer?.id ?? null,
      invoice_number: input.invoiceNumber.trim(),
      status,
      invoice_date: input.invoiceDate,
      payment_terms: input.paymentTerms.trim(),
      due_date: input.dueDate,
      eway_bill_number: input.ewayBillNumber.trim(),
      vehicle_number: input.vehicleNumber.trim().toUpperCase(),
      po_number: (input.poNumber ?? '').trim(),
      po_date: (input.poDate ?? '').trim(),
      dispatched_through: (input.dispatchedThrough ?? '').trim(),
      destination: (input.destination ?? '').trim(),
      place_of_supply: input.placeOfSupply.trim(),
      currency_code: (input.currencyCode || company.default_currency || 'INR')
        .trim()
        .toUpperCase(),
      gst_mode: input.gstMode,
      seller_name: company.name,
      seller_address: company.address,
      seller_gstin: (company.gstin ?? '').trim().toUpperCase(),
      seller_msme_number: (company.msme_number ?? '').trim().toUpperCase(),
      seller_business_subtitle: (company.business_subtitle ?? '').trim(),
      seller_qr_code_url: (company.qr_code_url ?? '').trim(),
      seller_contact: buildSellerContact(company),
      seller_payment_instructions: company.payment_instructions,
      buyer_name: customer?.name ?? '',
      buyer_billing_address: customer?.billing_address ?? '',
      buyer_contact_person: customer?.contact_person ?? '',
      buyer_phone: customer?.phone ?? '',
      buyer_email: customer?.email ?? '',
      buyer_gstin: customer?.gstin ?? '',
      ship_to_name: (input.shipToName ?? '').trim() || (customer?.name ?? ''),
      ship_to_address: (input.shipToAddress ?? '').trim() || (customer?.billing_address ?? ''),
      notes: input.notes.trim(),
      subtotal: totals.subtotal,
      discount_total: totals.discountTotal,
      taxable_total: totals.taxableTotal,
      cgst_total: totals.cgstTotal,
      sgst_total: totals.sgstTotal,
      igst_total: totals.igstTotal,
      gst_total: totals.gstTotal,
      grand_total: totals.grandTotal,
      amount_paid: 0,
      issued_at: status === 'sent' ? new Date().toISOString() : null,
    },
  };
}

async function appendSupabaseActivity(
  invoiceId: string,
  companyId: string,
  action: string,
  description: string,
  changes?: Record<string, unknown>,
): Promise<InvoiceActivity | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('invoice_activities')
    .insert({
      invoice_id: invoiceId,
      company_id: companyId,
      action,
      description,
      changes: changes ?? {},
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as InvoiceActivity;
}

export async function recordDraftActivity(
  companyId: string,
  invoiceId: string,
  changedFields: string[],
  isDevBypass: boolean,
): Promise<InvoiceActivity | null> {
  if (changedFields.length === 0) return null;
  const changes = { fields: changedFields };

  if (isDevBypass) {
    const existing = readDevInvoices();
    const activity = makeActivity(invoiceId, companyId, 'updated_draft', 'Draft updated', changes);
    const next = existing.map((inv) =>
      inv.id === invoiceId
        ? { ...inv, activities: [activity, ...(inv.activities ?? [])] }
        : inv,
    );
    writeDevInvoices(next);
    return activity;
  }

  return appendSupabaseActivity(invoiceId, companyId, 'updated_draft', 'Draft updated', changes);
}

export async function listInvoices(
  companyId: string,
  isDevBypass: boolean,
): Promise<Invoice[]> {
  if (isDevBypass) {
    return readDevInvoices()
      .map((inv) => ({
        ...inv,
        status: getEffectiveInvoiceStatus(
          inv.status,
          inv.grand_total,
          inv.amount_paid,
          inv.due_date,
        ),
      }))
      .sort(
        (a, b) =>
          b.invoice_date.localeCompare(a.invoice_date) ||
          b.created_at.localeCompare(a.created_at),
      );
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data: invoiceRows, error: invError } = await supabase
    .from('invoices')
    .select('*')
    .eq('company_id', companyId)
    .order('invoice_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (invError) throw new Error(invError.message);
  if (!invoiceRows || invoiceRows.length === 0) return [];

  const [itemsRes, paymentsRes, activitiesRes] = await Promise.all([
    supabase
      .from('invoice_items')
      .select('*')
      .eq('company_id', companyId)
      .order('sort_order', { ascending: true }),
    supabase
      .from('invoice_payments')
      .select('*')
      .eq('company_id', companyId)
      .order('payment_date', { ascending: false }),
    supabase
      .from('invoice_activities')
      .select('*')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false }),
  ]);

  if (itemsRes.error) throw new Error(itemsRes.error.message);
  if (paymentsRes.error) throw new Error(paymentsRes.error.message);
  if (activitiesRes.error) throw new Error(activitiesRes.error.message);

  const itemsByInvoice = new Map<string, InvoiceLineItem[]>();
  for (const item of (itemsRes.data ?? []) as Array<InvoiceLineItem & { invoice_id: string }>) {
    const existing = itemsByInvoice.get(item.invoice_id) ?? [];
    existing.push(item);
    itemsByInvoice.set(item.invoice_id, existing);
  }

  const paymentsByInvoice = new Map<string, InvoicePayment[]>();
  for (const payment of (paymentsRes.data ?? []) as InvoicePayment[]) {
    const existing = paymentsByInvoice.get(payment.invoice_id) ?? [];
    existing.push(payment);
    paymentsByInvoice.set(payment.invoice_id, existing);
  }

  const activitiesByInvoice = new Map<string, InvoiceActivity[]>();
  for (const activity of (activitiesRes.data ?? []) as InvoiceActivity[]) {
    const existing = activitiesByInvoice.get(activity.invoice_id) ?? [];
    existing.push(activity);
    activitiesByInvoice.set(activity.invoice_id, existing);
  }

  return (invoiceRows as Invoice[]).map((inv) => {
    const amountPaid = Number(inv.amount_paid) || 0;
    return {
      ...inv,
      amount_paid: amountPaid,
      status: getEffectiveInvoiceStatus(
        inv.status,
        Number(inv.grand_total) || 0,
        amountPaid,
        inv.due_date,
      ),
      items: itemsByInvoice.get(inv.id) ?? [],
      payments: paymentsByInvoice.get(inv.id) ?? [],
      activities: activitiesByInvoice.get(inv.id) ?? [],
    };
  });
}

export async function fetchNextInvoiceNumber(
  company: CompanyProfile,
  invoices: Invoice[],
  isDevBypass: boolean,
): Promise<string> {
  if (isDevBypass) {
    return getNextInvoiceNumber(
      invoices,
      company.invoice_prefix ?? 'INV-',
      company.invoice_padding ?? 3,
    );
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return getNextInvoiceNumber(
      invoices,
      company.invoice_prefix ?? 'INV-',
      company.invoice_padding ?? 3,
    );
  }

  const { data, error } = await supabase.rpc('get_next_invoice_number', {
    p_company_id: company.id,
  });

  if (error || typeof data !== 'string' || !data.trim()) {
    return getNextInvoiceNumber(
      invoices,
      company.invoice_prefix ?? 'INV-',
      company.invoice_padding ?? 3,
    );
  }

  return data.trim();
}

export async function createInvoice(
  company: CompanyProfile,
  customer: Customer | null,
  input: InvoiceFormInput,
  status: 'draft' | 'sent',
  isDevBypass: boolean,
): Promise<Invoice> {
  const { totals, row } = buildInvoiceRecordPayload(company, customer, input, status);

  if (isDevBypass) {
    const existing = readDevInvoices();
    const finalNumber =
      status === 'sent'
        ? resolveDevIssuedNumber(company, existing, row.invoice_number)
        : row.invoice_number;
    assertNoDuplicateActiveNumber(existing, finalNumber);

    const activityText =
      status === 'sent'
        ? `Issued invoice ${finalNumber} for ${formatCurrency(row.grand_total, row.currency_code)}.`
        : `Created draft invoice ${finalNumber}.`;
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const created: Invoice = {
      id,
      ...row,
      invoice_number: finalNumber,
      was_issued: status === 'sent',
      archived_at: null,
      created_at: now,
      updated_at: now,
      items: totals.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
      payments: [],
      activities: [makeActivity(id, company.id, status === 'sent' ? 'issued' : 'created_draft', activityText)],
    };
    writeDevInvoices([created, ...existing]);
    if (status === 'sent') {
      advanceDevSeqState(company, finalNumber);
    }
    return created;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data: inserted, error: insertError } = await supabase
    .from('invoices')
    .insert(row)
    .select('*')
    .single();

  if (insertError) throw formatInvoiceWriteError(insertError, row.invoice_number);

  const insertedInvoice = inserted as Invoice;
  const invoiceId = insertedInvoice.id;
  const activityText =
    status === 'sent'
      ? `Issued invoice ${insertedInvoice.invoice_number} for ${formatCurrency(row.grand_total, row.currency_code)}.`
      : `Created draft invoice ${insertedInvoice.invoice_number}.`;
  if (totals.items.length > 0) {
    const itemPayloads = totals.items.map((item) => ({
      invoice_id: invoiceId,
      company_id: company.id,
      sort_order: item.sort_order,
      description: item.description,
      hsn_sac: item.hsn_sac ?? '',
      quantity: item.quantity,
      unit: item.unit ?? '',
      unit_price: item.unit_price,
      discount_amount: item.discount_amount,
      gst_rate: item.gst_rate,
      taxable_amount: item.taxable_amount,
      gst_amount: item.gst_amount,
      line_total: item.line_total,
    }));

    const { error: itemsError } = await supabase
      .from('invoice_items')
      .insert(itemPayloads);

    if (itemsError) throw new Error(itemsError.message);
  }

  const activity = await appendSupabaseActivity(
    invoiceId,
    company.id,
    status === 'sent' ? 'issued' : 'created_draft',
    activityText,
  );

  return {
    ...(inserted as Invoice),
    items: totals.items,
    payments: [],
    activities: activity ? [activity] : [],
  };
}

export class DraftNotFoundError extends Error {
  constructor(message = 'Draft invoice no longer exists.') {
    super(message);
    this.name = 'DraftNotFoundError';
  }
}

export async function updateDraftInvoice(
  company: CompanyProfile,
  invoiceId: string,
  customer: Customer | null,
  input: InvoiceFormInput,
  status: 'draft' | 'sent',
  isDevBypass: boolean,
  options?: {
    skipActivity?: boolean;
    changedFields?: string[];
    existingActivities?: InvoiceActivity[];
  },
): Promise<Invoice> {
  const { totals, row } = buildInvoiceRecordPayload(company, customer, input, status);
  const shouldLogActivity = status === 'sent' || !options?.skipActivity;
  const activityChanges =
    status === 'draft' && options?.changedFields?.length
      ? { fields: options.changedFields }
      : undefined;

  if (isDevBypass) {
    const existing = readDevInvoices();
    const finalNumber =
      status === 'sent'
        ? resolveDevIssuedNumber(company, existing, row.invoice_number, invoiceId)
        : row.invoice_number;
    assertNoDuplicateActiveNumber(existing, finalNumber, invoiceId);
    const activityText =
      status === 'sent'
        ? `Issued invoice ${finalNumber} for ${formatCurrency(row.grand_total, row.currency_code)}.`
        : 'Draft updated';
    const now = new Date().toISOString();
    let updatedInvoice: Invoice | null = null;
    const next = existing.map((inv) => {
      if (inv.id !== invoiceId) return inv;
      if (inv.status !== 'draft') {
        throw new Error('Only draft invoices can be edited.');
      }
      const nextActivity = shouldLogActivity
        ? makeActivity(
            inv.id,
            company.id,
            status === 'sent' ? 'issued' : 'updated_draft',
            activityText,
            activityChanges,
          )
        : null;
      updatedInvoice = {
        ...inv,
        ...row,
        invoice_number: finalNumber,
        was_issued: status === 'sent' ? true : Boolean(inv.was_issued),
        updated_at: now,
        items: totals.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
        activities: nextActivity ? [nextActivity, ...(inv.activities ?? [])] : inv.activities ?? [],
      };
      return updatedInvoice;
    });
    if (!updatedInvoice) throw new DraftNotFoundError();
    writeDevInvoices(next);
    if (status === 'sent') {
      advanceDevSeqState(company, finalNumber);
    }
    return updatedInvoice;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  // Verify the parent draft still exists and belongs to this company before touching items
  const { data: existingDraft, error: existingDraftError } = await supabase
    .from('invoices')
    .select('id, status')
    .eq('id', invoiceId)
    .eq('company_id', company.id)
    .maybeSingle();

  if (existingDraftError) throw new Error(existingDraftError.message);
  if (!existingDraft) {
    throw new DraftNotFoundError();
  }
  if (existingDraft.status !== 'draft') {
    throw new Error('Only draft invoices can be edited.');
  }

  // Replace line items while invoice is still in 'draft' status (required by RLS)
  const { error: deleteItemsError } = await supabase
    .from('invoice_items')
    .delete()
    .eq('invoice_id', invoiceId)
    .eq('company_id', company.id);

  if (deleteItemsError) throw new Error(deleteItemsError.message);

  if (totals.items.length > 0) {
    const itemPayloads = totals.items.map((item) => ({
      invoice_id: invoiceId,
      company_id: company.id,
      sort_order: item.sort_order,
      description: item.description,
      hsn_sac: item.hsn_sac ?? '',
      quantity: item.quantity,
      unit: item.unit ?? '',
      unit_price: item.unit_price,
      discount_amount: item.discount_amount,
      gst_rate: item.gst_rate,
      taxable_amount: item.taxable_amount,
      gst_amount: item.gst_amount,
      line_total: item.line_total,
    }));

    const { error: insertItemsError } = await supabase
      .from('invoice_items')
      .insert(itemPayloads);

    if (insertItemsError) throw new Error(insertItemsError.message);
  }

  const { data: updated, error: updateError } = await supabase
    .from('invoices')
    .update(row)
    .eq('id', invoiceId)
    .eq('company_id', company.id)
    .eq('status', 'draft')
    .select('*')
    .single();

  if (updateError) throw formatInvoiceWriteError(updateError, row.invoice_number);

  const updatedInvoice = updated as Invoice;
  const activityText =
    status === 'sent'
      ? `Issued invoice ${updatedInvoice.invoice_number} for ${formatCurrency(row.grand_total, row.currency_code)}.`
      : 'Draft updated';

  const activity = shouldLogActivity
    ? await appendSupabaseActivity(
        invoiceId,
        company.id,
        status === 'sent' ? 'issued' : 'updated_draft',
        activityText,
        activityChanges,
      )
    : null;

  return {
    ...updatedInvoice,
    items: totals.items,
    payments: [],
    activities: activity
      ? [activity, ...(options?.existingActivities ?? [])]
      : options?.existingActivities ?? [],
  };
}

export async function recordInvoicePayment(
  companyId: string,
  invoice: Invoice,
  input: PaymentFormInput,
  isDevBypass: boolean,
): Promise<Invoice> {
  if (invoice.status === 'draft' || invoice.status === 'paid' || invoice.status === 'cancelled') {
    throw new Error(`Payments cannot be recorded on a ${invoice.status} invoice.`);
  }

  const amount = Math.round((Number(input.amount) + Number.EPSILON) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const remaining = getRemainingBalance(invoice.grand_total, invoice.amount_paid);
  if (amount > remaining) {
    throw new Error(
      `Payment amount (${formatCurrency(amount, invoice.currency_code)}) cannot exceed the remaining balance (${formatCurrency(remaining, invoice.currency_code)}).`,
    );
  }

  const nextAmountPaid =
    Math.round((invoice.amount_paid + amount + Number.EPSILON) * 100) / 100;
  const nextRemaining = getRemainingBalance(invoice.grand_total, nextAmountPaid);
  const nextStatus: InvoiceStatus =
    nextRemaining <= 0 ? 'paid' : getEffectiveInvoiceStatus('partially_paid', invoice.grand_total, nextAmountPaid, invoice.due_date);

  const activityText = `Recorded ${formatCurrency(amount, invoice.currency_code)} payment via ${input.paymentMethod.trim()}${input.reference.trim() ? ` (Ref: ${input.reference.trim()})` : ''}.`;

  if (isDevBypass) {
    const existing = readDevInvoices();
    const now = new Date().toISOString();
    const paymentRow: InvoicePayment = {
      id: crypto.randomUUID(),
      invoice_id: invoice.id,
      company_id: companyId,
      amount,
      payment_date: input.paymentDate,
      payment_method: input.paymentMethod.trim(),
      reference: input.reference.trim(),
      notes: input.notes.trim(),
      created_at: now,
    };
    const activityRow = makeActivity(invoice.id, companyId, 'payment_recorded', activityText);

    let updatedInvoice: Invoice | null = null;
    const next = existing.map((inv) => {
      if (inv.id !== invoice.id) return inv;
      updatedInvoice = {
        ...inv,
        amount_paid: nextAmountPaid,
        status: nextStatus,
        updated_at: now,
        payments: [paymentRow, ...(inv.payments ?? [])],
        activities: [activityRow, ...(inv.activities ?? [])],
      };
      return updatedInvoice;
    });
    if (!updatedInvoice) throw new Error('Invoice not found.');
    writeDevInvoices(next);
    return updatedInvoice;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data: paymentData, error: paymentError } = await supabase
    .from('invoice_payments')
    .insert({
      invoice_id: invoice.id,
      company_id: companyId,
      amount,
      payment_date: input.paymentDate,
      payment_method: input.paymentMethod.trim(),
      reference: input.reference.trim(),
      notes: input.notes.trim(),
    })
    .select('*')
    .single();

  if (paymentError) throw new Error(paymentError.message);

  const dbStatus: InvoiceStatus = nextRemaining <= 0 ? 'paid' : 'partially_paid';
  const { data: updatedInv, error: invError } = await supabase
    .from('invoices')
    .update({
      amount_paid: nextAmountPaid,
      status: dbStatus,
    })
    .eq('id', invoice.id)
    .eq('company_id', companyId)
    .select('*')
    .single();

  if (invError) throw new Error(invError.message);

  const activityRow = await appendSupabaseActivity(
    invoice.id,
    companyId,
    'payment_recorded',
    activityText,
  );

  return {
    ...(updatedInv as Invoice),
    status: nextStatus,
    items: invoice.items,
    payments: [paymentData as InvoicePayment, ...(invoice.payments ?? [])],
    activities: activityRow
      ? [activityRow, ...(invoice.activities ?? [])]
      : invoice.activities ?? [],
  };
}

export async function cancelInvoice(
  companyId: string,
  invoice: Invoice,
  isDevBypass: boolean,
): Promise<Invoice> {
  if (invoice.status === 'paid' || invoice.status === 'cancelled' || invoice.status === 'draft') {
    throw new Error(`Cannot cancel a ${invoice.status} invoice.`);
  }

  const activityText = `Cancelled invoice ${invoice.invoice_number}.`;

  if (isDevBypass) {
    const existing = readDevInvoices();
    const now = new Date().toISOString();
    const activityRow = makeActivity(invoice.id, companyId, 'cancelled', activityText);
    let updatedInvoice: Invoice | null = null;
    const next = existing.map((inv) => {
      if (inv.id !== invoice.id) return inv;
      updatedInvoice = {
        ...inv,
        status: 'cancelled',
        updated_at: now,
        activities: [activityRow, ...(inv.activities ?? [])],
      };
      return updatedInvoice;
    });
    if (!updatedInvoice) throw new Error('Invoice not found.');
    writeDevInvoices(next);
    return updatedInvoice;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data: updatedInv, error } = await supabase
    .from('invoices')
    .update({ status: 'cancelled' })
    .eq('id', invoice.id)
    .eq('company_id', companyId)
    .neq('status', 'paid')
    .select('*')
    .single();

  if (error) throw new Error(error.message);

  const activityRow = await appendSupabaseActivity(
    invoice.id,
    companyId,
    'cancelled',
    activityText,
  );

  return {
    ...(updatedInv as Invoice),
    items: invoice.items,
    payments: invoice.payments ?? [],
    activities: activityRow
      ? [activityRow, ...(invoice.activities ?? [])]
      : invoice.activities ?? [],
  };
}

export async function archiveInvoice(
  companyId: string,
  invoice: Invoice,
  isDevBypass: boolean,
): Promise<Invoice> {
  if (invoice.status === 'draft' || invoice.status === 'cancelled') {
    throw new Error('Draft and cancelled invoices should be permanently deleted instead of archived.');
  }

  const now = new Date().toISOString();
  const activityText = `Archived invoice ${invoice.invoice_number} (payments and history preserved).`;

  if (isDevBypass) {
    const existing = readDevInvoices();
    const activityRow = makeActivity(invoice.id, companyId, 'archived', activityText);
    let archivedInv: Invoice | null = null;
    const next = existing.map((inv) => {
      if (inv.id !== invoice.id) return inv;
      archivedInv = {
        ...inv,
        archived_at: now,
        updated_at: now,
        activities: [activityRow, ...(inv.activities ?? [])],
      };
      return archivedInv;
    });
    if (!archivedInv) throw new Error('Invoice not found.');
    writeDevInvoices(next);
    return archivedInv;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data: updatedInv, error } = await supabase
    .from('invoices')
    .update({ archived_at: now })
    .eq('id', invoice.id)
    .eq('company_id', companyId)
    .not('status', 'in', '(draft,cancelled)')
    .select('*')
    .single();

  if (error) throw new Error(error.message);

  const activityRow = await appendSupabaseActivity(
    invoice.id,
    companyId,
    'archived',
    activityText,
  );

  return {
    ...(updatedInv as Invoice),
    items: invoice.items,
    payments: invoice.payments ?? [],
    activities: activityRow
      ? [activityRow, ...(invoice.activities ?? [])]
      : invoice.activities ?? [],
  };
}

export async function permanentlyDeleteInvoice(
  companyId: string,
  invoiceId: string,
  isDevBypass: boolean,
): Promise<void> {
  if (isDevBypass) {
    const existing = readDevInvoices();
    writeDevInvoices(existing.filter((inv) => inv.id !== invoiceId));
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { error } = await supabase
    .from('invoices')
    .delete()
    .eq('id', invoiceId)
    .eq('company_id', companyId);

  if (error) throw new Error(error.message);
}

export async function restoreArchivedInvoice(
  companyId: string,
  invoice: Invoice,
  isDevBypass: boolean,
): Promise<Invoice> {
  const activityText = `Restored invoice ${invoice.invoice_number} from archive.`;

  if (isDevBypass) {
    const existing = readDevInvoices();
    const now = new Date().toISOString();
    const activityRow = makeActivity(invoice.id, companyId, 'restored', activityText);
    let restoredInv: Invoice | null = null;
    const next = existing.map((inv) => {
      if (inv.id !== invoice.id) return inv;
      restoredInv = {
        ...inv,
        archived_at: null,
        updated_at: now,
        activities: [activityRow, ...(inv.activities ?? [])],
      };
      return restoredInv;
    });
    if (!restoredInv) throw new Error('Invoice not found.');
    writeDevInvoices(next);
    return restoredInv;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { data: updatedInv, error } = await supabase
    .from('invoices')
    .update({ archived_at: null })
    .eq('id', invoice.id)
    .eq('company_id', companyId)
    .select('*')
    .single();

  if (error) throw new Error(error.message);

  const activityRow = await appendSupabaseActivity(
    invoice.id,
    companyId,
    'restored',
    activityText,
  );

  return {
    ...(updatedInv as Invoice),
    items: invoice.items,
    payments: invoice.payments ?? [],
    activities: activityRow
      ? [activityRow, ...(invoice.activities ?? [])]
      : invoice.activities ?? [],
  };
}

function buildIssuedEditSummary(
  prev: Invoice,
  nextBuyerName: string,
  nextInvoiceNumber: string,
  nextInvoiceDate: string,
  nextDueDate: string,
  nextGstMode: string,
  nextGrandTotal: number,
  nextItemCount: number,
): string {
  const changes: string[] = [];

  if (prev.invoice_number !== nextInvoiceNumber.trim()) {
    changes.push(`Invoice # (${prev.invoice_number} → ${nextInvoiceNumber.trim()})`);
  }
  if (prev.buyer_name !== nextBuyerName) {
    changes.push(`Customer (${prev.buyer_name || 'None'} → ${nextBuyerName || 'None'})`);
  }
  if (prev.invoice_date !== nextInvoiceDate) {
    changes.push(
      `Invoice date (${formatInvoiceDate(prev.invoice_date)} → ${formatInvoiceDate(nextInvoiceDate)})`,
    );
  }
  if (prev.due_date !== nextDueDate) {
    changes.push(
      `Due date (${formatInvoiceDate(prev.due_date)} → ${formatInvoiceDate(nextDueDate)})`,
    );
  }
  if (prev.gst_mode !== nextGstMode) {
    changes.push(`GST mode (${prev.gst_mode} → ${nextGstMode})`);
  }
  if (prev.items.length !== nextItemCount) {
    changes.push(`Line items (${prev.items.length} → ${nextItemCount})`);
  } else if (prev.grand_total === nextGrandTotal && changes.length === 0) {
    changes.push('Details / line items updated');
  }
  if (prev.grand_total !== nextGrandTotal) {
    changes.push(
      `Total (${formatCurrency(prev.grand_total, prev.currency_code)} → ${formatCurrency(nextGrandTotal, prev.currency_code)})`,
    );
  }

  return `Edited issued invoice: ${changes.join('; ')}.`;
}

export async function updateIssuedInvoice(
  company: CompanyProfile,
  existingInvoice: Invoice,
  customer: Customer | null,
  input: InvoiceFormInput,
  isDevBypass: boolean,
): Promise<Invoice> {
  if (existingInvoice.status === 'cancelled') {
    throw new Error('Cancelled invoices cannot be edited.');
  }
  if (existingInvoice.status === 'draft') {
    throw new Error('Use draft editing for draft invoices.');
  }

  const { totals, row } = buildInvoiceRecordPayload(company, customer, input, 'sent');
  const existingPaid = Number(existingInvoice.amount_paid) || 0;

  if (totals.grandTotal < existingPaid) {
    throw new Error(
      `Updated invoice total (${formatCurrency(totals.grandTotal, row.currency_code)}) cannot be lower than payments already recorded (${formatCurrency(existingPaid, row.currency_code)}).`,
    );
  }

  const nextStatus = getEffectiveInvoiceStatus(
    'sent',
    totals.grandTotal,
    existingPaid,
    input.dueDate,
  );
  const dbStatus: InvoiceStatus =
    getRemainingBalance(totals.grandTotal, existingPaid) <= 0
      ? 'paid'
      : existingPaid > 0
        ? 'partially_paid'
        : 'sent';

  const updatedRow = {
    ...row,
    status: dbStatus,
    amount_paid: existingPaid,
    issued_at: existingInvoice.issued_at ?? new Date().toISOString(),
  };

  const summary = buildIssuedEditSummary(
    existingInvoice,
    updatedRow.buyer_name,
    updatedRow.invoice_number,
    updatedRow.invoice_date,
    updatedRow.due_date,
    updatedRow.gst_mode,
    totals.grandTotal,
    totals.items.length,
  );

  if (isDevBypass) {
    const existing = readDevInvoices();
    assertNoDuplicateActiveNumber(existing, updatedRow.invoice_number, existingInvoice.id);
    const now = new Date().toISOString();
    const activityRow = makeActivity(existingInvoice.id, company.id, 'edited_issued', summary);

    let updatedInvoice: Invoice | null = null;
    const next = existing.map((inv) => {
      if (inv.id !== existingInvoice.id) return inv;
      updatedInvoice = {
        ...inv,
        ...updatedRow,
        status: nextStatus,
        updated_at: now,
        items: totals.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
        payments: inv.payments ?? [],
        activities: [activityRow, ...(inv.activities ?? [])],
      };
      return updatedInvoice;
    });

    if (!updatedInvoice) throw new Error('Issued invoice not found.');
    writeDevInvoices(next);
    return updatedInvoice;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  // Verify the parent invoice still exists and is editable before replacing line items
  const { data: existingRow, error: existingRowError } = await supabase
    .from('invoices')
    .select('id, status')
    .eq('id', existingInvoice.id)
    .eq('company_id', company.id)
    .maybeSingle();

  if (existingRowError) throw new Error(existingRowError.message);
  if (!existingRow) {
    throw new Error('Issued invoice no longer exists.');
  }
  if (existingRow.status === 'cancelled') {
    throw new Error('Cancelled invoices cannot be edited.');
  }
  if (existingRow.status === 'draft') {
    throw new Error('Use draft editing for draft invoices.');
  }

  const { error: deleteItemsError } = await supabase
    .from('invoice_items')
    .delete()
    .eq('invoice_id', existingInvoice.id)
    .eq('company_id', company.id);

  if (deleteItemsError) throw new Error(deleteItemsError.message);

  if (totals.items.length > 0) {
    const itemPayloads = totals.items.map((item) => ({
      invoice_id: existingInvoice.id,
      company_id: company.id,
      sort_order: item.sort_order,
      description: item.description,
      hsn_sac: item.hsn_sac ?? '',
      quantity: item.quantity,
      unit: item.unit ?? '',
      unit_price: item.unit_price,
      discount_amount: item.discount_amount,
      gst_rate: item.gst_rate,
      taxable_amount: item.taxable_amount,
      gst_amount: item.gst_amount,
      line_total: item.line_total,
    }));

    const { error: insertItemsError } = await supabase
      .from('invoice_items')
      .insert(itemPayloads);

    if (insertItemsError) throw new Error(insertItemsError.message);
  }

  const { data: updated, error: updateError } = await supabase
    .from('invoices')
    .update(updatedRow)
    .eq('id', existingInvoice.id)
    .eq('company_id', company.id)
    .select('*')
    .single();

  if (updateError) throw formatInvoiceWriteError(updateError, updatedRow.invoice_number);

  const activityRow = await appendSupabaseActivity(
    existingInvoice.id,
    company.id,
    'edited_issued',
    summary,
  );

  return {
    ...(updated as Invoice),
    status: nextStatus,
    items: totals.items,
    payments: existingInvoice.payments ?? [],
    activities: activityRow
      ? [activityRow, ...(existingInvoice.activities ?? [])]
      : existingInvoice.activities ?? [],
  };
}

export async function permanentlyDeleteAllArchivedInvoices(
  companyId: string,
  isDevBypass: boolean,
): Promise<void> {
  if (isDevBypass) {
    const existing = readDevInvoices();
    writeDevInvoices(existing.filter((inv) => !inv.archived_at));
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const { error } = await supabase
    .from('invoices')
    .delete()
    .eq('company_id', companyId)
    .not('archived_at', 'is', null);

  if (error) throw new Error(error.message);
}
