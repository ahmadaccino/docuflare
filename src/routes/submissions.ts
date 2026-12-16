import { Hono } from 'hono';
import type { SubmissionSummary } from '@shared/types';
import { fail, zodMessage, clientMeta, type AppBindings } from '../http';
import { requireAuth } from '../middleware';
import { submissionCreateSchema } from '../schemas';
import { createSubmission } from '../submission-create';
import { loadSubmissionBundle, toSubmissionDetail, type SubmissionRow } from '../store';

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

  const created = await createSubmission(c.env, {
    templateId: parsed.data.templateId,
    name: parsed.data.name,
    submitters: parsed.data.submitters,
    origin: new URL(c.req.url).origin,
    ...clientMeta(c),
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
