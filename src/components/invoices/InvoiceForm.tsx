import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CloudOff,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  CompanyProfile,
  Customer,
  GstMode,
  Invoice,
  InvoiceFormInput,
} from '../../types/domain';
import { formatCurrency } from '../../utils/currency';
import {
  clearDraftBackup,
  readDraftBackup,
  writeDraftBackup,
} from '../../utils/draftBackup';
import { calculateInvoiceTotals } from '../../utils/invoiceTotals';

type SyncStatus = 'idle' | 'saving' | 'saved' | 'error' | 'local_only';

interface InvoiceFormProps {
  userId: string;
  company: CompanyProfile;
  customers: Customer[];
  initialInvoice?: Invoice | null;
  suggestedInvoiceNumber: string;
  onAutosaveDraft?: (
    draftId: string | null,
    input: InvoiceFormInput,
    customer: Customer | null,
  ) => Promise<Invoice>;
  onRecordDraftActivity?: (draftId: string, changedFields: string[]) => Promise<void>;
  onSave: (
    input: InvoiceFormInput,
    customer: Customer | null,
    status: 'draft' | 'sent',
    autosavedDraftId: string | null,
    changedFields?: string[],
  ) => Promise<void>;
  onCancel: () => void;
}

import { localTodayIso } from '../../utils/dateFormat';
import { round2 as sharedRound2 } from '../../utils/invoiceTotals';

const DEFAULT_INVOICE_NOTES =
  'Interest on all Outstanding Invoices/Bills will be charged @ 23% PA.\nAll disputes subject to Hyderabad jurisdiction only.';

function todayIso(): string {
  return localTodayIso();
}

interface LineItemRowState {
  id: string;
  description: string;
  hsnSac: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountValue: string;
  discountType: 'amount' | 'percent';
  gstRate: string;
  isCustomGst?: boolean;
}

function round2(value: number): number {
  return sharedRound2(value);
}

function createEmptyLineItemRow(): LineItemRowState {
  return {
    id: crypto.randomUUID(),
    description: '',
    hsnSac: '',
    quantity: '1',
    unit: '',
    unitPrice: '',
    discountValue: '',
    discountType: 'amount',
    gstRate: '',
  };
}

function formItemToRow(item: InvoiceFormInput['items'][number]): LineItemRowState {
  const qty = Number(item.quantity);
  const price = Number(item.unitPrice);
  const discountType = item.discountType === 'percent' ? 'percent' : 'amount';
  const discountRaw =
    discountType === 'percent'
      ? Number(item.discountValue ?? 0)
      : Number(item.discountAmount ?? 0);
  const hasSavedContent = item.description.trim().length > 0;

  return {
    id: crypto.randomUUID(),
    description: item.description,
    hsnSac: item.hsnSac ?? '',
    quantity: Number.isFinite(qty) && qty >= 0 ? String(qty) : '1',
    unit: item.unit ?? '',
    unitPrice: price > 0 || (hasSavedContent && price === 0) ? String(price) : '',
    discountValue: discountRaw > 0 ? String(discountRaw) : '',
    discountType,
    gstRate:
      item.gstRate > 0 || (hasSavedContent && item.gstRate === 0) ? String(item.gstRate) : '',
  };
}

function rowToFormItem(
  row: LineItemRowState,
  gstMode: GstMode,
): InvoiceFormInput['items'][number] {
  const quantity = Math.max(0, Number(row.quantity) || 0);
  const unitPrice = Math.max(0, Number(row.unitPrice) || 0);
  const gross = round2(quantity * unitPrice);
  const rawDiscount = Math.max(0, Number(row.discountValue) || 0);
  const discountAmount =
    row.discountType === 'percent'
      ? Math.min(gross, round2((gross * Math.min(100, rawDiscount)) / 100))
      : Math.min(gross, rawDiscount);

  return {
    description: row.description,
    hsnSac: row.hsnSac,
    quantity,
    unit: row.unit,
    unitPrice,
    discountAmount,
    discountType: row.discountType,
    discountValue: rawDiscount,
    gstRate: gstMode === 'none' ? 0 : Math.max(0, Number(row.gstRate) || 0),
  };
}

function hasLineItemData(row: LineItemRowState): boolean {
  return Boolean(
    row.description.trim() ||
      row.hsnSac.trim() ||
      row.unit.trim() ||
      row.unitPrice.trim() ||
      row.discountValue.trim() ||
      row.gstRate.trim() ||
      (row.quantity.trim() !== '' && row.quantity.trim() !== '1'),
  );
}

function sanitizeNonNegativeInput(raw: string): string {
  if (raw === '') return '';
  const cleaned = raw.replace(/-/g, '');
  const parsed = Number(cleaned);
  if (Number.isNaN(parsed) || parsed < 0) return '';
  return cleaned;
}

function blockNegativeNumericKeys(event: React.KeyboardEvent<HTMLInputElement>): void {
  if (event.key === '-' || event.key === 'e' || event.key === 'E' || event.key === '+') {
    event.preventDefault();
  }
}

export function InvoiceForm({
  userId,
  company,
  customers,
  initialInvoice,
  suggestedInvoiceNumber,
  onAutosaveDraft,
  onRecordDraftActivity,
  onSave,
  onCancel,
}: InvoiceFormProps) {
  const defaultCurrency = initialInvoice?.currency_code || company.default_currency || 'INR';
  const isIssuedEdit = Boolean(initialInvoice && initialInvoice.status !== 'draft');
  const existingPaid = Number(initialInvoice?.amount_paid ?? 0);
  const draftKey = initialInvoice?.id ?? 'new';

  const restoredBackup = useMemo(() => {
    const backup = readDraftBackup(userId, company.id, draftKey);
    if (!backup) return null;
    if (!initialInvoice) return backup;
    if (backup.syncedToSupabase) return null;
    const backupTs = Date.parse(backup.updatedAt) || 0;
    const remoteTs = Date.parse(initialInvoice.updated_at) || 0;
    return backupTs > remoteTs ? backup : null;
  }, [userId, company.id, draftKey, initialInvoice]);

  const mountedRef = useRef(true);
  const editVersionRef = useRef(0);
  const skipNextAutosaveRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [customerId, setCustomerId] = useState<string>(
    restoredBackup?.customerId ?? initialInvoice?.customer_id ?? '',
  );
  const [invoiceNumber, setInvoiceNumber] = useState(
    initialInvoice?.invoice_number ?? suggestedInvoiceNumber,
  );
  const prevSuggestedNumberRef = useRef(suggestedInvoiceNumber);

  useEffect(() => {
    if (!initialInvoice && prevSuggestedNumberRef.current !== suggestedInvoiceNumber) {
      skipNextAutosaveRef.current = true;
      setInvoiceNumber((curr) =>
        curr === prevSuggestedNumberRef.current ? suggestedInvoiceNumber : curr,
      );
      prevSuggestedNumberRef.current = suggestedInvoiceNumber;
    }
  }, [initialInvoice, suggestedInvoiceNumber]);

  useEffect(() => {
    if (initialInvoice?.invoice_number && !hasUserEditedRef.current) {
      skipNextAutosaveRef.current = true;
      setInvoiceNumber(initialInvoice.invoice_number);
    }
  }, [initialInvoice?.id, initialInvoice?.invoice_number]);
  const [invoiceDate, setInvoiceDate] = useState(
    restoredBackup?.invoiceDate ?? initialInvoice?.invoice_date ?? todayIso(),
  );
  const [paymentTerms, setPaymentTerms] = useState(
    restoredBackup?.paymentTerms ?? initialInvoice?.payment_terms ?? 'Net 15',
  );
  const [dueDate, setDueDate] = useState(
    restoredBackup?.dueDate ?? initialInvoice?.due_date ?? todayIso(),
  );
  const [ewayBillNumber, setEwayBillNumber] = useState(
    restoredBackup?.ewayBillNumber ?? initialInvoice?.eway_bill_number ?? '',
  );
  const [vehicleNumber, setVehicleNumber] = useState(
    restoredBackup?.vehicleNumber ?? initialInvoice?.vehicle_number ?? '',
  );
  const [poNumber, setPoNumber] = useState(
    restoredBackup?.poNumber ?? initialInvoice?.po_number ?? '',
  );
  const [poDate, setPoDate] = useState(
    restoredBackup?.poDate ?? initialInvoice?.po_date ?? '',
  );
  const [dispatchedThrough, setDispatchedThrough] = useState(
    restoredBackup?.dispatchedThrough ?? initialInvoice?.dispatched_through ?? '',
  );
  const [destination, setDestination] = useState(
    restoredBackup?.destination ?? initialInvoice?.destination ?? '',
  );
  const [placeOfSupply, setPlaceOfSupply] = useState(
    restoredBackup?.placeOfSupply ?? initialInvoice?.place_of_supply ?? '',
  );
  const [gstMode, setGstMode] = useState<GstMode>(
    restoredBackup?.gstMode ?? initialInvoice?.gst_mode ?? 'cgst_sgst',
  );
  const [shipToName, setShipToName] = useState(
    restoredBackup?.shipToName ?? initialInvoice?.ship_to_name ?? '',
  );
  const [shipToAddress, setShipToAddress] = useState(
    restoredBackup?.shipToAddress ?? initialInvoice?.ship_to_address ?? '',
  );
  const [notes, setNotes] = useState(
    restoredBackup?.notes ?? initialInvoice?.notes ?? DEFAULT_INVOICE_NOTES,
  );

  const [itemRows, setItemRows] = useState<LineItemRowState[]>(() => {
    if (restoredBackup && restoredBackup.items.length > 0) {
      return restoredBackup.items.map(formItemToRow);
    }
    return initialInvoice && initialInvoice.items.length > 0
      ? initialInvoice.items.map((item) =>
          formItemToRow({
            description: item.description,
            hsnSac: item.hsn_sac ?? '',
            quantity: item.quantity,
            unit: item.unit ?? '',
            unitPrice: item.unit_price,
            discountAmount: item.discount_amount,
            gstRate: item.gst_rate,
          }),
        )
      : [createEmptyLineItemRow()];
  });

  const configuredGstRates = useMemo(() => {
    const base =
      Array.isArray(company.gst_rates) && company.gst_rates.length > 0
        ? company.gst_rates
        : [0, 5, 12, 18, 28];
    const valid = base
      .map((r) => Number(r))
      .filter((r) => Number.isFinite(r) && r >= 0 && r <= 100);
    return Array.from(new Set(valid)).sort((a, b) => a - b);
  }, [company.gst_rates]);

  const items = useMemo(
    () => itemRows.map((row) => rowToFormItem(row, gstMode)),
    [itemRows, gstMode],
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => {
    if (restoredBackup && !restoredBackup.syncedToSupabase) {
      return isIssuedEdit ? 'local_only' : 'error';
    }
    if (initialInvoice && !isIssuedEdit) return 'saved';
    return 'idle';
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(
    initialInvoice?.updated_at ?? null,
  );
  const [restoredNotice, setRestoredNotice] = useState<boolean>(Boolean(restoredBackup));

  const savedDraftIdRef = useRef<string | null>(
    initialInvoice?.id ?? restoredBackup?.draftId ?? null,
  );
  const hasUserEditedRef = useRef<boolean>(
    Boolean(restoredBackup && !restoredBackup.syncedToSupabase),
  );
  const explicitSubmitRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const activityPauseTimerRef = useRef<number | null>(null);
  const inFlightSyncRef = useRef<Promise<void> | null>(null);
  const syncStatusRef = useRef<SyncStatus>(syncStatus);
  syncStatusRef.current = syncStatus;

  type SnapshotShape = {
    customerId: string;
    invoiceNumber: string;
    invoiceDate: string;
    paymentTerms: string;
    dueDate: string;
    ewayBillNumber: string;
    vehicleNumber: string;
    poNumber: string;
    poDate: string;
    dispatchedThrough: string;
    destination: string;
    placeOfSupply: string;
    gstMode: GstMode;
    shipToName: string;
    shipToAddress: string;
    notes: string;
    itemsSig: string;
  };

  const buildSnapshot = useCallback(
    (s: {
      customerId: string;
      invoiceNumber: string;
      invoiceDate: string;
      paymentTerms: string;
      dueDate: string;
      ewayBillNumber: string;
      vehicleNumber: string;
      poNumber?: string;
      poDate?: string;
      dispatchedThrough?: string;
      destination?: string;
      placeOfSupply: string;
      gstMode: GstMode;
      shipToName: string;
      shipToAddress: string;
      notes: string;
      itemRows: LineItemRowState[];
    }): SnapshotShape => ({
      customerId: s.customerId,
      invoiceNumber: s.invoiceNumber.trim(),
      invoiceDate: s.invoiceDate,
      paymentTerms: s.paymentTerms.trim(),
      dueDate: s.dueDate,
      ewayBillNumber: s.ewayBillNumber.trim(),
      vehicleNumber: s.vehicleNumber.trim().toUpperCase(),
      poNumber: (s.poNumber ?? '').trim(),
      poDate: (s.poDate ?? '').trim(),
      dispatchedThrough: (s.dispatchedThrough ?? '').trim(),
      destination: (s.destination ?? '').trim(),
      placeOfSupply: s.placeOfSupply.trim(),
      gstMode: s.gstMode,
      shipToName: s.shipToName.trim(),
      shipToAddress: s.shipToAddress.trim(),
      notes: s.notes.trim(),
      itemsSig: JSON.stringify(
        s.itemRows
          .filter((r) => r.description.trim().length > 0)
          .map((r) => ({
            d: r.description.trim(),
            h: r.hsnSac.trim(),
            q: r.quantity,
            u: r.unit.trim(),
            p: r.unitPrice,
            dv: r.discountValue,
            dt: r.discountType,
            g: r.gstRate,
          })),
      ),
    }),
    [],
  );

  const activityBaselineRef = useRef<SnapshotShape | null>(null);
  if (activityBaselineRef.current === null) {
    activityBaselineRef.current = buildSnapshot({
      customerId: initialInvoice?.customer_id ?? '',
      invoiceNumber: initialInvoice?.invoice_number ?? suggestedInvoiceNumber,
      invoiceDate: initialInvoice?.invoice_date ?? todayIso(),
      paymentTerms: initialInvoice?.payment_terms ?? 'Net 15',
      dueDate: initialInvoice?.due_date ?? todayIso(),
      ewayBillNumber: initialInvoice?.eway_bill_number ?? '',
      vehicleNumber: initialInvoice?.vehicle_number ?? '',
      poNumber: initialInvoice?.po_number ?? '',
      poDate: initialInvoice?.po_date ?? '',
      dispatchedThrough: initialInvoice?.dispatched_through ?? '',
      destination: initialInvoice?.destination ?? '',
      placeOfSupply: initialInvoice?.place_of_supply ?? '',
      gstMode: initialInvoice?.gst_mode ?? 'cgst_sgst',
      shipToName: initialInvoice?.ship_to_name ?? '',
      shipToAddress: initialInvoice?.ship_to_address ?? '',
      notes: initialInvoice?.notes ?? DEFAULT_INVOICE_NOTES,
      itemRows:
        initialInvoice && initialInvoice.items.length > 0
          ? initialInvoice.items.map((item) =>
              formItemToRow({
                description: item.description,
                hsnSac: item.hsn_sac ?? '',
                quantity: item.quantity,
                unit: item.unit ?? '',
                unitPrice: item.unit_price,
                discountAmount: item.discount_amount,
                gstRate: item.gst_rate,
              }),
            )
          : [],
    });
  }

  const getChangedFieldsSinceBaseline = useCallback(
    (rows: LineItemRowState[]): string[] => {
      const base = activityBaselineRef.current;
      if (!base) return [];
      const curr = buildSnapshot({ ...latestRef.current, itemRows: rows });
      const changed: string[] = [];
      if (base.customerId !== curr.customerId) changed.push('Customer');
      if (base.invoiceNumber !== curr.invoiceNumber) changed.push('Invoice Number');
      if (base.invoiceDate !== curr.invoiceDate) changed.push('Invoice Date');
      if (base.paymentTerms !== curr.paymentTerms) changed.push('Payment Terms');
      if (base.dueDate !== curr.dueDate) changed.push('Due Date');
      if (base.ewayBillNumber !== curr.ewayBillNumber) changed.push('E-Way Bill No.');
      if (base.vehicleNumber !== curr.vehicleNumber) changed.push('Vehicle No.');
      if (base.poNumber !== curr.poNumber) changed.push('P.O. Number');
      if (base.poDate !== curr.poDate) changed.push('P.O. Date');
      if (base.dispatchedThrough !== curr.dispatchedThrough) changed.push('Dispatched Through');
      if (base.destination !== curr.destination) changed.push('Destination');
      if (base.placeOfSupply !== curr.placeOfSupply) changed.push('Place of Supply');
      if (base.gstMode !== curr.gstMode) changed.push('GST Mode');
      if (base.shipToName !== curr.shipToName || base.shipToAddress !== curr.shipToAddress) {
        changed.push('Ship To');
      }
      if (base.notes !== curr.notes) changed.push('Note');
      if (base.itemsSig !== curr.itemsSig) changed.push('Line Items');
      return changed;
    },
    [buildSnapshot],
  );

  const flushDraftActivity = useCallback(async () => {
    if (isIssuedEdit || !onRecordDraftActivity || !savedDraftIdRef.current) return;
    if (activityPauseTimerRef.current !== null) {
      window.clearTimeout(activityPauseTimerRef.current);
      activityPauseTimerRef.current = null;
    }
    const changed = getChangedFieldsSinceBaseline(itemRows);
    if (changed.length === 0) return;
    const snap = buildSnapshot({ ...latestRef.current, itemRows });
    try {
      await onRecordDraftActivity(savedDraftIdRef.current, changed);
      activityBaselineRef.current = snap;
    } catch {
      // Non-blocking: will retry on next pause or explicit save
    }
  }, [buildSnapshot, getChangedFieldsSinceBaseline, isIssuedEdit, itemRows, onRecordDraftActivity]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId],
  );

  const totals = useMemo(() => calculateInvoiceTotals(items, gstMode), [items, gstMode]);
  const belowPaidAmount = isIssuedEdit && totals.grandTotal < existingPaid;

  const latestRef = useRef({
    customerId,
    invoiceNumber,
    invoiceDate,
    paymentTerms,
    dueDate,
    ewayBillNumber,
    vehicleNumber,
    poNumber,
    poDate,
    dispatchedThrough,
    destination,
    placeOfSupply,
    gstMode,
    shipToName,
    shipToAddress,
    notes,
    items,
    selectedCustomer,
  });
  latestRef.current = {
    customerId,
    invoiceNumber,
    invoiceDate,
    paymentTerms,
    dueDate,
    ewayBillNumber,
    vehicleNumber,
    poNumber,
    poDate,
    dispatchedThrough,
    destination,
    placeOfSupply,
    gstMode,
    shipToName,
    shipToAddress,
    notes,
    items,
    selectedCustomer,
  };

  const persistLocalBackupNow = useCallback(
    (syncedToSupabase: boolean) => {
      const snap = latestRef.current;
      const now = new Date().toISOString();
      const payload = {
        draftId: savedDraftIdRef.current,
        customerId: snap.customerId,
        invoiceNumber: snap.invoiceNumber,
        invoiceDate: snap.invoiceDate,
        paymentTerms: snap.paymentTerms,
        dueDate: snap.dueDate,
        ewayBillNumber: snap.ewayBillNumber,
        vehicleNumber: snap.vehicleNumber,
        poNumber: snap.poNumber,
        poDate: snap.poDate,
        dispatchedThrough: snap.dispatchedThrough,
        destination: snap.destination,
        placeOfSupply: snap.placeOfSupply,
        gstMode: snap.gstMode,
        shipToName: snap.shipToName,
        shipToAddress: snap.shipToAddress,
        notes: snap.notes,
        items: snap.items,
        updatedAt: now,
        syncedToSupabase,
      };
      writeDraftBackup(userId, company.id, draftKey, payload);
      if (savedDraftIdRef.current && savedDraftIdRef.current !== draftKey) {
        writeDraftBackup(userId, company.id, savedDraftIdRef.current, payload);
      }
    },
    [userId, company.id, draftKey],
  );

  const flushAutosave = useCallback(async () => {
    if (
      isIssuedEdit ||
      !onAutosaveDraft ||
      !hasUserEditedRef.current ||
      submittingRef.current ||
      explicitSubmitRef.current
    ) {
      return;
    }

    if (inFlightSyncRef.current) {
      await inFlightSyncRef.current;
      return;
    }

    const snap = latestRef.current;
    if (!snap.invoiceNumber.trim() || !snap.invoiceDate || !snap.dueDate) {
      persistLocalBackupNow(false);
      setSyncStatus('error');
      setSyncError('Invoice number, invoice date, and due date are required to sync draft.');
      return;
    }

    const run = async () => {
      setSyncStatus('saving');
      setSyncError(null);
      const validItems = snap.items.filter((item) => item.description.trim().length > 0);
      const input: InvoiceFormInput = {
        customerId: snap.selectedCustomer?.id ?? null,
        invoiceNumber: snap.invoiceNumber,
        invoiceDate: snap.invoiceDate,
        paymentTerms: snap.paymentTerms,
        dueDate: snap.dueDate,
        ewayBillNumber: snap.ewayBillNumber,
        vehicleNumber: snap.vehicleNumber,
        poNumber: snap.poNumber,
        poDate: snap.poDate,
        dispatchedThrough: snap.dispatchedThrough,
        destination: snap.destination,
        placeOfSupply: snap.placeOfSupply,
        currencyCode: defaultCurrency,
        gstMode: snap.gstMode,
        shipToName: snap.shipToName,
        shipToAddress: snap.shipToAddress,
        notes: snap.notes,
        items: validItems,
      };

      try {
        const versionAtStart = editVersionRef.current;
        const prevDraftId = savedDraftIdRef.current;
        const saved = await onAutosaveDraft(prevDraftId, input, snap.selectedCustomer);
        savedDraftIdRef.current = saved.id;
        if (prevDraftId && prevDraftId !== saved.id) {
          clearDraftBackup(userId, company.id, prevDraftId);
        }
        if (!mountedRef.current) return;
        const hasNewerEdits = editVersionRef.current !== versionAtStart;
        if (!hasNewerEdits) {
          if (saved.invoice_number && saved.invoice_number !== snap.invoiceNumber) {
            skipNextAutosaveRef.current = true;
            setInvoiceNumber(saved.invoice_number);
          }
          hasUserEditedRef.current = false;
          clearDraftBackup(userId, company.id, draftKey);
          if (saved.id !== draftKey) {
            clearDraftBackup(userId, company.id, saved.id);
          }
          setSyncStatus('saved');
          setSyncError(null);
          setLastSavedAt(saved.updated_at);
          setRestoredNotice(false);
        }

        if (onRecordDraftActivity) {
          if (activityPauseTimerRef.current !== null) {
            window.clearTimeout(activityPauseTimerRef.current);
          }
          activityPauseTimerRef.current = window.setTimeout(() => {
            activityPauseTimerRef.current = null;
            void flushDraftActivityRef.current();
          }, 10_000);
        }
        if (hasNewerEdits) {
          if (debounceTimerRef.current !== null) {
            window.clearTimeout(debounceTimerRef.current);
          }
          debounceTimerRef.current = window.setTimeout(() => {
            debounceTimerRef.current = null;
            void flushAutosaveRef.current();
          }, 300);
        }
      } catch (err) {
        persistLocalBackupNow(false);
        if (!mountedRef.current) return;
        setSyncStatus('error');
        setSyncError(err instanceof Error ? err.message : 'Unable to sync draft to Supabase.');
      }
    };

    const promise = run().finally(() => {
      inFlightSyncRef.current = null;
    });
    inFlightSyncRef.current = promise;
    await promise;
  }, [
    isIssuedEdit,
    onAutosaveDraft,
    onRecordDraftActivity,
    flushDraftActivity,
    defaultCurrency,
    persistLocalBackupNow,
    userId,
    company.id,
    draftKey,
  ]);

  const flushAutosaveRef = useRef(flushAutosave);
  flushAutosaveRef.current = flushAutosave;
  const flushDraftActivityRef = useRef(flushDraftActivity);
  flushDraftActivityRef.current = flushDraftActivity;

  const scheduleAutosave = useCallback(() => {
    editVersionRef.current += 1;
    hasUserEditedRef.current = true;
    persistLocalBackupNow(false);

    if (isIssuedEdit) {
      setSyncStatus('local_only');
      return;
    }

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    setSyncStatus('saving');
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void flushAutosaveRef.current();
    }, 900);
  }, [isIssuedEdit, persistLocalBackupNow]);

  // Trigger autosave whenever any editable field changes after mount
  const isFirstRenderRef = useRef(true);
  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      if (restoredBackup && !restoredBackup.syncedToSupabase && !isIssuedEdit) {
        void flushAutosaveRef.current();
      }
      return;
    }
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    scheduleAutosave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    customerId,
    invoiceNumber,
    invoiceDate,
    paymentTerms,
    dueDate,
    ewayBillNumber,
    vehicleNumber,
    poNumber,
    poDate,
    dispatchedThrough,
    destination,
    placeOfSupply,
    gstMode,
    shipToName,
    shipToAddress,
    notes,
    items,
  ]);

  // Save immediately when app goes to background, page hides/unloads, or connection returns
  useEffect(() => {
    const flushNow = () => {
      if (!hasUserEditedRef.current || explicitSubmitRef.current) return;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      persistLocalBackupNow(false);
      if (!isIssuedEdit) {
        void flushAutosaveRef.current();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      } else if (
        document.visibilityState === 'visible' &&
        !isIssuedEdit &&
        (syncStatusRef.current === 'error' || hasUserEditedRef.current)
      ) {
        void flushAutosaveRef.current();
      }
    };

    const handleOnline = () => {
      if (!isIssuedEdit && (syncStatusRef.current === 'error' || hasUserEditedRef.current)) {
        void flushAutosaveRef.current();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushNow);
      window.removeEventListener('beforeunload', flushNow);
      window.removeEventListener('online', handleOnline);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (activityPauseTimerRef.current !== null) {
        window.clearTimeout(activityPauseTimerRef.current);
        activityPauseTimerRef.current = null;
      }
      if (hasUserEditedRef.current && !explicitSubmitRef.current) {
        persistLocalBackupNow(false);
        if (!isIssuedEdit) {
          void flushAutosaveRef.current().then(() => flushDraftActivityRef.current());
        }
      } else if (!explicitSubmitRef.current && !isIssuedEdit) {
        void flushDraftActivityRef.current();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isIssuedEdit]);

  const updateItemRow = (index: number, patch: Partial<LineItemRowState>) => {
    setItemRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const addItem = () => {
    setItemRows((prev) => [...prev, createEmptyLineItemRow()]);
  };

  const removeItem = (index: number) => {
    if (itemRows.length <= 1) return;
    const target = itemRows[index];
    if (
      target &&
      hasLineItemData(target) &&
      !window.confirm('Remove this line item? Its entered values will be discarded.')
    ) {
      return;
    }
    setItemRows((prev) => prev.filter((_, i) => i !== index));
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

    if (!isIssuedEdit && targetStatus === 'sent' && !selectedCustomer) {
      setError('Select a customer before issuing an invoice.');
      return;
    }

    if (dueDate < invoiceDate) {
      setError('Due date cannot be earlier than the invoice date.');
      return;
    }

    const invalidRowIndex = itemRows.findIndex((row) => {
      const qty = row.quantity.trim() === '' ? 0 : Number(row.quantity);
      const rate = row.unitPrice.trim() === '' ? 0 : Number(row.unitPrice);
      const disc = row.discountValue.trim() === '' ? 0 : Number(row.discountValue);
      const gst = row.gstRate.trim() === '' ? 0 : Number(row.gstRate);
      if (
        !Number.isFinite(qty) ||
        qty < 0 ||
        !Number.isFinite(rate) ||
        rate < 0 ||
        !Number.isFinite(disc) ||
        disc < 0 ||
        !Number.isFinite(gst) ||
        gst < 0 ||
        gst > 100
      ) {
        return true;
      }
      if (row.discountType === 'percent' && disc > 100) {
        return true;
      }
      if (!row.description.trim() && hasLineItemData(row)) {
        return true;
      }
      return false;
    });

    if (invalidRowIndex !== -1) {
      const badRow = itemRows[invalidRowIndex];
      if (!badRow.description.trim() && hasLineItemData(badRow)) {
        setError(`Line item #${invalidRowIndex + 1} needs a description.`);
      } else if (badRow.discountType === 'percent' && Number(badRow.discountValue) > 100) {
        setError(`Line item #${invalidRowIndex + 1} percentage discount cannot exceed 100%.`);
      } else {
        setError(
          `Line item #${invalidRowIndex + 1} contains an invalid or negative numeric value.`,
        );
      }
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

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (activityPauseTimerRef.current !== null) {
      window.clearTimeout(activityPauseTimerRef.current);
      activityPauseTimerRef.current = null;
    }
    explicitSubmitRef.current = true;
    submittingRef.current = true;
    if (inFlightSyncRef.current) {
      await inFlightSyncRef.current;
    }

    const changedFields = getChangedFieldsSinceBaseline(itemRows);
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
          poNumber,
          poDate,
          dispatchedThrough,
          destination,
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
        savedDraftIdRef.current,
        changedFields,
      );
      activityBaselineRef.current = buildSnapshot({ ...latestRef.current, itemRows });
      hasUserEditedRef.current = false;
      clearDraftBackup(userId, company.id, draftKey);
      if (savedDraftIdRef.current && savedDraftIdRef.current !== draftKey) {
        clearDraftBackup(userId, company.id, savedDraftIdRef.current);
      }
    } catch (err) {
      explicitSubmitRef.current = false;
      setError(err instanceof Error ? err.message : 'Unable to save invoice.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleBackClick = async () => {
    if (hasUserEditedRef.current && !isIssuedEdit) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      persistLocalBackupNow(false);
      await flushAutosave();
    }
    if (!isIssuedEdit) {
      await flushDraftActivity();
    }
    onCancel();
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitWithStatus(isIssuedEdit ? 'sent' : 'draft');
  };

  return (
    <div>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleBackClick()}
          >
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

        <div className="button-row" style={{ alignItems: 'center' }}>
          {syncStatus === 'saving' && (
            <span className="phase-chip" role="status">
              <Loader2 size={13} style={{ marginRight: 5 }} aria-hidden="true" />
              Saving draft...
            </span>
          )}
          {syncStatus === 'saved' && (
            <span className="phase-chip" role="status">
              <CheckCircle2 size={13} style={{ marginRight: 5 }} aria-hidden="true" />
              Draft saved
              {lastSavedAt ? ` · ${new Date(lastSavedAt).toLocaleTimeString()}` : ''}
            </span>
          )}
          {syncStatus === 'local_only' && (
            <span className="phase-chip" role="status">
              Backed up locally · Save to update issued invoice
            </span>
          )}
          {syncStatus === 'error' && (
            <>
              <span className="phase-chip" style={{ color: '#b91c1c' }} role="status">
                <CloudOff size={13} style={{ marginRight: 5 }} aria-hidden="true" />
                Saved locally · Needs retry
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void flushAutosave()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>Retry</span>
              </button>
            </>
          )}
        </div>
      </div>

      {restoredNotice && (
        <div className="alert-box alert-success" role="status">
          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>Restored your unsaved in-progress edits from local backup.</div>
        </div>
      )}

      {syncStatus === 'error' && syncError && (
        <div className="alert-box alert-warning" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>
            <strong>Draft saved locally, waiting to sync:</strong> {syncError}
          </div>
        </div>
      )}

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

          <div className="form-grid-4">
            <div className="form-field">
              <label htmlFor="inv-po-number">P.O. Number (Optional)</label>
              <input
                id="inv-po-number"
                type="text"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                placeholder="Purchase Order #"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-po-date">P.O. Date (Optional)</label>
              <input
                id="inv-po-date"
                type="date"
                value={poDate}
                onChange={(e) => setPoDate(e.target.value)}
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-dispatched-through">Dispatched Through (Optional)</label>
              <input
                id="inv-dispatched-through"
                type="text"
                value={dispatchedThrough}
                onChange={(e) => setDispatchedThrough(e.target.value)}
                placeholder="e.g. By Road / Courier"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="inv-destination">Destination (Optional)</label>
              <input
                id="inv-destination"
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="Delivery destination"
                disabled={submitting}
              />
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
          <div className="table-card-header line-items-card-header">
            <div className="line-items-title-group">
              <h3>Line Items</h3>
              {!isIssuedEdit && syncStatus === 'saving' && (
                <span className="line-items-sync-badge" role="status">
                  <Loader2 size={12} aria-hidden="true" />
                  <span>Saving...</span>
                </span>
              )}
              {!isIssuedEdit && syncStatus === 'saved' && (
                <span className="line-items-sync-badge line-items-sync-saved" role="status">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  <span>Saved</span>
                </span>
              )}
              {!isIssuedEdit && syncStatus === 'error' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm line-items-retry-btn"
                  onClick={() => void flushAutosave()}
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={addItem}
              disabled={submitting}
            >
              <Plus size={14} aria-hidden="true" />
              <span>Add Line Item</span>
            </button>
          </div>

          <div className="line-items-tax-banner">
            {gstMode === 'none'
              ? 'Tax mode: No GST (0%). Line totals equal Qty × Rate minus Discount.'
              : `Tax calculation: GST is calculated after discount on the taxable amount (${
                  gstMode === 'cgst_sgst' ? 'CGST + SGST · 50/50 split' : 'IGST · single integrated tax'
                }).`}
          </div>

          <div className="line-items-grid-header" aria-hidden="true">
            <span>Description *</span>
            <span>HSN/SAC</span>
            <span className="text-right">Qty</span>
            <span>Unit</span>
            <span className="text-right">Rate (₹)</span>
            <span>Discount</span>
            <span>GST Rate</span>
            <span className="text-right">Line Total (₹)</span>
            <span />
          </div>

          <datalist id="billmint-unit-options">
            <option value="Nos" />
            <option value="Pcs" />
            <option value="Hrs" />
            <option value="Days" />
            <option value="Kg" />
            <option value="Ltr" />
            <option value="Box" />
            <option value="Set" />
            <option value="Sq.ft" />
            <option value="Mtr" />
          </datalist>

          <div className="line-items-list">
            {itemRows.map((row, idx) => {
              const calc = totals.items[idx];
              const rowGstValue = row.gstRate.trim();
              const parsedRowGst = rowGstValue === '' ? null : Number(rowGstValue);
              const rateOptions =
                parsedRowGst !== null &&
                Number.isFinite(parsedRowGst) &&
                parsedRowGst >= 0 &&
                !configuredGstRates.includes(parsedRowGst)
                  ? [...configuredGstRates, parsedRowGst].sort((a, b) => a - b)
                  : configuredGstRates;
              const isPctInvalid =
                row.discountType === 'percent' && Number(row.discountValue) > 100;

              return (
                <div key={row.id} className="line-item-row">
                  <div className="line-item-mobile-header">
                    <span className="line-item-mobile-title">Item #{idx + 1}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-danger-text line-item-mobile-remove"
                      onClick={() => removeItem(idx)}
                      disabled={itemRows.length <= 1 || submitting}
                      aria-label={`Remove line item ${idx + 1}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>

                  <div className="line-item-cell line-item-desc">
                    <label className="line-item-field-label" htmlFor={`item-desc-${row.id}`}>
                      Description *
                    </label>
                    <input
                      id={`item-desc-${row.id}`}
                      type="text"
                      className="table-input"
                      placeholder="Item or service description"
                      value={row.description}
                      onChange={(e) => updateItemRow(idx, { description: e.target.value })}
                      disabled={submitting}
                    />
                  </div>

                  <div className="line-item-cell line-item-hsn">
                    <label className="line-item-field-label" htmlFor={`item-hsn-${row.id}`}>
                      HSN/SAC
                    </label>
                    <input
                      id={`item-hsn-${row.id}`}
                      type="text"
                      className="table-input mono"
                      maxLength={12}
                      placeholder="e.g. 998314"
                      value={row.hsnSac}
                      onChange={(e) =>
                        updateItemRow(idx, { hsnSac: e.target.value.toUpperCase() })
                      }
                      disabled={submitting}
                    />
                  </div>

                  <div className="line-item-cell line-item-qty">
                    <label className="line-item-field-label" htmlFor={`item-qty-${row.id}`}>
                      Quantity
                    </label>
                    <input
                      id={`item-qty-${row.id}`}
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      className="table-input table-input-num"
                      placeholder="1"
                      value={row.quantity}
                      onKeyDown={blockNegativeNumericKeys}
                      onChange={(e) =>
                        updateItemRow(idx, { quantity: sanitizeNonNegativeInput(e.target.value) })
                      }
                      disabled={submitting}
                    />
                  </div>

                  <div className="line-item-cell line-item-unit">
                    <label className="line-item-field-label" htmlFor={`item-unit-${row.id}`}>
                      Unit
                    </label>
                    <input
                      id={`item-unit-${row.id}`}
                      type="text"
                      list="billmint-unit-options"
                      maxLength={16}
                      className="table-input"
                      placeholder="Nos"
                      value={row.unit}
                      onChange={(e) => updateItemRow(idx, { unit: e.target.value })}
                      disabled={submitting}
                    />
                  </div>

                  <div className="line-item-cell line-item-rate">
                    <label className="line-item-field-label" htmlFor={`item-rate-${row.id}`}>
                      Rate (₹)
                    </label>
                    <input
                      id={`item-rate-${row.id}`}
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      className="table-input table-input-num"
                      placeholder="0.00"
                      value={row.unitPrice}
                      onKeyDown={blockNegativeNumericKeys}
                      onChange={(e) =>
                        updateItemRow(idx, { unitPrice: sanitizeNonNegativeInput(e.target.value) })
                      }
                      disabled={submitting}
                    />
                  </div>

                  <div className="line-item-cell line-item-discount">
                    <label className="line-item-field-label" htmlFor={`item-disc-${row.id}`}>
                      Discount ({row.discountType === 'percent' ? '%' : '₹'})
                    </label>
                    <div
                      className={`discount-input-group${isPctInvalid ? ' discount-input-invalid' : ''}`}
                    >
                      <button
                        type="button"
                        className="discount-type-toggle"
                        onClick={() =>
                          updateItemRow(idx, {
                            discountType: row.discountType === 'amount' ? 'percent' : 'amount',
                          })
                        }
                        disabled={submitting}
                        title={
                          row.discountType === 'amount'
                            ? 'Fixed ₹ discount (click to switch to %)'
                            : 'Percentage % discount (click to switch to ₹)'
                        }
                        aria-label={`Discount type ${row.discountType === 'amount' ? 'rupees' : 'percent'}, click to switch`}
                      >
                        {row.discountType === 'amount' ? '₹' : '%'}
                      </button>
                      <input
                        id={`item-disc-${row.id}`}
                        type="number"
                        min="0"
                        max={row.discountType === 'percent' ? '100' : undefined}
                        step="any"
                        inputMode="decimal"
                        className="table-input table-input-num discount-value-input"
                        placeholder={row.discountType === 'percent' ? '0%' : '0.00'}
                        value={row.discountValue}
                        onKeyDown={blockNegativeNumericKeys}
                        onChange={(e) =>
                          updateItemRow(idx, {
                            discountValue: sanitizeNonNegativeInput(e.target.value),
                          })
                        }
                        disabled={submitting}
                      />
                    </div>
                  </div>

                  <div className="line-item-cell line-item-gst">
                    <label className="line-item-field-label" htmlFor={`item-gst-${row.id}`}>
                      GST Rate
                    </label>
                    {gstMode === 'none' ? (
                      <select
                        id={`item-gst-${row.id}`}
                        className="table-input"
                        value="0"
                        disabled
                      >
                        <option value="0">0% (Nil)</option>
                      </select>
                    ) : row.isCustomGst ? (
                      <div className="gst-custom-group">
                        <input
                          id={`item-gst-${row.id}`}
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          inputMode="decimal"
                          className="table-input table-input-num gst-custom-input"
                          placeholder="Rate %"
                          value={row.gstRate}
                          onKeyDown={blockNegativeNumericKeys}
                          onChange={(e) =>
                            updateItemRow(idx, {
                              gstRate: sanitizeNonNegativeInput(e.target.value),
                            })
                          }
                          disabled={submitting}
                        />
                        <button
                          type="button"
                          className="gst-custom-reset"
                          onClick={() => updateItemRow(idx, { isCustomGst: false, gstRate: '' })}
                          disabled={submitting}
                          title="Choose from configured GST slabs"
                          aria-label="Choose from configured GST slabs"
                        >
                          ×
                        </button>
                      </div>
                    ) : (
                      <select
                        id={`item-gst-${row.id}`}
                        className="table-input"
                        value={row.gstRate}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            updateItemRow(idx, { isCustomGst: true, gstRate: '' });
                          } else {
                            updateItemRow(idx, { isCustomGst: false, gstRate: e.target.value });
                          }
                        }}
                        disabled={submitting}
                      >
                        <option value="">Select</option>
                        {rateOptions.map((rate) => (
                          <option key={rate} value={String(rate)}>
                            {rate === 0 ? '0% (Nil/Exempt)' : `${rate}%`}
                          </option>
                        ))}
                        <option value="__custom__">Custom...</option>
                      </select>
                    )}
                  </div>

                  <div className="line-item-cell line-item-total">
                    <span className="line-item-field-label">Line Total (₹)</span>
                    <span className="line-item-total-value mono">
                      {formatCurrency(calc?.line_total ?? 0, defaultCurrency)}
                    </span>
                  </div>

                  <div className="line-item-cell line-item-remove-desktop">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-danger-text"
                      onClick={() => removeItem(idx)}
                      disabled={itemRows.length <= 1 || submitting}
                      title="Remove line item"
                      aria-label={`Remove line item ${idx + 1}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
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
