import { useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Plus, Send, Save, Trash2 } from 'lucide-react';
import type {
  CompanyProfile,
  Customer,
  GstMode,
  Invoice,
  InvoiceFormInput,
} from '../../types/domain';
import { formatCurrency } from '../../utils/currency';
import { calculateInvoiceTotals } from '../../utils/invoiceTotals';

interface InvoiceFormProps {
  company: CompanyProfile;
  customers: Customer[];
  initialInvoice?: Invoice | null;
  suggestedInvoiceNumber: string;
  onSave: (
    input: InvoiceFormInput,
    customer: Customer | null,
    status: 'draft' | 'sent',
  ) => Promise<void>;
  onCancel: () => void;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function InvoiceForm({
  company,
  customers,
  initialInvoice,
  suggestedInvoiceNumber,
  onSave,
  onCancel,
}: InvoiceFormProps) {
  const defaultCurrency = initialInvoice?.currency_code || company.default_currency || 'INR';
  const isIssuedEdit = Boolean(initialInvoice && initialInvoice.status !== 'draft');
  const existingPaid = Number(initialInvoice?.amount_paid ?? 0);

  const [customerId, setCustomerId] = useState<string>(initialInvoice?.customer_id ?? '');
  const [invoiceNumber, setInvoiceNumber] = useState(
    initialInvoice?.invoice_number ?? suggestedInvoiceNumber,
  );
  const [invoiceDate, setInvoiceDate] = useState(initialInvoice?.invoice_date ?? todayIso());
  const [paymentTerms, setPaymentTerms] = useState(initialInvoice?.payment_terms ?? 'Net 15');
  const [dueDate, setDueDate] = useState(initialInvoice?.due_date ?? todayIso());
  const [ewayBillNumber, setEwayBillNumber] = useState(initialInvoice?.eway_bill_number ?? '');
  const [vehicleNumber, setVehicleNumber] = useState(initialInvoice?.vehicle_number ?? '');
  const [placeOfSupply, setPlaceOfSupply] = useState(initialInvoice?.place_of_supply ?? '');
  const [gstMode, setGstMode] = useState<GstMode>(initialInvoice?.gst_mode ?? 'cgst_sgst');
  const [shipToName, setShipToName] = useState(initialInvoice?.ship_to_name ?? '');
  const [shipToAddress, setShipToAddress] = useState(initialInvoice?.ship_to_address ?? '');
  const [notes, setNotes] = useState(initialInvoice?.notes ?? '');

  const [items, setItems] = useState<InvoiceFormInput['items']>(() =>
    initialInvoice && initialInvoice.items.length > 0
      ? initialInvoice.items.map((item) => ({
          description: item.description,
          hsnSac: item.hsn_sac ?? '',
          quantity: item.quantity,
          unitPrice: item.unit_price,
          discountAmount: item.discount_amount,
          gstRate: item.gst_rate,
        }))
      : [
          {
            description: '',
            hsnSac: '',
            quantity: 1,
            unitPrice: 0,
            discountAmount: 0,
            gstRate: 0,
          },
        ],
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId],
  );

  const totals = useMemo(() => calculateInvoiceTotals(items, gstMode), [items, gstMode]);
  const belowPaidAmount = isIssuedEdit && totals.grandTotal < existingPaid;

  const updateItem = (
    index: number,
    patch: Partial<InvoiceFormInput['items'][number]>,
  ) => {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      { description: '', hsnSac: '', quantity: 1, unitPrice: 0, discountAmount: 0, gstRate: 0 },
    ]);
  };

  const removeItem = (index: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const submitWithStatus = async (targetStatus: 'draft' | 'sent') => {
    setError(null);

    if (!invoiceNumber.trim()) {
      setError('Invoice number is required.');
      return;
    }

    if (!invoiceDate || !dueDate) {
      setError('Invoice date and due date are required.');
      return;
    }

    if (targetStatus === 'sent' && !selectedCustomer) {
      setError('Select a customer before issuing an invoice.');
      return;
    }

    const validItems = items.filter((item) => item.description.trim().length > 0);
    if (validItems.length === 0) {
      setError('Add at least one line item with a description.');
      return;
    }

    if (isIssuedEdit && totals.grandTotal < existingPaid) {
      setError(
        `Updated invoice total (${formatCurrency(totals.grandTotal, defaultCurrency)}) cannot be lower than payments already recorded (${formatCurrency(existingPaid, defaultCurrency)}).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      await onSave(
        {
          customerId: selectedCustomer?.id ?? null,
          invoiceNumber,
          invoiceDate,
          paymentTerms,
          dueDate,
          ewayBillNumber,
          vehicleNumber,
          placeOfSupply,
          currencyCode: defaultCurrency,
          gstMode,
          shipToName,
          shipToAddress,
          notes,
          items: validItems,
        },
        selectedCustomer,
        targetStatus,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save invoice.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitWithStatus(isIssuedEdit ? 'sent' : 'draft');
  };

  return (
    <div>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back</span>
          </button>
          <div>
            <h2>
              {isIssuedEdit
                ? `Edit Issued Invoice ${initialInvoice?.invoice_number}`
                : initialInvoice
                  ? `Edit Draft ${initialInvoice.invoice_number}`
                  : 'New Draft Invoice'}
            </h2>
            <p className="page-subtitle">
              Configure customer, line items, and GST breakdown ({defaultCurrency})
            </p>
          </div>
        </div>
      </div>

      {isIssuedEdit && (
        <div className="sample-banner" role="note">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>
            <p className="sample-banner-title">Editing an Issued Invoice</p>
            <p className="sample-banner-text">
              Existing recorded payments ({formatCurrency(existingPaid, defaultCurrency)}) will
              remain intact, and the remaining balance will be recalculated. All changes are
              recorded in the invoice&apos;s activity history.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="alert-box alert-danger" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>{error}</div>
        </div>
      )}

      <form className="form-stack" onSubmit={handleFormSubmit}>
        <div className="card card-body form-stack">
          <div className="form-grid-3">
            <div className="form-field">
              <label htmlFor="inv-number">Invoice Number *</label>
              <input
                id="inv-number"
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-date">Invoice Date *</label>
              <input
                id="inv-date"
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-due-date">Due Date *</label>
              <input
                id="inv-due-date"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>

          <div className="form-grid-3">
            <div className="form-field">
              <label htmlFor="inv-customer">Customer</label>
              <select
                id="inv-customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                disabled={submitting}
              >
                <option value="">Select a customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.gstin ? `(${c.gstin})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="inv-terms">Payment Terms</label>
              <input
                id="inv-terms"
                type="text"
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                placeholder="e.g. Net 15, Due on receipt"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-pos">Place of Supply (Optional)</label>
              <input
                id="inv-pos"
                type="text"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                placeholder="e.g. Karnataka (29)"
                disabled={submitting}
              />
            </div>
          </div>

          <div className="form-grid-3">
            <div className="form-field">
              <label htmlFor="inv-eway">E-Way Bill Number (Optional)</label>
              <input
                id="inv-eway"
                type="text"
                value={ewayBillNumber}
                onChange={(e) => setEwayBillNumber(e.target.value)}
                placeholder="E-Way Bill #"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-vehicle">Vehicle Number (Optional)</label>
              <input
                id="inv-vehicle"
                type="text"
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                placeholder="e.g. KA01AB1234"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-gst-mode">Configurable GST Mode</label>
              <select
                id="inv-gst-mode"
                value={gstMode}
                onChange={(e) => setGstMode(e.target.value as GstMode)}
                disabled={submitting}
              >
                <option value="cgst_sgst">CGST + SGST (50/50 split)</option>
                <option value="igst">IGST (Single integrated GST)</option>
                <option value="none">No GST (0%)</option>
              </select>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label htmlFor="inv-ship-name">Ship To Name (Optional — defaults to Bill To)</label>
              <input
                id="inv-ship-name"
                type="text"
                value={shipToName}
                onChange={(e) => setShipToName(e.target.value)}
                placeholder="Leave blank to use customer name"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-ship-addr">Ship To Address (Optional — defaults to Bill To)</label>
              <input
                id="inv-ship-addr"
                type="text"
                value={shipToAddress}
                onChange={(e) => setShipToAddress(e.target.value)}
                placeholder="Leave blank to use billing address"
                disabled={submitting}
              />
            </div>
          </div>
        </div>

        <div className="card">
          <div className="table-card-header">
            <h3>Line Items</h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={addItem}>
              <Plus size={14} aria-hidden="true" />
              <span>Add Line Item</span>
            </button>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ minWidth: 200 }}>Description *</th>
                  <th style={{ width: 105 }}>HSN/SAC</th>
                  <th style={{ width: 85 }}>Qty</th>
                  <th style={{ width: 115 }}>Rate</th>
                  <th style={{ width: 105 }}>Discount</th>
                  <th style={{ width: 90 }}>GST %</th>
                  <th className="text-right" style={{ width: 125 }}>
                    Line Total
                  </th>
                  <th style={{ width: 46 }} />
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const calc = totals.items[idx];
                  return (
                    <tr key={idx}>
                      <td>
                        <input
                          type="text"
                          className="table-input"
                          placeholder="Item or service description"
                          value={item.description}
                          onChange={(e) => updateItem(idx, { description: e.target.value })}
                          disabled={submitting}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          className="table-input"
                          placeholder="HSN/SAC"
                          value={item.hsnSac ?? ''}
                          onChange={(e) =>
                            updateItem(idx, { hsnSac: e.target.value.toUpperCase() })
                          }
                          disabled={submitting}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="table-input"
                          value={item.quantity}
                          onChange={(e) =>
                            updateItem(idx, { quantity: Number(e.target.value) || 0 })
                          }
                          disabled={submitting}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="table-input"
                          value={item.unitPrice}
                          onChange={(e) =>
                            updateItem(idx, { unitPrice: Number(e.target.value) || 0 })
                          }
                          disabled={submitting}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="table-input"
                          value={item.discountAmount}
                          onChange={(e) =>
                            updateItem(idx, { discountAmount: Number(e.target.value) || 0 })
                          }
                          disabled={submitting}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          className="table-input"
                          value={gstMode === 'none' ? 0 : item.gstRate}
                          onChange={(e) =>
                            updateItem(idx, { gstRate: Number(e.target.value) || 0 })
                          }
                          disabled={submitting || gstMode === 'none'}
                        />
                      </td>
                      <td className="text-right mono">
                        {formatCurrency(calc?.line_total ?? 0, defaultCurrency)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm btn-danger-text"
                          onClick={() => removeItem(idx)}
                          disabled={items.length <= 1 || submitting}
                          title="Remove line item"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="card-body invoice-summary-grid">
            <div className="form-field">
              <label htmlFor="inv-notes">Notes (Optional)</label>
              <textarea
                id="inv-notes"
                rows={4}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Delivery notes or additional invoice remarks"
                disabled={submitting}
              />
            </div>

            <div className="totals-box">
              <div className="totals-row">
                <span>Subtotal</span>
                <span className="mono">{formatCurrency(totals.subtotal, defaultCurrency)}</span>
              </div>
              <div className="totals-row">
                <span>Discounts</span>
                <span className="mono">
                  -{formatCurrency(totals.discountTotal, defaultCurrency)}
                </span>
              </div>
              <div className="totals-row">
                <span>Taxable Amount</span>
                <span className="mono">{formatCurrency(totals.taxableTotal, defaultCurrency)}</span>
              </div>
              {gstMode === 'cgst_sgst' && (
                <>
                  <div className="totals-row">
                    <span>CGST</span>
                    <span className="mono">{formatCurrency(totals.cgstTotal, defaultCurrency)}</span>
                  </div>
                  <div className="totals-row">
                    <span>SGST</span>
                    <span className="mono">{formatCurrency(totals.sgstTotal, defaultCurrency)}</span>
                  </div>
                </>
              )}
              {gstMode === 'igst' && (
                <div className="totals-row">
                  <span>IGST</span>
                  <span className="mono">{formatCurrency(totals.igstTotal, defaultCurrency)}</span>
                </div>
              )}
              <div className="totals-row totals-grand">
                <span>Total</span>
                <span className="mono">{formatCurrency(totals.grandTotal, defaultCurrency)}</span>
              </div>
            </div>
          </div>
        </div>

        {belowPaidAmount && (
          <div className="alert-box alert-danger" role="alert">
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <div>
              <strong>Total is lower than recorded payments:</strong> The updated total (
              {formatCurrency(totals.grandTotal, defaultCurrency)}) cannot be less than{' '}
              {formatCurrency(existingPaid, defaultCurrency)} already paid. Increase line items or
              reduce discounts before saving.
            </div>
          </div>
        )}

        <div className="button-row">
          {isIssuedEdit ? (
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || belowPaidAmount}
            >
              <Save size={15} aria-hidden="true" />
              <span>{submitting ? 'Saving Changes...' : 'Save Issued Invoice Changes'}</span>
            </button>
          ) : (
            <>
              <button type="submit" className="btn btn-ghost" disabled={submitting}>
                <Save size={15} aria-hidden="true" />
                <span>{submitting ? 'Saving...' : 'Save as Draft'}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting}
                onClick={() => void submitWithStatus('sent')}
              >
                <Send size={15} aria-hidden="true" />
                <span>Issue Invoice (Freeze Snapshot)</span>
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
