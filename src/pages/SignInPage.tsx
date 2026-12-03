import { useState, type FormEvent } from 'react';
import { AlertCircle, Lock, Receipt } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function SignInPage() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    const result = await signIn(email, password);
    setSubmitting(false);

    if (result.error) {
      setError(result.error);
    }
  };

  return (
    <div className="auth-shell">
      <div className="card auth-card">
        <div className="auth-brand">
          <span className="brand-icon" aria-hidden="true">
            <Receipt size={18} />
          </span>
          <span>Ledgerly</span>
        </div>

        <h1 className="auth-title">Staff Sign In</h1>
        <p className="auth-description">
          Sign in with your company staff account to access the invoicing workspace.
        </p>

        {error && (
          <div className="alert-box alert-danger" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <div>{error}</div>
          </div>
        )}

        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="form-field">
            <label htmlFor="signin-email">Email address</label>
            <input
              id="signin-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="accounts@yourcompany.in"
              disabled={submitting}
            />
          </div>

          <div className="form-field">
            <label htmlFor="signin-password">Password</label>
            <input
              id="signin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              disabled={submitting}
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            <Lock size={16} aria-hidden="true" />
            <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
          </button>
        </form>

        <p className="auth-footnote">
          Staff accounts are provisioned by your administrator in Supabase Authentication.
        </p>
      </div>
    </div>
  );
}
