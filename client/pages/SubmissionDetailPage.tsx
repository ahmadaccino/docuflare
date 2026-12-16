import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { SubmissionDetail } from '@shared/types';
import { api, errorMessage } from '../api';
import { CopyButton } from '../components/CopyButton';
import { ErrorBanner, LoadingBlock } from '../components/Feedback';
import {
  StatusBadge,
  submissionStatusLabel,
  submissionStatusTone,
  submitterStatusLabel,
  submitterStatusTone,
} from '../components/StatusBadge';
import { formatBytes, formatDateTime, roleColor } from '../format';

export function SubmissionDetailPage() {
  const { id } = useParams();
  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const result = await api<{ submission: SubmissionDetail }>(`/api/submissions/${id}`);
      setDetail(result.submission);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="page-stack">
        <ErrorBanner message={error} onRetry={() => void load()} />
        <Link to="/submissions" className="btn btn-secondary">
          Back to submissions
        </Link>
      </div>
    );
  }

  if (!detail) return <LoadingBlock label="Loading submission…" />;

  const origin = window.location.origin;
  return (
    <div className="page-stack">
      <div className="page-header">
        <div>
          <Link to="/submissions" className="back-link">
            ← Submissions
          </Link>
          <h1 className="page-title">{detail.name}</h1>
          <p className="page-subtitle">
            From template{' '}
            <Link to={`/templates/${detail.templateId}/edit`} className="text-link">
              {detail.templateName}
            </Link>
          </p>
        </div>
        <div className="header-actions">
          <StatusBadge tone={submissionStatusTone(detail.status)}>
            {submissionStatusLabel(detail.status)}
          </StatusBadge>
          {detail.hasSignedPdf ? (
            <a className="btn btn-primary" href={`/api/submissions/${detail.id}/document`} download>
              Download signed PDF
            </a>
          ) : (
            <span className="muted small">Signed PDF appears once every signer finishes.</span>
          )}
        </div>
      </div>

      <div className="detail-layout">
        <div className="detail-main">
          <section className="card">
            <div className="card-head">
              <h2>Signers</h2>
              <span className="chip">
                {detail.submitters.filter((s) => s.status === 'completed').length} of {detail.submitters.length} signed
              </span>
            </div>
            <ul className="signer-detail-list">
              {detail.submitters.map((submitter, index) => (
                <li key={submitter.id} className="signer-detail">
                  <div className="signer-detail-head">
                    <div className="signer-detail-who">
                      <span className="role-dot" style={{ background: roleColor(index) }} aria-hidden="true" />
                      <div>
                        <div className="signer-detail-name">{submitter.name}</div>
                        <div className="muted small">
                          {submitter.roleName}
                          {submitter.email ? ` · ${submitter.email}` : ' · no email'}
                        </div>
                      </div>
                    </div>
                    <StatusBadge tone={submitterStatusTone(submitter.status)}>
                      {submitterStatusLabel(submitter.status)}
                    </StatusBadge>
                  </div>
                  <div className="signer-times muted small">
                    {submitter.openedAt ? <span>Opened {formatDateTime(submitter.openedAt)}</span> : null}
                    {submitter.completedAt ? <span>Signed {formatDateTime(submitter.completedAt)}</span> : null}
                    {!submitter.openedAt && !submitter.completedAt ? <span>Not opened yet</span> : null}
                  </div>
                  <div className="link-row">
                    <input
                      className="input link-input"
                      readOnly
                      value={`${origin}/sign/${submitter.token}`}
                      aria-label={`Signing link for ${submitter.name}`}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                    <CopyButton value={`${origin}/sign/${submitter.token}`} />
                    <a
                      className="btn btn-secondary btn-sm"
                      href={`${origin}/sign/${submitter.token}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Audit trail</h2>
              <span className="chip">{detail.events.length} event{detail.events.length === 1 ? '' : 's'}</span>
            </div>
            <ol className="audit-list">
              {detail.events.map((event) => (
                <li key={event.id} className="audit-item">
                  <span className="audit-time">{formatDateTime(event.createdAt)}</span>
                  <span className="audit-type">{event.type}</span>
                  <span className="audit-detail">{event.detail}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="detail-aside">
          <section className="card side-card">
            <div className="side-card-head">
              <h2>Details</h2>
            </div>
            <dl className="meta-list">
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge tone={submissionStatusTone(detail.status)}>
                    {submissionStatusLabel(detail.status)}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDateTime(detail.createdAt)}</dd>
              </div>
              <div>
                <dt>Completed</dt>
                <dd>{formatDateTime(detail.completedAt)}</dd>
              </div>
              <div>
                <dt>Fields</dt>
                <dd>{detail.fields.length} across {new Set(detail.fields.map((f) => f.submitterId)).size} signer role(s)</dd>
              </div>
              <div>
                <dt>Signed PDF</dt>
                <dd>{detail.hasSignedPdf ? (detail.signedPdfSize ? formatBytes(detail.signedPdfSize) : 'Ready') : 'Not generated yet'}</dd>
              </div>
              <div>
                <dt>Submission ID</dt>
                <dd className="mono small break">{detail.id}</dd>
              </div>
            </dl>
          </section>

          <section className="card side-card">
            <div className="side-card-head">
              <h2>Documents</h2>
            </div>
            <ul className="doc-list">
              {detail.documents.map((doc) => (
                <li key={doc.id} className="doc-item">
                  <span className="doc-item-name">{doc.name}</span>
                  <span className="muted small">
                    {doc.pageCount} page{doc.pageCount === 1 ? '' : 's'} · {formatBytes(doc.size)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
