import { useEffect, useRef, useState } from 'react';
import { Cloud, CheckCircle2, FolderOpen, Link2, Send, X } from 'lucide-react';
import {
  connectZohoWorkDrive,
  getZohoWorkDriveStatus,
  listZohoWorkDriveFolders,
  setZohoWorkDriveFolder,
  ZOHO_DATA_CENTERS,
} from '../../services/cloudStorageService';
import type { CloudConnectionStatus, CloudProvider, WorkDriveFolderOption } from '../../types/domain';

interface IssueInvoiceModalProps {
  invoiceNumber: string;
  customerName: string;
  isDevBypass: boolean;
  onConfirm: (options: { uploadProvider: CloudProvider | null }) => Promise<void>;
  onClose: () => void;
}

export function IssueInvoiceModal({
  invoiceNumber,
  customerName,
  isDevBypass,
  onConfirm,
  onClose,
}: IssueInvoiceModalProps) {
  const [status, setStatus] = useState<CloudConnectionStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [issueMode, setIssueMode] = useState<'issue_only' | 'issue_and_upload'>('issue_only');
  const [accountsDomain, setAccountsDomain] = useState('https://accounts.zoho.in');
  const [connecting, setConnecting] = useState(false);
  const [folders, setFolders] = useState<WorkDriveFolderOption[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStatus = async () => {
    setLoadingStatus(true);
    try {
      const conn = await getZohoWorkDriveStatus(isDevBypass);
      if (!mountedRef.current) return;
      setStatus(conn);
      if (conn.accounts_domain) {
        setAccountsDomain(conn.accounts_domain);
      }
      if (conn.connected && !conn.folder_id) {
        setLoadingFolders(true);
        listZohoWorkDriveFolders()
          .then((list) => {
            if (mountedRef.current) setFolders(list);
          })
          .catch((folderErr) => {
            if (mountedRef.current) {
              setFolders([]);
              setError(
                folderErr instanceof Error
                  ? folderErr.message
                  : 'Unable to load Zoho WorkDrive folders.',
              );
            }
          })
          .finally(() => {
            if (mountedRef.current) setLoadingFolders(false);
          });
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to check Zoho WorkDrive status.');
      }
    } finally {
      if (mountedRef.current) setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isConnected = Boolean(status?.connected);

  const handleConnect = async () => {
    setError(null);
    setConnecting(true);
    try {
      await connectZohoWorkDrive(accountsDomain, '/invoices');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect Zoho WorkDrive.');
      setConnecting(false);
    }
  };

  const handleSelectFolder = async (folderId: string) => {
    if (!folderId) return;
    const match = folders.find((f) => f.id === folderId);
    const folderName = match
      ? `${match.team_name ? `${match.team_name} / ` : ''}${match.name}`
      : folderId;
    setError(null);
    setSavingFolder(true);
    try {
      await setZohoWorkDriveFolder(folderId, folderName);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save destination folder.');
    } finally {
      setSavingFolder(false);
    }
  };

  const handleConfirm = async () => {
    if (issueMode === 'issue_and_upload' && !isConnected) {
      setError('Connect Zoho WorkDrive first, or choose "Issue only".');
      return;
    }
    if (issueMode === 'issue_and_upload' && !status?.folder_id) {
      setError('Select a destination folder in Zoho WorkDrive before uploading.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm({
        uploadProvider: issueMode === 'issue_and_upload' ? 'zoho_workdrive' : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to issue invoice.');
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="issue-modal-title">
      <div className="card modal-card" style={{ maxWidth: 520 }}>
        <div className="table-card-header">
          <h3 id="issue-modal-title">Issue Invoice {invoiceNumber}</h3>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            disabled={submitting || connecting}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="card-body form-stack">
          <p className="page-subtitle" style={{ margin: 0 }}>
            Issuing freezes the seller and customer snapshot for{' '}
            <strong>{customerName || 'this customer'}</strong> and advances the invoice sequence.
          </p>

          <div className="form-stack" style={{ gap: 10 }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                padding: 12,
                border: `1px solid ${issueMode === 'issue_only' ? 'var(--primary)' : 'var(--border-color)'}`,
                borderRadius: 'var(--radius-md)',
                cursor: 'pointer',
              }}
            >
              <input
                type="radio"
                name="issue-mode"
                checked={issueMode === 'issue_only'}
                onChange={() => setIssueMode('issue_only')}
                disabled={submitting || connecting}
                style={{ marginTop: 3 }}
              />
              <div>
                <div style={{ fontWeight: 600 }}>Issue only</div>
                <div className="page-subtitle">
                  Issue and save in Supabase. You can upload to Zoho WorkDrive later from the invoice screen.
                </div>
              </div>
            </label>

            {!isDevBypass && (
              <div
                style={{
                  border: `1px solid ${issueMode === 'issue_and_upload' ? 'var(--primary)' : 'var(--border-color)'}`,
                  borderRadius: 'var(--radius-md)',
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="issue-mode"
                    checked={issueMode === 'issue_and_upload'}
                    onChange={() => setIssueMode('issue_and_upload')}
                    disabled={submitting || connecting}
                    style={{ marginTop: 3 }}
                  />
                  <div>
                    <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Cloud size={15} aria-hidden="true" />
                      <span>Issue and upload PDF to Zoho WorkDrive</span>
                    </div>
                    <div className="page-subtitle">
                      Saves the final issued PDF to your configured Zoho WorkDrive folder.
                    </div>
                  </div>
                </label>

                {issueMode === 'issue_and_upload' && !loadingStatus && !isConnected && (
                  <div className="alert-box alert-warning" style={{ margin: 0 }}>
                    <div className="form-stack" style={{ gap: 10, width: '100%' }}>
                      <span>Zoho WorkDrive is not connected yet. Connect below without losing your invoice:</span>
                      <div className="form-field">
                        <label htmlFor="issue-zoho-dc">Zoho Data Center</label>
                        <select
                          id="issue-zoho-dc"
                          value={accountsDomain}
                          onChange={(e) => setAccountsDomain(e.target.value)}
                          disabled={connecting || submitting}
                        >
                          {ZOHO_DATA_CENTERS.map((dc) => (
                            <option key={dc.value} value={dc.value}>
                              {dc.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void handleConnect()}
                          disabled={connecting || submitting}
                        >
                          <Link2 size={14} aria-hidden="true" />
                          <span>{connecting ? 'Connecting...' : 'Connect Zoho WorkDrive'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {issueMode === 'issue_and_upload' && !loadingStatus && isConnected && (
                  <div style={{ fontSize: 13, color: '#15803d', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>
                        Connected{status?.account_label ? `: ${status.account_label}` : ''}
                      </span>
                    </div>
                    {status?.folder_id ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)' }}>
                        <FolderOpen size={14} aria-hidden="true" />
                        <span>
                          Destination folder: <strong>{status.folder_name || status.folder_id}</strong>
                        </span>
                      </div>
                    ) : (
                      <div className="form-field" style={{ marginTop: 4 }}>
                        <label htmlFor="issue-workdrive-folder">Select Destination Folder</label>
                        <select
                          id="issue-workdrive-folder"
                          value=""
                          onChange={(e) => void handleSelectFolder(e.target.value)}
                          disabled={loadingFolders || savingFolder || submitting}
                        >
                          <option value="">
                            {loadingFolders ? 'Loading folders...' : 'Choose a Zoho WorkDrive folder...'}
                          </option>
                          {folders.map((folder) => (
                            <option key={folder.id} value={folder.id}>
                              {folder.team_name ? `${folder.team_name} / ` : ''}
                              {folder.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="alert-box alert-danger" role="alert">
              <div>{error}</div>
            </div>
          )}

          <div className="button-row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClose}
              disabled={submitting || connecting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleConfirm()}
              disabled={submitting || connecting}
            >
              <Send size={15} aria-hidden="true" />
              <span>
                {submitting
                  ? 'Issuing...'
                  : issueMode === 'issue_and_upload'
                    ? 'Issue & Upload PDF'
                    : 'Issue Invoice'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
