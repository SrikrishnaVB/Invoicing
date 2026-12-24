import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  DollarSign,
  FileText,
  PieChart,
  Search,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { INVOICE_STATUS_LABELS } from '../data/sampleDashboard';
import { listInvoices } from '../services/invoicesService';
import type { Invoice, InvoiceStatus } from '../types/domain';
import { formatCurrency } from '../utils/currency';
import { formatInvoiceDate } from '../utils/dateFormat';
import { getRemainingBalance } from '../utils/invoiceTotals';

export function DashboardPage() {
  const { isDevBypass, company } = useAuth();
  const companyId = company?.id ?? 'dev-preview-company';
  const currencyCode = company?.default_currency || 'INR';

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const loadRequestIdRef = useRef(0);

  const loadData = useCallback(async () => {
    const reqId = ++loadRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const rows = await listInvoices(companyId, isDevBypass);
      if (reqId !== loadRequestIdRef.current) return;
      setInvoices(rows);
    } catch (err) {
      if (reqId !== loadRequestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      if (reqId === loadRequestIdRef.current) setLoading(false);
    }
  }, [companyId, isDevBypass]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const metrics = useMemo(() => {
    let paidTotal = 0;
    let unpaidTotal = 0;
    let partiallyPaidTotal = 0;
    let overdueTotal = 0;

    for (const inv of invoices) {
      if (inv.archived_at || inv.status === 'draft' || inv.status === 'cancelled') continue;
      const balance = getRemainingBalance(inv.grand_total, inv.amount_paid);
      paidTotal += inv.amount_paid;

      if (inv.status === 'overdue') {
        overdueTotal += balance;
        unpaidTotal += balance;
      } else if (inv.status === 'partially_paid') {
        partiallyPaidTotal += balance;
        unpaidTotal += balance;
      } else if (inv.status === 'sent') {
        unpaidTotal += balance;
      }
    }

    return { paidTotal, unpaidTotal, partiallyPaidTotal, overdueTotal };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices
      .filter((inv) => {
        if (inv.archived_at) return false;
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
      })
      .slice(0, 10);
  }, [invoices, searchQuery, statusFilter, fromDate, toDate]);

  return (
    <div>
      {isDevBypass && (
        <div className="sample-banner" role="note">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>
            <p className="sample-banner-title">
              Development Preview · Authentication Disabled (Local Demo Store)
            </p>
            <p className="sample-banner-text">
              Totals below are calculated from your local browser invoices. Enable sign-in when
              ready to read live Supabase data protected by RLS.
            </p>
          </div>
        </div>
      )}

      <div className="page-header">
        <div>
          <h2>Overview</h2>
          <p className="page-subtitle">
            {company?.name ?? 'Invoicing'} · Paid, unpaid, partially paid, and overdue totals
          </p>
        </div>
        <Link to="/invoices" className="btn btn-primary">
          <FileText size={15} aria-hidden="true" />
          <span>Manage Invoices</span>
        </Link>
      </div>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          <div>{error}</div>
        </div>
      )}

      <section className="kpi-grid" aria-label="Invoice totals">
        <div className="card kpi-card">
          <div className="kpi-header">
            <span>Paid Total</span>
            <CheckCircle2 size={16} aria-hidden="true" />
          </div>
          <p className="kpi-value mono">{formatCurrency(metrics.paidTotal, currencyCode)}</p>
          <p className="kpi-note">Total payments collected</p>
        </div>

        <div className="card kpi-card">
          <div className="kpi-header">
            <span>Unpaid Total</span>
            <DollarSign size={16} aria-hidden="true" />
          </div>
          <p className="kpi-value mono">{formatCurrency(metrics.unpaidTotal, currencyCode)}</p>
          <p className="kpi-note">Total remaining balance due</p>
        </div>

        <div className="card kpi-card">
          <div className="kpi-header">
            <span>Partially Paid</span>
            <PieChart size={16} aria-hidden="true" />
          </div>
          <p className="kpi-value mono">
            {formatCurrency(metrics.partiallyPaidTotal, currencyCode)}
          </p>
          <p className="kpi-note">Remaining on partial invoices</p>
        </div>

        <div className="card kpi-card">
          <div className="kpi-header">
            <span>Overdue Total</span>
            <Clock size={16} aria-hidden="true" />
          </div>
          <p className="kpi-value mono">{formatCurrency(metrics.overdueTotal, currencyCode)}</p>
          <p className="kpi-note">Past-due remaining balance</p>
        </div>
      </section>

      <section className="card" aria-label="Recent invoices">
        <div className="table-card-header filter-bar">
          <div className="search-input-wrap">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="search-input"
              placeholder="Search recent invoices by # or customer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search recent invoices"
            />
          </div>

          <div className="filter-controls">
            <select
              className="filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | InvoiceStatus)}
              aria-label="Filter recent invoices by status"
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
              aria-label="Filter from date"
            />
            <input
              type="date"
              className="filter-date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="Filter to date"
            />
          </div>
        </div>

        {loading ? (
          <div className="card-body">
            <p className="page-subtitle">Loading recent invoices...</p>
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="card-body empty-state">
            <FileText size={28} className="empty-state-icon" aria-hidden="true" />
            <p className="empty-state-title">
              {invoices.length === 0 ? 'No invoices created yet' : 'No matching invoices'}
            </p>
            <p className="page-subtitle">
              {invoices.length === 0
                ? 'Create a draft invoice in the Invoices tab to see live totals here.'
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
                  <th>Issue Date</th>
                  <th>Due Date</th>
                  <th>Status</th>
                  <th className="text-right">Total</th>
                  <th className="text-right">Paid</th>
                  <th className="text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.map((invoice) => {
                  const balance = getRemainingBalance(invoice.grand_total, invoice.amount_paid);
                  return (
                    <tr key={invoice.id}>
                      <td className="mono">{invoice.invoice_number}</td>
                      <td>{invoice.buyer_name || 'Unassigned'}</td>
                      <td>{formatInvoiceDate(invoice.invoice_date)}</td>
                      <td>{formatInvoiceDate(invoice.due_date)}</td>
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
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
