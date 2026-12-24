import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertCircle, LogOut, RefreshCw } from 'lucide-react';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { CompanySetupPage } from './pages/CompanySetupPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { InvoicesPage } from './pages/InvoicesPage';
import { MissingConfigPage } from './pages/MissingConfigPage';
import { SettingsPage } from './pages/SettingsPage';
import { SignInPage } from './pages/SignInPage';

function AppRoutes() {
  const { status, errorMessage, refreshCompany, signOut } = useAuth();

  if (status === 'unconfigured') {
    return <MissingConfigPage />;
  }

  if (status === 'loading') {
    return (
      <div className="auth-shell">
        <div className="card auth-card" style={{ textAlign: 'center' }}>
          <div className="spinner" aria-hidden="true" />
          <p className="auth-description" style={{ margin: '12px 0 0' }}>
            Loading workspace...
          </p>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return <SignInPage />;
  }

  if (status === 'needs_company_setup') {
    return <CompanySetupPage />;
  }

  if (status === 'error') {
    return (
      <div className="auth-shell">
        <div className="card auth-card">
          <div className="alert-box alert-danger" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <div>
              <strong>Unable to load workspace</strong>
              <p>{errorMessage ?? 'An unexpected error occurred while contacting Supabase.'}</p>
            </div>
          </div>
          <div className="button-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void refreshCompany()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>Retry</span>
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void signOut()}>
              <LogOut size={15} aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/invoices" element={<InvoicesPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/signin" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="auth-shell">
          <div className="card auth-card">
            <div className="alert-box alert-danger" role="alert">
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              <div>
                <strong>Something went wrong</strong>
                <p>{this.state.message}</p>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>Reload Page</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <AppErrorBoundary>
      <ThemeProvider>
        <BrowserRouter>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </BrowserRouter>
      </ThemeProvider>
    </AppErrorBoundary>
  );
}

export default App;
