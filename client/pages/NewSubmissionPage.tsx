import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type {
  SignerLink,
  TemplateDetail,
  TemplateSummary,
} from '@shared/types';
import { api, errorMessage } from '../api';
import { CopyButton } from '../components/CopyButton';
import { ErrorBanner, LoadingBlock } from '../components/Feedback';
import { formatBytes, roleColor } from '../format';

interface CreatedSubmission {
  id: string;
  name: string;
  links: SignerLink[];
}

export function NewSubmissionPage() {
  const [searchParams] = useSearchParams();
  const preselected = searchParams.get('templateId') ?? '';

  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [templateId, setTemplateId] = useState(preselected);
  const [detail, setDetail] = useState<TemplateDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [name, setName] = useState('');
  const [signers, setSigners] = useState<Array<{ name: string; email: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedSubmission | null>(null);

  const loadTemplates = useCallback(async () => {
    try {
      const result = await api<{ templates: TemplateSummary[] }>('/api/templates');
      setTemplates(result.templates);
      if (result.templates.length > 0) {
        setTemplateId((current) => current || result.templates[0]!.id);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (!templateId) {
      setDetail(null);
      setSigners([]);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await api<{ template: TemplateDetail }>(`/api/templates/${templateId}`);
        if (cancelled) return;
        setDetail(result.template);
        setSigners(result.template.submitters.map(() => ({ name: '', email: '' })));
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [templateId]);

  const ready = Boolean(detail && detail.documents.length > 0 && detail.fields.length > 0);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    setError(null);
    if (signers.some((signer) => signer.name.trim().length === 0)) {
      setError('Enter a name for every signer.');
      return;
    }
    setCreating(true);
    try {
      const result = await api<{ submission: { id: string; name: string }; links: SignerLink[] }>(
        '/api/submissions',
        {
          method: 'POST',
          body: JSON.stringify({
            templateId: detail.id,
            name: name.trim() || undefined,
            submitters: detail.submitters.map((role, index) => ({
              submitterId: role.id,
              name: signers[index]?.name.trim() ?? '',
              email: signers[index]?.email.trim() ?? '',
            })),
          }),
        },
      );
      setCreated({ id: result.submission.id, name: result.submission.name, links: result.links });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  if (templates === null && !error) {
    return <LoadingBlock label="Loading templates…" />;
  }

  if (created) {
    return (
      <div className="page-stack">
        <div className="page-header">
          <div>
            <Link to="/submissions" className="back-link">
              ← Submissions
            </Link>
            <h1 className="page-title">Submission created</h1>
            <p className="page-subtitle">Share each signing link with the matching signer.</p>
          </div>
          <Link to={`/submissions/${created.id}`} className="btn btn-primary">
            View submission
          </Link>
        </div>

        <div className="card result-card">
          <h2 className="result-title">{created.name}</h2>
          <p className="muted">
            {created.links.some((link) => link.emailStatus === 'sent')
              ? 'Signing emails were sent where an email address was provided. You can still copy each link below.'
              : 'Email sending is not configured on this deployment — copy each signing link and share it with the signer.'}
          </p>
          <ul className="link-list">
            {created.links.map((link) => (
              <li key={link.submitterId} className="link-item">
                <div className="link-item-head">
                  <span>
                    <strong>{link.roleName}</strong> — {link.name}
                    {link.email ? <span className="muted"> · {link.email}</span> : null}
                  </span>
                  <span className={`chip${link.emailStatus === 'sent' ? ' chip-success' : ''}`}>
                    {link.emailStatus === 'sent' ? 'Email sent' : 'Share manually'}
                  </span>
                </div>
                <div className="link-row">
                  <input
                    className="input link-input"
                    readOnly
                    value={link.url}
                    aria-label={`Signing link for ${link.name}`}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <CopyButton value={link.url} />
                  <a className="btn btn-secondary btn-sm" href={link.url} target="_blank" rel="noreferrer">
                    Open
                  </a>
                </div>
              </li>
            ))}
          </ul>
          <div className="result-actions">
            <Link to={`/submissions/${created.id}`} className="btn btn-primary">
              View submission
            </Link>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setCreated(null);
                setName('');
                setSigners(detail?.submitters.map(() => ({ name: '', email: '' })) ?? []);
              }}
            >
              Create another
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="page-header">
        <div>
          <Link to="/submissions" className="back-link">
            ← Submissions
          </Link>
          <h1 className="page-title">New submission</h1>
          <p className="page-subtitle">Pick a template and add the signers who should receive it.</p>
        </div>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      {templates !== null && templates.length === 0 ? (
        <div className="card empty-state">
          <h2>No templates available</h2>
          <p className="muted">Create a template with a PDF and at least one field first.</p>
          <Link to="/templates/new" className="btn btn-primary">
            New template
          </Link>
        </div>
      ) : (
        <form className="card form-card" onSubmit={(event) => void handleSubmit(event)} noValidate>
          <div className="form-row">
            <label className="field-label" htmlFor="submission-template">
              Template
            </label>
            <select
              id="submission-template"
              className="input"
              value={templateId}
              onChange={(event) => setTemplateId(event.target.value)}
            >
              {(templates ?? []).map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-row">
            <label className="field-label" htmlFor="submission-name">
              Submission name <span className="optional">(optional)</span>
            </label>
            <input
              id="submission-name"
              className="input"
              value={name}
              maxLength={160}
              placeholder={detail?.name ?? 'e.g. Service agreement — Acme'}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          {detailLoading ? (
            <div className="inline-loading">
              <span className="spinner" aria-hidden="true" /> Loading template…
            </div>
          ) : null}

          {detail && !detailLoading ? (
            <>
              <div className="template-summary">
                <span className="chip">{detail.documents.length} PDF{detail.documents.length === 1 ? '' : 's'}</span>
                <span className="chip">{detail.fields.length} field{detail.fields.length === 1 ? '' : 's'}</span>
                {detail.documents[0] ? (
                  <span className="muted small">
                    {detail.documents[0].pageCount} page{detail.documents[0].pageCount === 1 ? '' : 's'} ·{' '}
                    {formatBytes(detail.documents[0].size)}
                  </span>
                ) : null}
              </div>

              {!ready ? (
                <div className="banner banner-warning" role="status">
                  This template needs at least one PDF and one placed field before it can be sent.{' '}
                  <Link to={`/templates/${detail.id}/edit`}>Finish editing the template</Link>
                </div>
              ) : null}

              <fieldset className="signer-fields">
                <legend className="section-title">Signers</legend>
                {detail.submitters.map((role, index) => {
                  const roleLabel = role.role || `Signer ${index + 1}`;
                  return (
                    <div key={role.id} className="signer-field-row">
                      <div className="signer-field-role">
                        <span className="role-dot" style={{ background: roleColor(index) }} aria-hidden="true" />
                        <span>{roleLabel}</span>
                      </div>
                      <div className="form-row">
                        <label className="field-label" htmlFor={`signer-name-${index}`}>
                          Name for {roleLabel}
                        </label>
                        <input
                          id={`signer-name-${index}`}
                          className="input"
                          value={signers[index]?.name ?? ''}
                          autoComplete="off"
                          placeholder="Full name"
                          onChange={(event) =>
                            setSigners((prev) =>
                              prev.map((signer, i) => (i === index ? { ...signer, name: event.target.value } : signer)),
                            )
                          }
                        />
                      </div>
                      <div className="form-row">
                        <label className="field-label" htmlFor={`signer-email-${index}`}>
                          Email for {roleLabel} <span className="optional">(optional)</span>
                        </label>
                        <input
                          id={`signer-email-${index}`}
                          className="input"
                          type="email"
                          value={signers[index]?.email ?? ''}
                          autoComplete="off"
                          placeholder="signer@example.com"
                          onChange={(event) =>
                            setSigners((prev) =>
                              prev.map((signer, i) =>
                                i === index ? { ...signer, email: event.target.value } : signer,
                              ),
                            )
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </fieldset>

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={!ready || creating}>
                  {creating ? 'Creating…' : 'Create submission & get signing links'}
                </button>
                <Link to={`/templates/${detail.id}/edit`} className="btn btn-secondary">
                  Edit template
                </Link>
              </div>
            </>
          ) : null}
        </form>
      )}
    </div>
  );
}
