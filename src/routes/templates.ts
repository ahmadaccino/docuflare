import { Hono } from 'hono';
import type { DocumentMeta, TemplateDetail, TemplateSummary, TemplateField, TemplateSubmitter } from '@shared/types';
import { fail, zodMessage, type AppBindings } from '../http';
import { newId, nowIso, safeJsonParse } from '../lib';
import { storePdfDocument } from '../documents';
import { requireAuth } from '../middleware';
import { templateInputSchema, type TemplateInput } from '../schemas';


export interface TemplateRow {
  id: string;
  name: string;
  submitters_json: string;
  fields_json: string;
  created_at: string;
  updated_at: string;
}

export interface DocumentRow {
  id: string;
  template_id: string;
  name: string;
  r2_key: string;
  size: number;
  page_count: number;
  sha256: string;
  created_at: string;
}

export const templateRoutes = new Hono<AppBindings>();
templateRoutes.use('*', requireAuth);

export function toDocumentMeta(row: DocumentRow): DocumentMeta {
  return { id: row.id, name: row.name, pageCount: row.page_count, size: row.size };
}

export function toTemplateDetail(row: TemplateRow, docs: DocumentRow[]): TemplateDetail {
  return {
    id: row.id,
    name: row.name,
    submitters: safeJsonParse<TemplateSubmitter[]>(row.submitters_json, []),
    fields: safeJsonParse<TemplateField[]>(row.fields_json, []),
    documents: docs.map(toDocumentMeta),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function validateTemplateInput(input: TemplateInput, docs: DocumentRow[]): string | null {
  const submitterIds = new Set<string>();
  for (const s of input.submitters) {
    if (submitterIds.has(s.id)) return 'Duplicate submitter id';
    submitterIds.add(s.id);
  }
  const docMap = new Map(docs.map((d) => [d.id, d]));
  const fieldIds = new Set<string>();
  for (const field of input.fields) {
    if (fieldIds.has(field.id)) return 'Duplicate field id';
    fieldIds.add(field.id);
    if (!submitterIds.has(field.submitterId)) return 'Field is assigned to an unknown signer';
    for (const area of field.areas) {
      const doc = docMap.get(area.documentId);
      if (!doc) return 'Field area references an unknown document';
      if (area.page < 0 || area.page >= doc.page_count) return 'Field area page is out of range';
    }
  }
  return null;
}

templateRoutes.get('/', async (c) => {
  const templatesResult = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.submitters_json, t.fields_json, t.created_at, t.updated_at,
            (SELECT COUNT(*) FROM documents d WHERE d.template_id = t.id) AS document_count,
            (SELECT COUNT(*) FROM submissions s WHERE s.template_id = t.id) AS submission_count
       FROM templates t ORDER BY t.created_at DESC`,
  ).all<TemplateRow & { document_count: number; submission_count: number }>();
  const rows = templatesResult.results ?? [];
  const summaries: TemplateSummary[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    submitterCount: safeJsonParse<TemplateSubmitter[]>(row.submitters_json, []).length,
    fieldCount: safeJsonParse<TemplateField[]>(row.fields_json, []).length,
    documentCount: row.document_count,
    submissionCount: row.submission_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
  return c.json({ templates: summaries });
});

templateRoutes.post('/', async (c) => {
  const parsed = templateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));
  const problem = validateTemplateInput(parsed.data, []);
  if (problem) return fail(c, 400, 'invalid_template', problem);

  const id = newId();
  const now = nowIso();
  await c.env.DB.prepare(
    'INSERT INTO templates (id, name, submitters_json, fields_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, parsed.data.name, JSON.stringify(parsed.data.submitters), JSON.stringify(parsed.data.fields), now, now)
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first<TemplateRow>();
  if (!row) return fail(c, 500, 'internal_error', 'Template was not persisted');
  return c.json({ template: toTemplateDetail(row, []) }, 201);
});

templateRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const [row, docsResult] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first<TemplateRow>(),
    c.env.DB.prepare('SELECT * FROM documents WHERE template_id = ? ORDER BY created_at ASC')
      .bind(id)
      .all<DocumentRow>(),
  ]);
  if (!row) return fail(c, 404, 'not_found', 'Template not found');
  return c.json({ template: toTemplateDetail(row, docsResult.results ?? []) });
});

templateRoutes.put('/:id', async (c) => {
  const id = c.req.param('id');
  const parsed = templateInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));

  const [row, docsResult] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first<TemplateRow>(),
    c.env.DB.prepare('SELECT * FROM documents WHERE template_id = ? ORDER BY created_at ASC')
      .bind(id)
      .all<DocumentRow>(),
  ]);
  if (!row) return fail(c, 404, 'not_found', 'Template not found');
  const docs = docsResult.results ?? [];
  const problem = validateTemplateInput(parsed.data, docs);
  if (problem) return fail(c, 400, 'invalid_template', problem);

  await c.env.DB.prepare('UPDATE templates SET name = ?, submitters_json = ?, fields_json = ?, updated_at = ? WHERE id = ?')
    .bind(parsed.data.name, JSON.stringify(parsed.data.submitters), JSON.stringify(parsed.data.fields), nowIso(), id)
    .run();
  const updated = await c.env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first<TemplateRow>();
  if (!updated) return fail(c, 500, 'internal_error', 'Template update was not persisted');
  return c.json({ template: toTemplateDetail(updated, docs) });
});

templateRoutes.post('/:id/documents', async (c) => {
  const templateId = c.req.param('id');
  const template = await c.env.DB.prepare('SELECT id FROM templates WHERE id = ?').bind(templateId).first();
  if (!template) return fail(c, 404, 'not_found', 'Template not found');

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return fail(c, 400, 'invalid_request', 'Expected multipart form data with a "file" field');
  }
  const file = form.get('file');
  if (!(file instanceof File)) return fail(c, 400, 'validation_error', 'Attach a PDF file in the "file" field');

  const stored = await storePdfDocument(c.env, { templateId, file });
  if (!stored.ok) return fail(c, stored.status, stored.error, stored.message);
  return c.json({ document: toDocumentMeta(stored.document) }, 201);
});

templateRoutes.get('/:id/documents/:docId/file', async (c) => {
  const { id, docId } = c.req.param();
  const doc = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ? AND template_id = ?')
    .bind(docId, id)
    .first<DocumentRow>();
  if (!doc) return fail(c, 404, 'not_found', 'Document not found');
  const object = await c.env.DOCS.get(doc.r2_key);
  if (!object) return fail(c, 404, 'not_found', 'Document file is missing from storage');
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="document.pdf"`,
      'Cache-Control': 'private, max-age=300',
    },
  });
});
