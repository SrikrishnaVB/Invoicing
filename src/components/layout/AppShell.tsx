import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { LogOut, Menu, Receipt, X } from 'lucide-react';
import { NAV_ITEMS } from './navItems';
import { useAuth } from '../../contexts/AuthContext';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const { isDevBypass, company, user, signOut } = useAuth();

  const activeNav = NAV_ITEMS.find((item) => item.path === location.pathname);
  const pageTitle = activeNav?.label ?? 'Invoicing';

  const closeMobileMenu = () => setMobileMenuOpen(false);

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? 'open' : ''}`}
        onClick={closeMobileMenu}
        aria-hidden="true"
      />

      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-brand">
          <div className="brand-mark">
            <span className="brand-icon" aria-hidden="true">
              <Receipt size={18} />
            </span>
            <div className="brand-text-group">
              <span>Ledgerly</span>
              {company && <span className="brand-company">{company.name}</span>}
            </div>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            onClick={closeMobileMenu}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/'}
                onClick={closeMobileMenu}
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
                {item.badge && <span className="nav-badge">{item.badge}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="env-pill">
            <span
              className={`env-dot ${isDevBypass ? '' : 'configured'}`}
              aria-hidden="true"
            />
            <span>{isDevBypass ? 'Dev mode (auth disabled)' : 'Supabase connected'}</span>
          </div>
          {user?.email && <span className="sidebar-user-email">{user.email}</span>}
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="menu-toggle-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>
            <h1 className="topbar-title">{pageTitle}</h1>
          </div>

          <div className="topbar-right">
            {isDevBypass ? (
              <>
                <span className="phase-chip">Dev Only · Auth Off</span>
                <Link to="/" className="btn btn-ghost btn-sm">
                  Sign in
                </Link>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void signOut()}
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span className="hide-on-xs">Sign Out</span>
                </button>
              </>
            )}
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
