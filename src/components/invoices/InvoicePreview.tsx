import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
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
  Printer,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { INVOICE_STATUS_LABELS } from '../../data/sampleDashboard';
import type { CloudProvider, Invoice } from '../../types/domain';
import { amountInWords, formatCurrency } from '../../utils/currency';
import { formatInvoiceDate } from '../../utils/dateFormat';
import { downloadInvoicePdf, printInvoicePdf } from '../../utils/invoicePdf';
import { getRemainingBalance } from '../../utils/invoiceTotals';

interface InvoicePreviewProps {
  invoice: Invoice;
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
  const [printingPdf, setPrintingPdf] = useState(false);
  const [uploadingCloud, setUploadingCloud] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [expandedActivityIds, setExpandedActivityIds] = useState<Record<string, boolean>>({});
  const [officialQrDataUrl, setOfficialQrDataUrl] = useState<string>('');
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

  const hasOfficialIrp = Boolean(invoice.irn?.trim() && invoice.signed_qr_code?.trim());

  useEffect(() => {
    let cancelled = false;
    const rawQr = invoice.signed_qr_code?.trim() ?? '';
    if (!invoice.irn?.trim() || !rawQr) {
      setOfficialQrDataUrl('');
      return;
    }
    if (
      rawQr.startsWith('data:image/') ||
      rawQr.startsWith('http://') ||
      rawQr.startsWith('https://')
    ) {
      setOfficialQrDataUrl(rawQr);
      return;
    }
    QRCode.toDataURL(rawQr, { width: 160, margin: 1 })
      .then((url) => {
        if (!cancelled) setOfficialQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setOfficialQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [invoice.irn, invoice.signed_qr_code]);

  const currency = invoice.currency_code || 'INR';

  const handleDownloadPdf = async () => {
    if (!sheetRef.current || downloadingPdf || printingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadInvoicePdf(sheetRef.current, invoice.invoice_number, invoice.seller_name);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintPdf = async () => {
    if (!sheetRef.current || downloadingPdf || printingPdf) return;
    setPrintingPdf(true);
    try {
      await printInvoicePdf(sheetRef.current);
    } finally {
      setPrintingPdf(false);
    }
  };
  const remaining = getRemainingBalance(invoice.grand_total, invoice.amount_paid);
  const canPayOrCancel =
    invoice.status === 'sent' ||
    invoice.status === 'partially_paid' ||
    invoice.status === 'overdue';

  const shipToName = invoice.ship_to_name?.trim() || invoice.buyer_name;
  const shipToAddress = invoice.ship_to_address?.trim() || invoice.buyer_billing_address;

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
            disabled={downloadingPdf || printingPdf}
          >
            <Download size={15} aria-hidden="true" />
            <span>{downloadingPdf ? 'Generating PDF...' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void handlePrintPdf()}
            disabled={downloadingPdf || printingPdf}
          >
            <Printer size={15} aria-hidden="true" />
            <span>{printingPdf ? 'Preparing Print...' : 'Print'}</span>
          </button>
        </div>
      </div>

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

      <article ref={sheetRef} className="a4-invoice-sheet">
        <table className="a4-print-shell">
          <thead className="a4-repeat-header">
            <tr>
              <td>
                {/* 1. Header: Seller Info + Prominent TAX INVOICE Title */}
                <header className="a4-header-box">
                  <div className="a4-seller-block">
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

                  <div className="a4-title-block">
                    <div className="a4-tax-invoice-title">TAX INVOICE</div>
                    <div className="a4-header-inv-num mono">#{invoice.invoice_number}</div>
                    <div className="no-print" style={{ marginTop: 4 }}>
                      <span className={`status-badge status-${invoice.status}`}>
                        {INVOICE_STATUS_LABELS[invoice.status]}
                      </span>
                    </div>
                  </div>
                </header>
              </td>
            </tr>
          </thead>

          <tbody>
            <tr>
              <td>
                <div className="a4-page-body">
                  {/* 2. Compact Two-Column Invoice Details Block */}
                  <section className="a4-meta-2col">
                    <div className="a4-meta-col">
                      <div className="a4-kv-row">
                        <span className="a4-kv-label">Invoice No.</span>
                        <span className="a4-kv-val mono">{invoice.invoice_number}</span>
                      </div>
                      <div className="a4-kv-row">
                        <span className="a4-kv-label">Invoice Date</span>
                        <span className="a4-kv-val">{formatInvoiceDate(invoice.invoice_date)}</span>
                      </div>
                      <div className="a4-kv-row">
                        <span className="a4-kv-label">Payment Terms</span>
                        <span className="a4-kv-val">{invoice.payment_terms || '—'}</span>
                      </div>
                      <div className="a4-kv-row">
                        <span className="a4-kv-label">Due Date</span>
                        <span className="a4-kv-val">{formatInvoiceDate(invoice.due_date)}</span>
                      </div>
                    </div>

                    <div className="a4-meta-col">
                      <div className="a4-kv-row">
                        <span className="a4-kv-label">E-Way Bill No.</span>
                        <span className="a4-kv-val mono">{invoice.eway_bill_number || '—'}</span>
                      </div>
                      <div className="a4-kv-row">
                        <span className="a4-kv-label">Vehicle No.</span>
                        <span className="a4-kv-val mono">{invoice.vehicle_number || '—'}</span>
                      </div>
                      {invoice.place_of_supply && (
                        <div className="a4-kv-row">
                          <span className="a4-kv-label">Place of Supply</span>
                          <span className="a4-kv-val">{invoice.place_of_supply}</span>
                        </div>
                      )}
                    </div>
                  </section>

                  {/* 3. Side-by-Side Bill To & Ship To */}
                  <section className="a4-address-grid">
                    <div className="a4-address-box">
                      <div className="a4-box-heading">Bill To</div>
                      <div className="a4-party-name">
                        {invoice.buyer_name || 'Customer not selected'}
                      </div>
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
                          <strong>GSTIN:</strong>{' '}
                          <span className="mono">{invoice.buyer_gstin}</span>
                        </p>
                      )}
                    </div>

                    <div className="a4-address-box">
                      <div className="a4-box-heading">Ship To</div>
                      <div className="a4-party-name">{shipToName || 'Customer not selected'}</div>
                      {shipToAddress && <p className="a4-text-line">{shipToAddress}</p>}
                      {invoice.buyer_gstin && (
                        <p className="a4-text-line">
                          <strong>GSTIN:</strong>{' '}
                          <span className="mono">{invoice.buyer_gstin}</span>
                        </p>
                      )}
                    </div>
                  </section>

                  {/* 4. Line Items Table Container (fills available A4 height naturally) */}
                  <div className="a4-table-wrap">
                    <table className="a4-items-table">
                      <thead>
                        <tr>
                          <th style={{ width: 28 }}>#</th>
                          <th>Item Description</th>
                          <th style={{ width: 72 }}>HSN/SAC</th>
                          <th className="text-right" style={{ width: 48 }}>
                            Qty
                          </th>
                          <th className="text-right" style={{ width: 82 }}>
                            Rate
                          </th>
                          {invoice.gst_mode === 'cgst_sgst' && (
                            <>
                              <th className="text-right" style={{ width: 48 }}>
                                CGST%
                              </th>
                              <th className="text-right" style={{ width: 74 }}>
                                CGST Amt
                              </th>
                              <th className="text-right" style={{ width: 48 }}>
                                SGST%
                              </th>
                              <th className="text-right" style={{ width: 74 }}>
                                SGST Amt
                              </th>
                            </>
                          )}
                          {invoice.gst_mode === 'igst' && (
                            <>
                              <th className="text-right" style={{ width: 52 }}>
                                IGST%
                              </th>
                              <th className="text-right" style={{ width: 78 }}>
                                IGST Amt
                              </th>
                            </>
                          )}
                          <th className="text-right" style={{ width: 88 }}>
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoice.items.map((item, idx) => {
                          const halfRate =
                            Math.round((item.gst_rate / 2 + Number.EPSILON) * 100) / 100;
                          const cgstAmt =
                            Math.round((item.gst_amount / 2 + Number.EPSILON) * 100) / 100;
                          const sgstAmt =
                            Math.round((item.gst_amount - cgstAmt + Number.EPSILON) * 100) / 100;

                          return (
                            <tr key={item.id ?? idx}>
                              <td>{idx + 1}</td>
                              <td>
                                <div>{item.description}</div>
                                {item.discount_amount > 0 && (
                                  <div className="a4-item-discount">
                                    Discount: -{formatCurrency(item.discount_amount, currency)}
                                  </div>
                                )}
                              </td>
                              <td className="mono">{item.hsn_sac || '—'}</td>
                              <td className="text-right mono">
                                {item.quantity}
                                {item.unit ? ` ${item.unit}` : ''}
                              </td>
                              <td className="text-right mono">
                                {formatCurrency(item.unit_price, currency)}
                              </td>
                              {invoice.gst_mode === 'cgst_sgst' && (
                                <>
                                  <td className="text-right mono">{halfRate}%</td>
                                  <td className="text-right mono">
                                    {formatCurrency(cgstAmt, currency)}
                                  </td>
                                  <td className="text-right mono">{halfRate}%</td>
                                  <td className="text-right mono">
                                    {formatCurrency(sgstAmt, currency)}
                                  </td>
                                </>
                              )}
                              {invoice.gst_mode === 'igst' && (
                                <>
                                  <td className="text-right mono">{item.gst_rate}%</td>
                                  <td className="text-right mono">
                                    {formatCurrency(item.gst_amount, currency)}
                                  </td>
                                </>
                              )}
                              <td className="text-right mono">
                                {formatCurrency(item.line_total, currency)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 5. Lower Section + Signature Block (kept together on final page) */}
                  <div className="a4-final-block">
                    <section className="a4-bottom-grid">
                      <div className="a4-bottom-left">
                        <div className="a4-bottom-block">
                          <div className="a4-box-heading">Total Amount (in words)</div>
                          <div className="a4-words-value">
                            {amountInWords(invoice.grand_total, currency)}
                          </div>
                        </div>

                        <div className="a4-bottom-block">
                          <div className="a4-box-heading">Bank &amp; Payment Details</div>
                          <p className="a4-text-line a4-bank-details">
                            {invoice.seller_payment_instructions || '—'}
                          </p>
                        </div>

                        <div className="a4-bottom-block">
                          <div className="a4-box-heading">Note:</div>
                          <p className="a4-text-line" style={{ whiteSpace: 'pre-line' }}>
                            {invoice.notes?.trim()
                              ? invoice.notes
                              : 'Interest on all Outstanding Invoices/Bills will be charged @ 23% PA.\nAll disputes subject to Hyderabad jurisdiction only.'}
                          </p>
                        </div>

                        {invoice.seller_qr_code_url && (
                          <div className="a4-bottom-block a4-qr-inline">
                            <div className="a4-box-heading">Payment QR</div>
                            <img
                              src={invoice.seller_qr_code_url}
                              alt="Payment QR Code"
                              className="a4-qr-image"
                            />
                          </div>
                        )}
                      </div>

                      <div className="a4-bottom-right">
                        <div className="a4-totals-table">
                          <div className="a4-total-row">
                            <span>Subtotal</span>
                            <span className="mono">{formatCurrency(invoice.subtotal, currency)}</span>
                          </div>
                          {invoice.discount_total > 0 && (
                            <div className="a4-total-row">
                              <span>Discounts</span>
                              <span className="mono">
                                -{formatCurrency(invoice.discount_total, currency)}
                              </span>
                            </div>
                          )}
                          <div className="a4-total-row">
                            <span>Taxable Value</span>
                            <span className="mono">
                              {formatCurrency(invoice.taxable_total, currency)}
                            </span>
                          </div>
                          {invoice.gst_mode === 'cgst_sgst' && (
                            <>
                              <div className="a4-total-row">
                                <span>CGST</span>
                                <span className="mono">
                                  {formatCurrency(invoice.cgst_total, currency)}
                                </span>
                              </div>
                              <div className="a4-total-row">
                                <span>SGST</span>
                                <span className="mono">
                                  {formatCurrency(invoice.sgst_total, currency)}
                                </span>
                              </div>
                            </>
                          )}
                          {invoice.gst_mode === 'igst' && (
                            <div className="a4-total-row">
                              <span>IGST</span>
                              <span className="mono">
                                {formatCurrency(invoice.igst_total, currency)}
                              </span>
                            </div>
                          )}
                          <div className="a4-total-row a4-grand-total">
                            <span>Grand Total</span>
                            <span className="mono">
                              {formatCurrency(invoice.grand_total, currency)}
                            </span>
                          </div>
                          {invoice.amount_paid > 0 && (
                            <>
                              <div className="a4-total-row">
                                <span>Amount Paid</span>
                                <span className="mono">
                                  {formatCurrency(invoice.amount_paid, currency)}
                                </span>
                              </div>
                              <div className="a4-total-row" style={{ fontWeight: 700 }}>
                                <span>Balance Due</span>
                                <span className="mono">{formatCurrency(remaining, currency)}</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </section>

                    <section className="a4-einvoice-section">
                      <div className="a4-einvoice-info">
                        <div className="a4-box-heading">E-Invoice (IRP)</div>
                        {hasOfficialIrp ? (
                          <div className="a4-einvoice-meta">
                            <div>
                              <strong>IRN:</strong>{' '}
                              <span className="mono">{invoice.irn}</span>
                            </div>
                            {invoice.ack_no && (
                              <div>
                                <strong>Ack No.:</strong>{' '}
                                <span className="mono">{invoice.ack_no}</span>
                                {invoice.ack_date ? ` · ${invoice.ack_date}` : ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="a4-text-line">
                            Official e-invoice QR unavailable (IRP integration not configured).
                          </p>
                        )}
                      </div>

                      <div className="a4-einvoice-qr-box">
                        {hasOfficialIrp && officialQrDataUrl ? (
                          <img
                            src={officialQrDataUrl}
                            alt="Official E-Invoice QR Code"
                            className="a4-qr-image"
                          />
                        ) : (
                          <div className="a4-qr-unavailable">
                            <span>E-Invoice QR</span>
                            <span>Unavailable</span>
                          </div>
                        )}
                      </div>
                    </section>

                    <section className="a4-signature-section">
                      <div className="a4-signature-banner">
                        METALLURGICAL &amp; CORROSION CONSULTANT
                      </div>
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
              </td>
            </tr>
          </tbody>
        </table>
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
                        {payment.payment_date} · {payment.payment_method}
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
