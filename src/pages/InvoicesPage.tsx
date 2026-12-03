import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  CreditCard,
  Edit3,
  Eye,
  FileText,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { InvoiceForm } from '../components/invoices/InvoiceForm';
import { InvoicePreview } from '../components/invoices/InvoicePreview';
import { RecordPaymentModal } from '../components/invoices/RecordPaymentModal';
import { useAuth } from '../contexts/AuthContext';
import { INVOICE_STATUS_LABELS } from '../data/sampleDashboard';
import { listCustomers } from '../services/customersService';
import {
  archiveInvoice,
  cancelInvoice,
  createInvoice,
  listInvoices,
  permanentlyDeleteAllArchivedInvoices,
  permanentlyDeleteInvoice,
  recordInvoicePayment,
  restoreArchivedInvoice,
  updateDraftInvoice,
  updateIssuedInvoice,
} from '../services/invoicesService';
import type {
  Customer,
  Invoice,
  InvoiceFormInput,
  InvoiceStatus,
  PaymentFormInput,
} from '../types/domain';
import { formatCurrency } from '../utils/currency';
import { getNextInvoiceNumber, getRemainingBalance } from '../utils/invoiceTotals';

type ViewMode = 'list' | 'create' | 'edit' | 'preview';

export function InvoicesPage() {
  const { company, isDevBypass } = useAuth();
  const companyId = company?.id ?? 'dev-preview-company';

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [activeInvoice, setActiveInvoice] = useState<Invoice | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<Invoice | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [invRows, custRows] = await Promise.all([
        listInvoices(companyId, isDevBypass),
        listCustomers(companyId, isDevBypass),
      ]);
      setInvoices(invRows);
      setCustomers(custRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }, [companyId, isDevBypass]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      const isArchived = Boolean(inv.archived_at);
      if (showArchived ? !isArchived : isArchived) return false;
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (fromDate && inv.invoice_date < fromDate) return false;
      if (toDate && inv.invoice_date > toDate) return false;
      if (q) {
        const match = [inv.invoice_number, inv.buyer_name, inv.buyer_gstin]
          .join(' ')
          .toLowerCase()
          .includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [invoices, searchQuery, statusFilter, fromDate, toDate, showArchived]);

  const archivedCount = useMemo(
    () => invoices.filter((inv) => Boolean(inv.archived_at)).length,
    [invoices],
  );

  const suggestedInvoiceNumber = useMemo(
    () =>
      getNextInvoiceNumber(
        invoices,
        company?.invoice_prefix ?? 'INV-',
        company?.invoice_padding ?? 3,
      ),
    [invoices, company?.invoice_prefix, company?.invoice_padding],
  );

  const handleSave = async (
    input: InvoiceFormInput,
    customer: Customer | null,
    status: 'draft' | 'sent',
  ) => {
    if (!company) return;

    if (viewMode === 'create') {
      const created = await createInvoice(company, customer, input, status, isDevBypass);
      await loadData();
      setActiveInvoice(created);
      setViewMode('preview');
    } else if (viewMode === 'edit' && activeInvoice) {
      const updated =
        activeInvoice.status === 'draft'
          ? await updateDraftInvoice(
              company,
              activeInvoice.id,
              customer,
              input,
              status,
              isDevBypass,
            )
          : await updateIssuedInvoice(company, activeInvoice, customer, input, isDevBypass);
      await loadData();
      setActiveInvoice(updated);
      setViewMode('preview');
    }
  };

  const handleRecordPayment = async (input: PaymentFormInput) => {
    if (!paymentTarget) return;
    const updated = await recordInvoicePayment(companyId, paymentTarget, input, isDevBypass);
    setPaymentTarget(null);
    await loadData();
    if (activeInvoice?.id === updated.id) {
      setActiveInvoice(updated);
    }
  };

  const handleCancelInvoice = async (invoice: Invoice) => {
    if (
      !window.confirm(
        `Cancel invoice "${invoice.invoice_number}"? Cancelled invoices cannot be edited or paid.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccessMessage(null);
    try {
      const updated = await cancelInvoice(companyId, invoice, isDevBypass);
      await loadData();
      if (activeInvoice?.id === updated.id) {
        setActiveInvoice(updated);
      }
      setSuccessMessage(`Invoice "${invoice.invoice_number}" cancelled.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel invoice.');
    }
  };

  const handleArchiveInvoice = async (invoice: Invoice) => {
    if (invoice.status === 'draft' || invoice.status === 'cancelled') return;
    if (
      !window.confirm(
        `Archive invoice "${invoice.invoice_number}"? It will be hidden from the normal list while preserving its payment records and history, and you can restore it later.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccessMessage(null);
    try {
      const archived = await archiveInvoice(companyId, invoice, isDevBypass);
      await loadData();
      if (viewMode === 'preview' && activeInvoice?.id === invoice.id) {
        setActiveInvoice(archived);
      }
      setSuccessMessage(`Invoice "${invoice.invoice_number}" moved to Archive.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to archive invoice.');
    }
  };

  const handleDeletePermanently = async (invoice: Invoice) => {
    if (
      !window.confirm(
        `Permanently delete invoice "${invoice.invoice_number}"? This cannot be undone and will permanently remove the invoice, its line items, payment records, and activity history.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccessMessage(null);
    try {
      await permanentlyDeleteInvoice(companyId, invoice.id, isDevBypass);
      await loadData();
      if (viewMode === 'preview' && activeInvoice?.id === invoice.id) {
        setActiveInvoice(null);
        setViewMode('list');
      }
      setSuccessMessage(`Invoice "${invoice.invoice_number}" permanently deleted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to permanently delete invoice.');
    }
  };

  const handleRestoreInvoice = async (invoice: Invoice) => {
    setError(null);
    setSuccessMessage(null);
    try {
      const restored = await restoreArchivedInvoice(companyId, invoice, isDevBypass);
      await loadData();
      if (activeInvoice?.id === restored.id) {
        setActiveInvoice(restored);
      }
      setSuccessMessage(`Invoice "${invoice.invoice_number}" restored from Archive.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore invoice.');
    }
  };

  const handleDeleteAllArchived = async () => {
    if (archivedCount === 0) return;
    if (
      !window.confirm(
        `Permanently delete all ${archivedCount} archived invoice(s)? This cannot be undone and will permanently remove those invoices, their line items, payment records, and activity history.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccessMessage(null);
    try {
      await permanentlyDeleteAllArchivedInvoices(companyId, isDevBypass);
      await loadData();
      setSuccessMessage(`Permanently deleted ${archivedCount} archived invoice(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete archived invoices.');
    }
  };

  if (viewMode === 'create' && company) {
    return (
      <InvoiceForm
        company={company}
        customers={customers}
        suggestedInvoiceNumber={suggestedInvoiceNumber}
        onSave={handleSave}
        onCancel={() => setViewMode('list')}
      />
    );
  }

  const startEditIssued = (invoice: Invoice) => {
    if (invoice.status === 'cancelled' || invoice.status === 'draft') return;
    const confirmed = window.confirm(
      `Invoice ${invoice.invoice_number} has already been issued. Do you want to edit it? Recorded payments will stay intact and changes will be logged in Activity History.`,
    );
    if (!confirmed) return;
    setActiveInvoice(invoice);
    setViewMode('edit');
  };

  if (viewMode === 'edit' && activeInvoice && activeInvoice.status !== 'cancelled' && company) {
    return (
      <InvoiceForm
        company={company}
        customers={customers}
        initialInvoice={activeInvoice}
        suggestedInvoiceNumber={activeInvoice.invoice_number}
        onSave={handleSave}
        onCancel={() => setViewMode('list')}
      />
    );
  }

  if (viewMode === 'preview' && activeInvoice) {
    return (
      <>
        <InvoicePreview
          invoice={activeInvoice}
          onBack={() => setViewMode('list')}
          onEditDraft={
            activeInvoice.status === 'draft'
              ? (inv) => {
                  setActiveInvoice(inv);
                  setViewMode('edit');
                }
              : undefined
          }
          onEditIssued={
            activeInvoice.status !== 'draft' && activeInvoice.status !== 'cancelled'
              ? startEditIssued
              : undefined
          }
          onRecordPayment={(inv) => setPaymentTarget(inv)}
          onCancelInvoice={(inv) => void handleCancelInvoice(inv)}
          onArchive={(inv) => void handleArchiveInvoice(inv)}
          onRestore={(inv) => void handleRestoreInvoice(inv)}
          onDeletePermanently={(inv) => void handleDeletePermanently(inv)}
        />
        {paymentTarget && (
          <RecordPaymentModal
            invoice={paymentTarget}
            onSubmit={handleRecordPayment}
            onClose={() => setPaymentTarget(null)}
          />
        )}
      </>
    );
  }

  return (
    <div>
      {isDevBypass && (
        <div className="sample-banner" role="note">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>
            <p className="sample-banner-title">Development Preview · Local Browser Storage</p>
            <p className="sample-banner-text">
              Sign-in is currently disabled, so invoices, payments, and activity history are stored
              locally in your browser instead of Supabase. Database RLS policies remain active.
            </p>
          </div>
        </div>
      )}

      <div className="page-header">
        <div>
          <h2>Invoices</h2>
          <p className="page-subtitle">
            Create draft invoices, record payments in INR, and print or save PDFs
          </p>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setActiveInvoice(null);
            setViewMode('create');
          }}
        >
          <Plus size={16} aria-hidden="true" />
          <span>New Draft Invoice</span>
        </button>
      </div>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>{error}</div>
        </div>
      )}

      {successMessage && (
        <div className="alert-box alert-success" role="status">
          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>{successMessage}</div>
        </div>
      )}

      <div className="card">
        <div className="table-card-header filter-bar">
          <div className="search-input-wrap">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="search-input"
              placeholder="Search invoice # or customer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search invoices"
            />
          </div>

          <div className="filter-controls">
            <select
              className="filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | InvoiceStatus)}
              aria-label="Filter by status"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="partially_paid">Partially Paid</option>
              <option value="paid">Paid</option>
              <option value="overdue">Overdue</option>
              <option value="cancelled">Cancelled</option>
            </select>

            <input
              type="date"
              className="filter-date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="From date"
              title="From date"
            />
            <input
              type="date"
              className="filter-date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="To date"
              title="To date"
            />
            <button
              type="button"
              className={`btn btn-sm ${showArchived ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setShowArchived((prev) => !prev)}
            >
              <Archive size={14} aria-hidden="true" />
              <span>Archived ({archivedCount})</span>
            </button>
            {showArchived && archivedCount > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-danger-text"
                onClick={() => void handleDeleteAllArchived()}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Delete All</span>
              </button>
            )}
            <span className="sample-tag">{filteredInvoices.length} shown</span>
          </div>
        </div>

        {loading ? (
          <div className="card-body">
            <p className="page-subtitle">Loading invoices...</p>
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="card-body empty-state">
            <FileText size={28} className="empty-state-icon" aria-hidden="true" />
            <p className="empty-state-title">
              {invoices.length === 0 ? 'No invoices yet' : 'No matching invoices'}
            </p>
            <p className="page-subtitle">
              {invoices.length === 0
                ? 'Create your first draft invoice to get started.'
                : 'Try adjusting your search or date filters.'}
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Customer</th>
                  <th>Due Date</th>
                  <th>Status</th>
                  <th className="text-right">Total</th>
                  <th className="text-right">Paid</th>
                  <th className="text-right">Balance</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.map((invoice) => {
                  const balance = getRemainingBalance(invoice.grand_total, invoice.amount_paid);
                  const canPay =
                    invoice.status === 'sent' ||
                    invoice.status === 'partially_paid' ||
                    invoice.status === 'overdue';

                  return (
                    <tr key={invoice.id}>
                      <td className="mono">{invoice.invoice_number}</td>
                      <td>
                        <div>{invoice.buyer_name || 'Unassigned'}</div>
                        <div className="page-subtitle">{invoice.invoice_date}</div>
                      </td>
                      <td>{invoice.due_date}</td>
                      <td>
                        <span className={`status-badge status-${invoice.status}`}>
                          {INVOICE_STATUS_LABELS[invoice.status]}
                        </span>
                      </td>
                      <td className="text-right mono">
                        {formatCurrency(invoice.grand_total, invoice.currency_code)}
                      </td>
                      <td className="text-right mono">
                        {formatCurrency(invoice.amount_paid, invoice.currency_code)}
                      </td>
                      <td className="text-right mono">
                        {formatCurrency(balance, invoice.currency_code)}
                      </td>
                      <td className="text-right">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setActiveInvoice(invoice);
                              setViewMode('preview');
                            }}
                            title="Preview & print PDF"
                          >
                            <Eye size={14} aria-hidden="true" />
                          </button>
                          {canPay && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setPaymentTarget(invoice)}
                              title="Record payment"
                            >
                              <CreditCard size={14} aria-hidden="true" />
                            </button>
                          )}
                          {showArchived ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => void handleRestoreInvoice(invoice)}
                              title="Restore invoice"
                            >
                              <RotateCcw size={14} aria-hidden="true" />
                            </button>
                          ) : (
                            <>
                              {invoice.status === 'draft' ? (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => {
                                    setActiveInvoice(invoice);
                                    setViewMode('edit');
                                  }}
                                  title="Edit draft"
                                >
                                  <Edit3 size={14} aria-hidden="true" />
                                </button>
                              ) : (
                                invoice.status !== 'cancelled' && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      onClick={() => startEditIssued(invoice)}
                                      title="Edit issued invoice"
                                    >
                                      <Edit3 size={14} aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      onClick={() => void handleArchiveInvoice(invoice)}
                                      title="Archive invoice"
                                    >
                                      <Archive size={14} aria-hidden="true" />
                                    </button>
                                  </>
                                )
                              )}
                            </>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm btn-danger-text"
                            onClick={() => void handleDeletePermanently(invoice)}
                            title="Delete permanently"
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {paymentTarget && (
        <RecordPaymentModal
          invoice={paymentTarget}
          onSubmit={handleRecordPayment}
          onClose={() => setPaymentTarget(null)}
        />
      )}
    </div>
  );
}
