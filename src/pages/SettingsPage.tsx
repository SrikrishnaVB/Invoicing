import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function SettingsPage() {
  const { isDevBypass, company, updateCompany } = useAuth();

  const [name, setName] = useState(company?.name ?? '');
  const [address, setAddress] = useState(company?.address ?? '');
  const [contactEmail, setContactEmail] = useState(company?.contact_email ?? '');
  const [contactPhone, setContactPhone] = useState(company?.contact_phone ?? '');
  const [gstin, setGstin] = useState(company?.gstin ?? '');
  const [msmeNumber, setMsmeNumber] = useState(company?.msme_number ?? '');
  const [qrCodeUrl, setQrCodeUrl] = useState(company?.qr_code_url ?? '');
  const [invoicePrefix, setInvoicePrefix] = useState(company?.invoice_prefix ?? 'INV-');
  const [invoicePadding, setInvoicePadding] = useState(company?.invoice_padding ?? 3);
  const [defaultCurrency, setDefaultCurrency] = useState(company?.default_currency ?? 'INR');
  const [paymentInstructions, setPaymentInstructions] = useState(
    company?.payment_instructions ?? '',
  );

  const [savingCompany, setSavingCompany] = useState(false);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [companySuccess, setCompanySuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!company) return;
    setName(company.name);
    setAddress(company.address);
    setContactEmail(company.contact_email);
    setContactPhone(company.contact_phone);
    setGstin(company.gstin ?? '');
    setMsmeNumber(company.msme_number ?? '');
    setQrCodeUrl(company.qr_code_url ?? '');
    setInvoicePrefix(company.invoice_prefix ?? 'INV-');
    setInvoicePadding(company.invoice_padding ?? 3);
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

    setSavingCompany(true);
    const result = await updateCompany({
      name,
      address,
      contactEmail,
      contactPhone,
      gstin,
      msmeNumber,
      qrCodeUrl,
      invoicePrefix,
      invoicePadding,
      defaultCurrency: currency,
      paymentInstructions,
    });
    setSavingCompany(false);

    if (result.error) {
      setCompanyError(result.error);
      return;
    }

    setCompanySuccess('Company profile updated.');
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
      </div>
    </div>
  );
}
