import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { TemplateSummary } from '@shared/types';
import { api, errorMessage } from '../api';
import { ErrorBanner, LoadingBlock } from '../components/Feedback';
import { formatDateTime } from '../format';

export function TemplatesPage() {
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api<{ templates: TemplateSummary[] }>('/api/templates');
      setTemplates(result.templates);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="page-stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Templates</h1>
          <p className="page-subtitle">Upload a PDF, place fields, and send it for signature.</p>
        </div>
        <Link to="/templates/new" className="btn btn-primary">
          New template
        </Link>
      </div>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      {templates === null && !error ? <LoadingBlock label="Loading templates…" /> : null}

      {templates !== null && templates.length === 0 ? (
        <div className="card empty-state">
          <div className="empty-icon" aria-hidden="true">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
              <path d="M14 3v5h5M9 13h6M9 17h4" strokeLinecap="round" />
            </svg>
          </div>
          <h2>No templates yet</h2>
          <p className="muted">Start by uploading a PDF. You&apos;ll then drag fields (signature, text, date, checkbox) onto the page.</p>
          <Link to="/templates/new" className="btn btn-primary">
            Upload your first PDF
          </Link>
        </div>
      ) : null}

      {templates !== null && templates.length > 0 ? (
        <div className="card-grid">
          {templates.map((template) => (
            <article key={template.id} className="card template-card">
              <div className="template-card-head">
                <h2 className="template-card-title">{template.name}</h2>
                <span className="chip">{template.documentCount} {template.documentCount === 1 ? 'PDF' : 'PDFs'}</span>
              </div>
              <p className="template-card-meta">
                {template.fieldCount} {template.fieldCount === 1 ? 'field' : 'fields'} · {template.submitterCount}{' '}
                {template.submitterCount === 1 ? 'signer' : 'signers'} · {template.submissionCount}{' '}
                {template.submissionCount === 1 ? 'submission' : 'submissions'}
              </p>
              <p className="template-card-date">Updated {formatDateTime(template.updatedAt)}</p>
              <div className="template-card-actions">
                <Link to={`/templates/${template.id}/edit`} className="btn btn-secondary btn-sm">
                  Edit template
                </Link>
                <Link
                  to={`/submissions/new?templateId=${template.id}`}
                  className="btn btn-primary btn-sm"
                  aria-label={`New submission from ${template.name}`}
                >
                  New submission
                </Link>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}
