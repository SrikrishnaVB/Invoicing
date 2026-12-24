import { useState, type FormEvent } from 'react';
import { AlertCircle, Building2, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function CompanySetupPage() {
  const { user, createCompany, signOut } = useAuth();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [contactEmail, setContactEmail] = useState(user?.email ?? '');
  const [contactPhone, setContactPhone] = useState('');
  const [defaultCurrency, setDefaultCurrency] = useState('INR');
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Company name is required.');
      return;
    }

    const currency = defaultCurrency.trim().toUpperCase();
    if (currency.length < 3 || currency.length > 10) {
      setError('Enter a valid currency code (e.g. INR).');
      return;
    }

    setSubmitting(true);
    try {
      const result = await createCompany({
        name,
        address,
        contactEmail,
        contactPhone,
        defaultCurrency: currency,
        paymentInstructions,
      });

      if (result.error) {
        setError(result.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create company profile.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="card auth-card auth-card-wide">
        <div className="auth-header-row">
          <div className="auth-brand">
            <span className="brand-icon" aria-hidden="true">
              <Building2 size={18} />
            </span>
            <span>Company Setup</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
            <LogOut size={15} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>

        <h1 className="auth-title">Create Your Company Profile</h1>
        <p className="auth-description">
          Signed in as <strong>{user?.email}</strong>. Because no company profile has been created
          yet, completing this form will initialize your company profile for this workspace.
        </p>

        {error && (
          <div className="alert-box alert-danger" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <div>{error}</div>
          </div>
        )}

        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="form-grid-2">
            <div className="form-field">
              <label htmlFor="setup-name">Company Name *</label>
              <input
                id="setup-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Kaveri Traders Pvt. Ltd."
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="setup-currency">Default Currency Code *</label>
              <input
                id="setup-currency"
                type="text"
                required
                maxLength={10}
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value.toUpperCase())}
                placeholder="e.g. INR"
                disabled={submitting}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="setup-address">Business Address</label>
            <textarea
              id="setup-address"
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Door No., street, locality, city, state, PIN code"
              disabled={submitting}
            />
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label htmlFor="setup-email">Contact Email</label>
              <input
                id="setup-email"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="billing@yourcompany.in"
                disabled={submitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="setup-phone">Contact Phone</label>
              <input
                id="setup-phone"
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+91 98765 43210"
                disabled={submitting}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="setup-payment">Payment Instructions</label>
            <textarea
              id="setup-payment"
              rows={3}
              value={paymentInstructions}
              onChange={(e) => setPaymentInstructions(e.target.value)}
              placeholder="Bank name, A/C No., IFSC code, UPI ID, or payment notes"
              disabled={submitting}
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            {submitting ? 'Creating Company...' : 'Create Company & Continue'}
          </button>
        </form>
      </div>
    </div>
  );
}
