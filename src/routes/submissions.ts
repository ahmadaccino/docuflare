import { Hono } from 'hono';
import type { FieldValues, SubmissionSummary, TemplateField, TemplateSubmitter } from '@shared/types';
import { fail, zodMessage, clientMeta, waitUntilOf, type AppBindings } from '../http';
import { isRestRequest, requireAuth } from '../middleware';
import { submissionCreateSchema } from '../schemas';
import { createSubmission } from '../submission-create';
import { safeJsonParse } from '../lib';
import {
  loadSubmissionBundle,
  toSubmissionDetail,
  type SubmissionRow,
  type SubmitterRow,
} from '../store';
import type { TemplateRow } from './templates';

export const submissionRoutes = new Hono<AppBindings>();
submissionRoutes.use('*', requireAuth);

function submitterApiObject(row: SubmitRowLike): Record<string, unknown> {
  return {
    id: row.id,
    submission_id: row.submission_id,
    uuid: row.id,
    role: row.role_name,
    name: row.name,
    email: row.email,
    slug: row.token,
    status: row.status,
    values: safeJsonParse<Record<string, unknown>>(row.values_json ?? '{}', {}),
    created_at: row.created_at ?? null,
    opened_at: row.opened_at ?? null,
    completed_at: row.completed_at ?? null,
    declined_at: row.declined_at ?? null,
    decline_reason: row.decline_reason ?? null,
  };
}

interface SubmitRowLike {
  id: string;
  submission_id: string;
  role_name: string;
  name: string;
  email: string | null;
  token: string;
  status: string;
  values_json?: string;
  created_at?: string | null;
  opened_at?: string | null;
  completed_at?: string | null;
  declined_at?: string | null;
  decline_reason?: string | null;
}

function submissionApiObject(bundle: {
  submission: SubmissionRow;
  submitters: SubmitterRow[];
}): Record<string, unknown> {
  return {
    id: bundle.submission.id,
    template_id: bundle.submission.template_id,
    template_name: bundle.submission.template_name,
    name: bundle.submission.name,
    status: bundle.submission.status,
    created_at: bundle.submission.created_at,
    completed_at: bundle.submission.completed_at,
    declined_at: bundle.submission.declined_at ?? null,
    decline_reason: bundle.submission.decline_reason ?? null,
    archived_at: bundle.submission.archived_at ?? null,
    submitters: bundle.submitters.map((row) => submitterApiObject(row)),
  };
}

submissionRoutes.get('/', async (c) => {
  if (isRestRequest(c)) {
    const result = await c.env.DB.prepare('SELECT * FROM submissions ORDER BY created_at DESC').all<SubmissionRow>();
    const submissions = [];
    for (const row of result.results ?? []) {
      const bundle = await loadSubmissionBundle(c.env, row.id);
      if (bundle) submissions.push(submissionApiObject(bundle));
    }
    return c.json(submissions);
  }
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
    archivedAt: row.archived_at ?? null,
    declinedAt: row.declined_at ?? null,
    declineReason: row.decline_reason ?? null,
  }));
  return c.json({ submissions });
});

async function prefillSubmitterValues(
  env: AppBindings['Bindings'],
  submitter: SubmitterRow,
  fields: TemplateField[],
  roleInput: { values?: Record<string, unknown> },
): Promise<void> {
  if (!roleInput.values || typeof roleInput.values !== 'object') return;
  const values: FieldValues = {};
  for (const field of fields) {
    if (field.submitterId !== submitter.template_submitter_id) continue;
    const key = field.name;
    if (!key || !(key in roleInput.values)) continue;
    const raw = roleInput.values[key];
    if (field.type === 'checkbox') {
      values[field.id] = { checked: raw === true || raw === 'true' };
    } else if (field.type === 'multiple' && Array.isArray(raw)) {
      values[field.id] = { selections: raw.map(String) };
    } else if (raw !== null && raw !== undefined) {
      values[field.id] = { text: String(raw).slice(0, 500) };
    }
  }
  if (Object.keys(values).length === 0) return;
  const merged = { ...safeJsonParse<FieldValues>(submitter.values_json, {}), ...values };
  await env.DB.prepare('UPDATE submitters SET values_json = ? WHERE id = ?')
    .bind(JSON.stringify(merged), submitter.id)
    .run();
  submitter.values_json = JSON.stringify(merged);
}

submissionRoutes.post('/', async (c) => {
  if (isRestRequest(c)) {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return fail(c, 400, 'validation_error', 'Invalid JSON body');
    const templateIdRaw = body.template_id;
    if (templateIdRaw === undefined || templateIdRaw === null) {
      return fail(c, 400, 'validation_error', 'template_id is required');
    }
    const templateId = String(templateIdRaw);
    const template = await c.env.DB.prepare('SELECT * FROM templates WHERE id = ?')
      .bind(templateId)
      .first<TemplateRow>();
    if (!template) return fail(c, 404, 'not_found', 'Template not found');
    const roles = safeJsonParse<TemplateSubmitter[]>(template.submitters_json, []);
    const fields = safeJsonParse<TemplateField[]>(template.fields_json, []);

    type RestSubmitterInput = {
      submitterId?: string;
      role?: string;
      name?: string;
      email?: string;
      values?: Record<string, unknown>;
    };
    const origin = new URL(c.req.url).origin;
    const meta = clientMeta(c);
    const createdBundles: Array<{ bundle: NonNullable<Awaited<ReturnType<typeof loadSubmissionBundle>>> }> = [];

    const createFor = async (
      ordered: Array<{ submitterId: string; name: string; email?: string; values?: Record<string, unknown> }>,
    ) => {
      const submissionInputs = ordered.map((item) => ({
        submitterId: item.submitterId,
        name: item.name,
        email: item.email,
      }));
      const created = await createSubmission(c.env, {
        templateId: template.id,
        submitters: submissionInputs,
        origin,
        ...meta,
        waitUntil: waitUntilOf(c),
      });
      if (!created.ok) return created;
      for (let idx = 0; idx < ordered.length; idx++) {
        const item = ordered[idx]!;
        const link = created.links[idx];
        if (!link) continue;
        const row = await c.env.DB.prepare('SELECT * FROM submitters WHERE id = ?')
          .bind(link.submitterId)
          .first<SubmitterRow>();
        if (row) await prefillSubmitterValues(c.env, row, fields, { values: item.values });
      }
      const bundle = await loadSubmissionBundle(c.env, created.submissionId);
      if (bundle) createdBundles.push({ bundle });
      return { ok: true as const };
    };

    if (Array.isArray(body.submitters)) {
      const inputs = body.submitters as RestSubmitterInput[];
      const usedRoles = new Set<string>();
      const ordered = roles.map((role, index) => {
        const byId = inputs.find((item) => item.submitterId === role.id && !usedRoles.has(role.id));
        const byRole = inputs.find(
          (item) =>
            typeof item.role === 'string' &&
            item.role.trim().toLowerCase() === role.role.trim().toLowerCase() &&
            !usedRoles.has(role.id),
        );
        const chosen = byId ?? byRole;
        usedRoles.add(role.id);
        const name = chosen?.name?.trim() || chosen?.email?.trim() || role.role || `Signer ${index + 1}`;
        const email = chosen?.email?.trim().toLowerCase() || undefined;
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return { error: `Invalid email for ${name}` };
        }
        return {
          submitterId: role.id,
          name: name.slice(0, 120),
          email,
          values: chosen?.values,
        };
      });
      const bad = ordered.find((item) => 'error' in item);
      if (bad && 'error' in bad) return fail(c, 400, 'validation_error', String(bad.error));
      const result = await createFor(ordered as Array<{ submitterId: string; name: string; email?: string; values?: Record<string, unknown> }>);
      if (!result.ok) return fail(c, result.status, result.error, result.message);
    } else if (typeof body.emails === 'string' && body.emails.trim()) {
      const emails = body.emails
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean);
      if (emails.length === 0) return fail(c, 400, 'validation_error', 'emails is empty');
      if (roles.length === 1) {
        for (const email of emails) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return fail(c, 400, 'validation_error', `Invalid email: ${email}`);
          }
          const result = await createFor([
            { submitterId: roles[0]!.id, name: email.split('@')[0] || email, email },
          ]);
          if (!result.ok) return fail(c, result.status, result.error, result.message);
        }
      } else {
        if (emails.length !== roles.length) {
          return fail(c, 400, 'validation_error', 'Provide one email per party role');
        }
        const ordered = roles.map((role, index) => ({
          submitterId: role.id,
          name: emails[index]!.split('@')[0] || emails[index]!,
          email: emails[index]!,
        }));
        const result = await createFor(ordered);
        if (!result.ok) return fail(c, result.status, result.error, result.message);
      }
    } else {
      return fail(c, 400, 'validation_error', 'Provide submitters or emails');
    }

    const submitterObjects = createdBundles.flatMap(({ bundle }) =>
      bundle.submitters.map((row) => submitterApiObject(row)),
    );
    return c.json(submitterObjects, 201);
  }

  const parsed = submissionCreateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));

  const created = await createSubmission(c.env, {
    templateId: parsed.data.templateId,
    name: parsed.data.name,
    submitters: parsed.data.submitters,
    origin: new URL(c.req.url).origin,
    ...clientMeta(c),
    waitUntil: waitUntilOf(c),
  });
  if (!created.ok) return fail(c, created.status, created.error, created.message);

  const bundle = await loadSubmissionBundle(c.env, created.submissionId);
  if (!bundle) return fail(c, 500, 'internal_error', 'Submission was not persisted');
  return c.json(
    {
      submission: toSubmissionDetail(bundle.submission, bundle.submitters, bundle.events),
      links: created.links,
    },
    201,
  );
});

submissionRoutes.get('/:id', async (c) => {
  const bundle = await loadSubmissionBundle(c.env, c.req.param('id'));
  if (!bundle) return fail(c, 404, 'not_found', 'Submission not found');
  if (isRestRequest(c)) return c.json(submissionApiObject(bundle));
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

export const submitterRoutes = new Hono<AppBindings>();
submitterRoutes.use('*', requireAuth);

submitterRoutes.get('/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM submitters WHERE id = ?')
    .bind(c.req.param('id'))
    .first<SubmitterRow>();
  if (!row) return fail(c, 404, 'not_found', 'Submitter not found');
  return c.json(submitterApiObject(row));
});
