import { Hono, type Context } from 'hono';
import type {
  FieldValue,
  FieldValues,
  TemplateDetail,
  TemplateField,
  TemplatePreferences,
  TemplateSubmitter,
} from '@shared/types';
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
import { clientMeta, waitUntilOf, type AppBindings } from '../http';
import { base64Encode, newId, nowIso, randomToken, safeJsonParse, safeRedirectPath } from '../lib';
import { signerFieldsFor, isSubmitterAllowedToSign, submitSignerValues } from '../signing';
import { createSubmission } from '../submission-create';
import { declineSubmitter } from '../decline';
import {
  EMAIL_PROVIDERS,
  decryptSecret,
  isEmailConfigured,
  loadEmailSettingsRow,
  maskSecret,
  saveEmailSettings,
  sendTestEmail,
  sendSigningEmail,
  type EmailProvider,
} from '../email';
import { deleteSubmissionCascade, deleteTemplateCascade } from '../maintenance';
import { createApiToken, getApiTokenRow, maskApiToken } from '../api-tokens';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  clientIpFromHeaders,
  recordLoginFailure,
} from '../rate-limit';
import {
  DEFAULT_WEBHOOK_EVENTS,
  WEBHOOK_EVENTS,
  dispatchWebhooks,
  generateHmacSecret,
  serializeSubmitterForWebhook,
  webhookEvents,
  type WebhookUrlRow,
} from '../webhooks';
import { emailPacketSigner, packetBadges, packetSignerForSubmitter } from '../packets';
import { submissionUrl } from '../urls';
import {
  documentsMeta,
  insertAudit,
  loadSubmissionAttachments,
  loadSubmissionBundle,
  snapshotDocuments,
  submissionFields,
  toSubmissionDetail,
  type SignerAttachmentRow,
  type SubmissionRow,
  type SubmitterRow,
} from '../store';
import { toTemplateDetail, templatePreferences, type DocumentRow, type TemplateRow } from './templates';
import { ASSETS } from '../generated-assets';
import { formPage, notFoundPage, plainPage, standardPage, type FlashMessage } from '../views/layout';
import {
  awaitingBody,
  builderShellBody,
  completedBody,
  declinedBody,
  loginBody,
  sendSubmissionBody,
  setupBody,
  settingsApiBody,
  settingsEmailBody,
  type EmailSettingsView,
  settingsProfileBody,
  settingsUsersBody,
  settingsWebhooksBody,
  signerBody,
  submissionDetailBody,
  submissionsListBody,
  templatePreferencesBody,
  templatePreviewBody,
  templatesDashboardBody,
  type SubmissionCardSubmitter,
  type SignerShellInput,
  type SubmissionCardView,
  type WebhookView,
} from '../views/pages';

export const pageRoutes = new Hono<AppBindings>();

const AUTH_PAGE_TITLE = 'DocuFlare | Open Source Document Signing';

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

function redirectNotice(path: string, notice: string): Response {
  const sep = path.includes('?') ? '&' : '?';
  return new Response(null, { status: 303, headers: { Location: `${path}${sep}notice=${encodeURIComponent(notice)}` } });
}

function redirectError(path: string, error: string): Response {
  const sep = path.includes('?') ? '&' : '?';
  return new Response(null, { status: 303, headers: { Location: `${path}${sep}error=${encodeURIComponent(error)}` } });
}

/* ------------------------------------------------------------------ */
/* Auth & dashboard                                                    */
/* ------------------------------------------------------------------ */

async function renderTemplatesDashboard(
  c: Context<AppBindings>,
  user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
  flash?: FlashMessage | null,
  archived = false,
): Promise<Response> {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  const comparator = archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL';
  const result = q
    ? await c.env.DB.prepare(`SELECT * FROM templates WHERE ${comparator} AND name LIKE ? ORDER BY created_at DESC`)
        .bind(`%${q}%`)
        .all<TemplateRow>()
    : await c.env.DB.prepare(`SELECT * FROM templates WHERE ${comparator} ORDER BY created_at DESC`).all<TemplateRow>();
  const templates = (result.results ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    authorName: user.name,
    archivedAt: row.archived_at ?? null,
  }));
  let hasArchived = false;
  if (!archived) {
    const archivedRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM templates WHERE archived_at IS NOT NULL').first<{
      count: number;
    }>();
    hasArchived = (archivedRow?.count ?? 0) > 0;
  }
  return c.html(
    standardPage({
      title: 'DocuFlare',
      user,
      path: archived ? '/templates/archived' : '/templates',
      body: templatesDashboardBody({ templates, q, archived, hasArchived }),
      flash: flash ?? queryFlash(c),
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

pageRoutes.get('/templates/archived', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return renderTemplatesDashboard(c, user, queryFlash(c), true);
});

pageRoutes.get('/templates/new', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return c.redirect('/', 302);
});

pageRoutes.get('/login', async (c) => {
  const redirect = safeRedirectPath(c.req.query('redirect'));
  const user = await getSessionUser(c);
  if (user) return c.redirect(redirect ?? '/', 302);
  if ((await countUsers(c.env)) === 0) return c.redirect('/setup', 302);
  return c.html(
    standardPage({
      title: AUTH_PAGE_TITLE,
      user: null,
      path: '/login',
      body: loginBody('', redirect),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.post('/login', async (c) => {
  const form = await readUrlEncoded(c);
  const email = (form.get('email') ?? '').trim().toLowerCase();
  const password = form.get('password') ?? '';
  const redirect = safeRedirectPath(form.get('redirect'));
  const ip = clientIpFromHeaders(c.req.raw.headers);

  const renderLogin = (message: string, status: 200 | 429) =>
    c.html(
      standardPage({
        title: AUTH_PAGE_TITLE,
        user: null,
        path: '/login',
        body: loginBody(email, redirect),
        flash: { type: 'alert', message },
      }),
      status,
    );

  const limit = await checkLoginRateLimit(c.env.DB, { ip, email });
  if (limit.limited) {
    c.header('Retry-After', String(limit.retryAfterSeconds));
    return renderLogin(`${'Too many attempts. Try again later.'} (${limit.retryAfterSeconds}s)`, 429);
  }

  const user = await c.env.DB.prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string; name: string; password_hash: string }>();
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    await recordLoginFailure(c.env.DB, { ip, email });
    return renderLogin('Invalid Email or password.', 200);
  }
  await clearLoginFailures(c.env.DB, { ip, email });
  await createSession(c, user.id);
  return c.redirect(redirect ?? '/', 303);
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
/* Template upload, builder, management                                */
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
    'INSERT INTO templates (id, name, submitters_json, fields_json, preferences_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(templateId, baseName, JSON.stringify(submitters), '[]', '{}', now, now)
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
      title: `${loaded.row.name} - DocuFlare`,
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

  const updatedAt = nowIso();
  await c.env.DB.prepare('UPDATE templates SET name = ?, submitters_json = ?, fields_json = ?, updated_at = ? WHERE id = ?')
    .bind(converted.name, JSON.stringify(converted.submitters), JSON.stringify(converted.fields), updatedAt, loaded.row.id)
    .run();
  dispatchWebhooks(
    c.env,
    'template.updated',
    { id: loaded.row.id, name: converted.name, updated_at: updatedAt },
    waitUntilOf(c),
  );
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
  const schema: Array<{ attachment_uuid: string; name: string }> = [];
  for (const file of files) {
    const stored = await storePdfDocument(c.env, { templateId, file });
    if (!stored.ok) return c.json({ error: stored.error, message: stored.message }, stored.status === 413 ? 413 : 422);
    const doc = stored.document;
    schema.push({ attachment_uuid: doc.id, name: file.name || doc.name });
    documents.push({
      id: doc.id,
      uuid: doc.id,
      signed_key: doc.id,
      metadata: { pdf: { number_of_pages: doc.page_count } },
      pdf_url: `/api/templates/${templateId}/documents/${doc.id}/file`,
      preview_images: Array.from({ length: doc.page_count }, (_, index) => ({
        id: `${doc.id}-${index}`,
        url: '',
        metadata: { width: 1400, height: 1812 },
        filename: String(index),
      })),
    });
  }
  return c.json({ schema, fields: undefined, submitters: undefined, documents });
});

pageRoutes.post('/templates/:id/clone', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);
  const newTemplateId = newId();
  const now = nowIso();
  const name = `Copy of ${loaded.row.name}`.slice(0, 120);
  await c.env.DB.prepare(
    'INSERT INTO templates (id, name, submitters_json, fields_json, preferences_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(newTemplateId, name, loaded.row.submitters_json, loaded.row.fields_json, loaded.row.preferences_json ?? '{}', now, now)
    .run();
  for (const doc of loaded.docs) {
    const newDocId = newId();
    const newKey = `documents/${newDocId}.pdf`;
    const object = await c.env.DOCS.get(doc.r2_key);
    if (object) {
      await c.env.DOCS.put(newKey, object.body, { httpMetadata: { contentType: 'application/pdf' } });
    }
    await c.env.DB.prepare(
      'INSERT INTO documents (id, template_id, name, r2_key, size, page_count, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(newDocId, newTemplateId, doc.name, newKey, doc.size, doc.page_count, doc.sha256, nowIso())
      .run();
  }
  dispatchWebhooks(
    c.env,
    'template.created',
    { id: newTemplateId, name, cloned_from: loaded.row.id },
    waitUntilOf(c),
  );
  return redirectNotice(`/templates/${newTemplateId}/edit`, 'Template has been cloned.');
});

pageRoutes.post('/templates/:id/archive', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id, name FROM templates WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.html(notFoundPage(), 404);
  await c.env.DB.prepare('UPDATE templates SET archived_at = ?, updated_at = ? WHERE id = ?')
    .bind(nowIso(), nowIso(), c.req.param('id'))
    .run();
  dispatchWebhooks(c.env, 'template.archived', { id: c.req.param('id') }, waitUntilOf(c));
  return redirectNotice('/', 'Template has been archived.');
});

pageRoutes.post('/templates/:id/restore', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id FROM templates WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.html(notFoundPage(), 404);
  await c.env.DB.prepare('UPDATE templates SET archived_at = NULL, updated_at = ? WHERE id = ?')
    .bind(nowIso(), c.req.param('id'))
    .run();
  return redirectNotice('/templates/archived', 'Template has been unarchived.');
});

pageRoutes.post('/templates/:id/delete', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id, archived_at FROM templates WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{ id: string; archived_at: string | null }>();
  if (!row) return c.html(notFoundPage(), 404);
  if (!row.archived_at) {
    return new Response(null, { status: 303, headers: { Location: `/?error=${encodeURIComponent('Archive the template before deleting it.')}` } });
  }
  await deleteTemplateCascade(c.env, row.id);
  return redirectNotice('/templates/archived', 'Template has been removed.');
});

pageRoutes.get('/templates/:id/preferences', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);
  return c.html(
    standardPage({
      title: `${loaded.row.name} - ${'Preferences'} - DocuFlare`,
      user,
      path: '/templates',
      body: templatePreferencesBody({
        template: loaded.detail,
        prefs: loaded.detail.preferences ?? {},
        origin: new URL(c.req.url).origin,
      }),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.post('/templates/:id/preferences', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);
  const form = await readUrlEncoded(c);
  const signingOrder = form.get('signing_order') === 'preserved' ? 'preserved' : 'any';
  const expireDaysRaw = (form.get('expire_days') ?? '').trim();
  const expireDays = /^\d+$/.test(expireDaysRaw) ? Math.min(365, Number(expireDaysRaw)) : null;
  const preferences: TemplatePreferences = {
    signingOrder,
    subject: (form.get('subject') ?? '').trim().slice(0, 200) || undefined,
    message: (form.get('message') ?? '').trim().slice(0, 4000) || undefined,
    completedMessage: (form.get('completed_message') ?? '').trim().slice(0, 2000) || undefined,
    expireDays,
  };
  await c.env.DB.prepare('UPDATE templates SET preferences_json = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(preferences), nowIso(), loaded.row.id)
    .run();
  return redirectNotice(`/templates/${loaded.row.id}/preferences`, 'Changes have been saved.');
});

pageRoutes.get('/templates/:id/form', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);
  const submitters = loaded.detail.submitters.map((submitter) => ({ uuid: submitter.id, name: submitter.role }));
  const requested = c.req.query('uuid');
  const selected = submitters.find((submitter) => submitter.uuid === requested) ?? submitters[0];
  if (!selected) return c.html(notFoundPage(), 404);
  const fields = loaded.detail.fields.filter((field) => field.submitterId === selected.uuid);
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.defaultValue === undefined) continue;
    if (field.type === 'checkbox') values[field.id] = field.defaultValue === true;
    else if (field.type === 'multiple' && Array.isArray(field.defaultValue)) values[field.id] = field.defaultValue;
    else if (typeof field.defaultValue === 'string') values[field.id] = field.defaultValue;
  }
  const html = signerBody({
    token: 'preview',
    submissionName: loaded.row.name,
    submitterUuid: selected.uuid,
    submitterName: 'Preview',
    submitterEmail: null,
    fields: toUpstreamFields(fields),
    values,
    attachments: [],
    schema: loaded.docs.map((doc) => ({ attachment_uuid: doc.id, name: doc.name })),
    documents: loaded.docs.map((doc) => ({
      id: doc.id,
      name: doc.name,
      pageCount: doc.page_count,
      size: doc.size,
    })),
    documentUrlBase: `/templates/${loaded.row.id}/preview/documents`,
    completedRedirectUrl: `/templates/${loaded.row.id}/edit`,
    dryRun: true,
  });
  return c.html(
    formPage({
      title: `${loaded.row.name} - DocuFlare`,
      body: templatePreviewBody({
        templateId: loaded.row.id,
        templateName: loaded.row.name,
        submitters,
        selectedUuid: selected.uuid,
        signerHtml: html,
      }),
    }),
  );
});

pageRoutes.get('/templates/:id/preview/documents/:docId', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.text('Not found', 404);
  const doc = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ? AND template_id = ?')
    .bind(c.req.param('docId'), c.req.param('id'))
    .first<DocumentRow>();
  if (!doc) return c.text('Not found', 404);
  const object = await c.env.DOCS.get(doc.r2_key);
  if (!object) return c.text('Not found', 404);
  return new Response(object.body, {
    headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store' },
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
      body: sendSubmissionBody({
        template: loaded.detail,
        preferences: loaded.detail.preferences,
        emailConfigured: await isEmailConfigured(c.env),
      }),
    }),
  );
});

pageRoutes.post('/templates/:id/submissions', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const loaded = await loadTemplateRows(c.env, c.req.param('id'));
  if (!loaded) return c.html(notFoundPage(), 404);

  const form = await readUrlEncoded(c);
  const roles = loaded.detail.submitters;
  const groups = new Map<number, Array<{ submitterId: string; name: string; email: string }>>();
  const ensureGroup = (index: number) => {
    let group = groups.get(index);
    if (!group) {
      group = roles.map((role) => ({ submitterId: role.id, name: '', email: '' }));
      groups.set(index, group);
    }
    return group;
  };
  ensureGroup(0);
  for (const [key, value] of form.entries()) {
    const base = /^signers\[(\d+)\]\[(name|email)\]$/.exec(key);
    if (base) {
      const idx = Number(base[1]);
      const group = ensureGroup(0);
      if (group[idx]) {
        if (base[2] === 'name') group[idx]!.name = value.trim();
        else group[idx]!.email = value.trim();
      }
      continue;
    }
    const extra = /^extra\[(\d+)\]signers\[(\d+)\]\[(name|email)\]$/.exec(key);
    if (extra) {
      const group = ensureGroup(Number(extra[1]));
      const idx = Number(extra[2]);
      if (group[idx]) {
        if (extra[3] === 'name') group[idx]!.name = value.trim();
        else group[idx]!.email = value.trim();
      }
    }
  }
  const orderedGroups = [...groups.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
  const subject = (form.get('subject') ?? '').trim().slice(0, 200);
  const message = (form.get('message') ?? '').trim().slice(0, 4000);
  const signingOrder = form.get('signing_order') === 'preserved' ? 'preserved' : 'any';
  const emailConfigured = await isEmailConfigured(c.env);
  const sendEmail = emailConfigured && form.has('send_email');

  if (orderedGroups.some((group) => group.some((submitter) => submitter.name.length === 0))) {
    return c.html(
      standardPage({
        title: AUTH_PAGE_TITLE,
        user,
        path: '/submissions',
        body: sendSubmissionBody({
          template: loaded.detail,
          preferences: loaded.detail.preferences,
          values: { message, subject, signingOrder },
          emailConfigured,
        }),
        flash: { type: 'alert', message: 'Enter a name for every signer.' },
      }),
      422,
    );
  }

  const createdIds: string[] = [];
  for (const group of orderedGroups) {
    const created = await createSubmission(c.env, {
      templateId: loaded.row.id,
      submitters: group,
      origin: new URL(c.req.url).origin,
      preferences: { signingOrder, subject: subject || undefined, message: message || undefined },
      sendEmail,
      ...clientMeta(c),
      waitUntil: waitUntilOf(c),
    });
    if (!created.ok) {
      return c.html(
        standardPage({
          title: AUTH_PAGE_TITLE,
          user,
          path: '/submissions',
          body: sendSubmissionBody({
            template: loaded.detail,
            preferences: loaded.detail.preferences,
            values: { message, subject, signingOrder },
            emailConfigured,
          }),
          flash: { type: 'alert', message: created.message },
        }),
        422,
      );
    }
    createdIds.push(created.submissionId);
  }
  if (createdIds.length === 1) return c.redirect(`/submissions/${createdIds[0]}`, 303);
  return redirectNotice('/submissions', `${createdIds.length} submissions have been created.`);
});

pageRoutes.get('/submissions/new', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const templateId = c.req.query('templateId');
  if (templateId) return c.redirect(`/templates/${encodeURIComponent(templateId)}/submissions/new`, 302);
  return c.redirect('/submissions', 302);
});

async function renderSubmissionsList(c: Context<AppBindings>, user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>) {
  const statusParam = c.req.query('status');
  const statusFilter =
    statusParam === 'pending' || statusParam === 'completed' || statusParam === 'declined' ? statusParam : '';
  const archived = c.req.query('archived') === '1';
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  const archivedClause = archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL';

  const countRows = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
            SUM(CASE WHEN status = 'declined' THEN 1 ELSE 0 END) AS declined
       FROM submissions WHERE ${archivedClause}`,
  ).first<{ total: number; pending: number | null; completed: number | null; declined: number | null }>();

  const clauses: string[] = [archivedClause];
  const params: unknown[] = [];
  if (statusFilter) {
    clauses.push('status = ?');
    params.push(statusFilter);
  }
  if (q) {
    clauses.push('(name LIKE ? OR template_name LIKE ? OR id IN (SELECT submission_id FROM submitters WHERE name LIKE ? OR email LIKE ?))');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const rowsResult = await c.env.DB.prepare(
    `SELECT * FROM submissions WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`,
  )
    .bind(...params)
    .all<SubmissionRow>();
  const rows = rowsResult.results ?? [];

  const submittersBySubmission = new Map<string, SubmissionCardSubmitter[]>();
  if (rows.length > 0) {
    const submitterResult = await c.env.DB.prepare(
      `SELECT * FROM submitters WHERE submission_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, rowid ASC`,
    )
      .bind(JSON.stringify(rows.map((row) => row.id)))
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
        declinedAt: submitter.declined_at ?? null,
        declineReason: submitter.decline_reason ?? null,
      });
      submittersBySubmission.set(submitter.submission_id, list);
    }
  }

  const packets = await packetBadges(c.env, rows.map((row) => row.id));
  const cards: SubmissionCardView[] = rows.map((row) => ({
    id: row.id,
    templateId: row.template_id,
    templateName: row.template_name,
    name: row.name,
    status: row.status,
    createdAt: row.created_at,
    submitters: submittersBySubmission.get(row.id) ?? [],
    ownerName: user.name,
    archivedAt: row.archived_at ?? null,
    declinedAt: row.declined_at ?? null,
    declineReason: row.decline_reason ?? null,
    packet: packets.get(row.id) ?? null,
  }));

  return c.html(
    standardPage({
      title: 'DocuFlare',
      user,
      path: '/submissions',
      body: submissionsListBody({
        submissions: cards,
        statusFilter,
        origin: new URL(c.req.url).origin,
        q,
        archived,
        counts: {
          all: countRows?.total ?? 0,
          pending: countRows?.pending ?? 0,
          completed: countRows?.completed ?? 0,
          declined: countRows?.declined ?? 0,
        },
      }),
      flash: queryFlash(c),
    }),
  );
}

pageRoutes.get('/submissions', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return renderSubmissionsList(c, user);
});

pageRoutes.get('/submissions/archived', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return c.redirect('/submissions?archived=1', 302);
});

pageRoutes.get('/submissions/:id', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const bundle = await loadSubmissionBundle(c.env, c.req.param('id'));
  if (!bundle) return c.html(notFoundPage(), 404);
  const detail = toSubmissionDetail(bundle.submission, bundle.submitters, bundle.events);
  const packet = (await packetBadges(c.env, [detail.id])).get(detail.id) ?? null;
  return c.html(
    standardPage({
      title: 'DocuFlare',
      user,
      path: '/submissions',
      body: submissionDetailBody({ detail, packet, origin: new URL(c.req.url).origin }),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.post('/submissions/:id/archive', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id FROM submissions WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.html(notFoundPage(), 404);
  await c.env.DB.prepare('UPDATE submissions SET archived_at = ? WHERE id = ?')
    .bind(nowIso(), c.req.param('id'))
    .run();
  dispatchWebhooks(
    c.env,
    'submission.archived',
    { id: c.req.param('id'), submission_url: submissionUrl(new URL(c.req.url).origin, c.req.param('id')) },
    waitUntilOf(c),
  );
  return redirectNotice('/submissions', 'Submission has been archived.');
});

pageRoutes.post('/submissions/:id/restore', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id FROM submissions WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.html(notFoundPage(), 404);
  await c.env.DB.prepare('UPDATE submissions SET archived_at = NULL WHERE id = ?').bind(c.req.param('id')).run();
  return redirectNotice('/submissions?archived=1', 'Submission has been unarchived.');
});

pageRoutes.post('/submissions/:id/delete', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await c.env.DB.prepare('SELECT id FROM submissions WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.html(notFoundPage(), 404);
  await deleteSubmissionCascade(c.env, c.req.param('id'));
  return redirectNotice('/submissions?archived=1', 'Submission has been removed.');
});

pageRoutes.post('/submissions/:id/submitters/:sid/resend', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const { id, sid } = c.req.param();
  const bundle = await loadSubmissionBundle(c.env, id);
  if (!bundle) return c.html(notFoundPage(), 404);
  const submitter = bundle.submitters.find((item) => item.id === sid);
  if (!submitter) return c.html(notFoundPage(), 404);
  if (!submitter.email) {
    return new Response(null, {
      status: 303,
      headers: { Location: `/submissions/${id}?error=${encodeURIComponent('This signer has no email address — copy the signing link instead.')}` },
    });
  }
  const origin = new URL(c.req.url).origin;
  const preferences = safeJsonParse<TemplatePreferences>(bundle.submission.preferences_json ?? '{}', {});
  // A packet signer only ever gets the packet link, never links to its separate documents.
  const packetSigner = await packetSignerForSubmitter(c.env, submitter.id);
  const { status: emailStatus } = packetSigner
    ? await emailPacketSigner(c.env, packetSigner.packet, packetSigner.signer, origin)
    : await sendSigningEmail(c.env, {
        to: submitter.email,
        signerName: submitter.name,
        submissionName: bundle.submission.name,
        url: `${origin}/sign/${submitter.token}`,
        subject: preferences.subject,
        message: preferences.message,
      });
  await insertAudit(c.env, {
    submissionId: id,
    submitterId: submitter.id,
    type: emailStatus === 'sent' ? 'link.sent' : 'link.created',
    detail:
      emailStatus === 'sent'
        ? `${submitter.role_name}: Signing link re-sent to ${submitter.email}`
        : emailStatus === 'failed'
          ? `${submitter.role_name}: Email re-send to ${submitter.email} failed — check Settings → Email`
          : `${submitter.role_name}: Email is not configured — share the signing link manually`,
    ...clientMeta(c),
  });
  return new Response(null, {
    status: 303,
    headers: {
      Location:
        emailStatus === 'sent'
          ? `/submissions/${id}?notice=${encodeURIComponent('Email has been sent.')}`
          : emailStatus === 'failed'
            ? `/submissions/${id}?error=${encodeURIComponent('Email could not be sent — check Settings → Email.')}`
            : `/submissions/${id}?error=${encodeURIComponent('Email is not configured — copy the signing link instead.')}`,
    },
  });
});

/* ------------------------------------------------------------------ */
/* Signer flow (upstream submit_form + `submission-form` Vue app)      */
/* ------------------------------------------------------------------ */

export async function loadSignerByToken(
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

export async function markSignerOpened(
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
  dispatchWebhooks(
    c.env,
    'form.viewed',
    serializeSubmitterForWebhook({
      id: submitter.id,
      submissionId: submission.id,
      roleName: submitter.role_name,
      name: submitter.name,
      email: submitter.email,
      token: submitter.token,
      status: 'opened',
      origin: new URL(c.req.url).origin,
    }),
    waitUntilOf(c),
  );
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

function declinedPageResponse(
  c: Context<AppBindings>,
  submission: SubmissionRow,
  submitter: SubmitterRow,
): Response {
  return c.html(
    formPage({
      title: submission.name,
      body: declinedBody({
        submissionName: submission.name,
        declinedAt: submission.declined_at ?? submitter.declined_at ?? null,
      }),
    }),
  );
}

pageRoutes.post('/sign/:token/decline', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.html(notFoundPage(), 404);
  const form = await readUrlEncoded(c);
  const reason = form.get('reason') ?? '';
  const { ip, userAgent } = clientMeta(c);
  await declineSubmitter(c.env, {
    submission: loaded.submission,
    submitter: loaded.submitter,
    reason,
    ip,
    userAgent,
    origin: new URL(c.req.url).origin,
    waitUntil: waitUntilOf(c),
  });
  return c.redirect(`/sign/${token}`, 303);
});

/** The signing form for one submitter, shared by the single-document page and signing packets. */
export async function signerFormBody(
  env: AppBindings['Bindings'],
  submission: SubmissionRow,
  submitter: SubmitterRow,
  overrides: Pick<SignerShellInput, 'header' | 'stickyOffsetClass' | 'completedRedirectUrl' | 'declineAction'> = {},
): Promise<string> {
  const { token } = submitter;
  const ownFields = signerFieldsFor(submission, submitter);
  const docs = snapshotDocuments(submission);
  const storedValues = safeJsonParse<FieldValues>(submitter.values_json, {});

  const attachmentRows = await loadSubmissionAttachments(env, submission.id);
  const ownAttachmentRows = attachmentRows.filter((row) => row.submitter_id === submitter.id);
  const attachments: Array<{ uuid: string; url: string; filename: string; content_type: string; created_at: string }> =
    ownAttachmentRows.map((row) => ({
      uuid: row.id,
      url: `/s/${token}/attachments/${row.id}`,
      filename: row.filename,
      content_type: row.content_type,
      created_at: row.created_at,
    }));
  const attachmentIndex = new Map(ownAttachmentRows.map((row) => [row.id, row]));

  const vueValues: Record<string, unknown> = {};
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
    } else if (field.type === 'multiple') {
      vueValues[field.id] = value.selections ?? [];
    } else if (field.type === 'image' || field.type === 'stamp') {
      const attachment = value.attachments?.[0];
      if (attachment && attachmentIndex.has(attachment.id)) vueValues[field.id] = attachment.id;
    } else if (field.type === 'file') {
      const ids = (value.attachments ?? []).map((item) => item.id).filter((id) => attachmentIndex.has(id));
      if (ids.length > 0) vueValues[field.id] = ids;
    } else if (value.text !== undefined) {
      vueValues[field.id] = value.text;
    }
  }

  return signerBody({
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
    ...overrides,
  });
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
  if (submitter.status === 'declined' || submission.status === 'declined') {
    return declinedPageResponse(c, submission, submitter);
  }

  submitter = await markSignerOpened(c, submission, submitter);

  if (!(await isSubmitterAllowedToSign(c.env, submission, submitter))) {
    return c.html(formPage({ title: submission.name, body: awaitingBody({ submissionName: submission.name }) }));
  }

  return c.html(formPage({ title: submission.name, body: await signerFormBody(c.env, submission, submitter) }));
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

async function resolveAttachmentRefs(
  env: AppBindings['Bindings'],
  submissionId: string,
  submitterId: string,
  ids: string[],
): Promise<Array<{ id: string; filename: string; contentType: string }>> {
  const refs: Array<{ id: string; filename: string; contentType: string }> = [];
  for (const id of ids) {
    if (!id) continue;
    const row = await env.DB.prepare(
      'SELECT id, filename, content_type FROM signer_attachments WHERE id = ? AND submission_id = ? AND submitter_id = ?',
    )
      .bind(id, submissionId, submitterId)
      .first<{ id: string; filename: string; content_type: string }>();
    if (row) refs.push({ id: row.id, filename: row.filename, contentType: row.content_type });
  }
  return refs;
}

pageRoutes.post('/s/:token', async (c) => {
  const token = c.req.param('token');
  const loaded = await loadSignerByToken(c.env, token);
  if (!loaded) return c.json({ error: 'This signing link is invalid' }, 404);
  const { submission, submitter } = loaded;
  if (submitter.status === 'completed') return c.json({ error: 'You have already submitted this document.' }, 409);
  if (submitter.status === 'declined' || submission.status === 'declined') {
    return c.json({ error: 'Form has been declined.' }, 409);
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'Invalid submission' }, 422);
  }

  const rawValues = new Map<string, string[]>();
  for (const [key, value] of form.entries()) {
    if (typeof value !== 'string') continue;
    const match = /^values\[(.+?)\](?:\[\])?$/.exec(key);
    if (!match?.[1]) continue;
    const fieldId = match[1];
    const list = rawValues.get(fieldId) ?? [];
    list.push(value);
    rawValues.set(fieldId, list);
  }
  const completed = form.get('completed') === 'true';
  const existingValues = safeJsonParse<FieldValues>(submitter.values_json, {});
  const ownFields = signerFieldsFor(submission, submitter);
  const partial: FieldValues = {};
  const cleared = new Set<string>();

  for (const field of ownFields) {
    const rawList = rawValues.get(field.id);
    if (rawList === undefined) continue;
    const raw = rawList[0] ?? '';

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
      if (!raw) {
        cleared.add(field.id);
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
      else cleared.add(field.id);
      continue;
    }
    if (field.type === 'multiple') {
      const selections = rawList.map((item) => item.trim()).filter(Boolean);
      if (selections.length > 0) partial[field.id] = { selections };
      else cleared.add(field.id);
      continue;
    }
    if (field.type === 'image' || field.type === 'stamp') {
      if (!raw) {
        cleared.add(field.id);
        continue;
      }
      const refs = await resolveAttachmentRefs(c.env, submission.id, submitter.id, [raw]);
      if (refs.length > 0) partial[field.id] = { attachments: refs };
      continue;
    }
    if (field.type === 'file') {
      const ids = rawList.filter(Boolean);
      if (ids.length === 0) {
        cleared.add(field.id);
        continue;
      }
      const refs = await resolveAttachmentRefs(c.env, submission.id, submitter.id, ids);
      partial[field.id] = { attachments: refs };
      continue;
    }
    partial[field.id] = { text: raw.slice(0, 500) };
  }

  const merged: FieldValues = { ...existingValues, ...partial };
  for (const fieldId of cleared) delete merged[fieldId];

  if (!completed) {
    await c.env.DB.prepare('UPDATE submitters SET values_json = ? WHERE id = ?')
      .bind(JSON.stringify(merged), submitter.id)
      .run();
    dispatchWebhooks(
      c.env,
      'form.started',
      serializeSubmitterForWebhook({
        id: submitter.id,
        submissionId: submission.id,
        roleName: submitter.role_name,
        name: submitter.name,
        email: submitter.email,
        token: submitter.token,
        status: submitter.status,
        origin: new URL(c.req.url).origin,
      }),
      waitUntilOf(c),
    );
    return c.json({ ok: true });
  }

  const result = await submitSignerValues(c.env, {
    submission,
    submitter,
    values: merged,
    ...clientMeta(c),
    origin: new URL(c.req.url).origin,
    waitUntil: waitUntilOf(c),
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
  if (file.size === 0) return c.json({ error: 'The uploaded file is empty' }, 422);
  if (file.size > 10 * 1024 * 1024) return c.json({ error: 'File is too large' }, 422);
  let contentType = file.type || 'application/octet-stream';
  if (contentType === 'application/octet-stream') {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.png')) contentType = 'image/png';
    else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) contentType = 'image/jpeg';
    else if (lower.endsWith('.webp')) contentType = 'image/webp';
    else if (lower.endsWith('.gif')) contentType = 'image/gif';
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = newId();
  const r2Key = `signer-attachments/${id}`;
  const now = nowIso();
  const filename = (file.name || 'attachment').slice(0, 120);
  await c.env.DOCS.put(r2Key, bytes, { httpMetadata: { contentType } });
  await c.env.DB.prepare(
    'INSERT INTO signer_attachments (id, submission_id, submitter_id, r2_key, filename, content_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, submission.id, submitter.id, r2Key, filename, contentType, now)
    .run();
  return c.json({
    uuid: id,
    url: `/s/${token}/attachments/${id}`,
    filename,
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
    'SELECT r2_key, content_type, filename FROM signer_attachments WHERE id = ? AND submission_id = ? AND submitter_id = ?',
  )
    .bind(id, submission.id, submitter.id)
    .first<{ r2_key: string; content_type: string; filename: string }>();
  if (!row) return c.text('Not found', 404);
  const object = await c.env.DOCS.get(row.r2_key);
  if (!object) return c.text('Not found', 404);
  return new Response(object.body, {
    headers: {
      'Content-Type': row.content_type,
      'Content-Disposition': `inline; filename="${row.filename.replace(/["\\\r\n]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});

pageRoutes.post('/s/:token/view', (c) => c.json({ ok: true }));

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

pageRoutes.get('/settings', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  return c.redirect('/settings/profile', 302);
});

pageRoutes.get('/settings/profile', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const flash = c.req.query('flash');
  return c.html(
    standardPage({
      title: 'DocuFlare',
      user,
      path: '/settings/profile',
      body: settingsProfileBody({
        user,
        firstName: '',
        flash: flash === 'profile' || flash === 'password' ? flash : null,
      }),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.post('/settings/profile', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const form = await readUrlEncoded(c);
  const firstName = (form.get('first_name') ?? '').trim();
  const lastName = (form.get('last_name') ?? '').trim();
  const email = (form.get('email') ?? '').trim().toLowerCase();
  const rerender = (message: string) =>
    c.html(
      standardPage({
        title: 'DocuFlare',
        user,
        path: '/settings/profile',
        body: settingsProfileBody({ user: { ...user, email: email || user.email }, firstName, flash: null }),
        flash: { type: 'alert', message },
      }),
      200,
    );
  if (!firstName) return rerender('First name is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return rerender('Email is not valid.');
  try {
    await c.env.DB.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?')
      .bind(`${firstName} ${lastName}`.trim(), email, user.id)
      .run();
  } catch {
    return rerender('That email address is already in use.');
  }
  return c.redirect('/settings/profile?flash=profile', 303);
});

pageRoutes.post('/settings/profile/password', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const form = await readUrlEncoded(c);
  const currentPassword = form.get('current_password') ?? '';
  const newPassword = form.get('new_password') ?? '';
  const confirmation = form.get('password_confirmation') ?? '';
  const rerender = (message: string) =>
    c.html(
      standardPage({
        title: 'DocuFlare',
        user,
        path: '/settings/profile',
        body: settingsProfileBody({ user, firstName: '', flash: null }),
        flash: { type: 'alert', message },
      }),
      200,
    );
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(user.id)
    .first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    return rerender('Current password is incorrect.');
  }
  if (newPassword.length < 8) return rerender('Password must be at least 8 characters.');
  if (newPassword !== confirmation) return rerender('Password confirmation does not match.');
  const passwordHash = await hashPassword(newPassword);
  await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(passwordHash, user.id).run();
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
  await createSession(c, user.id);
  return c.redirect('/settings/profile?flash=password', 303);
});

pageRoutes.get('/settings/api', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await getApiTokenRow(c.env, user.id);
  return c.html(
    standardPage({
      title: 'DocuFlare - API',
      user,
      path: '/settings/api',
      body: settingsApiBody({
        user,
        tokenPrefix: row?.prefix ?? null,
        tokenMasked: row ? maskApiToken(row.prefix) : null,
        origin: new URL(c.req.url).origin,
      }),
      flash: queryFlash(c),
    }),
  );
});

pageRoutes.post('/settings/api/rotate', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const created = await createApiToken(c.env, user.id);
  return c.html(
    standardPage({
      title: 'DocuFlare - API',
      user,
      path: '/settings/api',
      body: settingsApiBody({
        user,
        tokenPrefix: created.prefix,
        tokenMasked: maskApiToken(created.prefix),
        newToken: created.token,
        origin: new URL(c.req.url).origin,
      }),
    }),
  );
});

async function renderWebhooks(c: Context<AppBindings>, flash?: string | null): Promise<Response> {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const result = await c.env.DB.prepare('SELECT * FROM webhook_urls ORDER BY created_at DESC').all<WebhookUrlRow>();
  const webhooks: WebhookView[] = [];
  for (const row of result.results ?? []) {
    const last = await c.env.DB.prepare(
      'SELECT status, response_status, created_at FROM webhook_events WHERE webhook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    )
      .bind(row.id)
      .first<{ status: string; response_status: number | null; created_at: string }>();
    webhooks.push({
      id: row.id,
      url: row.url,
      events: webhookEvents(row),
      secret: row.secret,
      hmacSecret: row.hmac_secret,
      lastStatus: last?.status ?? null,
      lastResponseStatus: last?.response_status ?? null,
      lastAt: last?.created_at ?? null,
    });
  }
  return c.html(
    standardPage({
      title: 'DocuFlare - Webhooks',
      user,
      path: '/settings/webhooks',
      body: settingsWebhooksBody({
        webhooks,
        availableEvents: WEBHOOK_EVENTS,
        defaultEvents: DEFAULT_WEBHOOK_EVENTS,
        flash: flash ?? null,
      }),
      flash: queryFlash(c),
    }),
  );
}

pageRoutes.get('/settings/webhooks', async (c) => renderWebhooks(c));

pageRoutes.post('/settings/webhooks', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const form = await readUrlEncoded(c);
  const url = (form.get('url') ?? '').trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return c.html(
      standardPage({
        title: 'DocuFlare - Webhooks',
        user,
        path: '/settings/webhooks',
        body: settingsWebhooksBody({ webhooks: [], availableEvents: WEBHOOK_EVENTS, defaultEvents: DEFAULT_WEBHOOK_EVENTS }),
        flash: { type: 'alert', message: 'Enter a valid webhook URL.' },
      }),
      422,
    );
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return c.html(
      standardPage({
        title: 'DocuFlare - Webhooks',
        user,
        path: '/settings/webhooks',
        body: settingsWebhooksBody({ webhooks: [], availableEvents: WEBHOOK_EVENTS, defaultEvents: DEFAULT_WEBHOOK_EVENTS }),
        flash: { type: 'alert', message: 'Webhook URL must start with http:// or https://.' },
      }),
      422,
    );
  }
  const selectedEvents = form
    .getAll('events[]')
    .filter((event): event is string => WEBHOOK_EVENTS.includes(event as (typeof WEBHOOK_EVENTS)[number]));
  const events = selectedEvents.length > 0 ? [...new Set(selectedEvents)] : [...DEFAULT_WEBHOOK_EVENTS];
  const now = nowIso();
  await c.env.DB.prepare(
    'INSERT INTO webhook_urls (id, url, events_json, secret, hmac_secret, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(newId(), parsedUrl.toString(), JSON.stringify(events), '{}', generateHmacSecret(), now, now)
    .run();
  return redirectNotice('/settings/webhooks', 'Webhook URL has been saved.');
});

pageRoutes.post('/settings/webhooks/:id/delete', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  await c.env.DB.prepare('DELETE FROM webhook_events WHERE webhook_id = ?').bind(c.req.param('id')).run();
  await c.env.DB.prepare('DELETE FROM webhook_urls WHERE id = ?').bind(c.req.param('id')).run();
  return redirectNotice('/settings/webhooks', 'Webhook URL has been deleted.');
});

async function renderSettingsEmail(c: Context<AppBindings>): Promise<Response> {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const row = await loadEmailSettingsRow(c.env);
  let settings: EmailSettingsView | null = null;
  if (row) {
    const apiKey = await decryptSecret(c.env, row.api_key).catch(() => null);
    const webhookAuth = await decryptSecret(c.env, row.webhook_auth).catch(() => null);
    settings = {
      provider: row.provider,
      fromEmail: row.from_email,
      fromName: row.from_name ?? '',
      apiKeyMasked: maskSecret(apiKey),
      mailgunDomain: row.mailgun_domain ?? '',
      mailgunRegion: row.mailgun_region ?? 'us',
      webhookUrl: row.webhook_url ?? '',
      webhookAuthMasked: maskSecret(webhookAuth),
    };
  }
  return c.html(
    standardPage({
      title: 'DocuFlare - Email',
      user,
      path: '/settings/email',
      body: settingsEmailBody({
        settings,
        providers: EMAIL_PROVIDERS.filter((provider) => provider !== 'cloudflare' || Boolean(c.env.SEND_EMAIL)),
        hasCloudflareBinding: Boolean(c.env.SEND_EMAIL),
        cloudflareFrom: c.env.SEND_EMAIL && c.env.EMAIL_FROM ? c.env.EMAIL_FROM : null,
      }),
      flash: queryFlash(c),
    }),
  );
}

pageRoutes.get('/settings/email', async (c) => renderSettingsEmail(c));

pageRoutes.post('/settings/email', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const form = await readUrlEncoded(c);
  const providerRaw = form.get('provider') ?? '';
  const provider = EMAIL_PROVIDERS.find((candidate) => candidate === providerRaw);
  if (!provider) return redirectError('/settings/email', 'Choose an email provider.');
  const result = await saveEmailSettings(c.env, {
    provider: provider as EmailProvider,
    fromEmail: form.get('from_email') ?? '',
    fromName: form.get('from_name') ?? '',
    apiKey: form.get('api_key') ?? '',
    mailgunDomain: form.get('mailgun_domain') ?? '',
    mailgunRegion: form.get('mailgun_region') ?? '',
    webhookUrl: form.get('webhook_url') ?? '',
    webhookAuth: form.get('webhook_auth') ?? '',
  });
  if (!result.ok) return redirectError('/settings/email', result.message);
  return redirectNotice('/settings/email', 'Email settings have been saved.');
});

pageRoutes.post('/settings/email/test', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const form = await readUrlEncoded(c);
  const to = (form.get('to') ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return redirectError('/settings/email', 'Enter a valid email address for the test.');
  const result = await sendTestEmail(c.env, to);
  if (result.status === 'sent') {
    return redirectNotice(
      '/settings/email',
      result.messageId ? `Test email sent to ${to} (messageId: ${result.messageId}).` : `Test email sent to ${to}.`,
    );
  }
  if (result.status === 'not_configured') {
    return redirectError('/settings/email', result.error ?? 'Email is not configured yet. Save a provider first.');
  }
  return redirectError('/settings/email', `Test email failed: ${result.error ?? 'unknown provider error'}`);
});

pageRoutes.get('/settings/users', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return c.redirect('/login', 302);
  const result = await c.env.DB.prepare('SELECT id, name, email, created_at FROM users ORDER BY created_at ASC').all<{
    id: string;
    name: string;
    email: string;
    created_at: string;
  }>();
  return c.html(
    standardPage({
      title: 'DocuFlare - Users',
      user,
      path: '/settings/users',
      body: settingsUsersBody({
        users: (result.results ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          email: row.email,
          createdAt: row.created_at,
        })),
      }),
    }),
  );
});
