import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  type DocumentMeta,
  type FieldArea,
  type FieldType,
  type TemplateDetail,
  type TemplateField,
} from '@shared/types';
import { api, errorMessage } from '../api';
import { BuilderField } from '../components/BuilderField';
import { ErrorBanner, LoadingBlock } from '../components/Feedback';
import { FieldTypeIcon } from '../components/FieldTypeIcon';
import { PdfViewer } from '../components/PdfViewer';
import { formatBytes, roleColor } from '../format';

const DEFAULT_SIZES: Record<FieldType, { w: number; h: number }> = {
  signature: { w: 0.22, h: 0.065 },
  initials: { w: 0.1, h: 0.05 },
  text: { w: 0.22, h: 0.04 },
  date: { w: 0.16, h: 0.04 },
  checkbox: { w: 0.035, h: 0.035 },
};

export function TemplateBuilderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [template, setTemplate] = useState<TemplateDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [activeSubmitterId, setActiveSubmitterId] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const createStartedRef = useRef(false);

  const load = useCallback(async (templateId: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api<{ template: TemplateDetail }>(`/api/templates/${templateId}`);
      setTemplate(result.template);
      setActiveSubmitterId(result.template.submitters[0]?.id ?? null);
      setSelectedFieldId(null);
      setDirty(false);
      setSavedAt(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (id) {
      void load(id);
      return;
    }
    setTemplate(null);
    if (createStartedRef.current) return;
    createStartedRef.current = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await api<{ template: TemplateDetail }>('/api/templates', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Untitled template',
            submitters: [{ id: crypto.randomUUID(), role: 'Signer 1' }],
            fields: [],
          }),
        });
        navigate(`/templates/${result.template.id}/edit`, { replace: true });
      } catch (err) {
        createStartedRef.current = false;
        setError(errorMessage(err));
        setLoading(false);
      }
    })();
  }, [id, load, navigate]);

  const mutate = useCallback((updater: (prev: TemplateDetail) => TemplateDetail) => {
    setTemplate((prev) => (prev ? updater(prev) : prev));
    setDirty(true);
    setSavedAt(null);
  }, []);

  const updateField = useCallback(
    (fieldId: string, patch: Partial<TemplateField>) => {
      mutate((prev) => ({
        ...prev,
        fields: prev.fields.map((field) => (field.id === fieldId ? { ...field, ...patch } : field)),
      }));
    },
    [mutate],
  );

  const updateArea = useCallback(
    (fieldId: string, areaIndex: number, nextArea: FieldArea) => {
      mutate((prev) => ({
        ...prev,
        fields: prev.fields.map((field) =>
          field.id === fieldId
            ? { ...field, areas: field.areas.map((area, i) => (i === areaIndex ? nextArea : area)) }
            : field,
        ),
      }));
    },
    [mutate],
  );

  const removeField = useCallback(
    (fieldId: string) => {
      mutate((prev) => ({ ...prev, fields: prev.fields.filter((field) => field.id !== fieldId) }));
      setSelectedFieldId((current) => (current === fieldId ? null : current));
    },
    [mutate],
  );

  const addField = (type: FieldType) => {
    if (!template) return;
    const doc = template.documents[0];
    if (!doc) {
      setNotice('Upload a PDF first to place fields on the page.');
      return;
    }
    const submitterId = activeSubmitterId ?? template.submitters[0]?.id;
    if (!submitterId) {
      setNotice('Add a signer role first.');
      return;
    }
    setNotice(null);
    const size = DEFAULT_SIZES[type];
    const index = template.fields.length;
    const fieldId = crypto.randomUUID();
    const sameType = template.fields.filter((field) => field.type === type).length;
    const field: TemplateField = {
      id: fieldId,
      type,
      name: sameType === 0 ? FIELD_TYPE_LABELS[type] : `${FIELD_TYPE_LABELS[type]} ${sameType + 1}`,
      required: true,
      submitterId,
      areas: [
        {
          documentId: doc.id,
          page: 0,
          x: Math.min(0.96 - size.w, 0.06 + (index % 3) * 0.3),
          y: Math.min(0.94 - size.h, 0.36 + (Math.floor(index / 3) % 6) * 0.1),
          w: size.w,
          h: size.h,
        },
      ],
    };
    mutate((prev) => ({ ...prev, fields: [...prev.fields, field] }));
    setSelectedFieldId(fieldId);
  };

  const addSubmitter = () => {
    if (!template) return;
    const newId = crypto.randomUUID();
    mutate((prev) => ({
      ...prev,
      submitters: [...prev.submitters, { id: newId, role: `Signer ${prev.submitters.length + 1}` }],
    }));
    setActiveSubmitterId(newId);
  };

  const renameSubmitter = (submitterId: string, role: string) => {
    mutate((prev) => ({
      ...prev,
      submitters: prev.submitters.map((s) => (s.id === submitterId ? { ...s, role } : s)),
    }));
  };

  const removeSubmitter = (submitterId: string) => {
    if (!template || template.submitters.length <= 1) return;
    mutate((prev) => ({
      ...prev,
      submitters: prev.submitters.filter((s) => s.id !== submitterId),
      fields: prev.fields.filter((field) => field.submitterId !== submitterId),
    }));
    if (activeSubmitterId === submitterId) {
      const remaining = template.submitters.find((s) => s.id !== submitterId);
      setActiveSubmitterId(remaining?.id ?? null);
    }
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!template || !files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append('file', file);
        const result = await api<{ document: DocumentMeta }>(`/api/templates/${template.id}/documents`, {
          method: 'POST',
          body: form,
        });
        const uploaded = result.document;
        setTemplate((prev) => (prev ? { ...prev, documents: [...prev.documents, uploaded] } : prev));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const save = async () => {
    if (!template) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api<{ template: TemplateDetail }>(`/api/templates/${template.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: template.name.trim() || 'Untitled template',
          submitters: template.submitters,
          fields: template.fields,
        }),
      });
      setTemplate((prev) =>
        prev ? { ...result.template, documents: prev.documents } : result.template,
      );
      setDirty(false);
      setSavedAt(new Date());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const templateId = template?.id;
  const docUrl = useCallback(
    (docId: string) => `/api/templates/${templateId}/documents/${docId}/file`,
    [templateId],
  );

  if (loading) {
    return (
      <div className="page-stack">
        <LoadingBlock label="Preparing template builder…" />
      </div>
    );
  }

  if (!template) {
    return (
      <div className="page-stack">
        <ErrorBanner message={error ?? 'Template not found'} onRetry={() => (id ? void load(id) : navigate('/templates/new'))} />
        <Link to="/templates" className="btn btn-secondary">
          Back to templates
        </Link>
      </div>
    );
  }

  const selectedField = template.fields.find((field) => field.id === selectedFieldId) ?? null;

  const renderOverlay = (page: { documentId: string; pageIndex: number }) => (
    <>
      {template.fields.flatMap((field) => {
        const submitterIndex = template.submitters.findIndex((s) => s.id === field.submitterId);
        const color = roleColor(submitterIndex >= 0 ? submitterIndex : 0);
        return field.areas
          .map((area, areaIndex) => ({ area, areaIndex }))
          .filter(({ area }) => area.documentId === page.documentId && area.page === page.pageIndex)
          .map(({ area, areaIndex }) => (
            <BuilderField
              key={`${field.id}-${areaIndex}`}
              field={field}
              area={area}
              color={color}
              selected={field.id === selectedFieldId}
              onSelect={() => {
                setSelectedFieldId(field.id);
                setActiveSubmitterId(field.submitterId);
              }}
              onChange={(nextArea) => updateArea(field.id, areaIndex, nextArea)}
            />
          ));
      })}
    </>
  );

  return (
    <div className="page-stack builder-page">
      <div className="builder-header">
        <div className="builder-title">
          <Link to="/templates" className="back-link">
            ← Templates
          </Link>
          <input
            className="input input-title"
            value={template.name}
            aria-label="Template name"
            onChange={(event) => {
              const name = event.target.value;
              mutate((prev) => ({ ...prev, name }));
            }}
          />
        </div>
        <div className="builder-actions">
          <span className="save-state" aria-live="polite">
            {saving
              ? 'Saving…'
              : uploading
                ? 'Uploading PDF…'
                : dirty
                  ? 'Unsaved changes'
                  : savedAt
                    ? 'Saved'
                    : 'Up to date'}
          </span>
          <Link to={`/submissions/new?templateId=${template.id}`} className="btn btn-secondary">
            Use template
          </Link>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || uploading}>
            {saving ? 'Saving…' : 'Save template'}
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} /> : null}
      {notice ? (
        <div className="banner banner-info" role="status">
          {notice}
        </div>
      ) : null}

      <div className="builder-layout">
        <aside className="builder-side">
          <section className="card side-card">
            <div className="side-card-head">
              <h2>Document</h2>
              <span className="chip">{template.documents.length} PDF{template.documents.length === 1 ? '' : 's'}</span>
            </div>
            {template.documents.length > 0 ? (
              <ul className="doc-list">
                {template.documents.map((doc) => (
                  <li key={doc.id} className="doc-item">
                    <span className="doc-item-name" title={doc.name}>
                      {doc.name}
                    </span>
                    <span className="muted small">
                      {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'} · {formatBytes(doc.size)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No PDF uploaded yet.</p>
            )}
            <input
              ref={uploadInputRef}
              id="pdf-upload"
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="sr-only"
              onChange={(event) => void uploadFiles(event.target.files)}
            />
            <button
              type="button"
              className="btn btn-secondary btn-block"
              disabled={uploading}
              onClick={() => uploadInputRef.current?.click()}
            >
              {uploading ? 'Uploading…' : template.documents.length ? 'Upload another PDF' : 'Upload PDF'}
            </button>
            <p className="hint">PDF only, up to 25 MB. Password-protected PDFs are not supported.</p>
          </section>

          <section className="card side-card">
            <div className="side-card-head">
              <h2>Signers</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={addSubmitter}>
                + Add signer
              </button>
            </div>
            <div className="signer-list">
              {template.submitters.map((submitter, index) => {
                const isActive = submitter.id === activeSubmitterId;
                return (
                  <div key={submitter.id} className={`signer-row${isActive ? ' is-active' : ''}`}>
                    <span className="role-dot" style={{ background: roleColor(index) }} aria-hidden="true" />
                    <input
                      className="input input-sm signer-role-input"
                      value={submitter.role}
                      aria-label={`Signer ${index + 1} role`}
                      onChange={(event) => renameSubmitter(submitter.id, event.target.value)}
                    />
                    <button
                      type="button"
                      className={`btn btn-sm${isActive ? ' btn-accent-soft' : ' btn-ghost'}`}
                      aria-pressed={isActive}
                      aria-label={`Place fields for ${submitter.role || `signer ${index + 1}`}`}
                      onClick={() => setActiveSubmitterId(submitter.id)}
                    >
                      {isActive ? 'Placing' : 'Place fields'}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${submitter.role || `signer ${index + 1}`}`}
                      disabled={template.submitters.length <= 1}
                      onClick={() => removeSubmitter(submitter.id)}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="hint">New fields are placed for the active signer.</p>
          </section>

          <section className="card side-card">
            <div className="side-card-head">
              <h2>Fields</h2>
            </div>
            <div className="palette">
              {FIELD_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  className="palette-btn"
                  aria-label={`Add ${FIELD_TYPE_LABELS[type]} field`}
                  onClick={() => addField(type)}
                >
                  <FieldTypeIcon type={type} />
                  <span>{FIELD_TYPE_LABELS[type]}</span>
                </button>
              ))}
            </div>
            <p className="hint">Click a field to add it to the first page, then drag to position and pull the corner to resize.</p>
          </section>

          <section className="card side-card">
            <div className="side-card-head">
              <h2>Selected field</h2>
              {selectedField ? <span className="chip">{FIELD_TYPE_LABELS[selectedField.type]}</span> : null}
            </div>
            {selectedField ? (
              <div className="form-stack">
                <div className="form-row">
                  <label className="field-label" htmlFor="field-label-input">
                    Label
                  </label>
                  <input
                    id="field-label-input"
                    className="input"
                    value={selectedField.name}
                    maxLength={100}
                    onChange={(event) => updateField(selectedField.id, { name: event.target.value })}
                  />
                </div>
                <div className="form-row">
                  <label className="field-label" htmlFor="field-signer-select">
                    Signer
                  </label>
                  <select
                    id="field-signer-select"
                    className="input"
                    value={selectedField.submitterId}
                    onChange={(event) => updateField(selectedField.id, { submitterId: event.target.value })}
                  >
                    {template.submitters.map((submitter) => (
                      <option key={submitter.id} value={submitter.id}>
                        {submitter.role || 'Unnamed signer'}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={selectedField.required}
                    onChange={(event) => updateField(selectedField.id, { required: event.target.checked })}
                  />
                  <span>Required field</span>
                </label>
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => removeField(selectedField.id)}
                >
                  Remove field
                </button>
              </div>
            ) : (
              <p className="muted small">Select a field on the page to edit its label, signer, or required setting.</p>
            )}
          </section>
        </aside>

        <section className="builder-canvas card">
          {template.documents.length === 0 ? (
            <div className="empty-state builder-empty">
              <h2>Upload a PDF to start</h2>
              <p className="muted">Add a PDF from the Document panel, then click a field type to place it on the page.</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => uploadInputRef.current?.click()}
              >
                Upload PDF
              </button>
            </div>
          ) : (
            <PdfViewer
              documents={template.documents}
              docUrl={docUrl}
              renderOverlay={renderOverlay}
              renderPageFooter={(page) => (
                <span>
                  Page {page.pageIndex + 1} · {Math.round(page.width)} × {Math.round(page.height)} pt
                </span>
              )}
            />
          )}
        </section>
      </div>
    </div>
  );
}
