import type { GstMode, InvoiceFormInput } from '../types/domain';

export interface LocalDraftBackup {
  draftId: string | null;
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
  items: InvoiceFormInput['items'];
  updatedAt: string;
  syncedToSupabase: boolean;
}

export interface OpenEditorSession {
  mode: 'create' | 'edit';
  invoiceId: string | null;
  updatedAt: string;
}

const BACKUP_PREFIX = 'ledgerly_draft_backup_v1';
const EDITOR_SESSION_PREFIX = 'ledgerly_open_editor_v1';

function backupKey(userId: string, companyId: string, draftKey: string): string {
  return `${BACKUP_PREFIX}:${userId}:${companyId}:${draftKey}`;
}

function editorSessionKey(userId: string, companyId: string): string {
  return `${EDITOR_SESSION_PREFIX}:${userId}:${companyId}`;
}

export function readDraftBackup(
  userId: string,
  companyId: string,
  draftKey: string,
): LocalDraftBackup | null {
  try {
    const raw = localStorage.getItem(backupKey(userId, companyId, draftKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDraftBackup> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.items) ||
      typeof parsed.updatedAt !== 'string'
    ) {
      return null;
    }
    return parsed as LocalDraftBackup;
  } catch {
    return null;
  }
}

export function writeDraftBackup(
  userId: string,
  companyId: string,
  draftKey: string,
  backup: LocalDraftBackup,
): boolean {
  try {
    localStorage.setItem(backupKey(userId, companyId, draftKey), JSON.stringify(backup));
    return true;
  } catch {
    return false;
  }
}

export function clearDraftBackup(
  userId: string,
  companyId: string,
  draftKey: string,
): void {
  try {
    localStorage.removeItem(backupKey(userId, companyId, draftKey));
  } catch {
    // Ignore storage errors
  }
}

export function readOpenEditorSession(
  userId: string,
  companyId: string,
): OpenEditorSession | null {
  try {
    const raw = localStorage.getItem(editorSessionKey(userId, companyId));
    if (!raw) return null;
    return JSON.parse(raw) as OpenEditorSession;
  } catch {
    return null;
  }
}

export function writeOpenEditorSession(
  userId: string,
  companyId: string,
  session: OpenEditorSession,
): void {
  try {
    localStorage.setItem(editorSessionKey(userId, companyId), JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

export function clearOpenEditorSession(userId: string, companyId: string): void {
  try {
    localStorage.removeItem(editorSessionKey(userId, companyId));
  } catch {
    // Ignore storage errors
  }
}
