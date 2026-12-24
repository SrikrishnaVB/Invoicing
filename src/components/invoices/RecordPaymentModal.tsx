import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, IndianRupee, X } from 'lucide-react';
import type { Invoice, PaymentFormInput } from '../../types/domain';
import { formatCurrency } from '../../utils/currency';
import { localTodayIso } from '../../utils/dateFormat';
import { getRemainingBalance, round2 } from '../../utils/invoiceTotals';

interface RecordPaymentModalProps {
  invoice: Invoice;
  onSubmit: (input: PaymentFormInput) => Promise<void>;
  onClose: () => void;
}

const PAYMENT_METHODS = [
  'Bank Transfer (NEFT/RTGS/IMPS)',
  'UPI',
  'Cash',
  'Cheque',
  'Card',
  'Other',
];

export function RecordPaymentModal({
  invoice,
  onSubmit,
  onClose,
}: RecordPaymentModalProps) {
  const currency = invoice.currency_code || 'INR';
  const remaining = getRemainingBalance(invoice.grand_total, invoice.amount_paid);

  const [amount, setAmount] = useState<string>(remaining > 0 ? String(remaining) : '');
  const [paymentDate, setPaymentDate] = useState<string>(localTodayIso());
  const [paymentMethod, setPaymentMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [reference, setReference] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const parsedAmount = round2(Number(amount));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a payment amount greater than zero.');
      return;
    }

    if (parsedAmount > remaining) {
      setError(
        `Amount cannot exceed the remaining balance of ${formatCurrency(remaining, currency)}.`,
      );
      return;
    }

    if (!paymentDate) {
      setError('Payment date is required.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        amount: parsedAmount,
        paymentDate,
        paymentMethod,
        reference: reference.trim(),
        notes: notes.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record payment.');
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-payment-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="card modal-card">
        <div className="table-card-header">
          <h3 id="record-payment-modal-title">Record Payment · {invoice.invoice_number}</h3>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close modal"
            disabled={submitting}
          >
            <X size={16} />
          </button>
        </div>

        <form className="card-body form-stack" onSubmit={handleSubmit}>
          <div className="totals-box">
            <div className="totals-row">
              <span>Invoice Total</span>
              <span className="mono">{formatCurrency(invoice.grand_total, currency)}</span>
            </div>
            <div className="totals-row">
              <span>Already Paid</span>
              <span className="mono">{formatCurrency(invoice.amount_paid, currency)}</span>
            </div>
            <div className="totals-row totals-grand" style={{ fontSize: 14 }}>
              <span>Remaining Balance</span>
              <span className="mono">{formatCurrency(remaining, currency)}</span>
            </div>
          </div>

          {error && (
            <div className="alert-box alert-danger" role="alert">
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              <div>{error}</div>
            </div>
          )}

          <div className="form-grid-2">
            <div className="form-field">
              <label htmlFor="pay-amount">Amount ({currency}) *</label>
              <input
                id="pay-amount"
                type="number"
                step="0.01"
                min="0.01"
                max={remaining}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="pay-date">Payment Date *</label>
              <input
                id="pay-date"
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label htmlFor="pay-method">Payment Method *</label>
              <select
                id="pay-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                disabled={submitting}
              >
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {method}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="pay-ref">Reference / UTR (Optional)</label>
              <input
                id="pay-ref"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Transaction or cheque ref"
                disabled={submitting}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="pay-notes">Notes (Optional)</label>
            <textarea
              id="pay-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional internal payment notes"
              disabled={submitting}
            />
          </div>

          <div className="button-row">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              <IndianRupee size={15} aria-hidden="true" />
              <span>{submitting ? 'Recording...' : 'Record Payment'}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
