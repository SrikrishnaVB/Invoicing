import type { GstMode, InvoiceFormInput, InvoiceLineItem } from '../types/domain';
import { localTodayIso } from './dateFormat';

export interface CalculatedInvoiceTotals {
  items: InvoiceLineItem[];
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  gstTotal: number;
  grandTotal: number;
}

export function round2(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return 0;
  const sign = num < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(num) * 100 + 1e-9)) / 100;
}

export function calculateInvoiceTotals(
  rawItems: InvoiceFormInput['items'],
  gstMode: GstMode,
): CalculatedInvoiceTotals {
  let subtotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let gstTotal = 0;

  const items: InvoiceLineItem[] = rawItems.map((item, index) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const gross = round2(qty * unitPrice);
    const discount = Math.min(gross, Math.max(0, Number(item.discountAmount) || 0));
    const taxable = round2(gross - discount);
    const rate = gstMode === 'none' ? 0 : Math.max(0, Number(item.gstRate) || 0);
    const gstAmount = round2((taxable * rate) / 100);
    const lineTotal = round2(taxable + gstAmount);

    subtotal = round2(subtotal + gross);
    discountTotal = round2(discountTotal + discount);
    taxableTotal = round2(taxableTotal + taxable);
    gstTotal = round2(gstTotal + gstAmount);

    return {
      sort_order: index,
      description: item.description.trim(),
      hsn_sac: (item.hsnSac ?? '').trim().toUpperCase(),
      quantity: qty,
      unit: (item.unit ?? '').trim(),
      unit_price: unitPrice,
      discount_amount: discount,
      gst_rate: rate,
      taxable_amount: taxable,
      gst_amount: gstAmount,
      line_total: lineTotal,
    };
  });

  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  if (gstMode === 'cgst_sgst') {
    cgstTotal = round2(gstTotal / 2);
    sgstTotal = round2(gstTotal - cgstTotal);
  } else if (gstMode === 'igst') {
    igstTotal = gstTotal;
  }

  const grandTotal = round2(taxableTotal + gstTotal);

  return {
    items,
    subtotal,
    discountTotal,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    gstTotal,
    grandTotal,
  };
}

export function getRemainingBalance(grandTotal: number, amountPaid: number): number {
  return Math.max(0, round2((Number(grandTotal) || 0) - (Number(amountPaid) || 0)));
}

export function getEffectiveInvoiceStatus(
  status: 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled',
  grandTotal: number,
  amountPaid: number,
  dueDate: string,
): 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled' {
  if (status === 'draft' || status === 'cancelled') {
    return status;
  }

  const remaining = getRemainingBalance(grandTotal, amountPaid);
  if (remaining <= 0 && (grandTotal > 0 || status === 'paid')) {
    return 'paid';
  }

  const today = localTodayIso();
  if (dueDate && dueDate < today && remaining > 0) {
    return 'overdue';
  }

  if (amountPaid > 0 && remaining > 0) {
    return 'partially_paid';
  }

  return 'sent';
}

export function parseInvoiceNumberParts(invoiceNumber: string): {
  prefix: string;
  seq: number;
  padWidth: number;
} | null {
  const trimmed = (invoiceNumber || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (!match) return null;
  const seq = Number.parseInt(match[2], 10);
  if (!Number.isFinite(seq)) return null;
  return {
    prefix: match[1],
    seq,
    padWidth: match[2].length,
  };
}

export function formatSequentialInvoiceNumber(
  lastIssuedNumber: string | undefined,
  defaultPrefix: string | undefined,
  defaultPadding: number | undefined,
  nextSeq: number,
): string {
  const parsed = lastIssuedNumber ? parseInvoiceNumberParts(lastIssuedNumber) : null;
  const safePrefix = parsed ? parsed.prefix : defaultPrefix || 'INV-';
  const safePadding = parsed
    ? Math.min(8, Math.max(1, parsed.padWidth))
    : Math.min(8, Math.max(1, Number(defaultPadding) || 3));
  return `${safePrefix}${String(nextSeq).padStart(safePadding, '0')}`;
}

export function getNextInvoiceNumber(
  invoices: Array<{
    invoice_number: string;
    status: string;
    was_issued?: boolean;
    issued_at?: string | null;
    created_at?: string;
  }>,
  prefix = 'INV-',
  padding = 3,
): string {
  const activeInvoices = invoices.filter(
    (inv) => inv.status !== 'cancelled' || Boolean(inv.was_issued),
  );

  let effectivePrefix = prefix || 'INV-';
  let effectivePadding = Math.min(8, Math.max(1, Number(padding) || 3));

  if (
    effectivePrefix === 'INV-' &&
    !activeInvoices.some((inv) => /^INV-\d+$/i.test((inv.invoice_number || '').trim()))
  ) {
    const latest = [...activeInvoices].sort((a, b) => {
      const aTime = Date.parse(a.issued_at || a.created_at || '') || 0;
      const bTime = Date.parse(b.issued_at || b.created_at || '') || 0;
      return bTime - aTime;
    })[0];
    const parsedLatest = latest ? parseInvoiceNumberParts(latest.invoice_number) : null;
    if (parsedLatest) {
      effectivePrefix = parsedLatest.prefix;
      effectivePadding = Math.min(8, Math.max(1, parsedLatest.padWidth));
    }
  }

  const occupied = new Set<number>();
  let minSeq: number | null = null;
  const lowerPrefix = effectivePrefix.toLowerCase();

  for (const inv of activeInvoices) {
    const trimmed = (inv.invoice_number || '').trim();
    if (
      trimmed.length > effectivePrefix.length &&
      trimmed.slice(0, effectivePrefix.length).toLowerCase() === lowerPrefix
    ) {
      const rest = trimmed.slice(effectivePrefix.length);
      if (/^\d+$/.test(rest)) {
        const seq = Number.parseInt(rest, 10);
        if (Number.isFinite(seq) && seq > 0) {
          occupied.add(seq);
          if (minSeq === null || seq < minSeq) minSeq = seq;
        }
      }
    }
  }

  let candidateSeq = minSeq !== null ? Math.max(1, minSeq) : 1;
  while (occupied.has(candidateSeq)) {
    candidateSeq += 1;
  }

  return `${effectivePrefix}${String(candidateSeq).padStart(effectivePadding, '0')}`;
}
