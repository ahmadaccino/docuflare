import { Hono, type Context } from 'hono';
import type { FieldValue, FieldValues, TemplateDetail, TemplateField, TemplateSubmitter } from '@shared/types';
import {
  createSession,
  destroySession,
  getSessionUser,
  hashPassword,
  verifyPassword,
} from '../auth';
import {
  builderSaveSchema,
  builderTemplatePayload,
  fromBuilderTemplate,
  toUpstreamFields,
} from '../compat';
import { storePdfDocument } from '../documents';
import { clientMeta, type AppBindings } from '../http';
import { base64Encode, newId, nowIso, safeJsonParse } from '../lib';
import { signerFieldsFor, submitSignerValues } from '../signing';
import { createSubmission } from '../submission-create';
import {
  documentsMeta,
  insertAudit,
  loadSubmissionBundle,
  snapshotDocuments,
  submissionFields,
  toSubmissionDetail,
  type SubmissionRow,
  type SubmitterRow,
} from '../store';
import { toTemplateDetail, type DocumentRow, type TemplateRow } from './templates';
import { ASSETS } from '../generated-assets';
import { formPage, notFoundPage, plainPage, standardPage, type FlashMessage } from '../views/layout';
import {
  builderShellBody,
  completedBody,
  loginBody,
  sendSubmissionBody,
  setupBody,
  signerBody,
  submissionDetailBody,
  submissionsListBody,
  templatesDashboardBody,
  type SubmissionCardSubmitter,
  type SubmissionCardView,
} from '../views/pages';

export const pageRoutes = new Hono<AppBindings>();

const AUTH_PAGE_TITLE = 'DocuSeal | Open Source Document Signing';

async function countUsers(env: AppBindings['Bindings']): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>();
  return row?.count ?? 0;
}

async function loadTemplateRows(
  env: AppBindings['Bindings'],
  id: string,
): Promise<{ row: TemplateRow; docs: DocumentRow[]; detail: TemplateDetail } | null> {
  const [row, docsResult] = await Promise.all([
    env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first<TemplateRow>(),
    env.DB.prepare('SELECT * FROM documents WHERE template_id = ? ORDER BY created_at ASC').bind(id).all<DocumentRow>(),
  ]);
  if (!row) return null;
  const docs = docsResult.results ?? [];
  return { row, docs, detail: toTemplateDetail(row, docs) };
}

function queryFlash(c: { req: { query: (name: string) => string | undefined } }): FlashMessage | null {
  const notice = c.req.query('notice');
  const error = c.req.query('error');
  if (notice) return { type: 'notice', message: notice };
  if (error) return { type: 'alert', message: error };
  return null;
}

async function readUrlEncoded(c: { req: { text: () => Promise<string> } }): Promise<URLSearchParams> {
  return new URLSearchParams(await c.req.text());
}

/* ------------------------------------------------------------------ */
/* Auth & dashboard                                                    */
/* ------------------------------------------------------------------ */

async function renderTemplatesDashboard(
  c: Context<AppBindings>,
  user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  flash?: FlashMessage | null,
): Promise<Response> {
  const result = await c.env.DB.prepare('SELECT * FROM templates ORDER BY created_at DESC').all<TemplateRow>();
  const templates = (result.results ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    authorName: user.name,
  }));
  return c.html(
    standardPage({
      title: 'DocuSeal',
      user,
      path: '/templates',
      body: templatesDashboardBody({ templates }),
      flash: flash ?? null,
    }),
  );
}

pageRoutes.get('/', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return renderTemplatesDashboard(c, user, queryFlash(c));
});

pageRoutes.get('/templates', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return renderTemplatesDashboard(c, user, queryFlash(c));
});

pageRoutes.get('/templates/new', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return c.redirect('/', 302);
});

pageRoutes.get('/login', async (c) => {
  const user = await getSessionUser(c);
  if (user) return c.redirect('/', 302);
  if ((await countUsers(c.env)) === 0) return c.redirect('/setup', 302);
  return c.html(
    standardPage({
      title: AUTH_PAGE_TITLE,
      user: null,
      path: '/login',
      body: loginBody(),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.post('/login', async (c) => {
  const form = await readUrlEncoded(c);
  const email = (form.get('email') ?? '').trim().toLowerCase();
  const password = form.get('password') ?? '';
  const user = await c.env.DB.prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string; name: string; password_hash: string }>();
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return c.html(
      standardPage({
        title: AUTH_PAGE_TITLE,
        user: null,
        path: '/login',
        body: loginBody(),
        flash: { type: 'alert', message: 'Invalid Email or password.' },
      }),
      422,
    );
  }
  await createSession(c, user.id);
  return c.redirect('/', 303);
});

pageRoutes.get('/setup', async (c) => {
  const user = await getSessionUser(c);
  if (user) return c.redirect('/', 302);
  if ((await countUsers(c.env)) > 0) return c.redirect('/login', 302);
  return c.html(standardPage({ title: AUTH_PAGE_TITLE, user: null, path: '/setup', body: setupBody() }));
});

pageRoutes.post('/setup', async (c) => {
  const form = await readUrlEncoded(c);
  const firstName = (form.get('first_name') ?? '').trim();
  const lastName = (form.get('last_name') ?? '').trim();
  const email = (form.get('email') ?? '').trim().toLowerCase();
  const password = form.get('password') ?? '';

  const failSetup = (message: string): Response =>
    c.html(
      standardPage({
        title: AUTH_PAGE_TITLE,
        user: null,
        path: '/setup',
        body: setupBody(),
        flash: { type: 'alert', message },
      }),
      422,
    );

  if (!firstName || !lastName) return failSetup('First name and last name are required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return failSetup('Email is not valid.');
  if (password.length < 8) return failSetup('Password must be at least 8 characters.');

  const id = newId();
  const passwordHash = await hashPassword(password);
  const result = await c.env.DB.prepare(
    `INSERT INTO users (id, email, name, password_hash, created_at)
     SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
  )
    .bind(id, email, `${firstName} ${lastName}`.trim(), passwordHash, nowIso())
    .run();
  if ((result.meta.changes ?? 0) !== 1) return c.redirect('/login', 303);
  await createSession(c, id);
  return c.redirect('/', 303);
});

pageRoutes.post('/logout', async (c) => {
  await destroySession(c);
  return c.redirect('/login', 303);
});

/* ------------------------------------------------------------------ */
/* Template upload, builder and builder-compatible endpoints           */
/* ------------------------------------------------------------------ */

pageRoutes.post('/templates_upload', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.redirect(`/?error=${encodeURIComponent('Select a PDF file to upload')}`, 303);
  }
  const files = form
    .getAll('files[]')
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (files.length === 0) {
    return c.redirect(`/?error=${encodeURIComponent('Select a PDF file to upload')}`, 303);
  }

  const first = files[0]!;
  const baseName =
    (first.name || 'New Document')
      .replace(/\.[^.]+$/, '')
      .replace(/[\\/]/g, '_')
      .trim()
      .slice(0, 100) || 'New Document';
  const templateId = newId();
  const now = nowIso();
  const submitters: TemplateSubmitter[] = [{ id: newId(), role: 'First Party' }];
  await c.env.DB.prepare(
    'INSERT INTO templates (id, name, submitters_json, fields_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(templateId, baseName, JSON.stringify(submitters), '[]', now, now)
    .run();

  for (const file of files) {
    const stored = await storePdfDocument(c.env, { templateId, file });
    if (!stored.ok) {
      const docs = await c.env.DB.prepare('SELECT r2_key FROM documents WHERE template_id = ?')
        .bind(templateId)
        .all<{ r2_key: string }>();
      for (const doc of docs.results ?? []) {
        await c.env.DOCS.delete(doc.r2_key).catch(() => undefined);
      }
      await c.env.DB.prepare('DELETE FROM documents WHERE template_id = ?').bind(templateId).run().catch(() => undefined);
      await c.env.DB.prepare('DELETE FROM templates WHERE id = ?').bind(templateId).run().catch(() => undefined);
      return c.redirect(`/?error=${encodeURIComponent(stored.message)}`, 303);
    }
  }
  return c.redirect(`/templates/${templateId}/edit`, 303);
});

pageRoutes.get('/templates/:id/edit', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);
  const payload = builderTemplatePayload(loaded.row, loaded.docs, loaded.detail.submitters, loaded.detail.fields);
  return c.html(
    plainPage({
      title: `${loaded.row.name} - DocuSeal`,
      body: builderShellBody(payload),
      extraScripts: [ASSETS.builder.file],
    }),
  );
});

pageRoutes.get('/templates/:id', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id FROM templates WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.html(notFoundPage(), 404);
  return c.redirect(`/templates/${c.req.param('id')}/edit`, 302);
});

// Upstream builder autosave target: PUT /templates/:id with { template: { name, fields, submitters, ... } }
pageRoutes.on('PUT', '/templates/:id', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required' }, 401);
  const parsed = builderSaveSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'validation_error', message: parsed.error.issues[0]?.message ?? 'Invalid template payload' }, 400);
  }
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.json({ error: 'not_found', message: 'Template not found' }, 404);

  const converted = fromBuilderTemplate(parsed.data.template);
  const docMap = new Map(loaded.docs.map((doc) => [doc.id, doc]));
  converted.fields = converted.fields
    .map((field) => ({
      ...field,
      areas: field.areas.filter((area) => {
        const doc = docMap.get(area.documentId);
        return doc && area.page >= 0 && area.page < doc.page_count;
      }),
    }))
    .filter((field) => field.areas.length > 0);

  await c.env.DB.prepare('UPDATE templates SET name = ?, submitters_json = ?, fields_json = ?, updated_at = ? WHERE id = ?')
    .bind(converted.name, JSON.stringify(converted.submitters), JSON.stringify(converted.fields), nowIso(), loaded.row.id)
    .run();
  return c.json({ ok: true });
});

// Upstream builder upload target: POST /templates/:id/documents (multipart files[]).
pageRoutes.post('/templates/:id/documents', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required' }, 401);
  const templateId = c.req.param('id');
  const template = await c.env.DB.prepare('SELECT id FROM templates WHERE id = ?').bind(templateId).first();
  if (!template) return c.json({ error: 'not_found', message: 'Template not found' }, 404);

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'invalid_request', message: 'Expected multipart form data' }, 400);
  }
  const files = [...form.getAll('files[]'), ...form.getAll('files')].filter(
    (entry): entry is File => entry instanceof File && entry.size > 0,
  );
  if (files.length === 0) return c.json({ error: 'file_is_missing', message: 'No files uploaded' }, 422);

  const documents: Array<Record<string, unknown>> = [];
  for (const file of files) {
    const stored = await storePdfDocument(c.env, { templateId, file });
    if (!stored.ok) return c.json({ error: stored.error, message: stored.message }, stored.status === 413 ? 413 : 422);
    const doc = stored.document;
    documents.push({
      id: doc.id,
      uuid: doc.id,
      signed_key: doc.id,
      metadata: { pdf: { number_of_pages: doc.page_count } },
      pdf_url: `/api/templates/${templateId}/documents/${doc.id}/file`,
      preview_images: [],
    });
  }
  return c.json({
    schema: documents.map((doc) => ({ attachment_uuid: doc.uuid, name: files[0]!.name || 'document.pdf' })),
    documents,
  });
});

/* ------------------------------------------------------------------ */
/* Sending a template / submissions list & detail                      */
/* ------------------------------------------------------------------ */

pageRoutes.get('/templates/:id/submissions/new', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);
  return c.html(
    standardPage({
      title: AUTH_PAGE_TITLE,
      user,
      path: '/submissions',
      body: sendSubmissionBody({ template: loaded.detail }),
    }),
  );
});

pageRoutes.post('/templates/:id/submissions', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);

  const form = await readUrlEncoded(c);
  const submitters = loaded.detail.submitters.map((role, index) => ({
    submitterId: role.id,
    name: (form.get(`signers[${index}][name]`) ?? '').trim(),
    email: (form.get(`signers[${index}][email]`) ?? '').trim(),
  }));
  if (submitters.some((submitter) => submitter.name.length === 0)) {
    return c.html(
      standardPage({
        title: AUTH_PAGE_TITLE,
        user,
        path: '/submissions',
        body: sendSubmissionBody({ template: loaded.detail }),
        flash: { type: 'alert', message: 'Enter a name for every signer.' },
      }),
      422,
    );
  }

  const created = await createSubmission(c.env, {
    templateId: loaded.row.id,
    submitters,
    origin: new URL(c.req.url).origin,
    ...clientMeta(c),
  });
  if (!created.ok) {
    return c.html(
      standardPage({
        title: AUTH_PAGE_TITLE,
        user,
        path: '/submissions',
        body: sendSubmissionBody({ template: loaded.detail }),
        flash: { type: 'alert', message: created.message },
      }),
      422,
    );
  }
  return c.redirect(`/submissions/${created.submissionId}`, 303);
});

pageRoutes.get('/submissions/new', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const templateId = c.req.query('templateId');
  if (templateId) return c.redirect(`/templates/${encodeURIComponent(templateId)}/submissions/new`, 302);
  return c.redirect('/submissions', 302);
});

pageRoutes.get('/submissions', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const statusFilter = c.req.query('status') === 'pending' || c.req.query('status') === 'completed' ? c.req.query('status')! : '';

  const rowsResult = statusFilter
    ? await c.env.DB.prepare('SELECT * FROM submissions WHERE status = ? ORDER BY created_at DESC').bind(statusFilter).all<SubmissionRow>()
    : await c.env.DB.prepare('SELECT * FROM submissions ORDER BY created_at DESC').all<SubmissionRow>();
  const rows = rowsResult.results ?? [];

  const submittersBySubmission = new Map<string, SubmissionCardSubmitter[]>();
  if (rows.length > 0) {
    const placeholders = rows.map(() => '?').join(',');
    const submitterResult = await c.env.DB.prepare(
      `SELECT * FROM submitters WHERE submission_id IN (${placeholders}) ORDER BY created_at ASC, rowid ASC`,
    )
      .bind(...rows.map((row) => row.id))
      .all<SubmitterRow>();
    for (const submitter of submitterResult.results ?? []) {
      const list = submittersBySubmission.get(submitter.submission_id) ?? [];
      list.push({
        id: submitter.id,
        roleName: submitter.role_name,
        name: submitter.name,
        email: submitter.email,
        status: submitter.status,
        token: submitter.token,
        openedAt: submitter.opened_at,
        completedAt: submitter.completed_at,
      });
      submittersBySubmission.set(submitter.submission_id, list);
    }
  }

  const cards: SubmissionCardView[] = rows.map((row) => ({
    id: row.id,
    templateId: row.template_id,
    templateName: row.template_name,
    name: row.name,
    status: row.status,
    createdAt: row.created_at,
    submitters: submittersBySubmission.get(row.id) ?? [],
    ownerName: user.name,
  }));

  return c.html(
    standardPage({
      title: 'DocuSeal',
      user,
      path: '/submissions',
      body: submissionsListBody({
        submissions: cards,
        statusFilter,
        origin: new URL(c.req.url).origin,
      }),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.get('/submissions/:id', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const bundle = await loadSubmissionBundle(c.env, c.req.param('id'));
  if (!bundle) return c.html(notFoundPage(), 404);
  const detail = toSubmissionDetail(bundle.submission, bundle.submitters, bundle.events);
  return c.html(
    standardPage({
      title: 'DocuSeal',
      user,
      path: '/submissions',
      body: submissionDetailBody({ detail, origin: new URL(c.req.url).origin }),
    }),
  );
});

/* ------------------------------------------------------------------ */
/* Signer flow (upstream submit_form + `submission-form` Vue app)      */
/* ------------------------------------------------------------------ */

async function loadSignerByToken(
  env: AppBindings['Bindings'],
  token: string,
): Promise<{ submitter: SubmitterRow; submission: SubmissionRow } | null> {
  const submitter = await env.DB.prepare('SELECT * FROM submitters WHERE token = ?')
    .bind(token)
    .first<SubmitterRow>();
  if (!submitter) return null;
  const submission = await env.DB.prepare('SELECT * FROM submissions WHERE id = ?')
    .bind(submitter.submission_id)
    .first<SubmissionRow>();
  if (!submission) return null;
  return { submitter, submission };
}

async function markSignerOpened(
  c: Context<AppBindings>,
  submission: SubmissionRow,
  submitter: SubmitterRow,
): Promise<SubmitterRow> {
  if (submitter.status !== 'pending') return submitter;
  const { ip, userAgent } = clientMeta(c);
  const now = nowIso();
  await c.env.DB.prepare("UPDATE submitters SET status = 'opened', opened_at = ?, ip = ?, user_agent = ? WHERE id = ? AND status = 'pending'")
    .bind(now, ip, userAgent, submitter.id)
    .run();
  await insertAudit(c.env, {
    submissionId: submission.id,
    submitterId: submitter.id,
    type: 'submitter.opened',
    detail: `${submitter.role_name}: ${submitter.name} opened the signing page`,
    ip,
    userAgent,
  });
  return { ...submitter, status: 'opened', opened_at: now };
}

function completedPageResponse(
  c: Context<AppBindings>,
  token: string,
  submission: SubmissionRow,
  submitter: SubmitterRow,
): Response {
  return c.html(
    formPage({
      title: submission.name,
      body: completedBody({
        token,
        submissionName: submission.name,
        submitterName: submitter.name,
        roleName: submitter.role_name,
        completedAt: submitter.completed_at,
        canDownloadFinal: submission.status === 'completed' && Boolean(submission.signed_pdf_key),
      }),
    }),
  );
}

pageRoutes.get('/sign/:token', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.html(notFoundPage(), 404);
  const { submission } = loaded;
  let { submitter } = loaded;

  if (submitter.status === 'completed') {
    return completedPageResponse(c, token, submission, submitter);
  }

  submitter = await markSignerOpened(c, submission, submitter);

  const ownFields = signerFieldsFor(submission, submitter);
  const docs = snapshotDocuments(submission);
  const storedValues = safeJsonParse<FieldValues>(submitter.values_json, {});
  const vueValues: Record<string, string | boolean> = {};
  const attachments: Array<{ uuid: string; url: string; filename: string; content_type: string; created_at: string }> = [];
  for (const field of ownFields) {
    const value = storedValues[field.id];
    if (!value) continue;
    if ((field.type === 'signature' || field.type === 'initials') && value.imageDataUrl) {
      const synthetic = `val-${field.id}`;
      vueValues[field.id] = synthetic;
      attachments.push({
        uuid: synthetic,
        url: `/s/${token}/attachments/${synthetic}`,
        filename: 'signature.png',
        content_type: 'image/png',
        created_at: '',
      });
    } else if (field.type === 'checkbox') {
      vueValues[field.id] = value.checked === true;
    } else if (value.text !== undefined) {
      vueValues[field.id] = value.text;
    }
  }

  const body = signerBody({
    token,
    submissionName: submission.name,
    submitterUuid: submitter.template_submitter_id ?? submitter.id,
    submitterName: submitter.name,
    submitterEmail: submitter.email,
    fields: toUpstreamFields(ownFields),
    values: vueValues,
    attachments,
    schema: docs.map((doc) => ({ attachment_uuid: doc.id, name: doc.name })),
    documents: documentsMeta(submission),
  });
  return c.html(formPage({ title: submission.name, body }));
});

pageRoutes.get('/sign/:token/completed', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.html(notFoundPage(), 404);
  if (loaded.submitter.status !== 'completed') return c.redirect(`/sign/${token}`, 302);
  return completedPageResponse(c, token, loaded.submission, loaded.submitter);
});

pageRoutes.get('/s/:token', async (c) => {
  return c.redirect(`/sign/${c.req.param('token')}`, 302);
});

async function readAttachmentDataUrl(
  env: AppBindings['Bindings'],
  submissionId: string,
  submitterId: string,
  attachmentId: string,
): Promise<string | null> {
  const row = await env.DB.prepare(
    'SELECT r2_key, content_type FROM signer_attachments WHERE id = ? AND submission_id = ? AND submitter_id = ?',
  )
    .bind(attachmentId, submissionId, submitterId)
    .first<{ r2_key: string; content_type: string }>();
  if (!row) return null;
  const object = await env.DOCS.get(row.r2_key);
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  return `data:${row.content_type};base64,${base64Encode(bytes)}`;
}

function normalizeDateValue(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (us) return `${us[3]}-${us[2]!.padStart(2, '0')}-${us[1]!.padStart(2, '0')}`;
  return trimmed;
}

pageRoutes.post('/s/:token', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.json({ error: 'This signing link is invalid' }, 404);
  const { submission, submitter } = loaded;
  if (submitter.status === 'completed') return c.json({ error: 'You have already submitted this document.' }, 409);

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'Invalid submission' }, 422);
  }

  const rawValues = new Map<string, string>();
  for (const [key, value] of form.entries()) {
    const match = /^values\[(.+)\]$/.exec(key);
    if (match?.[1] && typeof value === 'string') rawValues.set(match[1], value);
  }
  const completed = form.get('completed') === 'true';
  const existingValues = safeJsonParse<FieldValues>(submitter.values_json, {});
  const ownFields = signerFieldsFor(submission, submitter);
  const partial: FieldValues = {};

  for (const field of ownFields) {
    const raw = rawValues.get(field.id);
    if (raw === undefined) continue;
    if (field.type === 'signature' || field.type === 'initials') {
      const existing = existingValues[field.id];
      if (raw.startsWith('val-')) {
        if (existing?.imageDataUrl) partial[field.id] = { imageDataUrl: existing.imageDataUrl };
        continue;
      }
      if (raw.startsWith('data:image/')) {
        partial[field.id] = { imageDataUrl: raw };
        continue;
      }
      const dataUrl = await readAttachmentDataUrl(c.env, submission.id, submitter.id, raw);
      if (dataUrl) partial[field.id] = { imageDataUrl: dataUrl };
      continue;
    }
    if (field.type === 'checkbox') {
      partial[field.id] = { checked: raw === 'true' || raw === '1' || raw === 'on' };
      continue;
    }
    if (field.type === 'date') {
      const text = normalizeDateValue(raw);
      if (text) partial[field.id] = { text };
      continue;
    }
    partial[field.id] = { text: raw.slice(0, 500) };
  }

  const merged: FieldValues = { ...existingValues, ...partial };

  if (!completed) {
    await c.env.DB.prepare('UPDATE submitters SET values_json = ? WHERE id = ?')
      .bind(JSON.stringify(merged), submitter.id)
      .run();
    return c.json({ ok: true });
  }

  const result = await submitSignerValues(c.env, {
    submission,
    submitter,
    values: merged,
    ...clientMeta(c),
  });
  if (!result.ok) {
    const status = result.status === 409 ? 409 : 422;
    return c.json(
      {
        error: result.message,
        ...(result.fieldUuid ? { field_uuid: result.fieldUuid } : {}),
      },
      status,
    );
  }
  return c.json({ ok: true, submissionCompleted: result.submissionCompleted, downloadUrl: result.downloadUrl });
});

pageRoutes.post('/s/:token/upload', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.json({ error: 'This signing link is invalid' }, 404);
  const { submission, submitter } = loaded;

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'Invalid upload' }, 422);
  }
  const file = form.get('file');
  if (!(file instanceof File)) return c.json({ error: 'File is missing' }, 422);
  const contentType = file.type === 'image/jpeg' || file.type === 'image/webp' ? file.type : 'image/png';
  if (file.size === 0 || file.size > 2 * 1024 * 1024) {
    return c.json({ error: 'Signature image is too large' }, 422);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = newId();
  const r2Key = `signer-attachments/${id}`;
  const now = nowIso();
  await c.env.DOCS.put(r2Key, bytes, { httpMetadata: { contentType } });
  await c.env.DB.prepare(
    'INSERT INTO signer_attachments (id, submission_id, submitter_id, r2_key, filename, content_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, submission.id, submitter.id, r2Key, (file.name || 'signature.png').slice(0, 120), contentType, now)
    .run();
  return c.json({
    uuid: id,
    url: `/s/${token}/attachments/${id}`,
    filename: (file.name || 'signature.png').slice(0, 120),
    content_type: contentType,
    created_at: now,
    signed_uuid: id,
  });
});

pageRoutes.get('/s/:token/attachments/:id', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.text('Not found', 404);
  const { submission, submitter } = loaded;
  const id = c.req.param('id');
  // Stored values of already-saved signatures are served directly from the submitter values.
  if (id.startsWith('val-')) {
    const fieldId = id.slice(4);
    const values = safeJsonParse<FieldValues>(submitter.values_json, {});
    const dataUrl = values[fieldId]?.imageDataUrl;
    const match = dataUrl ? /^data:([^;]+);base64,(.+)$/.exec(dataUrl) : null;
    if (!match) return c.text('Not found', 404);
    const bytes = Uint8Array.from(atob(match[2]!), (ch) => ch.charCodeAt(0));
    return new Response(bytes, { headers: { 'Content-Type': match[1]!, 'Cache-Control': 'private, no-store' } });
  }
  const row = await c.env.DB.prepare(
    'SELECT r2_key, content_type FROM signer_attachments WHERE id = ? AND submission_id = ? AND submitter_id = ?',
  )
    .bind(id, submission.id, submitter.id)
    .first<{ r2_key: string; content_type: string }>();
  if (!row) return c.text('Not found', 404);
  const object = await c.env.DOCS.get(row.r2_key);
  if (!object) return c.text('Not found', 404);
  return new Response(object.body, {
    headers: { 'Content-Type': row.content_type, 'Cache-Control': 'private, no-store' },
  });
});

pageRoutes.post('/s/:token/view', (c) => c.json({ ok: true }));
