import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
import { IssueInvoiceModal } from '../components/invoices/IssueInvoiceModal';
import { RecordPaymentModal } from '../components/invoices/RecordPaymentModal';
import { useAuth } from '../contexts/AuthContext';
import { INVOICE_STATUS_LABELS } from '../data/sampleDashboard';
import {
  deleteWorkDriveFile,
  uploadInvoicePdfToWorkDrive,
} from '../services/cloudStorageService';
import { listCustomers } from '../services/customersService';
import {
  archiveInvoice,
  cancelInvoice,
  createInvoice,
  DraftNotFoundError,
  fetchNextInvoiceNumber,
  listInvoices,
  permanentlyDeleteAllArchivedInvoices,
  permanentlyDeleteInvoice,
  recordDraftActivity,
  recordInvoicePayment,
  restoreArchivedInvoice,
  updateDraftInvoice,
  updateIssuedInvoice,
} from '../services/invoicesService';
import type {
  CloudProvider,
  Customer,
  Invoice,
  InvoiceFormInput,
  InvoiceStatus,
  PaymentFormInput,
} from '../types/domain';
import { formatCurrency } from '../utils/currency';
import { formatInvoiceDate } from '../utils/dateFormat';
import { buildInvoicePdfBlob } from '../utils/invoicePdf';
import {
  clearDraftBackup,
  clearOpenEditorSession,
  readDraftBackup,
  readOpenEditorSession,
  writeDraftBackup,
  writeOpenEditorSession,
} from '../utils/draftBackup';
import { getNextInvoiceNumber, getRemainingBalance } from '../utils/invoiceTotals';

type ViewMode = 'list' | 'create' | 'edit' | 'preview';

export function InvoicesPage() {
  const { company, user, isDevBypass } = useAuth();
  const companyId = company?.id ?? 'dev-preview-company';
  const userId = user?.id ?? 'dev-local';

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [remoteNextInvoiceNumber, setRemoteNextInvoiceNumber] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const showArchived = searchParams.get('tab') === 'archived';
  const rawView = searchParams.get('view');
  const viewMode: ViewMode =
    rawView === 'create' || rawView === 'edit' || rawView === 'preview' ? rawView : 'list';
  const urlInvoiceId = searchParams.get('id');

  const [activeInvoice, setActiveInvoice] = useState<Invoice | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<Invoice | null>(null);
  const [issuePrompt, setIssuePrompt] = useState<{
    input: InvoiceFormInput;
    customer: Customer | null;
    autosavedDraftId: string | null;
  } | null>(null);
  const [pendingUploadProvider, setPendingUploadProvider] = useState<CloudProvider | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [deleteCloudToo, setDeleteCloudToo] = useState(true);
  const [deletingTarget, setDeletingTarget] = useState(false);
  const [deletingAllArchived, setDeletingAllArchived] = useState(false);
  const restoredEditorRef = useRef(false);
  const loadRequestIdRef = useRef(0);
  const invoicesRef = useRef<Invoice[]>([]);
  invoicesRef.current = invoices;

  const navigateToView = useCallback(
    (nextMode: ViewMode, invoice: Invoice | null = null, nextArchived = showArchived) => {
      setActiveInvoice(invoice);
      const nextParams = new URLSearchParams();
      if (nextArchived) nextParams.set('tab', 'archived');
      if (nextMode !== 'list') {
        nextParams.set('view', nextMode);
        if (invoice?.id) nextParams.set('id', invoice.id);
      }
      setSearchParams(nextParams, { replace: false });
    },
    [setSearchParams, showArchived],
  );

  const toggleArchivedTab = useCallback(() => {
    const nextParams = new URLSearchParams(searchParams);
    if (showArchived) {
      nextParams.delete('tab');
    } else {
      nextParams.set('tab', 'archived');
    }
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams, showArchived]);

  const loadData = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const [invRows, custRows] = await Promise.all([
        listInvoices(companyId, isDevBypass),
        listCustomers(companyId, isDevBypass),
      ]);
      if (requestId !== loadRequestIdRef.current) return;
      setInvoices(invRows);
      setCustomers(custRows);
      if (company) {
        const nextNum = await fetchNextInvoiceNumber(company, invRows, isDevBypass);
        if (requestId !== loadRequestIdRef.current) return;
        setRemoteNextInvoiceNumber(nextNum);
      }

      if (urlInvoiceId && (viewMode === 'preview' || viewMode === 'edit')) {
        const matched = invRows.find((inv) => inv.id === urlInvoiceId);
        if (matched && !(viewMode === 'edit' && matched.status === 'cancelled')) {
          setActiveInvoice(matched);
          restoredEditorRef.current = true;
        } else {
          navigateToView('list', null);
        }
      } else if (!restoredEditorRef.current) {
        restoredEditorRef.current = true;
        if (viewMode === 'list') {
          const editorSession = readOpenEditorSession(userId, companyId);
          if (editorSession?.mode === 'edit' && editorSession.invoiceId) {
            const found = invRows.find(
              (inv) => inv.id === editorSession.invoiceId && inv.status !== 'cancelled',
            );
            if (found) {
              navigateToView('edit', found);
            } else {
              clearOpenEditorSession(userId, companyId);
            }
          } else if (editorSession?.mode === 'create') {
            const backup = readDraftBackup(userId, companyId, 'new');
            if (backup) {
              if (backup.draftId) {
                const found = invRows.find(
                  (inv) => inv.id === backup.draftId && inv.status === 'draft',
                );
                if (found) {
                  navigateToView('edit', found);
                } else {
                  writeDraftBackup(userId, companyId, 'new', {
                    ...backup,
                    draftId: null,
                  });
                  clearDraftBackup(userId, companyId, backup.draftId);
                  navigateToView('create', null);
                }
              } else {
                navigateToView('create', null);
              }
            } else {
              clearOpenEditorSession(userId, companyId);
            }
          }
        }
      }
    } catch (err) {
      if (requestId !== loadRequestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [company, companyId, isDevBypass, navigateToView, urlInvoiceId, userId, viewMode]);

  useEffect(() => {
    const zohoConnected = searchParams.get('zoho_connected');
    const zohoError = searchParams.get('zoho_error');
    if (zohoConnected === '1' || zohoError) {
      if (zohoConnected === '1') {
        setSuccessMessage(
          'Zoho WorkDrive connected. Your invoice draft is restored — click "Issue Invoice" to finish and upload.',
        );
      } else if (zohoError) {
        setError(zohoError);
      }
      const next = new URLSearchParams(searchParams);
      next.delete('zoho_connected');
      next.delete('zoho_error');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, isDevBypass, userId, company?.invoice_prefix, company?.invoice_padding]);

  // Keep activeInvoice synced on browser Back/Forward navigation
  useEffect(() => {
    if ((viewMode === 'preview' || viewMode === 'edit') && urlInvoiceId) {
      if (activeInvoice?.id !== urlInvoiceId) {
        const found = invoices.find((inv) => inv.id === urlInvoiceId);
        if (found && !(viewMode === 'edit' && found.status === 'cancelled')) {
          setActiveInvoice(found);
        }
      }
    } else if (viewMode === 'list' && activeInvoice !== null) {
      setActiveInvoice(null);
    }
  }, [activeInvoice, invoices, urlInvoiceId, viewMode]);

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
      remoteNextInvoiceNumber ||
      getNextInvoiceNumber(
        invoices,
        company?.invoice_prefix ?? 'INV-',
        company?.invoice_padding ?? 3,
      ),
    [
      remoteNextInvoiceNumber,
      invoices,
      company?.invoice_prefix,
      company?.invoice_padding,
    ],
  );

  const handleAutosaveDraft = useCallback(
    async (
      draftId: string | null,
      input: InvoiceFormInput,
      customer: Customer | null,
    ): Promise<Invoice> => {
      if (!company) {
        throw new Error('Company profile is not loaded yet.');
      }

      if (!draftId) {
        const created = await createInvoice(company, customer, input, 'draft', isDevBypass);
        setInvoices((prev) => [created, ...prev.filter((inv) => inv.id !== created.id)]);
        writeOpenEditorSession(userId, companyId, {
          mode: 'edit',
          invoiceId: created.id,
          updatedAt: new Date().toISOString(),
        });
        return created;
      }

      const existingActivities =
        invoicesRef.current.find((inv) => inv.id === draftId)?.activities ?? [];
      try {
        const updated = await updateDraftInvoice(
          company,
          draftId,
          customer,
          input,
          'draft',
          isDevBypass,
          { skipActivity: true, existingActivities },
        );
        setInvoices((prev) => prev.map((inv) => (inv.id === updated.id ? updated : inv)));
        return updated;
      } catch (err) {
        if (err instanceof DraftNotFoundError) {
          clearDraftBackup(userId, companyId, draftId);
          const created = await createInvoice(company, customer, input, 'draft', isDevBypass);
          setInvoices((prev) => [created, ...prev.filter((inv) => inv.id !== created.id && inv.id !== draftId)]);
          writeOpenEditorSession(userId, companyId, {
            mode: 'edit',
            invoiceId: created.id,
            updatedAt: new Date().toISOString(),
          });
          return created;
        }
        throw err;
      }
    },
    [company, companyId, isDevBypass, userId],
  );

  const handleRecordDraftActivity = useCallback(
    async (draftId: string, changedFields: string[]) => {
      const activity = await recordDraftActivity(companyId, draftId, changedFields, isDevBypass);
      if (!activity) return;
      setInvoices((prev) =>
        prev.map((inv) =>
          inv.id === draftId
            ? { ...inv, activities: [activity, ...(inv.activities ?? [])] }
            : inv,
        ),
      );
    },
    [companyId, isDevBypass],
  );

  const performSave = async (
    input: InvoiceFormInput,
    customer: Customer | null,
    status: 'draft' | 'sent',
    autosavedDraftId: string | null,
    uploadProvider: CloudProvider | null = null,
    changedFields?: string[],
  ) => {
    if (!company) return;

    if (viewMode === 'create') {
      let saved: Invoice;
      if (autosavedDraftId) {
        try {
          saved = await updateDraftInvoice(
            company,
            autosavedDraftId,
            customer,
            input,
            status,
            isDevBypass,
            {
              skipActivity: status === 'draft' && (!changedFields || changedFields.length === 0),
              changedFields,
            },
          );
        } catch (err) {
          if (err instanceof DraftNotFoundError) {
            clearDraftBackup(userId, companyId, autosavedDraftId);
            saved = await createInvoice(company, customer, input, status, isDevBypass);
          } else {
            throw err;
          }
        }
      } else {
        saved = await createInvoice(company, customer, input, status, isDevBypass);
      }
      clearOpenEditorSession(userId, companyId);
      await loadData();
      setPendingUploadProvider(uploadProvider);
      navigateToView('preview', saved);
    } else if (viewMode === 'edit' && activeInvoice) {
      let updated: Invoice;
      if (activeInvoice.status === 'draft') {
        try {
          updated = await updateDraftInvoice(
            company,
            activeInvoice.id,
            customer,
            input,
            status,
            isDevBypass,
            {
              skipActivity: status === 'draft' && (!changedFields || changedFields.length === 0),
              changedFields,
            },
          );
        } catch (err) {
          if (err instanceof DraftNotFoundError) {
            clearDraftBackup(userId, companyId, activeInvoice.id);
            updated = await createInvoice(company, customer, input, status, isDevBypass);
          } else {
            throw err;
          }
        }
      } else {
        updated = await updateIssuedInvoice(company, activeInvoice, customer, input, isDevBypass);
      }
      clearOpenEditorSession(userId, companyId);
      await loadData();
      setPendingUploadProvider(uploadProvider);
      navigateToView('preview', updated);
    }
  };

  const handleSave = async (
    input: InvoiceFormInput,
    customer: Customer | null,
    status: 'draft' | 'sent',
    autosavedDraftId: string | null,
    changedFields?: string[],
  ) => {
    const isIssuingNewOrDraft =
      status === 'sent' && (viewMode === 'create' || activeInvoice?.status === 'draft');
    if (isIssuingNewOrDraft) {
      setIssuePrompt({ input, customer, autosavedDraftId });
      return;
    }
    await performSave(input, customer, status, autosavedDraftId, null, changedFields);
  };

  const handleUploadCloud = useCallback(
    async (_sheetEl: HTMLElement, invoice: Invoice, provider: CloudProvider) => {
      try {
        const pdfBlob = await buildInvoicePdfBlob(invoice, company?.business_subtitle);
        const cloudFields = await uploadInvoicePdfToWorkDrive({ invoice, pdfBlob });
        const nextInv: Invoice = { ...invoice, ...cloudFields };
        setActiveInvoice(nextInv);
        setInvoices((prev) => prev.map((inv) => (inv.id === nextInv.id ? nextInv : inv)));
        setSuccessMessage(
          `Invoice "${invoice.invoice_number}" PDF uploaded to Zoho WorkDrive.`,
        );
        void loadData();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Zoho WorkDrive upload failed.';
        const failedInv: Invoice = {
          ...invoice,
          cloud_provider: provider,
          cloud_upload_status: 'failed',
          cloud_upload_error: msg,
        };
        setActiveInvoice(failedInv);
        setInvoices((prev) => prev.map((inv) => (inv.id === failedInv.id ? failedInv : inv)));
        void loadData();
      } finally {
        setPendingUploadProvider(null);
      }
    },
    [company?.business_subtitle, loadData],
  );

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

  const executePermanentDelete = async (invoice: Invoice, alsoDeleteCloud: boolean) => {
    setError(null);
    setSuccessMessage(null);
    setDeletingTarget(true);
    try {
      if (alsoDeleteCloud && invoice.cloud_provider && invoice.cloud_file_id && !isDevBypass) {
        await deleteWorkDriveFile(invoice.cloud_file_id);
      }
      await permanentlyDeleteInvoice(companyId, invoice.id, isDevBypass);
      clearDraftBackup(userId, companyId, invoice.id);
      const newBackup = readDraftBackup(userId, companyId, 'new');
      if (newBackup?.draftId === invoice.id) {
        clearDraftBackup(userId, companyId, 'new');
      }
      await loadData();
      if (viewMode === 'preview' && activeInvoice?.id === invoice.id) {
        navigateToView('list', null);
      }
      setDeleteTarget(null);
      setSuccessMessage(`Invoice "${invoice.invoice_number}" permanently deleted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to permanently delete invoice.');
    } finally {
      setDeletingTarget(false);
    }
  };

  const handleDeletePermanently = async (invoice: Invoice) => {
    if (invoice.cloud_provider && invoice.cloud_file_id && !isDevBypass) {
      setDeleteCloudToo(true);
      setDeleteTarget(invoice);
      return;
    }
    if (
      !window.confirm(
        `Permanently delete invoice "${invoice.invoice_number}"? This cannot be undone and will permanently remove the invoice, its line items, payment records, and activity history.`,
      )
    ) {
      return;
    }
    await executePermanentDelete(invoice, false);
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
    if (archivedCount === 0 || deletingAllArchived) return;
    if (
      !window.confirm(
        `Permanently delete all ${archivedCount} archived invoice(s)? This cannot be undone and will permanently remove those invoices, their line items, payment records, and activity history.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccessMessage(null);
    setDeletingAllArchived(true);
    const archivedIds = invoices.filter((inv) => Boolean(inv.archived_at)).map((inv) => inv.id);
    try {
      await permanentlyDeleteAllArchivedInvoices(companyId, isDevBypass);
      for (const id of archivedIds) {
        clearDraftBackup(userId, companyId, id);
      }
      const newBackup = readDraftBackup(userId, companyId, 'new');
      if (newBackup?.draftId && archivedIds.includes(newBackup.draftId)) {
        clearDraftBackup(userId, companyId, 'new');
      }
      await loadData();
      setSuccessMessage(`Permanently deleted ${archivedIds.length} archived invoice(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete archived invoices.');
    } finally {
      setDeletingAllArchived(false);
    }
  };

  const renderStatusBanners = () => (
    <>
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
    </>
  );

  if (viewMode === 'create' && company) {
    return (
      <>
        {renderStatusBanners()}
        <InvoiceForm
          userId={userId}
          company={company}
          customers={customers}
          suggestedInvoiceNumber={suggestedInvoiceNumber}
          onAutosaveDraft={handleAutosaveDraft}
          onRecordDraftActivity={handleRecordDraftActivity}
          onSave={handleSave}
          onCancel={() => {
            clearOpenEditorSession(userId, companyId);
            void loadData();
            navigateToView('list', null);
          }}
        />
        {issuePrompt && (
          <IssueInvoiceModal
            invoiceNumber={issuePrompt.input.invoiceNumber}
            customerName={issuePrompt.customer?.name ?? ''}
            isDevBypass={isDevBypass}
            onConfirm={async ({ uploadProvider }) => {
              const promptData = issuePrompt;
              await performSave(
                promptData.input,
                promptData.customer,
                'sent',
                promptData.autosavedDraftId,
                uploadProvider,
              );
              setIssuePrompt(null);
            }}
            onClose={() => setIssuePrompt(null)}
          />
        )}
      </>
    );
  }

  const startEditIssued = (invoice: Invoice) => {
    if (invoice.status === 'cancelled' || invoice.status === 'draft') return;
    const confirmed = window.confirm(
      `Invoice ${invoice.invoice_number} has already been issued. Do you want to edit it? Recorded payments will stay intact and changes will be logged in Activity History.`,
    );
    if (!confirmed) return;
    writeOpenEditorSession(userId, companyId, {
      mode: 'edit',
      invoiceId: invoice.id,
      updatedAt: new Date().toISOString(),
    });
    navigateToView('edit', invoice);
  };

  if (viewMode === 'edit' && activeInvoice && activeInvoice.status !== 'cancelled' && company) {
    return (
      <>
        {renderStatusBanners()}
        <InvoiceForm
          userId={userId}
          company={company}
          customers={customers}
          initialInvoice={activeInvoice}
          suggestedInvoiceNumber={activeInvoice.invoice_number}
          onAutosaveDraft={handleAutosaveDraft}
          onRecordDraftActivity={handleRecordDraftActivity}
          onSave={handleSave}
          onCancel={() => {
            clearOpenEditorSession(userId, companyId);
            void loadData();
            navigateToView('list', null);
          }}
        />
        {issuePrompt && (
          <IssueInvoiceModal
            invoiceNumber={issuePrompt.input.invoiceNumber}
            customerName={issuePrompt.customer?.name ?? ''}
            isDevBypass={isDevBypass}
            onConfirm={async ({ uploadProvider }) => {
              const promptData = issuePrompt;
              await performSave(
                promptData.input,
                promptData.customer,
                'sent',
                promptData.autosavedDraftId,
                uploadProvider,
              );
              setIssuePrompt(null);
            }}
            onClose={() => setIssuePrompt(null)}
          />
        )}
      </>
    );
  }

  const renderDeleteModal = () => {
    if (!deleteTarget) return null;
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title">
        <div className="card modal-card" style={{ maxWidth: 460 }}>
          <div className="table-card-header">
            <h3 id="delete-modal-title">Delete Invoice {deleteTarget.invoice_number}?</h3>
          </div>
          <div className="card-body form-stack">
            <p className="page-subtitle" style={{ margin: 0 }}>
              This cannot be undone and will permanently remove the invoice, its line items,
              payment records, and activity history.
            </p>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={deleteCloudToo}
                onChange={(e) => setDeleteCloudToo(e.target.checked)}
                disabled={deletingTarget}
              />
              <span>Also delete the linked PDF copy from Zoho WorkDrive</span>
            </label>
            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setDeleteTarget(null)}
                disabled={deletingTarget}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ background: '#dc2626', borderColor: '#dc2626' }}
                onClick={() => void executePermanentDelete(deleteTarget, deleteCloudToo)}
                disabled={deletingTarget}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>{deletingTarget ? 'Deleting...' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (viewMode === 'preview' && activeInvoice) {
    return (
      <>
        {renderStatusBanners()}
        <InvoicePreview
          invoice={activeInvoice}
          companyBusinessSubtitle={company?.business_subtitle}
          pendingUploadProvider={pendingUploadProvider}
          onUploadCloud={handleUploadCloud}
          onBack={() => {
            setPendingUploadProvider(null);
            navigateToView('list', null);
          }}
          onEditDraft={
            activeInvoice.status === 'draft'
              ? (inv) => {
                  writeOpenEditorSession(userId, companyId, {
                    mode: 'edit',
                    invoiceId: inv.id,
                    updatedAt: new Date().toISOString(),
                  });
                  navigateToView('edit', inv);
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
        {renderDeleteModal()}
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
            writeOpenEditorSession(userId, companyId, {
              mode: 'create',
              invoiceId: null,
              updatedAt: new Date().toISOString(),
            });
            navigateToView('create', null);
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
              onClick={toggleArchivedTab}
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
                        <div className="page-subtitle">{formatInvoiceDate(invoice.invoice_date)}</div>
                      </td>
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
                      <td className="text-right">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => navigateToView('preview', invoice)}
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
                                    writeOpenEditorSession(userId, companyId, {
                                      mode: 'edit',
                                      invoiceId: invoice.id,
                                      updatedAt: new Date().toISOString(),
                                    });
                                    navigateToView('edit', invoice);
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
      {renderDeleteModal()}
    </div>
  );
}
