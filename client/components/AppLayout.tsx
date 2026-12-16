import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { Logo } from './Logo';

export function AppLayout() {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  if (loading) {
    return (
      <div className="center-screen">
        <span className="spinner" aria-hidden="true" />
        <span className="sr-only">Loading…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="center-screen">
        <div className="card auth-card">
          <h1>Sign in required</h1>
          <p className="muted">Sign in to manage templates and submissions.</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => navigate('/login', { state: { from: location.pathname + location.search } })}
          >
            Go to sign in
          </button>
        </div>
      </div>
    );
  }

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/templates" className="brand" aria-label="DocuSeal Cloud home">
            <Logo />
            <span className="brand-text">
              DocuSeal <span className="brand-cloud">Cloud</span>
            </span>
          </NavLink>
          <nav className="topnav" aria-label="Primary">
            <NavLink to="/templates" className={({ isActive }) => `topnav-link${isActive ? ' is-active' : ''}`}>
              Templates
            </NavLink>
            <NavLink to="/submissions" className={({ isActive }) => `topnav-link${isActive ? ' is-active' : ''}`}>
              Submissions
            </NavLink>
          </nav>
          <div className="user-area">
            <span className="user-name" title={user.email}>
              {user.name}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleSignOut()}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="container page">
        <Outlet />
      </main>

      <footer className="site-footer">
        <span>
          Based on{' '}
          <a href="https://github.com/docusealco/docuseal" target="_blank" rel="noreferrer">
            DocuSeal
          </a>{' '}
          (AGPL-3.0) · Cloudflare port · Not affiliated with DocuSeal, Inc.
        </span>
      </footer>
    </div>
  );
}
