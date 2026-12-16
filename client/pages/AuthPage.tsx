import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import type { AuthUser, AuthStatus } from '@shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Logo } from '../components/Logo';

export function AuthPage() {
  const { user, loading, needsSetup, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/templates';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) return <Navigate to="/templates" replace />;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (needsSetup && name.trim().length === 0) {
      setError('Enter your name to create the owner account.');
      return;
    }
    if (needsSetup && password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      if (needsSetup) {
        const result = await api<{ user: AuthUser }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
        });
        setUser(result.user);
      } else {
        const result = await api<{ user: AuthUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim(), password }),
        });
        setUser(result.user);
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'signup_locked') {
        const status = await api<AuthStatus>('/api/auth/status').catch(() => null);
        if (status) window.location.reload();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card card">
        <div className="auth-brand">
          <Logo size={40} />
          <div>
            <div className="auth-brand-name">DocuSeal Cloud</div>
            <div className="auth-brand-sub">Document signing on Cloudflare</div>
          </div>
        </div>

        <h1 className="auth-title">{needsSetup ? 'Create your owner account' : 'Sign in'}</h1>
        <p className="muted auth-subtitle">
          {needsSetup
            ? 'This is a fresh install. The first account created becomes the owner; public sign-up is locked afterwards.'
            : 'Enter the owner account credentials to manage templates and submissions.'}
        </p>

        {error ? (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        ) : null}

        <form className="form-stack" onSubmit={(event) => void handleSubmit(event)} noValidate>
          {needsSetup ? (
            <div className="form-row">
              <label className="field-label" htmlFor="auth-name">
                Name
              </label>
              <input
                id="auth-name"
                className="input"
                value={name}
                autoComplete="name"
                placeholder="Your name"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          ) : null}
          <div className="form-row">
            <label className="field-label" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              className="input"
              type="email"
              value={email}
              autoComplete="email"
              placeholder="you@example.com"
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="form-row">
            <label className="field-label" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              className="input"
              type="password"
              value={password}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              placeholder={needsSetup ? 'At least 8 characters' : 'Your password'}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting ? 'Please wait…' : needsSetup ? 'Create owner account' : 'Sign in'}
          </button>
        </form>

        <p className="auth-note">
          {needsSetup
            ? 'After setup, sign-up is locked: only the owner can sign in.'
            : 'Sign-up is locked on this instance. Only the owner account can sign in.'}
        </p>
      </div>
      <footer className="auth-footer">
        Based on{' '}
        <a href="https://github.com/docusealco/docuseal" target="_blank" rel="noreferrer">
          DocuSeal
        </a>{' '}
        (AGPL-3.0) · Cloudflare port · Not affiliated with DocuSeal, Inc.
      </footer>
    </div>
  );
}
