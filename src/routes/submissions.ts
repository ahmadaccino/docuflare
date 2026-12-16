import { Hono } from 'hono';
import type { SignerLink, SubmissionSummary, TemplateField, TemplateSubmitter } from '@shared/types';
import { trySendSigningEmail } from '../email';
import { fail, zodMessage, clientMeta, type AppBindings } from '../http';
import { newId, nowIso, randomToken, safeJsonParse } from '../lib';
import { requireAuth } from '../middleware';
import { submissionCreateSchema } from '../schemas';
import {
  documentsMeta,
  insertAudit,
  loadSubmissionBundle,
  submissionFields,
  toSubmissionDetail,
  type SubmissionRow,
} from '../store';
import type { DocumentRow, TemplateRow } from './templates';

export const submissionRoutes = new Hono<AppBindings>();
submissionRoutes.use('*', requireAuth);

submissionRoutes.get('/', async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT s.*,
            (SELECT COUNT(*) FROM submitters sub WHERE sub.submission_id = s.id) AS submitter_count,
            (SELECT COUNT(*) FROM submitters sub WHERE sub.submission_id = s.id AND sub.status = 'completed') AS completed_count
       FROM submissions s ORDER BY s.created_at DESC`,
  ).all<SubmissionRow & { submitter_count: number; completed_count: number }>();
  const submissions: SubmissionSummary[] = (result.results ?? []).map((row) => ({
    id: row.id,
    templateId: row.template_id,
    templateName: row.template_name,
    name: row.name,
    status: row.status,
    submitterCount: row.submitter_count,
    completedCount: row.completed_count,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  }));
  return c.json({ submissions });
});

submissionRoutes.post('/', async (c) => {
  const parsed = submissionCreateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));

  const template = await c.env.DB.prepare('SELECT * FROM templates WHERE id = ?')
    .bind(parsed.data.templateId)
    .first<TemplateRow>();
  if (!template) return fail(c, 404, 'not_found', 'Template not found');

  const docsResult = await c.env.DB.prepare('SELECT * FROM documents WHERE template_id = ? ORDER BY created_at ASC')
    .bind(template.id)
    .all<DocumentRow>();
  const docs = docsResult.results ?? [];
  const fields = safeJsonParse<TemplateField[]>(template.fields_json, []);
  const roles = safeJsonParse<TemplateSubmitter[]>(template.submitters_json, []);
  if (docs.length === 0) return fail(c, 400, 'template_incomplete', 'Upload at least one PDF before sending this template');
  if (fields.length === 0) return fail(c, 400, 'template_incomplete', 'Place at least one field before sending this template');
  if (roles.length === 0) return fail(c, 400, 'template_incomplete', 'Add at least one signer before sending this template');

  const inputByRole = new Map(parsed.data.submitters.map((s) => [s.submitterId, s]));
  if (inputByRole.size !== roles.length || roles.some((role) => !inputByRole.has(role.id))) {
    return fail(c, 400, 'validation_error', 'Provide a name for each signer role in this template');
  }

  const submissionId = newId();
  const now = nowIso();
  const submissionName = parsed.data.name?.trim() || template.name;
  const snapshotDocs = docs.map((doc) => ({
    id: doc.id,
    name: doc.name,
    r2_key: doc.r2_key,
    pageCount: doc.page_count,
    size: doc.size,
  }));

  await c.env.DB.prepare(
    `INSERT INTO submissions (id, template_id, template_name, name, status, fields_json, submitters_json, documents_json, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
  )
    .bind(
      submissionId,
      template.id,
      template.name,
      submissionName,
      template.fields_json,
      template.submitters_json,
      JSON.stringify(snapshotDocs),
      now,
    )
    .run();

  await insertAudit(c.env, {
    submissionId,
    submitterId: null,
    type: 'submission.created',
    detail: `Submission created from template "${template.name}"`,
    ...clientMeta(c),
  });

  const origin = new URL(c.req.url).origin;
  const links: SignerLink[] = [];

  for (const role of roles) {
    const input = inputByRole.get(role.id)!;
    const email = input.email?.trim() ? input.email.trim().toLowerCase() : null;
    const submitterId = newId();
    const token = randomToken(24);
    const link = `${origin}/sign/${token}`;

    await c.env.DB.prepare(
      `INSERT INTO submitters (id, submission_id, template_submitter_id, role_name, name, email, token, status, values_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '{}', ?)`,
    )
      .bind(submitterId, submissionId, role.id, role.role, input.name, email, token, now)
      .run();

    const emailStatus = email
      ? await trySendSigningEmail(c.env, {
          to: email,
          signerName: input.name,
          submissionName,
          url: link,
        })
      : 'not_configured';

    const detail =
      emailStatus === 'sent'
        ? `Signing link emailed to ${email}`
        : emailStatus === 'failed'
          ? `Email to ${email ?? 'signer'} failed — share the signing link manually`
          : 'Signing link created — email not configured, share manually';
    await insertAudit(c.env, {
      submissionId,
      submitterId,
      type: emailStatus === 'sent' ? 'link.sent' : 'link.created',
      detail: `${role.role}: ${detail}`,
      ...clientMeta(c),
    });

    links.push({
      submitterId,
      roleName: role.role,
      name: input.name,
      email,
      token,
      url: link,
      emailStatus,
    });
  }

  const bundle = await loadSubmissionBundle(c.env, submissionId);
  if (!bundle) return fail(c, 500, 'internal_error', 'Submission was not persisted');
  return c.json(
    {
      submission: toSubmissionDetail(bundle.submission, bundle.submitters, bundle.events),
      documents: documentsMeta(bundle.submission),
      fields: submissionFields(bundle.submission),
      links,
    },
    201,
  );
});

submissionRoutes.get('/:id', async (c) => {
  const bundle = await loadSubmissionBundle(c.env, c.req.param('id'));
  if (!bundle) return fail(c, 404, 'not_found', 'Submission not found');
  return c.json({
    submission: toSubmissionDetail(bundle.submission, bundle.submitters, bundle.events),
  });
});

submissionRoutes.get('/:id/document', async (c) => {
  const submission = await c.env.DB.prepare('SELECT * FROM submissions WHERE id = ?')
    .bind(c.req.param('id'))
    .first<SubmissionRow>();
  if (!submission) return fail(c, 404, 'not_found', 'Submission not found');
  if (!submission.signed_pdf_key) return fail(c, 404, 'not_ready', 'The signed PDF is not ready yet');
  const object = await c.env.DOCS.get(submission.signed_pdf_key);
  if (!object) return fail(c, 404, 'not_found', 'Signed PDF is missing from storage');
  const fileName = `${submission.name.replace(/[^A-Za-z0-9._ -]+/g, '_').slice(0, 80) || 'signed-document'}.pdf`;
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
