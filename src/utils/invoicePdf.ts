import { jsPDF } from 'jspdf';
import { autoTable, type RowInput } from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import type { Invoice } from '../types/domain';
import { amountInWords, formatCurrency } from './currency';
import { formatInvoiceDate } from './dateFormat';

const PAGE_WIDTH_MM = 210;
const PAGE_HEIGHT_MM = 297;
const MARGIN_MM = 10;
const CONTENT_WIDTH_MM = PAGE_WIDTH_MM - MARGIN_MM * 2; // 190mm
const MAX_Y_MM = PAGE_HEIGHT_MM - MARGIN_MM; // 287mm

const OUTER_BORDER_MM = 0.7;
const INNER_BORDER_MM = 0.45;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function sanitizePdfText(value: string | undefined | null): string {
  return (value ?? '')
    .replace(/\u20B9\s*/g, 'Rs. ')
    .replace(/[\u00A0\u202F]/g, ' ')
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

function setOuterBlackStroke(pdf: jsPDF): void {
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(OUTER_BORDER_MM);
}

function setInnerBlackStroke(pdf: jsPDF): void {
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(INNER_BORDER_MM);
}

export function buildDownloadedInvoiceFilename(
  invoiceNumber: string,
  companyName: string,
): string {
  const safeNumber = (invoiceNumber || '0')
    .replace(/[<>:"/\\|?*_\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || '0';
  const safeCompany = (companyName || 'Company')
    .replace(/[<>:"/\\|?*_\u0000-\u001F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const baseName = `INV NO ${safeNumber}${safeCompany ? ` ${safeCompany}` : ''}`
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
 * using jsPDF + jsPDF-AutoTable with thick black borders, wrapped text, and
 * aligned columns.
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
  const businessSubtitle = sanitizePdfText(
    invoice.seller_business_subtitle || companyBusinessSubtitle || '',
  ).trim();

  pdf.setTextColor(0, 0, 0);

  // 1. Centered "TAX INVOICE" Heading
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13.5);
  pdf.text('TAX INVOICE', PAGE_WIDTH_MM / 2, 13.5, { align: 'center' });

  const frameTopY = 16.5;
  let y = frameTopY;

  // 2. Header: Company Details (Left) + Metadata Grid (Right)
  const leftColW = 96;
  const rightColW = CONTENT_WIDTH_MM - leftColW; // 94mm
  const metaHalfW = rightColW / 2; // 47mm

  const sellerLines: Array<{ text: string; bold?: boolean; size: number }> = [];
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  for (const part of pdf.splitTextToSize(sanitizePdfText(invoice.seller_name), leftColW - 6) as string[]) {
    sellerLines.push({ text: part, bold: true, size: 10.5 });
  }
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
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
    sellerLines.push({
      text: `GSTIN: ${sanitizePdfText(invoice.seller_gstin)}`,
      bold: true,
      size: 8.5,
    });
  }
  if (invoice.seller_msme_number) {
    sellerLines.push({
      text: `MSME / Udyam: ${sanitizePdfText(invoice.seller_msme_number)}`,
      size: 8.5,
    });
  }

  let sellerTextHeight = 4;
  for (const item of sellerLines) {
    sellerTextHeight += item.size * 0.352778 * 1.35;
  }

  // Wrap metadata values cleanly so nothing is ever clipped
  const metaRowsSpec: Array<[string, string, string, string]> = [
    [
      'Invoice Number',
      sanitizePdfText(invoice.invoice_number),
      'Invoice Date',
      formatInvoiceDate(invoice.invoice_date),
    ],
    [
      'P.O. Number',
      sanitizePdfText(invoice.po_number?.trim() || ''),
      'P.O. Date',
      invoice.po_date?.trim() ? formatInvoiceDate(invoice.po_date) : '',
    ],
    [
      'Dispatched Through',
      sanitizePdfText(invoice.dispatched_through?.trim() || ''),
      'Destination',
      sanitizePdfText(invoice.destination?.trim() || ''),
    ],
    [
      'E-Way Bill Number',
      sanitizePdfText(invoice.eway_bill_number?.trim() || ''),
      'Vehicle Number',
      sanitizePdfText(invoice.vehicle_number?.trim() || ''),
    ],
  ];

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  const metaWrappedRows = metaRowsSpec.map(([l1, v1, l2, v2]) => {
    const v1Lines = v1 ? (pdf.splitTextToSize(v1, metaHalfW - 4.5) as string[]) : [''];
    const v2Lines = v2 ? (pdf.splitTextToSize(v2, metaHalfW - 4.5) as string[]) : [''];
    const rowH = Math.max(9.2, 5.2 + Math.max(v1Lines.length, v2Lines.length) * 3.8);
    return { l1, v1Lines, l2, v2Lines, rowH };
  });

  const metaTotalH = metaWrappedRows.reduce((acc, r) => acc + r.rowH, 0);
  const headerH = Math.max(metaTotalH, sellerTextHeight + 3);
  const extraPerMetaRow = (headerH - metaTotalH) / 4;

  // Draw Header Inner Box & Divider
  setInnerBlackStroke(pdf);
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
  const metaStartX = MARGIN_MM + leftColW;
  pdf.line(metaStartX + metaHalfW, y, metaStartX + metaHalfW, y + headerH);

  let ry = y;
  for (let r = 0; r < metaWrappedRows.length; r++) {
    const row = metaWrappedRows[r];
    const rowH = row.rowH + extraPerMetaRow;
    if (r > 0) {
      pdf.line(metaStartX, ry, MARGIN_MM + CONTENT_WIDTH_MM, ry);
    }
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.text(row.l1, metaStartX + 2.2, ry + 3.4);
    pdf.text(row.l2, metaStartX + metaHalfW + 2.2, ry + 3.4);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    drawTextLines(pdf, row.v1Lines, metaStartX + 2.2, ry + 7.2, 8.2, 1.25);
    drawTextLines(pdf, row.v2Lines, metaStartX + metaHalfW + 2.2, ry + 7.2, 8.2, 1.25);
    ry += rowH;
  }

  y += headerH;

  // 3. BILLED TO & SHIPPED TO (Two Bordered Columns, wrapped onto extra lines)
  const halfW = CONTENT_WIDTH_MM / 2; // 95mm
  const shipToName = sanitizePdfText(invoice.ship_to_name?.trim() || invoice.buyer_name);
  const shipToAddress = sanitizePdfText(
    invoice.ship_to_address?.trim() || invoice.buyer_billing_address,
  );

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.2);
  const billedNameLines = pdf.splitTextToSize(
    sanitizePdfText(invoice.buyer_name || ''),
    halfW - 6,
  ) as string[];
  const shippedNameLines = pdf.splitTextToSize(shipToName || '', halfW - 6) as string[];

  const billedLines: string[] = [];
  if (invoice.buyer_billing_address) {
    billedLines.push(
      ...(pdf.splitTextToSize(sanitizePdfText(invoice.buyer_billing_address), halfW - 6) as string[]),
    );
  }
  if (invoice.buyer_contact_person) {
    billedLines.push(
      ...(pdf.splitTextToSize(`Attn: ${sanitizePdfText(invoice.buyer_contact_person)}`, halfW - 6) as string[]),
    );
  }
  const contactStr = [invoice.buyer_phone, invoice.buyer_email].filter(Boolean).join(' | ');
  if (contactStr) {
    billedLines.push(...(pdf.splitTextToSize(sanitizePdfText(contactStr), halfW - 6) as string[]));
  }
  if (invoice.buyer_gstin) {
    billedLines.push(`GSTIN: ${sanitizePdfText(invoice.buyer_gstin)}`);
  }

  const shippedLines: string[] = [];
  if (shipToAddress) {
    shippedLines.push(...(pdf.splitTextToSize(shipToAddress, halfW - 6) as string[]));
  }
  if (invoice.buyer_gstin) {
    shippedLines.push(`GSTIN: ${sanitizePdfText(invoice.buyer_gstin)}`);
  }
  if (invoice.place_of_supply) {
    shippedLines.push(
      ...(pdf.splitTextToSize(`Place of Supply: ${sanitizePdfText(invoice.place_of_supply)}`, halfW - 6) as string[]),
    );
  }

  const billedH =
    7.5 +
    measureTextBlockHeight(billedNameLines, 9.2, 1.25) +
    measureTextBlockHeight(billedLines, 8.2, 1.35) +
    2;
  const shippedH =
    7.5 +
    measureTextBlockHeight(shippedNameLines, 9.2, 1.25) +
    measureTextBlockHeight(shippedLines, 8.2, 1.35) +
    2;
  const addrH = Math.max(22, billedH, shippedH);

  setInnerBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, addrH);
  pdf.line(MARGIN_MM + halfW, y, MARGIN_MM + halfW, y + addrH);

  // Left: BILLED TO
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('BILLED TO', MARGIN_MM + 3, y + 4.2);
  pdf.setFontSize(9.2);
  const billedAfterNameY = drawTextLines(pdf, billedNameLines, MARGIN_MM + 3, y + 8.3, 9.2, 1.25);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  drawTextLines(pdf, billedLines, MARGIN_MM + 3, billedAfterNameY + 0.5, 8.2, 1.35);

  // Right: SHIPPED TO
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('SHIPPED TO', MARGIN_MM + halfW + 3, y + 4.2);
  pdf.setFontSize(9.2);
  const shippedAfterNameY = drawTextLines(
    pdf,
    shippedNameLines,
    MARGIN_MM + halfW + 3,
    y + 8.3,
    9.2,
    1.25,
  );
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  drawTextLines(pdf, shippedLines, MARGIN_MM + halfW + 3, shippedAfterNameY + 0.5, 8.2, 1.35);

  y += addrH;

  // 4. Items Table (ONLY header and actual item rows; all 9 columns end at last item row)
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
        ? `${sanitizePdfText(item.description)}\nLess Discount: -${formatPdfCurrency(item.discount_amount, currency)}`
        : sanitizePdfText(item.description);
    return [
      String(idx + 1),
      desc,
      sanitizePdfText(item.hsn_sac || ''),
      invoice.gst_mode === 'none' ? '0%' : `${item.gst_rate}%`,
      String(item.quantity),
      formatPdfCurrency(item.unit_price, currency),
      sanitizePdfText(item.unit || ''),
      formatPdfCurrency(item.taxable_amount, currency),
      formatPdfCurrency(item.line_total, currency),
    ];
  });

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
      lineWidth: INNER_BORDER_MM,
      cellPadding: { top: 2, right: 1.6, bottom: 2, left: 1.6 },
      valign: 'top',
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      fontSize: 7.6,
    },
    head: [
      [
        'Sl. No.',
        'Description',
        'HSN/SAC',
        'GST Rate',
        'Quantity',
        'Rate',
        'Unit',
        'Total Basic',
        'Amount',
      ],
    ],
    body: itemBody,
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 46, halign: 'left' },
      2: { cellWidth: 18, halign: 'left' },
      3: { cellWidth: 13, halign: 'right' },
      4: { cellWidth: 15, halign: 'right' },
      5: { cellWidth: 21, halign: 'right' },
      6: { cellWidth: 13, halign: 'center' },
      7: { cellWidth: 26, halign: 'right' },
      8: { cellWidth: 28, halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((pdf as any).lastAutoTable?.finalY as number | undefined) ?? y + 30;

  // 4b. Separate compact Totals Block (no item-column vertical borders extending through it)
  const totalsBody: RowInput[] = [
    [
      { content: 'Total Basic', styles: { halign: 'right', fontStyle: 'bold' } },
      {
        content: formatPdfCurrency(invoice.taxable_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ],
  ];

  if (invoice.gst_mode === 'cgst_sgst') {
    totalsBody.push([
      {
        content: `CGST${halfSingleRate !== null ? ` (${halfSingleRate}%)` : ''}`,
        styles: { halign: 'right', fontStyle: 'bold' },
      },
      {
        content: formatPdfCurrency(invoice.cgst_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
    totalsBody.push([
      {
        content: `SGST${halfSingleRate !== null ? ` (${halfSingleRate}%)` : ''}`,
        styles: { halign: 'right', fontStyle: 'bold' },
      },
      {
        content: formatPdfCurrency(invoice.sgst_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  } else if (invoice.gst_mode === 'igst') {
    totalsBody.push([
      {
        content: `IGST${singleGstRate !== null ? ` (${singleGstRate}%)` : ''}`,
        styles: { halign: 'right', fontStyle: 'bold' },
      },
      {
        content: formatPdfCurrency(invoice.igst_total, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  }

  totalsBody.push([
    {
      content: 'Total',
      styles: { halign: 'right', fontStyle: 'bold', fontSize: 8.6, fillColor: [248, 250, 252] },
    },
    {
      content: formatPdfCurrency(invoice.grand_total, currency),
      styles: { halign: 'right', fontStyle: 'bold', fontSize: 8.6, fillColor: [248, 250, 252] },
    },
  ]);

  if (invoice.amount_paid > 0) {
    totalsBody.push([
      { content: 'Amount Paid', styles: { halign: 'right' } },
      { content: formatPdfCurrency(invoice.amount_paid, currency), styles: { halign: 'right' } },
    ]);
    totalsBody.push([
      { content: 'Balance Due', styles: { halign: 'right', fontStyle: 'bold' } },
      {
        content: formatPdfCurrency(remaining, currency),
        styles: { halign: 'right', fontStyle: 'bold' },
      },
    ]);
  }

  // 5. Measure Lower Section (Totals + Amount Words + Tax Summary + Tax Words + Terms/Bank + Consultant + Signature)
  const estTotalsH = totalsBody.length * 6.2;
  const taxRows = buildTaxSummaryRows(invoice);
  if (invoice.gst_mode === 'cgst_sgst' && taxRows.length > 0) {
    const sumCgst = round2(taxRows.reduce((s, r) => s + r.cgstAmount, 0));
    const diffCgst = round2(invoice.cgst_total - sumCgst);
    if (diffCgst !== 0) {
      const last = taxRows[taxRows.length - 1];
      last.cgstAmount = round2(last.cgstAmount + diffCgst);
      last.sgstAmount = round2(last.totalTax - last.cgstAmount);
    }
  }
  const hasTaxSummary = invoice.gst_mode !== 'none';
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  const amountWordsText = sanitizePdfText(amountInWords(invoice.grand_total, currency));
  const amountWordsLines = pdf.splitTextToSize(
    `Amount Chargeable (in words): ${amountWordsText}`,
    CONTENT_WIDTH_MM - 6,
  ) as string[];
  const amountWordsH = Math.max(8, 3.5 + measureTextBlockHeight(amountWordsLines, 8.2));

  const taxWordsText = sanitizePdfText(amountInWords(invoice.gst_total, currency));
  const taxWordsLines = pdf.splitTextToSize(
    `Tax Amount (in words): ${taxWordsText}`,
    CONTENT_WIDTH_MM - 6,
  ) as string[];
  const taxWordsH = hasTaxSummary
    ? Math.max(8, 3.5 + measureTextBlockHeight(taxWordsLines, 8.2))
    : 0;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  const termsText = invoice.notes ?? '';
  const termsLines = termsText.trim()
    ? (pdf.splitTextToSize(sanitizePdfText(termsText.trim()), CONTENT_WIDTH_MM - 6) as string[])
    : [];
  const bankLines = invoice.seller_payment_instructions?.trim()
    ? (pdf.splitTextToSize(sanitizePdfText(invoice.seller_payment_instructions.trim()), CONTENT_WIDTH_MM - 6) as string[])
    : [];
  const termsH = Math.max(12, 7.5 + measureTextBlockHeight(termsLines, 8));
  const bankH = Math.max(12, 7.5 + measureTextBlockHeight(bankLines, 8));
  const termsBankH = termsH + bankH;

  const bannerH = businessSubtitle ? 6.5 : 0;
  const sigH = 22;

  const estTaxSummaryH = hasTaxSummary ? 11 + (taxRows.length + 1) * 5.8 : 0;
  const lowerTotalH =
    estTotalsH + amountWordsH + estTaxSummaryH + taxWordsH + termsBankH + bannerH + sigH;

  const isSinglePage = pdf.getNumberOfPages() === 1 && y + lowerTotalH <= MAX_Y_MM;
  if (!isSinglePage && y + lowerTotalH > MAX_Y_MM) {
    if (pdf.getNumberOfPages() === 1) {
      setOuterBlackStroke(pdf);
      pdf.rect(MARGIN_MM, frameTopY, CONTENT_WIDTH_MM, y - frameTopY);
    }
    pdf.addPage('a4', 'portrait');
    y = MARGIN_MM;
  }

  const lowerStartY = y;

  autoTable(pdf, {
    startY: y,
    margin: { left: MARGIN_MM, right: MARGIN_MM, bottom: MARGIN_MM },
    tableWidth: CONTENT_WIDTH_MM,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.1,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: INNER_BORDER_MM,
      cellPadding: { top: 1.7, right: 1.6, bottom: 1.7, left: 1.6 },
      valign: 'middle',
    },
    body: totalsBody,
    columnStyles: {
      0: { cellWidth: CONTENT_WIDTH_MM - 28, halign: 'right' },
      1: { cellWidth: 28, halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((pdf as any).lastAutoTable?.finalY as number | undefined) ?? y + estTotalsH;

  // Draw Amount Chargeable (in words)
  setInnerBlackStroke(pdf);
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

  if (hasTaxSummary) {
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
        lineWidth: INNER_BORDER_MM,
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
    setInnerBlackStroke(pdf);
    pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, taxWordsH);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    drawTextLines(pdf, taxWordsLines, MARGIN_MM + 3, y + 4.8, 8.2);
    y += taxWordsH;
  }

  // Draw Terms & Notes (Top) and Bank Details (Right Under)
  setInnerBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, termsH);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('Terms & Notes', MARGIN_MM + 3, y + 4.2);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  drawTextLines(pdf, termsLines, MARGIN_MM + 3, y + 8.2, 8);
  y += termsH;

  setInnerBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, bankH);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text("Company's Bank Details", MARGIN_MM + 3, y + 4.2);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  drawTextLines(pdf, bankLines, MARGIN_MM + 3, y + 8.2, 8);
  y += bankH;

  // Draw Consultant Banner (if present)
  if (businessSubtitle) {
    setInnerBlackStroke(pdf);
    pdf.setFillColor(248, 250, 252);
    pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, bannerH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text(businessSubtitle, PAGE_WIDTH_MM / 2, y + 4.5, { align: 'center' });
    y += bannerH;
  }

  // Draw Two-Column Signature Box
  setInnerBlackStroke(pdf);
  pdf.rect(MARGIN_MM, y, CONTENT_WIDTH_MM, sigH);
  pdf.line(MARGIN_MM + halfW, y, MARGIN_MM + halfW, y + sigH);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text("Receiver's Seal & Signature", MARGIN_MM + 3, y + sigH - 3);

  pdf.text(
    `For ${sanitizePdfText(invoice.seller_name)}`,
    MARGIN_MM + CONTENT_WIDTH_MM - 3,
    y + 5,
    { align: 'right' },
  );
  pdf.setFont('helvetica', 'normal');
  pdf.text('Authorised Signatory', MARGIN_MM + CONTENT_WIDTH_MM - 3, y + sigH - 3, {
    align: 'right',
  });

  y += sigH;

  // Bold Outer Border framing the complete invoice
  setOuterBlackStroke(pdf);
  const outerTop = isSinglePage ? frameTopY : lowerStartY;
  pdf.rect(MARGIN_MM, outerTop, CONTENT_WIDTH_MM, y - outerTop);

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
  invoiceElement: HTMLElement,
): Promise<void> {
  const filename = buildDownloadedInvoiceFilename(invoice.invoice_number, invoice.buyer_name);
  if (!invoiceElement.isConnected) {
    throw new Error('Invoice preview is not available for PDF export.');
  }

  await document.fonts?.ready;
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

  const bounds = invoiceElement.getBoundingClientRect();
  if (bounds.width < 1 || bounds.height < 1) {
    throw new Error('Invoice preview has no visible content to export.');
  }

  const targetWidthPx = 794; // A4 width at 96dpi

  const canvas = await html2canvas(invoiceElement, {
    backgroundColor: '#ffffff',
    scale: Math.max(2, Math.min(3, window.devicePixelRatio || 2)),
    useCORS: true,
    logging: false,
    scrollX: 0,
    scrollY: 0,
    windowWidth: Math.max(1024, targetWidthPx),
    onclone: (clonedDoc, clonedEl) => {
      clonedDoc.documentElement.setAttribute('data-theme', 'light');
      clonedDoc.body.style.background = '#ffffff';
      clonedDoc.body.style.margin = '0';

      clonedEl.classList.add('a4-pdf-export');
      clonedEl.style.width = `${targetWidthPx}px`;
      clonedEl.style.maxWidth = `${targetWidthPx}px`;
      clonedEl.style.height = 'auto';
      clonedEl.style.minHeight = '0';
      clonedEl.style.margin = '0';
      clonedEl.style.boxShadow = 'none';
      clonedEl.style.overflow = 'visible';
      clonedEl.style.background = '#ffffff';
      clonedEl.style.color = '#000000';

      for (const node of clonedEl.querySelectorAll('.no-print')) {
        node.remove();
      }

      // Ensure ancestors in the cloned DOM do not clip or constrain the 794px sheet.
      let ancestor = clonedEl.parentElement;
      while (ancestor && ancestor !== clonedDoc.documentElement) {
        ancestor.style.overflow = 'visible';
        ancestor.style.maxWidth = 'none';
        ancestor.style.width = 'auto';
        ancestor.style.padding = '0';
        ancestor.style.margin = '0';
        ancestor.style.background = '#ffffff';
        ancestor = ancestor.parentElement;
      }
    },
  });

  if (!canvas.width || !canvas.height) {
    throw new Error('Invoice preview rendered as an empty image.');
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const exportMarginMm = 8;
  const availableWidth = PAGE_WIDTH_MM - exportMarginMm * 2;
  const availableHeight = PAGE_HEIGHT_MM - exportMarginMm * 2;
  const ratio = Math.min(availableWidth / canvas.width, availableHeight / canvas.height);
  const imageWidth = canvas.width * ratio;
  const imageHeight = canvas.height * ratio;
  const offsetX = (PAGE_WIDTH_MM - imageWidth) / 2;

  pdf.addImage(
    canvas.toDataURL('image/png'),
    'PNG',
    offsetX,
    exportMarginMm,
    imageWidth,
    imageHeight,
    undefined,
    'FAST',
  );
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
  const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
  if (!opened) {
    throw new Error(
      `Downloaded ${filename}, but your browser blocked opening WhatsApp. Please allow popups and attach the PDF manually.`,
    );
  }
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
    let settled = false;
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.border = 'none';
    iframe.src = blobUrl;

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(fallbackTimer);
      setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(blobUrl);
      }, 60_000);
      resolve();
    };

    const fallbackTimer = window.setTimeout(() => {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      finish();
    }, 5_000);

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.open(blobUrl, '_blank', 'noopener,noreferrer');
      } finally {
        finish();
      }
    };

    iframe.onerror = () => {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      finish();
    };

    document.body.appendChild(iframe);
  });
}
