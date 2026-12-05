import type { GstMode, InvoiceFormInput, InvoiceLineItem } from '../types/domain';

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

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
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
  if (status === 'draft' || status === 'cancelled' || status === 'paid') {
    return status;
  }

  const remaining = getRemainingBalance(grandTotal, amountPaid);
  if (remaining <= 0 && grandTotal > 0) {
    return 'paid';
  }

  const today = new Date().toISOString().slice(0, 10);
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
  lastIssuedSeq = 0,
  lastIssuedNumber = '',
): string {
  const issuedInvoices = invoices
    .filter((inv) => inv.was_issued || inv.status !== 'draft')
    .sort((a, b) => {
      const aTime = Date.parse(a.issued_at || a.created_at || '') || 0;
      const bTime = Date.parse(b.issued_at || b.created_at || '') || 0;
      return bTime - aTime;
    });

  const latestIssued = issuedInvoices[0];
  const latestParsed = latestIssued ? parseInvoiceNumberParts(latestIssued.invoice_number) : null;
  const trackedParsed = lastIssuedNumber ? parseInvoiceNumberParts(lastIssuedNumber) : null;

  const effectiveLastNumber =
    lastIssuedNumber && (trackedParsed?.seq ?? 0) >= (latestParsed?.seq ?? 0)
      ? lastIssuedNumber
      : latestIssued?.invoice_number || lastIssuedNumber;

  const baseSeq = Math.max(lastIssuedSeq || 0, latestParsed?.seq ?? 0);
  const used = new Set<string>();
  for (const inv of invoices) {
    if (inv.status !== 'cancelled' || inv.was_issued) {
      used.add((inv.invoice_number || '').trim().toUpperCase());
    }
  }

  let candidateSeq = baseSeq + 1;
  let candidate = formatSequentialInvoiceNumber(
    effectiveLastNumber,
    prefix,
    padding,
    candidateSeq,
  );
  while (used.has(candidate.trim().toUpperCase())) {
    candidateSeq += 1;
    candidate = formatSequentialInvoiceNumber(
      effectiveLastNumber,
      prefix,
      padding,
      candidateSeq,
    );
  }

  return candidate;
}
