import { jsPDF } from 'jspdf';
import { autoTable, type RowInput } from 'jspdf-autotable';
import type { Invoice } from '../types/domain';
import { amountInWords, formatCurrency } from './currency';
import { formatInvoiceDate } from './dateFormat';

const PAGE_WIDTH_MM = 210;
const PAGE_HEIGHT_MM = 297;
const MARGIN_MM = 10;
const CONTENT_WIDTH_MM = PAGE_WIDTH_MM - MARGIN_MM * 2; // 190mm
const MAX_Y_MM = PAGE_HEIGHT_MM - MARGIN_MM; // 287mm

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function sanitizePdfText(value: string | undefined | null): string {
  return (value ?? '')
    .replace(/\u20B9\s*/g, 'Rs. ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00B7/g, '|');
}

/**
 * Built-in jsPDF Helvetica cannot render the Unicode ₹ glyph (U+20B9).
 * Convert ₹ to "Rs. " for crisp, readable monetary values in the PDF.
 */
function formatPdfCurrency(amount: number, currencyCode = 'INR'): string {
  return sanitizePdfText(formatCurrency(amount, currencyCode));
}

function setThinBlackStroke(pdf: jsPDF): void {
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.25);
}

function extractInvoiceSequenceNumber(invoiceNumber: string): string {
  const trimmed = (invoiceNumber || '').trim();
  const matches = trimmed.match(/\d+/g);
  if (!matches || matches.length === 0) {
    return trimmed.replace(/[<>:"/\\|?*_\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim() || '0';
  }
  const lastDigits = matches[matches.length - 1];
  const parsed = Number.parseInt(lastDigits, 10);
  return Number.isFinite(parsed) ? String(parsed) : lastDigits;
}

export function buildDownloadedInvoiceFilename(
  invoiceNumber: string,
  companyName: string,
): string {
  const seq = extractInvoiceSequenceNumber(invoiceNumber);
  const safeCompany = (companyName || 'Company')
    .replace(/[<>:"/\\|?*_\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const baseName = `INV NO ${seq}${safeCompany ? ` ${safeCompany}` : ''}`
    .replace(/[<>:"/\\|?*_\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${baseName}.pdf`;
}

function measureTextBlockHeight(
  lines: string[],
  fontSize: number,
  lineHeightFactor = 1.35,
): number {
  if (lines.length === 0) return 0;
  return lines.length * fontSize * 0.352778 * lineHeightFactor;
}

function drawTextLines(
  pdf: jsPDF,
  lines: string[],
  x: number,
  y: number,
  fontSize: number,
  lineHeightFactor = 1.35,
): number {
  const stepMm = fontSize * 0.352778 * lineHeightFactor;
  let curY = y;
  for (const line of lines) {
    pdf.text(line, x, curY);
    curY += stepMm;
  }
  return curY;
}

function buildTaxSummaryRows(invoice: Invoice) {
  const map = new Map<
    string,
    {
      hsnSac: string;
      gstRate: number;
      taxableValue: number;
      cgstRate: number;
      cgstAmount: number;
      sgstRate: number;
      sgstAmount: number;
      igstRate: number;
      igstAmount: number;
      totalTax: number;
    }
  >();

  for (const item of invoice.items) {
    const hsnSac = (item.hsn_sac ?? '').trim() || '-';
    const rate = invoice.gst_mode === 'none' ? 0 : Number(item.gst_rate) || 0;
    const key = `${hsnSac}__${rate}`;
    const taxable = Number(item.taxable_amount) || 0;
    const gstAmt = invoice.gst_mode === 'none' ? 0 : Number(item.gst_amount) || 0;
    const cgstAmt = invoice.gst_mode === 'cgst_sgst' ? round2(gstAmt / 2) : 0;
    const sgstAmt = invoice.gst_mode === 'cgst_sgst' ? round2(gstAmt - cgstAmt) : 0;
    const igstAmt = invoice.gst_mode === 'igst' ? gstAmt : 0;

    const existing = map.get(key);
    if (existing) {
      existing.taxableValue = round2(existing.taxableValue + taxable);
      existing.cgstAmount = round2(existing.cgstAmount + cgstAmt);
      existing.sgstAmount = round2(existing.sgstAmount + sgstAmt);
      existing.igstAmount = round2(existing.igstAmount + igstAmt);
      existing.totalTax = round2(existing.totalTax + gstAmt);
    } else {
      map.set(key, {
        hsnSac,
        gstRate: rate,
        taxableValue: round2(taxable),
        cgstRate: invoice.gst_mode === 'cgst_sgst' ? round2(rate / 2) : 0,
        cgstAmount: cgstAmt,
        sgstRate: invoice.gst_mode === 'cgst_sgst' ? round2(rate / 2) : 0,
        sgstAmount: sgstAmt,
        igstRate: invoice.gst_mode === 'igst' ? rate : 0,
        igstAmount: igstAmt,
        totalTax: round2(gstAmt),
      });
    }
  }

  return Array.from(map.values());
}

/**
 * Builds an A4 portrait vector jsPDF document directly from saved invoice data
 * using jsPDF + jsPDF-AutoTable with crisp black borders and aligned columns.
 */
export async function buildInvoicePdf(
  invoice: Invoice,
  companyBusinessSubtitle?: string,
): Promise<jsPDF> {
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const currency = invoice.currency_code || 'INR';
  const remaining = Math.max(
    0,
    round2((Number(invoice.grand_total) || 0) - (Number(invoice.amount_paid) || 0)),
  );
  const businessSubtitle = (
    invoice.seller_business_subtitle ||
    companyBusinessSubtitle ||
    ''
  ).trim();

  setThinBlackStroke(pdf);
  pdf.setTextColor(0, 0, 0);

  // 1. Centered "TAX INVOICE" Heading
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text('TAX INVOICE', PAGE_WIDTH_MM / 2, 13.5, { align: 'center' });

  let y = 16.5;

  // 2. Header: Company Details (Left) + Metadata Grid (Right)
  const leftColW = 98;
  const rightColW = CONTENT_WIDTH_MM - leftColW; // 92mm
  const metaHalfW = rightColW / 2; // 46mm

  const sellerLines: Array<{ text: string; bold?: boolean; size: number }> = [];
  sellerLines.push({ text: sanitizePdfText(invoice.seller_name), bold: true, size: 10.5 });
  if (invoice.seller_address) {
    for (const part of pdf.splitTextToSize(sanitizePdfText(invoice.seller_address), leftColW - 6) as string[]) {
      sellerLines.push({ text: part, size: 8.5 });
    }
  }
  if (invoice.seller_contact) {
    for (const part of pdf.splitTextToSize(sanitizePdfText(invoice.seller_contact), leftColW - 6) as string[]) {
      sellerLines.push({ text: part, size: 8.5 });
    }
  }
  if (invoice.seller_gstin) {
    sellerLines.push({ text: `GSTIN: ${invoice.seller_gstin}`, bold: true, size: 8.5 });
  }
  if (invoice.seller_msme_number) {
    sellerLines.push({ text: `MSME / Udyam: ${invoice.seller_msme_number}`, size: 8.5 });
  }

  let sellerTextHeight = 4;
  for (const item of sellerLines) {
    sellerTextHeight += item.size * 0.352778 * 1.35;
  }

  const metaRowH = 9.2;
  const metaTotalH = metaRowH * 4; // 36.8mm
  const headerH = Math.max(metaTotalH, sellerTextHeight + 3);

  // Draw Header Outer Box & Divider
  setThinBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, headerH);
  pdf.line(MARGIN_MM + leftColW, y, MARGIN_MM + leftColW, y + headerH);

  // Render Left Seller Details
  let sy = y + 5;
  for (const item of sellerLines) {
    pdf.setFont('helvetica', item.bold ? 'bold' : 'normal');
    pdf.setFontSize(item.size);
    pdf.text(item.text, MARGIN_MM + 3, sy);
    sy += item.size * 0.352778 * 1.35;
  }

  // Render Right 2x4 Metadata Grid
  const metaRows: Array<[string, string, string, string]> = [
    ['Invoice No.', invoice.invoice_number || '', 'Dated', formatInvoiceDate(invoice.invoice_date)],
    [
      'P.O. No.',
      invoice.po_number?.trim() || '',
      'P.O. Date',
      invoice.po_date?.trim() ? formatInvoiceDate(invoice.po_date) : '',
    ],
    [
      'Dispatched Through',
      invoice.dispatched_through?.trim() || '',
      'Destination',
      invoice.destination?.trim() || '',
    ],
    [
      'E-Way Bill No.',
      invoice.eway_bill_number?.trim() || '',
      'Vehicle No.',
      invoice.vehicle_number?.trim() || '',
    ],
  ];

  const actualMetaRowH = headerH / 4;
  const metaStartX = MARGIN_MM + leftColW;
  pdf.line(metaStartX + metaHalfW, y, metaStartX + metaHalfW, y + headerH);

  for (let r = 0; r < metaRows.length; r++) {
    const ry = y + r * actualMetaRowH;
    if (r > 0) {
      pdf.line(metaStartX, ry, MARGIN_MM + CONTENT_WIDTH_MM, ry);
    }
    const [l1, v1, l2, v2] = metaRows[r];
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.text(l1, metaStartX + 2.5, ry + 3.4);
    pdf.text(l2, metaStartX + metaHalfW + 2.5, ry + 3.4);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    const v1Trim = (pdf.splitTextToSize(v1 || ' ', metaHalfW - 5) as string[])[0] || '';
    const v2Trim = (pdf.splitTextToSize(v2 || ' ', metaHalfW - 5) as string[])[0] || '';
    pdf.text(v1Trim, metaStartX + 2.5, ry + 7.4);
    pdf.text(v2Trim, metaStartX + metaHalfW + 2.5, ry + 7.4);
  }

  y += headerH;

  // 3. BILLED TO & SHIPPED TO (Two Bordered Columns)
  const halfW = CONTENT_WIDTH_MM / 2; // 95mm
  const shipToName = invoice.ship_to_name?.trim() || invoice.buyer_name;
  const shipToAddress = invoice.ship_to_address?.trim() || invoice.buyer_billing_address;

  const billedLines: string[] = [];
  if (invoice.buyer_billing_address) {
    billedLines.push(...(pdf.splitTextToSize(invoice.buyer_billing_address, halfW - 6) as string[]));
  }
  if (invoice.buyer_contact_person) billedLines.push(`Attn: ${invoice.buyer_contact_person}`);
  const contactStr = [invoice.buyer_phone, invoice.buyer_email].filter(Boolean).join(' · ');
  if (contactStr) {
    billedLines.push(...(pdf.splitTextToSize(contactStr, halfW - 6) as string[]));
  }
  if (invoice.buyer_gstin) billedLines.push(`GSTIN: ${invoice.buyer_gstin}`);

  const shippedLines: string[] = [];
  if (shipToAddress) {
    shippedLines.push(...(pdf.splitTextToSize(shipToAddress, halfW - 6) as string[]));
  }
  if (invoice.buyer_gstin) shippedLines.push(`GSTIN: ${invoice.buyer_gstin}`);
  if (invoice.place_of_supply) shippedLines.push(`Place of Supply: ${invoice.place_of_supply}`);

  const billedH = 12 + measureTextBlockHeight(billedLines, 8.2);
  const shippedH = 12 + measureTextBlockHeight(shippedLines, 8.2);
  const addrH = Math.max(24, billedH, shippedH);

  setThinBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, addrH);
  pdf.line(MARGIN_MM + halfW, y, MARGIN_MM + halfW, y + addrH);

  // Left: BILLED TO
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('BILLED TO', MARGIN_MM + 3, y + 4.2);
  pdf.setFontSize(9.5);
  pdf.text(
    ((pdf.splitTextToSize(invoice.buyer_name || '', halfW - 6) as string[])[0] || ''),
    MARGIN_MM + 3,
    y + 8.5,
  );
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  drawTextLines(pdf, billedLines, MARGIN_MM + 3, y + 12.5, 8.2);

  // Right: SHIPPED TO
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('SHIPPED TO', MARGIN_MM + halfW + 3, y + 4.2);
  pdf.setFontSize(9.5);
  pdf.text(
    ((pdf.splitTextToSize(shipToName || '', halfW - 6) as string[])[0] || ''),
    MARGIN_MM + halfW + 3,
    y + 8.5,
  );
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  drawTextLines(pdf, shippedLines, MARGIN_MM + halfW + 3, y + 12.5, 8.2);

  y += addrH;

  // 4. Items Table (jsPDF-AutoTable)
  const nonZeroRates = Array.from(
    new Set(
      invoice.items
        .map((it) => (invoice.gst_mode === 'none' ? 0 : Number(it.gst_rate) || 0))
        .filter((r) => r > 0),
    ),
  );
  const singleGstRate = nonZeroRates.length === 1 ? nonZeroRates[0] : null;
  const halfSingleRate = singleGstRate !== null ? round2(singleGstRate / 2) : null;

  const itemBody: RowInput[] = invoice.items.map((item, idx) => {
    const desc =
      item.discount_amount > 0
        ? `${item.description}\nLess Discount: -${formatPdfCurrency(item.discount_amount, currency)}`
        : item.description;
    return [
      String(idx + 1),
      desc,
      item.hsn_sac || '',
      invoice.gst_mode === 'none' ? '0%' : `${item.gst_rate}%`,
      String(item.quantity),
      formatPdfCurrency(item.unit_price, currency),
      item.unit || '',
      formatPdfCurrency(item.taxable_amount, currency),
    ];
  });

  if (invoice.discount_total > 0) {
    itemBody.push([
      { content: 'Taxable Value', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold' } },
      {
        content: formatPdfCurrency(invoice.taxable_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  }

  if (invoice.gst_mode === 'cgst_sgst') {
    itemBody.push([
      {
        content: `CGST${halfSingleRate !== null ? ` (${halfSingleRate}%)` : ''}`,
        colSpan: 7,
        styles: { halign: 'right', fontStyle: 'bold' },
      },
      {
        content: formatPdfCurrency(invoice.cgst_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
    itemBody.push([
      {
        content: `SGST${halfSingleRate !== null ? ` (${halfSingleRate}%)` : ''}`,
        colSpan: 7,
        styles: { halign: 'right', fontStyle: 'bold' },
      },
      {
        content: formatPdfCurrency(invoice.sgst_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  } else if (invoice.gst_mode === 'igst') {
    itemBody.push([
      {
        content: `IGST${singleGstRate !== null ? ` (${singleGstRate}%)` : ''}`,
        colSpan: 7,
        styles: { halign: 'right', fontStyle: 'bold' },
      },
      {
        content: formatPdfCurrency(invoice.igst_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  }

  itemBody.push([
    {
      content: 'Total',
      colSpan: 7,
      styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
    },
    {
      content: formatPdfCurrency(invoice.grand_total, currency),
      styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
    },
  ]);

  if (invoice.amount_paid > 0) {
    itemBody.push([
      { content: 'Amount Paid', colSpan: 7, styles: { halign: 'right' } },
      { content: formatPdfCurrency(invoice.amount_paid, currency), styles: { halign: 'right' } },
    ]);
    itemBody.push([
      { content: 'Balance Due', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold' } },
      {
        content: formatPdfCurrency(remaining, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  }

  autoTable(pdf, {
    startY: y,
    margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: MARGIN_MM },
    tableWidth: CONTENT_WIDTH_MM,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.25,
      cellPadding: { top: 2, right: 2, bottom: 2, left: 2 },
      valign: 'top',
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      fontSize: 8,
    },
    head: [
      ['Sl. No.', 'Description', 'HSN/SAC', 'GST Rate', 'Quantity', 'Rate', 'Per', 'Amount'],
    ],
    body: itemBody,
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      1: { cellWidth: 59, halign: 'left' },
      2: { cellWidth: 21, halign: 'left' },
      3: { cellWidth: 16, halign: 'right' },
      4: { cellWidth: 17, halign: 'right' },
      5: { cellWidth: 23, halign: 'right' },
      6: { cellWidth: 14, halign: 'center' },
      7: { cellWidth: 28, halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((pdf as any).lastAutoTable?.finalY as number | undefined) ?? y + 30;

  // 5. Measure Lower Section (Words + Tax Summary + Tax Words + Terms/Bank + Consultant + Signature)
  // so we can keep it clean and extend to bottom of page if it fits on the current page.
  const amountWordsText = amountInWords(invoice.grand_total, currency);
  const amountWordsLines = pdf.splitTextToSize(
    `Amount Chargeable (in words): ${amountWordsText}`,
    CONTENT_WIDTH_MM - 6,
  ) as string[];
  const amountWordsH = Math.max(8, 3.5 + measureTextBlockHeight(amountWordsLines, 8.2));

  const taxRows = buildTaxSummaryRows(invoice);
  const taxWordsText = amountInWords(invoice.gst_total, currency);
  const taxWordsLines = pdf.splitTextToSize(
    `Tax Amount (in words): ${taxWordsText}`,
    CONTENT_WIDTH_MM - 6,
  ) as string[];
  const taxWordsH = Math.max(8, 3.5 + measureTextBlockHeight(taxWordsLines, 8.2));

  const termsText =
    invoice.notes?.trim() ||
    'Interest on all Outstanding Invoices/Bills will be charged @ 23% PA.\nAll disputes subject to Hyderabad jurisdiction only.';
  const termsLines = pdf.splitTextToSize(sanitizePdfText(termsText), halfW - 6) as string[];
  const bankLines = invoice.seller_payment_instructions?.trim()
    ? (pdf.splitTextToSize(sanitizePdfText(invoice.seller_payment_instructions.trim()), halfW - 6) as string[])
    : [];
  const termsBankH = Math.max(
    18,
    7.5 + measureTextBlockHeight(termsLines, 8),
    7.5 + measureTextBlockHeight(bankLines, 8),
  );

  const bannerH = businessSubtitle ? 6.5 : 0;
  const sigH = 22;

  const estTaxSummaryH = 11 + (taxRows.length + 1) * 5.8;
  const lowerTotalH =
    amountWordsH + estTaxSummaryH + taxWordsH + termsBankH + bannerH + sigH;

  if (y + lowerTotalH > MAX_Y_MM) {
    pdf.addPage('a4', 'portrait');
    y = MARGIN_MM;
  } else if (y + lowerTotalH < MAX_Y_MM - 4) {
    // Extend a bordered filler box so the invoice frame reaches cleanly near the bottom of A4
    const spacerH = MAX_Y_MM - (y + lowerTotalH);
    setThinBlackStroke(pdf);
    pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, spacerH);
    y += spacerH;
  }

  // Draw Amount Chargeable (in words)
  setThinBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, amountWordsH);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  drawTextLines(pdf, amountWordsLines, MARGIN_MM + 3, y + 4.8, 8.2);
  y += amountWordsH;

  // Draw Separate Tax Summary Table
  const isIgst = invoice.gst_mode === 'igst';
  const taxHead: RowInput[] = isIgst
    ? [
        [
          { content: 'HSN/SAC', rowSpan: 2, styles: { valign: 'middle' } },
          { content: 'Taxable Value', rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
          { content: 'Integrated Tax (IGST)', colSpan: 2, styles: { halign: 'center' } },
          { content: 'Total Tax Amount', rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
        ],
        [
          { content: 'Rate', styles: { halign: 'right' } },
          { content: 'Amount', styles: { halign: 'right' } },
        ],
      ]
    : [
        [
          { content: 'HSN/SAC', rowSpan: 2, styles: { valign: 'middle' } },
          { content: 'Taxable Value', rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
          { content: 'Central Tax (CGST)', colSpan: 2, styles: { halign: 'center' } },
          { content: 'State Tax (SGST)', colSpan: 2, styles: { halign: 'center' } },
          { content: 'Total Tax Amount', rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
        ],
        [
          { content: 'Rate', styles: { halign: 'right' } },
          { content: 'Amount', styles: { halign: 'right' } },
          { content: 'Rate', styles: { halign: 'right' } },
          { content: 'Amount', styles: { halign: 'right' } },
        ],
      ];

  const taxBody: RowInput[] = taxRows.map((row) =>
    isIgst
      ? [
          row.hsnSac,
          formatPdfCurrency(row.taxableValue, currency),
          `${row.igstRate}%`,
          formatPdfCurrency(row.igstAmount, currency),
          formatPdfCurrency(row.totalTax, currency),
        ]
      : [
          row.hsnSac,
          formatPdfCurrency(row.taxableValue, currency),
          `${row.cgstRate}%`,
          formatPdfCurrency(row.cgstAmount, currency),
          `${row.sgstRate}%`,
          formatPdfCurrency(row.sgstAmount, currency),
          formatPdfCurrency(row.totalTax, currency),
        ],
  );

  taxBody.push(
    isIgst
      ? [
          { content: 'Total', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          {
            content: formatPdfCurrency(invoice.taxable_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
          { content: '', styles: { fillColor: [248, 250, 252] } },
          {
            content: formatPdfCurrency(invoice.igst_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
          {
            content: formatPdfCurrency(invoice.gst_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
        ]
      : [
          { content: 'Total', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          {
            content: formatPdfCurrency(invoice.taxable_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
          { content: '', styles: { fillColor: [248, 250, 252] } },
          {
            content: formatPdfCurrency(invoice.cgst_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
          { content: '', styles: { fillColor: [248, 250, 252] } },
          {
            content: formatPdfCurrency(invoice.sgst_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
          {
            content: formatPdfCurrency(invoice.gst_total, currency),
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] },
          },
        ],
  );

  autoTable(pdf, {
    startY: y,
    margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: MARGIN_MM },
    tableWidth: CONTENT_WIDTH_MM,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.25,
      cellPadding: { top: 1.5, right: 2, bottom: 1.5, left: 2 },
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    head: taxHead,
    body: taxBody,
    columnStyles: isIgst
      ? {
          0: { cellWidth: 38, halign: 'left' },
          1: { cellWidth: 42, halign: 'right' },
          2: { cellWidth: 26, halign: 'right' },
          3: { cellWidth: 42, halign: 'right' },
          4: { cellWidth: 42, halign: 'right' },
        }
      : {
          0: { cellWidth: 28, halign: 'left' },
          1: { cellWidth: 34, halign: 'right' },
          2: { cellWidth: 18, halign: 'right' },
          3: { cellWidth: 28, halign: 'right' },
          4: { cellWidth: 18, halign: 'right' },
          5: { cellWidth: 28, halign: 'right' },
          6: { cellWidth: 36, halign: 'right' },
        },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((pdf as any).lastAutoTable?.finalY as number | undefined) ?? y + estTaxSummaryH;

  // Draw Tax Amount (in words)
  setThinBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, taxWordsH);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  drawTextLines(pdf, taxWordsLines, MARGIN_MM + 3, y + 4.8, 8.2);
  y += taxWordsH;

  // Draw Terms & Notes (Left) and Bank Details (Right)
  setThinBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, termsBankH);
  pdf.line(MARGIN_MM + halfW, y, MARGIN_MM + halfW, y + termsBankH);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('Terms & Notes', MARGIN_MM + 3, y + 4.2);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  drawTextLines(pdf, termsLines, MARGIN_MM + 3, y + 8.2, 8);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text("Company's Bank Details", MARGIN_MM + halfW + 3, y + 4.2);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  drawTextLines(pdf, bankLines, MARGIN_MM + halfW + 3, y + 8.2, 8);

  y += termsBankH;

  // Draw Consultant Banner (if present)
  if (businessSubtitle) {
    setThinBlackStroke(pdf);
    pdf.setFillColor(248, 250, 252);
    pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, bannerH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text(businessSubtitle, PAGE_WIDTH_MM / 2, y + 4.5, { align: 'center' });
    y += bannerH;
  }

  // Draw Two-Column Signature Box
  setThinBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, sigH);
  pdf.line(MARGIN_MM + halfW, y, MARGIN_MM + halfW, y + sigH);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text("Receiver's Seal & Signature", MARGIN_MM + 3, y + sigH - 3);

  pdf.text(`For ${invoice.seller_name}`, MARGIN_MM + CONTENT_WIDTH_MM - 3, y + 5, {
    align: 'right',
  });
  pdf.setFont('helvetica', 'normal');
  pdf.text('Authorised Signatory', MARGIN_MM + CONTENT_WIDTH_MM - 3, y + sigH - 3, {
    align: 'right',
  });

  return pdf;
}

export async function buildInvoicePdfBlob(
  invoice: Invoice,
  companyBusinessSubtitle?: string,
): Promise<Blob> {
  const pdf = await buildInvoicePdf(invoice, companyBusinessSubtitle);
  return pdf.output('blob');
}

export async function downloadInvoicePdf(
  invoice: Invoice,
  companyBusinessSubtitle?: string,
): Promise<void> {
  const filename = buildDownloadedInvoiceFilename(invoice.invoice_number, invoice.buyer_name);
  const pdf = await buildInvoicePdf(invoice, companyBusinessSubtitle);
  pdf.save(filename);
}

export interface WhatsAppShareResult {
  mode: 'native-share' | 'download-and-wa';
  filename: string;
}

export async function shareInvoicePdfToWhatsApp(
  invoice: Invoice,
  options: {
    formattedAmount: string;
    invoiceDate?: string;
    companyBusinessSubtitle?: string;
  },
): Promise<WhatsAppShareResult> {
  const filename = buildDownloadedInvoiceFilename(invoice.invoice_number, invoice.buyer_name);
  const pdf = await buildInvoicePdf(invoice, options.companyBusinessSubtitle);
  const blob = pdf.output('blob');
  const file = new File([blob], filename, { type: 'application/pdf' });

  const messageLines = [
    `Tax Invoice ${invoice.invoice_number}`,
    `Customer: ${invoice.buyer_name}`,
    options.invoiceDate ? `Date: ${options.invoiceDate}` : null,
    `Amount: ${options.formattedAmount}`,
    invoice.cloud_file_url ? `PDF Link: ${invoice.cloud_file_url}` : null,
  ].filter(Boolean);
  const messageText = messageLines.join('\n');

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const canShareFiles =
    typeof nav?.share === 'function' &&
    typeof nav?.canShare === 'function' &&
    (() => {
      try {
        return nav.canShare({ files: [file] });
      } catch {
        return false;
      }
    })();

  if (canShareFiles && nav) {
    await nav.share({
      title: `Invoice ${invoice.invoice_number}`,
      text: messageText,
      files: [file],
    });
    return { mode: 'native-share', filename };
  }

  pdf.save(filename);
  const waUrl = `https://wa.me/?text=${encodeURIComponent(messageText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
  return { mode: 'download-and-wa', filename };
}

/**
 * Prints the exact same rendered A4 PDF via a hidden iframe so Print and
 * Download PDF always match identically.
 */
export async function printInvoicePdf(
  invoice: Invoice,
  companyBusinessSubtitle?: string,
): Promise<void> {
  const pdf = await buildInvoicePdf(invoice, companyBusinessSubtitle);
  const blob = pdf.output('blob');
  const blobUrl = URL.createObjectURL(blob);

  await new Promise<void>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    iframe.src = blobUrl;

    const cleanup = () => {
      setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(blobUrl);
      }, 60_000);
      resolve();
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.open(blobUrl, '_blank', 'noopener,noreferrer');
      } finally {
        cleanup();
      }
    };

    document.body.appendChild(iframe);
  });
}
