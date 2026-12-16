import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { FIELD_TYPE_LABELS, type FieldValue, type FieldValues, type SignPageData, type TemplateField } from '@shared/types';
import { api, errorMessage } from '../api';
import { Logo } from '../components/Logo';
import { PdfViewer } from '../components/PdfViewer';
import { SignatureDialog } from '../components/SignatureDialog';
import {
  StatusBadge,
  submitterStatusLabel,
  submitterStatusTone,
} from '../components/StatusBadge';
import { formatDateTime } from '../format';

function hasValue(field: TemplateField, value: FieldValue | undefined): boolean {
  if (!value) return false;
  switch (field.type) {
    case 'signature':
    case 'initials':
      return Boolean(value.imageDataUrl);
    case 'text':
    case 'date':
      return Boolean(value.text && value.text.trim().length > 0);
    case 'checkbox':
      return value.checked === true;
  }
}

function fieldDisplayName(field: TemplateField): string {
  return field.name.trim() || FIELD_TYPE_LABELS[field.type];
}

export function SignPage() {
  const { token = '' } = useParams();
  const [data, setData] = useState<SignPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<FieldValues>({});
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [signFieldId, setSignFieldId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const openedRef = useRef(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const result = await api<SignPageData>(`/api/sign/${token}`);
      setData(result);
      setValues(result.values);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!data || openedRef.current) return;
    openedRef.current = true;
    if (data.submitter.status !== 'pending') return;
    void api(`/api/sign/${token}/open`, { method: 'POST' })
      .then(() => {
        setData((prev) =>
          prev && prev.submitter.status === 'pending'
            ? { ...prev, submitter: { ...prev.submitter, status: 'opened' } }
            : prev,
        );
      })
      .catch(() => {
        // Opening is a best-effort audit signal; signing still works if it fails.
      });
  }, [data, token]);

  const docUrl = useCallback((docId: string) => `/api/sign/${token}/documents/${docId}`, [token]);

  const selectField = (fieldId: string) => {
    setActiveFieldId(fieldId);
    const row = document.getElementById(`sign-field-${fieldId}`);
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const submit = async () => {
    if (!data) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload: FieldValues = {};
      for (const field of data.fields) {
        const value = values[field.id];
        if (value && hasValue(field, value)) payload[field.id] = value;
      }
      const result = await api<{ ok: boolean; submissionCompleted: boolean; downloadUrl: string | null }>(
        `/api/sign/${token}/submit`,
        { method: 'POST', body: JSON.stringify({ values: payload }) },
      );
      if (result.submissionCompleted) {
        openedRef.current = true;
      }
      await load();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="sign-shell">
        <SignTopbar />
        <div className="center-screen">
          <span className="spinner" aria-hidden="true" />
          <span className="sr-only">Loading signing page…</span>
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="sign-shell">
        <SignTopbar />
        <main className="sign-main">
          <div className="card completed-card">
            <h1>Signing link unavailable</h1>
            <p className="muted">{loadError ?? 'This signing link is invalid.'}</p>
          </div>
        </main>
      </div>
    );
  }

  if (data.submitter.status === 'completed') {
    return (
      <div className="sign-shell">
        <SignTopbar />
        <main className="sign-main">
          <div className="card completed-card">
            <div className="success-mark" aria-hidden="true">
              ✓
            </div>
            <h1>You&apos;re all set, {data.submitter.name}</h1>
            <p>
              You signed <strong>{data.submission.name}</strong>
              {data.submitter.completedAt ? ` on ${formatDateTime(data.submitter.completedAt)}` : ''}.
            </p>
            {data.canDownloadFinal ? (
              <>
                <p className="muted">All signers have finished. The completed document is ready.</p>
                <a className="btn btn-primary" href={`/api/sign/${token}/document/final`} download>
                  Download signed PDF
                </a>
              </>
            ) : (
              <p className="muted">
                Other signers still need to sign. Re-open this link later to download the final signed PDF.
              </p>
            )}
            <p className="small muted">Signed as {data.submitter.email ?? data.submitter.name}</p>
          </div>
        </main>
      </div>
    );
  }

  const requiredFields = data.fields.filter((field) => field.required);
  const requiredDone = requiredFields.filter((field) => hasValue(field, values[field.id])).length;
  const allRequiredDone = requiredFields.every((field) => hasValue(field, values[field.id]));
  const totalDone = data.fields.filter((field) => hasValue(field, values[field.id])).length;
  const signingField = data.fields.find((field) => field.id === signFieldId) ?? null;

  const setFieldValue = (fieldId: string, value: FieldValue) => {
    setValues((prev) => ({ ...prev, [fieldId]: value }));
    setActiveFieldId(fieldId);
  };

  const renderOverlay = (page: { documentId: string; pageIndex: number }) => (
    <>
      {data.fields
        .flatMap((field) =>
          field.areas
            .filter((area) => area.documentId === page.documentId && area.page === page.pageIndex)
            .map((area, areaIndex) => ({ field, area, areaIndex })),
        )
        .map(({ field, area, areaIndex }) => {
          const value = values[field.id];
          const filled = hasValue(field, value);
          return (
            <button
              type="button"
              key={`${field.id}-${areaIndex}`}
              className={`sign-overlay-field${filled ? ' is-filled' : ''}${activeFieldId === field.id ? ' is-active' : ''}`}
              style={{
                left: `${area.x * 100}%`,
                top: `${area.y * 100}%`,
                width: `${area.w * 100}%`,
                height: `${area.h * 100}%`,
              }}
              aria-label={`${fieldDisplayName(field)}${filled ? ' (filled)' : ''}`}
              onClick={() => selectField(field.id)}
            >
              {(field.type === 'signature' || field.type === 'initials') && value?.imageDataUrl ? (
                <img src={value.imageDataUrl} alt="" className="overlay-sig-img" />
              ) : field.type === 'checkbox' ? (
                <span className="overlay-check" aria-hidden="true">
                  {value?.checked ? '✓' : ''}
                </span>
              ) : filled ? (
                <span className="overlay-value">{value?.text}</span>
              ) : (
                <span className="overlay-placeholder">{fieldDisplayName(field)}</span>
              )}
            </button>
          );
        })}
    </>
  );

  return (
    <div className="sign-shell">
      <SignTopbar />
      <main className="sign-main">
        <div className="sign-title-row">
          <div>
            <p className="eyebrow">Document for signature</p>
            <h1 className="page-title">{data.submission.name}</h1>
            <p className="page-subtitle">
              Signer: <strong>{data.submitter.name}</strong> · {data.submitter.roleName}
            </p>
          </div>
          <StatusBadge tone={submitterStatusTone(data.submitter.status)}>
            {submitterStatusLabel(data.submitter.status)}
          </StatusBadge>
        </div>

        {error ? (
          <div className="banner banner-error sign-error" role="alert">
            {error}
          </div>
        ) : null}

        {data.fields.length === 0 ? (
          <div className="card completed-card">
            <h2>No fields assigned</h2>
            <p className="muted">There are no fields for you on this document. Ask the sender to check the template.</p>
          </div>
        ) : (
          <div className="sign-layout">
            <section className="card sign-doc" aria-label="Document preview">
              <PdfViewer
                documents={data.documents}
                docUrl={docUrl}
                renderOverlay={renderOverlay}
                renderPageFooter={(page) => <span>Page {page.pageIndex + 1}</span>}
              />
            </section>

            <section className="card sign-panel" aria-label="Your fields">
              <div className="sign-panel-head">
                <h2>Your fields</h2>
                <span className="muted small">
                  {totalDone} of {data.fields.length} completed
                </span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Field completion"
                aria-valuemin={0}
                aria-valuemax={data.fields.length}
                aria-valuenow={totalDone}
              >
                <div
                  className="progress-fill"
                  style={{ width: `${data.fields.length ? (totalDone / data.fields.length) * 100 : 0}%` }}
                />
              </div>

              <ul className="sign-field-list">
                {data.fields.map((field) => {
                  const value = values[field.id];
                  const filled = hasValue(field, value);
                  const inputId = `input-${field.id}`;
                  const label = fieldDisplayName(field);
                  return (
                    <li
                      key={field.id}
                      id={`sign-field-${field.id}`}
                      className={`sign-field-row${activeFieldId === field.id ? ' is-active' : ''}${filled ? ' is-filled' : ''}`}
                      onFocusCapture={() => setActiveFieldId(field.id)}
                      onClick={() => setActiveFieldId(field.id)}
                    >
                      {field.type === 'checkbox' ? (
                        <label className="checkbox-row sign-checkbox-row" htmlFor={inputId}>
                          <input
                            id={inputId}
                            type="checkbox"
                            checked={value?.checked === true}
                            onChange={(event) =>
                              setFieldValue(field.id, { checked: event.target.checked })
                            }
                          />
                          <span>
                            {label}
                            {field.required ? <span className="req" aria-hidden="true"> *</span> : null}
                          </span>
                        </label>
                      ) : (
                        <>
                          <label className="field-label" htmlFor={field.type === 'text' || field.type === 'date' ? inputId : undefined} id={`${inputId}-label`}>
                            {label}
                            {field.required ? (
                              <span className="req" aria-hidden="true"> *</span>
                            ) : (
                              <span className="optional"> Optional</span>
                            )}
                          </label>

                          {field.type === 'text' ? (
                            <input
                              id={inputId}
                              className="input"
                              value={value?.text ?? ''}
                              maxLength={500}
                              placeholder={`Enter ${label.toLowerCase()}`}
                              onChange={(event) => setFieldValue(field.id, { text: event.target.value })}
                            />
                          ) : null}

                          {field.type === 'date' ? (
                            <input
                              id={inputId}
                              className="input"
                              type="date"
                              value={value?.text ?? ''}
                              onChange={(event) => setFieldValue(field.id, { text: event.target.value })}
                            />
                          ) : null}

                          {field.type === 'signature' || field.type === 'initials' ? (
                            <div className="sig-control" role="group" aria-labelledby={`${inputId}-label`}>
                              {value?.imageDataUrl ? (
                                <img
                                  className="sig-preview"
                                  src={value.imageDataUrl}
                                  alt={`${label} preview`}
                                />
                              ) : null}
                              <button
                                id={inputId}
                                type="button"
                                className={value?.imageDataUrl ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'}
                                aria-label={`${value?.imageDataUrl ? 'Change' : 'Add'} ${label.toLowerCase()}`}
                                onClick={() => setSignFieldId(field.id)}
                              >
                                {field.type === 'initials'
                                  ? value?.imageDataUrl
                                    ? 'Change initials'
                                    : 'Add initials'
                                  : value?.imageDataUrl
                                    ? 'Change signature'
                                    : 'Add signature'}
                              </button>
                            </div>
                          ) : null}
                        </>
                      )}
                      <span className="sr-only" aria-live="polite">
                        {filled ? `${label} completed` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}

        {data.fields.length > 0 ? (
          <div className="sign-actionbar card">
            <div>
              <div className="sign-actionbar-title">
                {allRequiredDone
                  ? 'All required fields are complete.'
                  : `${requiredDone} of ${requiredFields.length} required fields completed`}
              </div>
              <div className="muted small">Review your entries, then submit to sign.</div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={!allRequiredDone || submitting}
              onClick={() => void submit()}
            >
              {submitting ? 'Submitting…' : 'Finish and submit'}
            </button>
          </div>
        ) : null}
      </main>

      <SignatureDialog
        open={Boolean(signingField)}
        title={
          signingField
            ? signingField.type === 'initials'
              ? 'Add initials'
              : 'Add signature'
            : 'Add signature'
        }
        defaultTypedName={data.submitter.name}
        onCancel={() => setSignFieldId(null)}
        onApply={(imageDataUrl) => {
          if (!signingField) return;
          setFieldValue(signingField.id, { imageDataUrl });
          setSignFieldId(null);
        }}
      />
    </div>
  );
}

function SignTopbar() {
  return (
    <header className="topbar sign-topbar">
      <div className="topbar-inner">
        <div className="brand">
          <Logo />
          <span className="brand-text">
            DocuSeal <span className="brand-cloud">Cloud</span>
          </span>
        </div>
        <span className="muted small sign-topbar-note">Secure document signing</span>
      </div>
    </header>
  );
}
