import { AlertCircle, Receipt } from 'lucide-react';

export function MissingConfigPage() {
  return (
    <div className="auth-shell">
      <div className="card auth-card">
        <div className="auth-brand">
          <span className="brand-icon" aria-hidden="true">
            <Receipt size={18} />
          </span>
          <span>Ledgerly</span>
        </div>

        <div className="alert-box alert-warning" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>
            <strong>Supabase configuration required</strong>
            <p>
              Public Supabase environment variables are missing or still using placeholder values.
            </p>
          </div>
        </div>

        <p className="auth-description">
          To connect the app locally, copy <code>.env.example</code> to <code>.env.local</code>{' '}
          and set your public project values:
        </p>

        <pre className="code-block">
          {`VITE_SUPABASE_URL=https://your-project-ref.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...`}
        </pre>

        <p className="auth-footnote">
          Never place <code>service_role</code> keys or server secrets in <code>VITE_*</code>{' '}
          variables. Restart the Vite dev server after updating <code>.env.local</code>.
        </p>
      </div>
    </div>
  );
}
