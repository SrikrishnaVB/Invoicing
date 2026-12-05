import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const MARGIN_MM = 10;
const PRINTABLE_WIDTH_MM = A4_WIDTH_MM - MARGIN_MM * 2; // 190mm
const MAX_SINGLE_PAGE_CONTENT_MM = A4_HEIGHT_MM - MARGIN_MM * 2; // 277mm
const TARGET_SINGLE_PAGE_CONTENT_MM = 260; // Bottom edge at 10mm + 260mm = 270mm (~91% down 297mm A4 page)
const RENDER_WIDTH_PX = 794; // 210mm at 96dpi
const PX_TO_MM = PRINTABLE_WIDTH_MM / RENDER_WIDTH_PX;

function prepareClone(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.style.width = `${RENDER_WIDTH_PX}px`;
  clone.style.maxWidth = `${RENDER_WIDTH_PX}px`;
  clone.style.margin = '0';
  clone.style.padding = '0';
  clone.style.border = 'none';
  clone.style.boxShadow = 'none';
  clone.style.background = '#ffffff';
  clone.style.position = 'fixed';
  clone.style.left = '-10000px';
  clone.style.top = '0';
  clone.style.zIndex = '-1';

  for (const el of clone.querySelectorAll('.no-print')) {
    el.remove();
  }

  return clone;
}

async function renderElementToCanvas(el: HTMLElement): Promise<HTMLCanvasElement> {
  return html2canvas(el, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
    width: RENDER_WIDTH_PX,
    windowWidth: RENDER_WIDTH_PX,
  });
}

function addCanvasToPdfPage(
  pdf: jsPDF,
  canvas: HTMLCanvasElement,
  isFirstPage: boolean,
): void {
  if (!isFirstPage) {
    pdf.addPage('a4', 'portrait');
  }
  const imgData = canvas.toDataURL('image/jpeg', 0.92);
  const heightMm = (canvas.height * PRINTABLE_WIDTH_MM) / canvas.width;
  pdf.addImage(imgData, 'JPEG', MARGIN_MM, MARGIN_MM, PRINTABLE_WIDTH_MM, heightMm, undefined, 'FAST');
}

/**
 * Builds a jsPDF document for the invoice sheet element.
 * Shared by both Download PDF and Print so they produce the exact same layout.
 * - Single-page invoices: A4 portrait (210x297mm) with outer border extended
 *   to ~91% down the page.
 * - Long invoices: Multi-page A4 (210x297mm) with natural row breaks,
 *   repeated invoice heading, repeated table headers, and totals + signature
 *   kept together.
 */
export async function buildInvoicePdf(sourceElement: HTMLElement): Promise<jsPDF> {
  const measureClone = prepareClone(sourceElement);
  document.body.appendChild(measureClone);

  try {
    const totalHeightMm = measureClone.scrollHeight * PX_TO_MM;

    // Case 1: Fits on a single A4 portrait page (210 x 297 mm)
    if (totalHeightMm <= MAX_SINGLE_PAGE_CONTENT_MM) {
      measureClone.classList.add('a4-pdf-single-page');

      let canvas = await renderElementToCanvas(measureClone);
      let renderedHeightMm = (canvas.height * PRINTABLE_WIDTH_MM) / canvas.width;

      // If still shorter than target single-page height, extend .a4-page-body
      // so the invoice outer border reaches ~88-91% down the A4 page.
      if (renderedHeightMm < TARGET_SINGLE_PAGE_CONTENT_MM) {
        const bodyEl = measureClone.querySelector('.a4-page-body') as HTMLElement | null;
        if (bodyEl) {
          const shortfallPx = Math.floor(
            (TARGET_SINGLE_PAGE_CONTENT_MM - renderedHeightMm) / PX_TO_MM,
          );
          bodyEl.style.minHeight = `${bodyEl.offsetHeight + shortfallPx}px`;
          canvas = await renderElementToCanvas(measureClone);
          renderedHeightMm = (canvas.height * PRINTABLE_WIDTH_MM) / canvas.width;
        }
      }

      if (renderedHeightMm > MAX_SINGLE_PAGE_CONTENT_MM) {
        renderedHeightMm = MAX_SINGLE_PAGE_CONTENT_MM;
      }

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      pdf.addImage(
        imgData,
        'JPEG',
        MARGIN_MM,
        MARGIN_MM,
        PRINTABLE_WIDTH_MM,
        renderedHeightMm,
        undefined,
        'FAST',
      );
      return pdf;
    }

    // Case 2: Long invoice -> paginate cleanly onto standard A4 portrait pages
    const maxPagePx = Math.floor(MAX_SINGLE_PAGE_CONTENT_MM / PX_TO_MM);
    const headerEl = measureClone.querySelector('.a4-repeat-header') as HTMLElement | null;
    const metaEl = measureClone.querySelector('.a4-meta-2col') as HTMLElement | null;
    const addressEl = measureClone.querySelector('.a4-address-grid') as HTMLElement | null;
    const tableHeadEl = measureClone.querySelector('.a4-items-table thead') as HTMLElement | null;
    const rowEls = Array.from(
      measureClone.querySelectorAll('.a4-items-table tbody tr'),
    ) as HTMLElement[];
    const bottomEl = measureClone.querySelector('.a4-final-block') as HTMLElement | null;

    const headerPx = headerEl?.offsetHeight ?? 0;
    const metaPx = metaEl?.offsetHeight ?? 0;
    const addressPx = addressEl?.offsetHeight ?? 0;
    const tableHeadPx = tableHeadEl?.offsetHeight ?? 0;
    const bottomPx = bottomEl?.offsetHeight ?? 0;
    const rowHeights = rowEls.map((r) => r.offsetHeight);

    const pages: Array<{ rowIndices: number[]; includeMeta: boolean; includeBottom: boolean }> = [];
    let currentRows: number[] = [];
    let currentPx = headerPx + metaPx + addressPx + tableHeadPx;
    let isFirst = true;

    for (let i = 0; i < rowEls.length; i++) {
      const rh = rowHeights[i];
      if (currentRows.length > 0 && currentPx + rh > maxPagePx) {
        pages.push({ rowIndices: currentRows, includeMeta: isFirst, includeBottom: false });
        isFirst = false;
        currentRows = [i];
        currentPx = headerPx + tableHeadPx + rh;
      } else {
        currentRows.push(i);
        currentPx += rh;
      }
    }

    // Place bottom totals+signature block on last page if it fits, else add a final page
    if (currentPx + bottomPx <= maxPagePx) {
      pages.push({ rowIndices: currentRows, includeMeta: isFirst, includeBottom: true });
    } else {
      pages.push({ rowIndices: currentRows, includeMeta: isFirst, includeBottom: false });
      pages.push({ rowIndices: [], includeMeta: false, includeBottom: true });
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    for (let p = 0; p < pages.length; p++) {
      const spec = pages[p];
      const pageClone = prepareClone(sourceElement);

      if (!spec.includeMeta) {
        pageClone.querySelector('.a4-meta-2col')?.remove();
        pageClone.querySelector('.a4-address-grid')?.remove();
      }

      if (!spec.includeBottom) {
        pageClone.querySelector('.a4-final-block')?.remove();
      }

      const tbody = pageClone.querySelector('.a4-items-table tbody');
      if (tbody) {
        const clonedRows = Array.from(tbody.querySelectorAll('tr'));
        if (spec.rowIndices.length === 0) {
          pageClone.querySelector('.a4-table-wrap')?.remove();
        } else {
          const keepSet = new Set(spec.rowIndices);
          clonedRows.forEach((tr, idx) => {
            if (!keepSet.has(idx)) tr.remove();
          });
        }
      }

      document.body.appendChild(pageClone);
      try {
        const canvas = await renderElementToCanvas(pageClone);
        addCanvasToPdfPage(pdf, canvas, p === 0);
      } finally {
        pageClone.remove();
      }
    }

    return pdf;
  } finally {
    measureClone.remove();
  }
}

export async function buildInvoicePdfBlob(sourceElement: HTMLElement): Promise<Blob> {
  const pdf = await buildInvoicePdf(sourceElement);
  return pdf.output('blob');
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

export async function downloadInvoicePdf(
  sourceElement: HTMLElement,
  invoiceNumber: string,
  companyName: string,
): Promise<void> {
  const filename = buildDownloadedInvoiceFilename(invoiceNumber, companyName);
  const pdf = await buildInvoicePdf(sourceElement);
  pdf.save(filename);
}

export interface WhatsAppShareResult {
  mode: 'native-share' | 'download-and-wa';
  filename: string;
}

/**
 * Shares the generated A4 invoice PDF to WhatsApp.
 * On mobile / supported browsers with Web Share API file sharing, opens the
 * native share sheet with the PDF attached directly. On desktop browsers
 * without file share support, downloads the PDF and opens WhatsApp with a
 * pre-filled message so the user can drop the file in the chat.
 */
export async function shareInvoicePdfToWhatsApp(
  sourceElement: HTMLElement,
  options: {
    invoiceNumber: string;
    buyerName: string;
    formattedAmount: string;
    invoiceDate?: string;
    cloudUrl?: string | null;
  },
): Promise<WhatsAppShareResult> {
  const filename = buildDownloadedInvoiceFilename(
    options.invoiceNumber,
    options.buyerName,
  );
  const pdf = await buildInvoicePdf(sourceElement);
  const blob = pdf.output('blob');
  const file = new File([blob], filename, { type: 'application/pdf' });

  const messageLines = [
    `Tax Invoice ${options.invoiceNumber}`,
    `Customer: ${options.buyerName}`,
    options.invoiceDate ? `Date: ${options.invoiceDate}` : null,
    `Amount: ${options.formattedAmount}`,
    options.cloudUrl ? `PDF Link: ${options.cloudUrl}` : null,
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
      title: `Invoice ${options.invoiceNumber}`,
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
 * Download PDF produce identical output without browser headers, dates,
 * page titles, URLs, or page numbers.
 */
export async function printInvoicePdf(sourceElement: HTMLElement): Promise<void> {
  const pdf = await buildInvoicePdf(sourceElement);
  const blob = pdf.output('blob');
  const blobUrl = URL.createObjectURL(blob);

  await new Promise<void>((resolve) => {
    const existing = document.getElementById('invoice-print-iframe');
    if (existing) {
      existing.remove();
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'invoice-print-iframe';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let settled = false;
    const cleanup = () => {
      setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(blobUrl);
      }, 60_000);
      if (!settled) {
        settled = true;
        resolve();
      }
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Fallback if embedded PDF print is blocked in a restricted environment
        window.print();
      } finally {
        cleanup();
      }
    };

    iframe.onerror = () => {
      cleanup();
      window.print();
    };

    iframe.src = blobUrl;
    document.body.appendChild(iframe);
  });
}
