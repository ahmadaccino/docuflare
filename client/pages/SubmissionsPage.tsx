import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SubmissionSummary } from '@shared/types';
import { api, errorMessage } from '../api';
import { ErrorBanner, LoadingBlock } from '../components/Feedback';
import { StatusBadge, submissionStatusLabel, submissionStatusTone } from '../components/StatusBadge';
import { formatDateTime } from '../format';

export function SubmissionsPage() {
  const [submissions, setSubmissions] = useState<SubmissionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api<{ submissions: SubmissionSummary[] }>('/api/submissions');
      setSubmissions(result.submissions);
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
          <h1 className="page-title">Submissions</h1>
          <p className="page-subtitle">Track signing progress and download completed documents.</p>
        </div>
        <Link to="/submissions/new" className="btn btn-primary">
          New submission
        </Link>
      </div>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {submissions === null && !error ? <LoadingBlock label="Loading submissions…" /> : null}

      {submissions !== null && submissions.length === 0 ? (
        <div className="card empty-state">
          <h2>No submissions yet</h2>
          <p className="muted">Send a template to one or more signers and track it here.</p>
          <Link to="/submissions/new" className="btn btn-primary">
            Create a submission
          </Link>
        </div>
      ) : null}

      {submissions !== null && submissions.length > 0 ? (
        <div className="card list-card">
          <div className="submission-row submission-row-head" aria-hidden="true">
            <span>Submission</span>
            <span>Progress</span>
            <span>Status</span>
            <span>Created</span>
            <span />
          </div>
          <ul className="plain-list">
            {submissions.map((submission) => (
              <li key={submission.id}>
                <Link to={`/submissions/${submission.id}`} className="submission-row submission-row-link">
                  <span className="submission-name-cell">
                    <span className="submission-name">{submission.name}</span>
                    <span className="muted small">From {submission.templateName}</span>
                  </span>
                  <span className="submission-progress">
                    {submission.completedCount} / {submission.submitterCount} signed
                  </span>
                  <span>
                    <StatusBadge tone={submissionStatusTone(submission.status)}>
                      {submissionStatusLabel(submission.status)}
                    </StatusBadge>
                  </span>
                  <span className="muted small">{formatDateTime(submission.createdAt)}</span>
                  <span className="submission-chevron" aria-hidden="true">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
