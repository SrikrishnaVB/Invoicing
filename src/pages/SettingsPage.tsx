import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Cloud, FolderOpen, Link2, RefreshCw, Unlink } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  connectZohoWorkDrive,
  disconnectZohoWorkDrive,
  getZohoWorkDriveStatus,
  listZohoWorkDriveFolders,
  setZohoWorkDriveFolder,
  ZOHO_DATA_CENTERS,
} from '../services/cloudStorageService';
import type { CloudConnectionStatus, WorkDriveFolderOption } from '../types/domain';

export function SettingsPage() {
  const { isDevBypass, company, updateCompany } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initializedCompanyIdRef = useRef<string | null>(null);
  const foldersRequestIdRef = useRef(0);
  const cloudRequestIdRef = useRef(0);

  const [name, setName] = useState(company?.name ?? '');
  const [address, setAddress] = useState(company?.address ?? '');
  const [contactEmail, setContactEmail] = useState(company?.contact_email ?? '');
  const [contactPhone, setContactPhone] = useState(company?.contact_phone ?? '');
  const [gstin, setGstin] = useState(company?.gstin ?? '');
  const [msmeNumber, setMsmeNumber] = useState(company?.msme_number ?? '');
  const [businessSubtitle, setBusinessSubtitle] = useState(company?.business_subtitle ?? '');
  const [qrCodeUrl, setQrCodeUrl] = useState(company?.qr_code_url ?? '');
  const [invoicePrefix, setInvoicePrefix] = useState(company?.invoice_prefix ?? 'INV-');
  const [invoicePadding, setInvoicePadding] = useState(company?.invoice_padding ?? 3);
  const [gstRatesText, setGstRatesText] = useState(
    (company?.gst_rates ?? [0, 5, 12, 18, 28]).join(', '),
  );
  const [defaultCurrency, setDefaultCurrency] = useState(company?.default_currency ?? 'INR');
  const [paymentInstructions, setPaymentInstructions] = useState(
    company?.payment_instructions ?? '',
  );

  const [savingCompany, setSavingCompany] = useState(false);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [companySuccess, setCompanySuccess] = useState<string | null>(null);

  const [workdriveStatus, setWorkdriveStatus] = useState<CloudConnectionStatus | null>(null);
  const [loadingCloud, setLoadingCloud] = useState(true);
  const [accountsDomain, setAccountsDomain] = useState('https://accounts.zoho.in');
  const [folders, setFolders] = useState<WorkDriveFolderOption[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState('');
  const [manualFolderInput, setManualFolderInput] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudSuccess, setCloudSuccess] = useState<string | null>(null);

  const loadFolders = useCallback(async () => {
    const reqId = ++foldersRequestIdRef.current;
    setLoadingFolders(true);
    try {
      const list = await listZohoWorkDriveFolders();
      if (reqId !== foldersRequestIdRef.current) return;
      setFolders(list);
    } catch (err) {
      if (reqId !== foldersRequestIdRef.current) return;
      setCloudError(err instanceof Error ? err.message : 'Unable to load WorkDrive folders.');
    } finally {
      if (reqId === foldersRequestIdRef.current) setLoadingFolders(false);
    }
  }, []);

  const loadCloudConnections = useCallback(async () => {
    const reqId = ++cloudRequestIdRef.current;
    setLoadingCloud(true);
    setCloudError(null);
    try {
      const status = await getZohoWorkDriveStatus(isDevBypass);
      if (reqId !== cloudRequestIdRef.current) return;
      setWorkdriveStatus(status);
      if (status.accounts_domain) setAccountsDomain(status.accounts_domain);
      setSelectedFolderId(status.folder_id || '');
      if (status.connected) {
        void loadFolders();
      } else {
        foldersRequestIdRef.current += 1;
        setFolders([]);
      }
    } catch (err) {
      if (reqId !== cloudRequestIdRef.current) return;
      setCloudError(err instanceof Error ? err.message : 'Unable to load Zoho WorkDrive status.');
    } finally {
      if (reqId === cloudRequestIdRef.current) setLoadingCloud(false);
    }
  }, [isDevBypass, loadFolders]);

  useEffect(() => {
    const zohoConnected = searchParams.get('zoho_connected');
    const zohoError = searchParams.get('zoho_error');
    if (zohoConnected === '1' || zohoError) {
      if (zohoConnected === '1') {
        setCloudSuccess('Zoho WorkDrive connected. Select a destination folder below.');
      } else if (zohoError) {
        setCloudError(zohoError);
      }
      const next = new URLSearchParams(searchParams);
      next.delete('zoho_connected');
      next.delete('zoho_error');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    void loadCloudConnections();
  }, [loadCloudConnections]);

  const handleConnectWorkDrive = async () => {
    setCloudError(null);
    setCloudSuccess(null);
    setCloudBusy(true);
    try {
      await connectZohoWorkDrive(accountsDomain, '/settings');
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Unable to connect Zoho WorkDrive.');
      setCloudBusy(false);
    }
  };

  const handleSaveFolder = async (folderId: string) => {
    setSelectedFolderId(folderId);
    if (!folderId) return;
    const match = folders.find((f) => f.id === folderId);
    const folderName = match
      ? `${match.team_name ? `${match.team_name} / ` : ''}${match.name}`
      : folderId;
    setCloudError(null);
    setCloudSuccess(null);
    setCloudBusy(true);
    try {
      await setZohoWorkDriveFolder(folderId, folderName);
      await loadCloudConnections();
      setCloudSuccess(`Destination folder set to "${folderName}".`);
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Unable to save destination folder.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleDisconnectWorkDrive = async () => {
    if (
      !window.confirm(
        'Disconnect Zoho WorkDrive? Existing uploaded invoice PDFs will stay in your WorkDrive.',
      )
    ) {
      return;
    }
    setCloudError(null);
    setCloudSuccess(null);
    setCloudBusy(true);
    try {
      await disconnectZohoWorkDrive();
      await loadCloudConnections();
      setCloudSuccess('Zoho WorkDrive disconnected.');
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Unable to disconnect Zoho WorkDrive.');
    } finally {
      setCloudBusy(false);
    }
  };

  useEffect(() => {
    if (!company || initializedCompanyIdRef.current === company.id) return;
    initializedCompanyIdRef.current = company.id;
    setName(company.name);
    setAddress(company.address);
    setContactEmail(company.contact_email);
    setContactPhone(company.contact_phone);
    setGstin(company.gstin ?? '');
    setMsmeNumber(company.msme_number ?? '');
    setBusinessSubtitle(company.business_subtitle ?? '');
    setQrCodeUrl(company.qr_code_url ?? '');
    setInvoicePrefix(company.invoice_prefix ?? 'INV-');
    setInvoicePadding(company.invoice_padding ?? 3);
    setGstRatesText((company.gst_rates ?? [0, 5, 12, 18, 28]).join(', '));
    setDefaultCurrency(company.default_currency);
    setPaymentInstructions(company.payment_instructions);
  }, [company]);

  const handleSaveCompany = async (event: FormEvent) => {
    event.preventDefault();

    setCompanyError(null);
    setCompanySuccess(null);

    if (!name.trim()) {
      setCompanyError('Company name is required.');
      return;
    }

    const currency = defaultCurrency.trim().toUpperCase();
    if (currency.length < 3 || currency.length > 10) {
      setCompanyError('Enter a valid currency code (e.g. INR).');
      return;
    }

    const parsedGstRates = Array.from(
      new Set(
        gstRatesText
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0)
          .map((part) => Number(part)),
      ),
    ).sort((a, b) => a - b);

    if (
      parsedGstRates.length === 0 ||
      parsedGstRates.some((rate) => !Number.isFinite(rate) || rate < 0 || rate > 100)
    ) {
      setCompanyError('Enter valid GST rates between 0 and 100 (e.g. 0, 5, 12, 18, 28).');
      return;
    }

    const trimmedQr = qrCodeUrl.trim();
    if (trimmedQr) {
      try {
        const parsedQr = new URL(trimmedQr);
        if (parsedQr.protocol !== 'https:' && parsedQr.protocol !== 'http:') {
          setCompanyError('Payment QR Image URL must start with https:// or http://.');
          return;
        }
      } catch {
        setCompanyError('Enter a valid Payment QR Image URL.');
        return;
      }
    }

    setSavingCompany(true);
    try {
      const result = await updateCompany({
        name,
        address,
        contactEmail,
        contactPhone,
        gstin,
        msmeNumber,
        businessSubtitle,
        qrCodeUrl: trimmedQr,
        invoicePrefix,
        invoicePadding,
        gstRates: parsedGstRates,
        defaultCurrency: currency,
        paymentInstructions,
      });

      if (result.error) {
        setCompanyError(result.error);
        return;
      }

      setCompanySuccess('Company profile updated.');
    } catch (err) {
      setCompanyError(err instanceof Error ? err.message : 'Unable to update company profile.');
    } finally {
      setSavingCompany(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Company Settings</h2>
          <p className="page-subtitle">
            Manage your company profile, GSTIN, invoice numbering, and payment instructions
          </p>
        </div>
      </div>

      <div className="settings-grid">
        <section className="card settings-card">
          <div className="table-card-header">
            <h3>Company Profile</h3>
          </div>

          <div className="card-body">
            {isDevBypass && (
              <div className="alert-box alert-warning" style={{ marginBottom: 16 }}>
                <div>
                  <strong>Development-only local storage:</strong> Sign-in is currently disabled, so
                  company profile changes are saved locally in your browser for invoices and PDFs.
                  Supabase RLS policies remain active.
                </div>
              </div>
            )}

            {companyError && (
              <div className="alert-box alert-danger" role="alert" style={{ marginBottom: 16 }}>
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div>{companyError}</div>
              </div>
            )}

            {companySuccess && (
              <div className="alert-box alert-success" role="status" style={{ marginBottom: 16 }}>
                <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div>{companySuccess}</div>
              </div>
            )}

            <form className="form-stack" onSubmit={handleSaveCompany}>
              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="settings-name">Company Name</label>
                  <input
                    id="settings-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={savingCompany}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="settings-currency">Default Currency Code</label>
                  <input
                    id="settings-currency"
                    type="text"
                    required
                    maxLength={10}
                    value={defaultCurrency}
                    onChange={(e) => setDefaultCurrency(e.target.value.toUpperCase())}
                    disabled={savingCompany}
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="settings-address">Business Address</label>
                <textarea
                  id="settings-address"
                  rows={2}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  disabled={savingCompany}
                />
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="settings-email">Contact Email</label>
                  <input
                    id="settings-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    disabled={savingCompany}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="settings-phone">Contact Phone</label>
                  <input
                    id="settings-phone"
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    disabled={savingCompany}
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="settings-gstin">Company GSTIN (Optional)</label>
                  <input
                    id="settings-gstin"
                    type="text"
                    maxLength={20}
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="Leave blank if not applicable"
                    disabled={savingCompany}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="settings-msme">MSME / Udyam Number (Optional)</label>
                  <input
                    id="settings-msme"
                    type="text"
                    maxLength={30}
                    value={msmeNumber}
                    onChange={(e) => setMsmeNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. UDYAM-XX-00-0000000"
                    disabled={savingCompany}
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="settings-business-subtitle">
                  Business Subtitle / Header Tagline (Optional)
                </label>
                <input
                  id="settings-business-subtitle"
                  type="text"
                  maxLength={120}
                  value={businessSubtitle}
                  onChange={(e) => setBusinessSubtitle(e.target.value)}
                  placeholder="e.g. METALLURGICAL & CORROSION CONSULTANT"
                  disabled={savingCompany}
                />
              </div>

              <div className="form-field">
                <label htmlFor="settings-qr">Payment QR Image URL (Optional)</label>
                <input
                  id="settings-qr"
                  type="url"
                  value={qrCodeUrl}
                  onChange={(e) => setQrCodeUrl(e.target.value)}
                  placeholder="Optional image URL for static payment QR on invoice"
                  disabled={savingCompany}
                />
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="settings-inv-prefix">Invoice Number Prefix</label>
                  <input
                    id="settings-inv-prefix"
                    type="text"
                    value={invoicePrefix}
                    onChange={(e) => setInvoicePrefix(e.target.value)}
                    placeholder="e.g. INV- or FY26/"
                    disabled={savingCompany}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="settings-inv-padding">Number Digits (Zero Padding)</label>
                  <input
                    id="settings-inv-padding"
                    type="number"
                    min={1}
                    max={8}
                    value={invoicePadding}
                    onChange={(e) => setInvoicePadding(Number(e.target.value) || 3)}
                    disabled={savingCompany}
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="settings-gst-rates">Configured GST Rates (%)</label>
                <input
                  id="settings-gst-rates"
                  type="text"
                  value={gstRatesText}
                  onChange={(e) => setGstRatesText(e.target.value)}
                  placeholder="e.g. 0, 5, 12, 18, 28"
                  disabled={savingCompany}
                />
                <span className="field-hint">
                  Comma-separated GST slabs shown in the invoice Line Items dropdown (include 0 for
                  nil/exempt). Changing these only affects future invoices.
                </span>
              </div>

              <div className="form-field">
                <label htmlFor="settings-payment">Payment Instructions</label>
                <textarea
                  id="settings-payment"
                  rows={3}
                  value={paymentInstructions}
                  onChange={(e) => setPaymentInstructions(e.target.value)}
                  disabled={savingCompany}
                />
              </div>

                <div>
                  <button type="submit" className="btn btn-primary" disabled={savingCompany}>
                    {savingCompany ? 'Saving...' : 'Save Company Profile'}
                  </button>
                </div>
            </form>
          </div>
        </section>

        <section className="card settings-card">
          <div className="table-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Cloud size={16} aria-hidden="true" />
              <h3>Zoho WorkDrive Backup</h3>
            </div>
          </div>

          <div className="card-body form-stack">
            <p className="page-subtitle" style={{ margin: 0 }}>
              Connect your Zoho WorkDrive account and choose the destination folder for issued
              invoice PDFs. OAuth tokens are stored and refreshed only on the server.
            </p>

            {isDevBypass && (
              <div className="alert-box alert-warning" style={{ margin: 0 }}>
                <div>Sign in with Supabase Auth to connect Zoho WorkDrive.</div>
              </div>
            )}

            {cloudError && (
              <div className="alert-box alert-danger" role="alert">
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div>{cloudError}</div>
              </div>
            )}

            {cloudSuccess && (
              <div className="alert-box alert-success" role="status">
                <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div>{cloudSuccess}</div>
              </div>
            )}

            {loadingCloud ? (
              <p className="page-subtitle">Checking Zoho WorkDrive connection...</p>
            ) : workdriveStatus?.connected ? (
              <div className="form-stack" style={{ gap: 14 }}>
                <div className="member-row" style={{ padding: 0, border: 'none' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>Connected to Zoho WorkDrive</div>
                    <div className="page-subtitle">
                      {workdriveStatus.account_label || 'Connected account'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-danger-text"
                    onClick={() => void handleDisconnectWorkDrive()}
                    disabled={isDevBypass || cloudBusy}
                  >
                    <Unlink size={14} aria-hidden="true" />
                    <span>{cloudBusy ? 'Working...' : 'Disconnect'}</span>
                  </button>
                </div>

                <div className="form-field">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <label htmlFor="workdrive-folder-select" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <FolderOpen size={14} aria-hidden="true" />
                      <span>Destination Folder</span>
                    </label>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void loadFolders()}
                      disabled={loadingFolders || cloudBusy}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      <span>{loadingFolders ? 'Loading...' : 'Refresh Folders'}</span>
                    </button>
                  </div>
                  <select
                    id="workdrive-folder-select"
                    value={selectedFolderId}
                    onChange={(e) => void handleSaveFolder(e.target.value)}
                    disabled={loadingFolders || cloudBusy}
                  >
                    <option value="">Select a Zoho WorkDrive folder...</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.team_name ? `${folder.team_name} / ` : ''}
                        {folder.name}
                      </option>
                    ))}
                    {selectedFolderId && !folders.some((f) => f.id === selectedFolderId) && (
                      <option value={selectedFolderId}>
                        {workdriveStatus.folder_name || selectedFolderId}
                      </option>
                    )}
                  </select>
                </div>

                <div className="form-field">
                  <label htmlFor="workdrive-manual-folder">
                    Or paste Zoho WorkDrive Folder URL / ID
                  </label>
                  <div className="inline-input-row">
                    <input
                      id="workdrive-manual-folder"
                      type="text"
                      value={manualFolderInput}
                      onChange={(e) => setManualFolderInput(e.target.value)}
                      placeholder="https://workdrive.zoho.in/folder/xxxx or folder ID"
                      disabled={cloudBusy}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!manualFolderInput.trim() || cloudBusy}
                      onClick={() => {
                        const raw = manualFolderInput.trim();
                        const match = raw.match(/\/folder\/([a-zA-Z0-9_-]+)/);
                        const extracted = match ? match[1] : raw;
                        setManualFolderInput('');
                        void handleSaveFolder(extracted);
                      }}
                    >
                      Use Folder
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="form-stack" style={{ gap: 12 }}>
                <div className="form-field">
                  <label htmlFor="settings-zoho-dc">Zoho Data Center</label>
                  <select
                    id="settings-zoho-dc"
                    value={accountsDomain}
                    onChange={(e) => setAccountsDomain(e.target.value)}
                    disabled={isDevBypass || cloudBusy}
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
                    className="btn btn-primary"
                    onClick={() => void handleConnectWorkDrive()}
                    disabled={isDevBypass || cloudBusy}
                  >
                    <Link2 size={15} aria-hidden="true" />
                    <span>{cloudBusy ? 'Connecting...' : 'Connect Zoho WorkDrive'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
