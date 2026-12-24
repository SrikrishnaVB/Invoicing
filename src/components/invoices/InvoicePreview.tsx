import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  MessageCircle,
  Printer,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { INVOICE_STATUS_LABELS } from '../../data/sampleDashboard';
import type { CloudProvider, Invoice } from '../../types/domain';
import { amountInWords, formatCurrency } from '../../utils/currency';
import { formatInvoiceDate } from '../../utils/dateFormat';
import {
  downloadInvoicePdf,
  printInvoicePdf,
  shareInvoicePdfToWhatsApp,
} from '../../utils/invoicePdf';
import { getRemainingBalance } from '../../utils/invoiceTotals';

interface InvoicePreviewProps {
  invoice: Invoice;
  companyBusinessSubtitle?: string;
  pendingUploadProvider?: CloudProvider | null;
  onUploadCloud?: (
    sheetEl: HTMLElement,
    invoice: Invoice,
    provider: CloudProvider,
  ) => Promise<void>;
  onBack: () => void;
  onEditDraft?: (invoice: Invoice) => void;
  onEditIssued?: (invoice: Invoice) => void;
  onRecordPayment?: (invoice: Invoice) => void;
  onCancelInvoice?: (invoice: Invoice) => void;
  onArchive?: (invoice: Invoice) => void;
  onRestore?: (invoice: Invoice) => void;
  onDeletePermanently?: (invoice: Invoice) => void;
}

export function InvoicePreview({
  invoice,
  companyBusinessSubtitle,
  pendingUploadProvider,
  onUploadCloud,
  onBack,
  onEditDraft,
  onEditIssued,
  onRecordPayment,
  onCancelInvoice,
  onArchive,
  onRestore,
  onDeletePermanently,
}: InvoicePreviewProps) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [printingPdf, setPrintingPdf] = useState(false);
  const [sharingWhatsApp, setSharingWhatsApp] = useState(false);
  const [whatsAppNotice, setWhatsAppNotice] = useState<string | null>(null);
  const [uploadingCloud, setUploadingCloud] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [expandedActivityIds, setExpandedActivityIds] = useState<Record<string, boolean>>({});
  const triggeredAutoUploadRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingUploadProvider || !onUploadCloud || !sheetRef.current) return;
    const key = `${invoice.id}:${pendingUploadProvider}`;
    if (triggeredAutoUploadRef.current === key) return;
    triggeredAutoUploadRef.current = key;

    const el = sheetRef.current;
    setUploadingCloud(true);
    void onUploadCloud(el, invoice, pendingUploadProvider).finally(() => {
      setUploadingCloud(false);
    });
  }, [pendingUploadProvider, onUploadCloud, invoice]);

  const handleUploadAction = async () => {
    if (!sheetRef.current || !onUploadCloud || uploadingCloud) return;
    setUploadingCloud(true);
    try {
      await onUploadCloud(sheetRef.current, invoice, 'zoho_workdrive');
    } finally {
      setUploadingCloud(false);
    }
  };

  const currency = invoice.currency_code || 'INR';

  const handleDownloadPdf = async () => {
    if (downloadingPdf || printingPdf || sharingWhatsApp) return;
    setDownloadingPdf(true);
    setPdfError(null);
    try {
      if (!sheetRef.current) throw new Error('Invoice preview is not available for PDF export.');
      await downloadInvoicePdf(invoice, sheetRef.current);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to export invoice PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintPdf = async () => {
    if (downloadingPdf || printingPdf || sharingWhatsApp) return;
    setPrintingPdf(true);
    setPdfError(null);
    try {
      await printInvoicePdf(invoice, companyBusinessSubtitle);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to open print preview.');
    } finally {
      setPrintingPdf(false);
    }
  };

  const handleShareWhatsApp = async () => {
    if (downloadingPdf || printingPdf || sharingWhatsApp) return;
    setSharingWhatsApp(true);
    setWhatsAppNotice(null);
    try {
      const result = await shareInvoicePdfToWhatsApp(invoice, {
        formattedAmount: formatCurrency(invoice.grand_total, currency),
        invoiceDate: formatInvoiceDate(invoice.invoice_date),
        companyBusinessSubtitle,
      });
      if (result.mode === 'download-and-wa') {
        setWhatsAppNotice(
          `Downloaded ${result.filename} and opened WhatsApp. Attach the downloaded PDF in your chat to send it.`,
        );
      } else {
        setWhatsAppNotice(`Shared ${result.filename} to WhatsApp.`);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setWhatsAppNotice(
        error instanceof Error
          ? error.message
          : 'Could not share invoice PDF to WhatsApp.',
      );
    } finally {
      setSharingWhatsApp(false);
    }
  };
  const remaining = getRemainingBalance(invoice.grand_total, invoice.amount_paid);
  const canPayOrCancel =
    invoice.status === 'sent' ||
    invoice.status === 'partially_paid' ||
    invoice.status === 'overdue';

  const shipToName = invoice.ship_to_name?.trim() || invoice.buyer_name;
  const shipToAddress = invoice.ship_to_address?.trim() || invoice.buyer_billing_address;
  const businessSubtitle = (
    invoice.seller_business_subtitle ||
    companyBusinessSubtitle ||
    ''
  ).trim();

  const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

  const nonZeroRates = Array.from(
    new Set(
      invoice.items
        .map((item) => (invoice.gst_mode === 'none' ? 0 : Number(item.gst_rate) || 0))
        .filter((rate) => rate > 0),
    ),
  );
  const singleGstRate = nonZeroRates.length === 1 ? nonZeroRates[0] : null;
  const halfSingleRate = singleGstRate !== null ? round2(singleGstRate / 2) : null;

  interface TaxSummaryRow {
    key: string;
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

  const taxSummaryMap = new Map<string, TaxSummaryRow>();
  for (const item of invoice.items) {
    const hsnSac = (item.hsn_sac ?? '').trim() || '—';
    const rate = invoice.gst_mode === 'none' ? 0 : Number(item.gst_rate) || 0;
    const key = `${hsnSac}__${rate}`;
    const taxable = Number(item.taxable_amount) || 0;
    const gstAmt = invoice.gst_mode === 'none' ? 0 : Number(item.gst_amount) || 0;
    const cgstAmt = invoice.gst_mode === 'cgst_sgst' ? round2(gstAmt / 2) : 0;
    const sgstAmt = invoice.gst_mode === 'cgst_sgst' ? round2(gstAmt - cgstAmt) : 0;
    const igstAmt = invoice.gst_mode === 'igst' ? gstAmt : 0;

    const existing = taxSummaryMap.get(key);
    if (existing) {
      existing.taxableValue = round2(existing.taxableValue + taxable);
      existing.cgstAmount = round2(existing.cgstAmount + cgstAmt);
      existing.sgstAmount = round2(existing.sgstAmount + sgstAmt);
      existing.igstAmount = round2(existing.igstAmount + igstAmt);
      existing.totalTax = round2(existing.totalTax + gstAmt);
    } else {
      taxSummaryMap.set(key, {
        key,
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
  const taxSummaryRows = Array.from(taxSummaryMap.values());
  // Reconcile last CGST/SGST row to invoice aggregate totals so columns always sum exactly.
  if (invoice.gst_mode === 'cgst_sgst' && taxSummaryRows.length > 0) {
    const sumCgst = round2(taxSummaryRows.reduce((s, r) => s + r.cgstAmount, 0));
    const diffCgst = round2(invoice.cgst_total - sumCgst);
    if (diffCgst !== 0) {
      const last = taxSummaryRows[taxSummaryRows.length - 1];
      last.cgstAmount = round2(last.cgstAmount + diffCgst);
      last.sgstAmount = round2(last.totalTax - last.cgstAmount);
    }
  }

  return (
    <div>
      <div className="page-header no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back</span>
          </button>
          <div>
            <h2>Invoice {invoice.invoice_number}</h2>
            <p className="page-subtitle">
              {invoice.status === 'draft'
                ? 'Draft invoice (editable)'
                : invoice.status === 'cancelled'
                  ? 'Cancelled invoice (locked)'
                  : 'Issued invoice (snapshot preserved)'}
              {' · '}Last updated {new Date(invoice.updated_at).toLocaleString()}
            </p>
          </div>
        </div>

        <div className="button-row">
          {invoice.status === 'draft' && onEditDraft && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onEditDraft(invoice)}
            >
              <Edit3 size={15} aria-hidden="true" />
              <span>Edit Draft</span>
            </button>
          )}
          {invoice.status !== 'draft' && invoice.status !== 'cancelled' && onEditIssued && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onEditIssued(invoice)}
            >
              <Edit3 size={15} aria-hidden="true" />
              <span>Edit Issued Invoice</span>
            </button>
          )}
          {canPayOrCancel && onRecordPayment && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onRecordPayment(invoice)}
            >
              <CreditCard size={15} aria-hidden="true" />
              <span>Record Payment</span>
            </button>
          )}
          {canPayOrCancel && onCancelInvoice && !invoice.archived_at && (
            <button
              type="button"
              className="btn btn-ghost btn-danger-text"
              onClick={() => onCancelInvoice(invoice)}
            >
              <Ban size={15} aria-hidden="true" />
              <span>Cancel Invoice</span>
            </button>
          )}
          {invoice.archived_at && onRestore ? (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onRestore(invoice)}
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>Restore</span>
            </button>
          ) : (
            invoice.status !== 'draft' &&
            invoice.status !== 'cancelled' &&
            onArchive && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => onArchive(invoice)}
              >
                <Archive size={15} aria-hidden="true" />
                <span>Archive</span>
              </button>
            )
          )}
          {onDeletePermanently && (
            <button
              type="button"
              className="btn btn-ghost btn-danger-text"
              onClick={() => onDeletePermanently(invoice)}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>Delete Permanently</span>
            </button>
          )}
          {invoice.status !== 'draft' && invoice.status !== 'cancelled' && onUploadCloud && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void handleUploadAction()}
              disabled={downloadingPdf || printingPdf || uploadingCloud}
            >
              <Cloud size={15} aria-hidden="true" />
              <span>
                {uploadingCloud
                  ? 'Uploading...'
                  : invoice.cloud_upload_status === 'uploaded'
                    ? 'Upload latest PDF'
                    : invoice.cloud_upload_status === 'failed'
                      ? 'Retry WorkDrive Upload'
                      : 'Upload to Zoho WorkDrive'}
              </span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleDownloadPdf()}
            disabled={downloadingPdf || printingPdf || sharingWhatsApp}
          >
            <Download size={15} aria-hidden="true" />
            <span>{downloadingPdf ? 'Generating PDF...' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void handleShareWhatsApp()}
            disabled={downloadingPdf || printingPdf || sharingWhatsApp}
            title="Share invoice PDF via WhatsApp"
          >
            <MessageCircle size={15} aria-hidden="true" />
            <span>{sharingWhatsApp ? 'Preparing PDF...' : 'Share to WhatsApp'}</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void handlePrintPdf()}
            disabled={downloadingPdf || printingPdf || sharingWhatsApp}
          >
            <Printer size={15} aria-hidden="true" />
            <span>{printingPdf ? 'Preparing Print...' : 'Print'}</span>
          </button>
        </div>
      </div>

      {pdfError && (
        <div
          className="alert-box alert-danger no-print"
          role="alert"
          style={{
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>{pdfError}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPdfError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {whatsAppNotice && (
        <div
          className="alert-box alert-info no-print"
          role="status"
          style={{
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>{whatsAppNotice}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setWhatsAppNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {(uploadingCloud ||
        invoice.cloud_upload_status === 'uploaded' ||
        invoice.cloud_upload_status === 'failed') && (
        <div
          className={`alert-box no-print ${
            uploadingCloud
              ? 'alert-warning'
              : invoice.cloud_upload_status === 'uploaded'
                ? 'alert-success'
                : 'alert-danger'
          }`}
          role="status"
          style={{ marginBottom: 16 }}
        >
          {uploadingCloud ? (
            <Cloud size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          ) : invoice.cloud_upload_status === 'uploaded' ? (
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          ) : (
            <CloudOff size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, width: '100%' }}>
            <div>
              {uploadingCloud ? (
                <span>
                  Uploading final PDF copy to <strong>Zoho WorkDrive</strong>...
                </span>
              ) : invoice.cloud_upload_status === 'uploaded' ? (
                <span>
                  PDF copy uploaded to <strong>Zoho WorkDrive</strong>
                  {invoice.cloud_folder_name ? ` (${invoice.cloud_folder_name})` : ''}
                  {invoice.cloud_uploaded_at
                    ? ` · ${new Date(invoice.cloud_uploaded_at).toLocaleString()}`
                    : ''}
                </span>
              ) : (
                <span>
                  <strong>Zoho WorkDrive upload failed</strong>
                  {invoice.cloud_upload_error ? `: ${invoice.cloud_upload_error}` : ''}
                </span>
              )}
            </div>
            <div className="button-row">
              {!uploadingCloud &&
                invoice.cloud_upload_status === 'uploaded' &&
                invoice.cloud_file_url && (
                  <a
                    href={invoice.cloud_file_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-ghost btn-sm"
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                    <span>Open in Zoho WorkDrive</span>
                  </a>
                )}
              {!uploadingCloud && invoice.cloud_upload_status === 'uploaded' && onUploadCloud && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleUploadAction()}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  <span>Upload latest PDF</span>
                </button>
              )}
              {!uploadingCloud && invoice.cloud_upload_status === 'failed' && onUploadCloud && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleUploadAction()}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  <span>Retry Upload</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <article ref={sheetRef} className="a4-invoice-sheet a4-ref-sheet">
        <div className="a4-top-title-bar">
          <div className="a4-tax-invoice-centered">TAX INVOICE</div>
          <div className="a4-top-status no-print">
            <span className={`status-badge status-${invoice.status}`}>
              {INVOICE_STATUS_LABELS[invoice.status]}
            </span>
          </div>
        </div>

        <div className="a4-outer-frame">
          {/* 1. Header: Large Left Company Area + Right Invoice/Dispatch Details Block */}
          <section className="a4-ref-header-grid">
            <div className="a4-ref-seller-col">
              <h2 className="a4-company-name">{invoice.seller_name}</h2>
              {invoice.seller_address && (
                <p className="a4-text-line">{invoice.seller_address}</p>
              )}
              {invoice.seller_contact && (
                <p className="a4-text-line">{invoice.seller_contact}</p>
              )}
              {(invoice.seller_gstin || invoice.seller_msme_number) && (
                <div className="a4-seller-ids">
                  {invoice.seller_gstin && (
                    <span>
                      <strong>GSTIN:</strong>{' '}
                      <span className="mono">{invoice.seller_gstin}</span>
                    </span>
                  )}
                  {invoice.seller_msme_number && (
                    <span>
                      <strong>MSME / Udyam:</strong>{' '}
                      <span className="mono">{invoice.seller_msme_number}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="a4-ref-meta-grid">
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">Invoice Number</span>
                <span className="a4-ref-val mono">{invoice.invoice_number}</span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">Invoice Date</span>
                <span className="a4-ref-val">{formatInvoiceDate(invoice.invoice_date)}</span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">P.O. Number</span>
                <span className="a4-ref-val mono">{invoice.po_number?.trim() || '\u00A0'}</span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">P.O. Date</span>
                <span className="a4-ref-val">
                  {invoice.po_date?.trim() ? formatInvoiceDate(invoice.po_date) : '\u00A0'}
                </span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">Dispatched Through</span>
                <span className="a4-ref-val">
                  {invoice.dispatched_through?.trim() || '\u00A0'}
                </span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">Destination</span>
                <span className="a4-ref-val">{invoice.destination?.trim() || '\u00A0'}</span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">E-Way Bill Number</span>
                <span className="a4-ref-val mono">
                  {invoice.eway_bill_number?.trim() || '\u00A0'}
                </span>
              </div>
              <div className="a4-ref-meta-cell">
                <span className="a4-ref-label">Vehicle Number</span>
                <span className="a4-ref-val mono">
                  {invoice.vehicle_number?.trim() || '\u00A0'}
                </span>
              </div>
            </div>
          </section>

          {/* 2. Side-by-Side BILLED TO & SHIPPED TO */}
          <section className="a4-address-grid">
            <div className="a4-address-box">
              <div className="a4-box-heading">BILLED TO</div>
              <div className="a4-party-name">{invoice.buyer_name || '\u00A0'}</div>
              {invoice.buyer_billing_address && (
                <p className="a4-text-line">{invoice.buyer_billing_address}</p>
              )}
              {invoice.buyer_contact_person && (
                <p className="a4-text-line">Attn: {invoice.buyer_contact_person}</p>
              )}
              {(invoice.buyer_phone || invoice.buyer_email) && (
                <p className="a4-text-line">
                  {[invoice.buyer_phone, invoice.buyer_email].filter(Boolean).join(' · ')}
                </p>
              )}
              {invoice.buyer_gstin && (
                <p className="a4-text-line">
                  <strong>GSTIN:</strong> <span className="mono">{invoice.buyer_gstin}</span>
                </p>
              )}
            </div>

            <div className="a4-address-box">
              <div className="a4-box-heading">SHIPPED TO</div>
              <div className="a4-party-name">{shipToName || '\u00A0'}</div>
              {shipToAddress && <p className="a4-text-line">{shipToAddress}</p>}
              {invoice.buyer_gstin && (
                <p className="a4-text-line">
                  <strong>GSTIN:</strong> <span className="mono">{invoice.buyer_gstin}</span>
                </p>
              )}
              {invoice.place_of_supply && (
                <p className="a4-text-line">
                  <strong>Place of Supply:</strong> {invoice.place_of_supply}
                </p>
              )}
            </div>
          </section>

          {/* 3. Item Table (extends close to bottom of page) */}
          <div className="a4-table-wrap a4-ref-items-wrap">
            <table className="a4-items-table a4-ref-items-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>Sl. No.</th>
                  <th>Description</th>
                  <th style={{ width: 66 }}>HSN/SAC</th>
                  <th className="text-right" style={{ width: 50 }}>
                    GST Rate
                  </th>
                  <th className="text-right" style={{ width: 50 }}>
                    Quantity
                  </th>
                  <th className="text-right" style={{ width: 76 }}>
                    Rate
                  </th>
                  <th style={{ width: 44 }}>Unit</th>
                  <th className="text-right" style={{ width: 84 }}>
                    Total Basic
                  </th>
                  <th className="text-right" style={{ width: 88 }}>
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {invoice.items.map((item, idx) => (
                  <tr key={item.id ?? idx}>
                    <td>{idx + 1}</td>
                    <td>
                      <div>{item.description}</div>
                      {item.discount_amount > 0 && (
                        <div className="a4-item-discount">
                          Less Discount: -{formatCurrency(item.discount_amount, currency)}
                        </div>
                      )}
                    </td>
                    <td className="mono">{item.hsn_sac || ''}</td>
                    <td className="text-right mono">
                      {invoice.gst_mode === 'none' ? '0%' : `${item.gst_rate}%`}
                    </td>
                    <td className="text-right mono">{item.quantity}</td>
                    <td className="text-right mono">
                      {formatCurrency(item.unit_price, currency)}
                    </td>
                    <td>{item.unit || ''}</td>
                    <td className="text-right mono">
                      {formatCurrency(item.taxable_amount, currency)}
                    </td>
                    <td className="text-right mono">
                      {formatCurrency(item.line_total, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <table className="a4-items-table a4-items-totals-rows">
              <tbody>
                <tr>
                  <td className="text-right a4-sum-label">Total Basic</td>
                  <td className="text-right mono a4-sum-val">
                    {formatCurrency(invoice.taxable_total, currency)}
                  </td>
                </tr>
                {invoice.gst_mode === 'cgst_sgst' && (
                  <>
                    <tr>
                      <td className="text-right a4-sum-label">
                        CGST{halfSingleRate !== null ? ` (${halfSingleRate}%)` : ''}
                      </td>
                      <td className="text-right mono a4-sum-val">
                        {formatCurrency(invoice.cgst_total, currency)}
                      </td>
                    </tr>
                    <tr>
                      <td className="text-right a4-sum-label">
                        SGST{halfSingleRate !== null ? ` (${halfSingleRate}%)` : ''}
                      </td>
                      <td className="text-right mono a4-sum-val">
                        {formatCurrency(invoice.sgst_total, currency)}
                      </td>
                    </tr>
                  </>
                )}
                {invoice.gst_mode === 'igst' && (
                  <tr>
                    <td className="text-right a4-sum-label">
                      IGST{singleGstRate !== null ? ` (${singleGstRate}%)` : ''}
                    </td>
                    <td className="text-right mono a4-sum-val">
                      {formatCurrency(invoice.igst_total, currency)}
                    </td>
                  </tr>
                )}
                <tr className="a4-grand-total-row">
                  <td className="text-right a4-sum-label">Total</td>
                  <td className="text-right mono a4-sum-val">
                    {formatCurrency(invoice.grand_total, currency)}
                  </td>
                </tr>
                {invoice.amount_paid > 0 && (
                  <>
                    <tr>
                      <td className="text-right a4-sum-label">Amount Paid</td>
                      <td className="text-right mono a4-sum-val">
                        {formatCurrency(invoice.amount_paid, currency)}
                      </td>
                    </tr>
                    <tr>
                      <td className="text-right a4-sum-label">Balance Due</td>
                      <td className="text-right mono a4-sum-val">
                        {formatCurrency(remaining, currency)}
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>

          {/* 4. Amount Chargeable in Words */}
          <div className="a4-words-strip">
            <span className="a4-box-heading" style={{ marginBottom: 0 }}>
              Amount Chargeable (in words):
            </span>{' '}
            <span className="a4-words-inline">
              {amountInWords(invoice.grand_total, currency)}
            </span>
          </div>

          {/* 5. Tax Summary Table + Tax Amount in Words */}
          <div className="a4-final-block">
            {invoice.gst_mode !== 'none' && (
              <>
                <table className="a4-tax-summary-table">
              <thead>
                <tr>
                  <th rowSpan={2}>HSN/SAC</th>
                  <th rowSpan={2} className="text-right">
                    Taxable Value
                  </th>
                  {invoice.gst_mode === 'igst' ? (
                    <th colSpan={2} className="text-center">
                      Integrated Tax (IGST)
                    </th>
                  ) : (
                    <>
                      <th colSpan={2} className="text-center">
                        Central Tax (CGST)
                      </th>
                      <th colSpan={2} className="text-center">
                        State Tax (SGST)
                      </th>
                    </>
                  )}
                  <th rowSpan={2} className="text-right">
                    Total Tax Amount
                  </th>
                </tr>
                <tr>
                  {invoice.gst_mode === 'igst' ? (
                    <>
                      <th className="text-right">Rate</th>
                      <th className="text-right">Amount</th>
                    </>
                  ) : (
                    <>
                      <th className="text-right">Rate</th>
                      <th className="text-right">Amount</th>
                      <th className="text-right">Rate</th>
                      <th className="text-right">Amount</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {taxSummaryRows.map((row) => (
                  <tr key={row.key}>
                    <td className="mono">{row.hsnSac}</td>
                    <td className="text-right mono">
                      {formatCurrency(row.taxableValue, currency)}
                    </td>
                    {invoice.gst_mode === 'igst' ? (
                      <>
                        <td className="text-right mono">{row.igstRate}%</td>
                        <td className="text-right mono">
                          {formatCurrency(row.igstAmount, currency)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="text-right mono">{row.cgstRate}%</td>
                        <td className="text-right mono">
                          {formatCurrency(row.cgstAmount, currency)}
                        </td>
                        <td className="text-right mono">{row.sgstRate}%</td>
                        <td className="text-right mono">
                          {formatCurrency(row.sgstAmount, currency)}
                        </td>
                      </>
                    )}
                    <td className="text-right mono">
                      {formatCurrency(row.totalTax, currency)}
                    </td>
                  </tr>
                ))}
                <tr className="a4-tax-summary-total">
                  <td>Total</td>
                  <td className="text-right mono">
                    {formatCurrency(invoice.taxable_total, currency)}
                  </td>
                  {invoice.gst_mode === 'igst' ? (
                    <>
                      <td />
                      <td className="text-right mono">
                        {formatCurrency(invoice.igst_total, currency)}
                      </td>
                    </>
                  ) : (
                    <>
                      <td />
                      <td className="text-right mono">
                        {formatCurrency(invoice.cgst_total, currency)}
                      </td>
                      <td />
                      <td className="text-right mono">
                        {formatCurrency(invoice.sgst_total, currency)}
                      </td>
                    </>
                  )}
                  <td className="text-right mono">
                    {formatCurrency(invoice.gst_total, currency)}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="a4-words-strip">
              <span className="a4-box-heading" style={{ marginBottom: 0 }}>
                Tax Amount (in words):
              </span>{' '}
              <span className="a4-words-inline">
                {amountInWords(invoice.gst_total, currency)}
              </span>
            </div>
              </>
            )}

            {/* 6. Terms/Notes & Bank Details */}
            <section className="a4-ref-footer-details">
              <div className="a4-ref-terms-col">
                <div className="a4-box-heading">Terms &amp; Notes</div>
                <p className="a4-text-line" style={{ whiteSpace: 'pre-line' }}>
                  {invoice.notes ?? ''}
                </p>
              </div>

              <div className="a4-ref-bank-col">
                <div className="a4-box-heading">Company&apos;s Bank Details</div>
                {invoice.seller_payment_instructions?.trim() && (
                  <p className="a4-text-line a4-bank-details">
                    {invoice.seller_payment_instructions}
                  </p>
                )}
              </div>
            </section>

            {/* 7. Editable Company Subtitle Banner + Two-Column Signature Area */}
            <section className="a4-signature-section">
              {businessSubtitle && (
                <div className="a4-signature-banner">{businessSubtitle}</div>
              )}
              <div className="a4-signature-cols">
                <div className="a4-sig-col a4-sig-left">
                  <div className="a4-sig-bottom-label">
                    Receiver&apos;s Seal &amp; Signature
                  </div>
                </div>
                <div className="a4-sig-col a4-sig-right">
                  <div className="a4-signature-for">For {invoice.seller_name}</div>
                  <div className="a4-sig-bottom-label">Authorised Signatory</div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </article>

      <div className="settings-grid no-print" style={{ marginTop: 20 }}>
        <section className="card">
          <div className="table-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CreditCard size={16} aria-hidden="true" />
              <h3>Recorded Payments</h3>
            </div>
            <span className="sample-tag">{invoice.payments?.length ?? 0}</span>
          </div>
          <div className="card-body">
            {!invoice.payments || invoice.payments.length === 0 ? (
              <p className="page-subtitle">No payments recorded yet.</p>
            ) : (
              <ul className="member-list">
                {invoice.payments.map((payment) => (
                  <li key={payment.id} className="member-row">
                    <div>
                      <div className="mono">{formatCurrency(payment.amount, currency)}</div>
                      <div className="page-subtitle">
                        {formatInvoiceDate(payment.payment_date)} · {payment.payment_method}
                        {payment.reference ? ` · Ref: ${payment.reference}` : ''}
                      </div>
                      {payment.notes && <div className="page-subtitle">{payment.notes}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="card">
          <div className="table-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock size={16} aria-hidden="true" />
              <h3>Activity History</h3>
            </div>
            <span className="sample-tag">{invoice.activities?.length ?? 0}</span>
          </div>
          <div className="card-body">
            {!invoice.activities || invoice.activities.length === 0 ? (
              <p className="page-subtitle">No activity recorded yet.</p>
            ) : (
              <>
                <ul className="member-list">
                  {(showAllActivity ? invoice.activities : invoice.activities.slice(0, 5)).map(
                    (activity) => {
                      const fields = Array.isArray(activity.changes?.fields)
                        ? activity.changes.fields
                        : [];
                      const isExpanded = Boolean(expandedActivityIds[activity.id]);

                      return (
                        <li key={activity.id} className="member-row" style={{ alignItems: 'flex-start' }}>
                          <div style={{ width: '100%' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <span>{activity.description}</span>
                              {fields.length > 0 && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: '2px 8px', minHeight: 24, fontSize: 12 }}
                                  onClick={() =>
                                    setExpandedActivityIds((prev) => ({
                                      ...prev,
                                      [activity.id]: !prev[activity.id],
                                    }))
                                  }
                                >
                                  {isExpanded ? 'Hide details' : 'Details'}
                                </button>
                              )}
                            </div>
                            <div className="page-subtitle">
                              {new Date(activity.created_at).toLocaleString()}
                            </div>
                            {isExpanded && fields.length > 0 && (
                              <div className="page-subtitle" style={{ marginTop: 4 }}>
                                Changed: {fields.join(', ')}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    },
                  )}
                </ul>
                {invoice.activities.length > 5 && (
                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setShowAllActivity((prev) => !prev)}
                    >
                      {showAllActivity
                        ? 'Show latest 5'
                        : `View all activity (${invoice.activities.length})`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
