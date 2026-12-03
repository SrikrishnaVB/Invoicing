import type { InvoiceStatus, SampleDashboardSummary } from '../types/domain';

/**
 * Clearly marked Phase 1 sample dataset.
 * Replace with live Supabase queries in later phases once authentication
 * and company-scoped RLS tables are in place.
 */
export const SAMPLE_DASHBOARD_DATA: SampleDashboardSummary = {
  currencyCode: 'INR',
  outstandingTotal: 84200.0,
  collectedThisMonth: 146500.0,
  overdueCount: 1,
  draftCount: 2,
  recentInvoices: [
    {
      id: 'sample-1',
      invoiceNumber: 'SAMPLE-001',
      customerName: 'Kaveri Studio Pvt. Ltd. (Sample)',
      issueDate: '2026-11-18',
      dueDate: '2026-12-18',
      currencyCode: 'INR',
      totalAmount: 42000.0,
      amountPaid: 42000.0,
      status: 'paid',
    },
    {
      id: 'sample-2',
      invoiceNumber: 'SAMPLE-002',
      customerName: 'Deccan Logistics LLP (Sample)',
      issueDate: '2026-11-22',
      dueDate: '2026-12-06',
      currencyCode: 'INR',
      totalAmount: 31500.0,
      amountPaid: 15000.0,
      status: 'partially_paid',
    },
    {
      id: 'sample-3',
      invoiceNumber: 'SAMPLE-003',
      customerName: 'Mehta & Co. (Sample)',
      issueDate: '2026-11-01',
      dueDate: '2026-11-15',
      currencyCode: 'INR',
      totalAmount: 18700.0,
      amountPaid: 0,
      status: 'overdue',
    },
    {
      id: 'sample-4',
      invoiceNumber: 'SAMPLE-004',
      customerName: 'Malabar Retail Group (Sample)',
      issueDate: '2026-11-29',
      dueDate: '2026-12-29',
      currencyCode: 'INR',
      totalAmount: 49000.0,
      amountPaid: 0,
      status: 'sent',
    },
    {
      id: 'sample-5',
      invoiceNumber: 'SAMPLE-005',
      customerName: 'Vindhya Advisory Services (Sample)',
      issueDate: '2026-12-02',
      dueDate: '2026-12-16',
      currencyCode: 'INR',
      totalAmount: 24000.0,
      amountPaid: 0,
      status: 'draft',
    },
  ],
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  partially_paid: 'Partially Paid',
  paid: 'Paid',
  overdue: 'Overdue',
  cancelled: 'Cancelled',
};
