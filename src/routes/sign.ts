import { Hono } from 'hono';
import type { FieldValues, SignPageData } from '@shared/types';
import { clientMeta, fail, waitUntilOf, zodMessage, type AppBindings } from '../http';
import { nowIso, safeJsonParse } from '../lib';
import { signDeclineSchema, signSubmitSchema } from '../schemas';
import { declineSubmitter } from '../decline';
import { submitSignerValues } from '../signing';
import {
  documentsMeta,
  insertAudit,
  snapshotDocuments,
  submissionFields,
  type SubmissionRow,
  type SubmitterRow,
} from '../store';

export const signRoutes = new Hono<AppBindings>();

async function loadSigner(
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

signRoutes.get('/:token', async (c) => {
  const loaded = await loadSigner(c.env, c.req.param('token'));
  if (!loaded) return fail(c, 404, 'not_found', 'This signing link is invalid');
  const { submitter, submission } = loaded;

  const others = await c.env.DB.prepare('SELECT id, status FROM submitters WHERE submission_id = ?')
    .bind(submission.id)
    .all<{ id: string; status: string }>();
  const list = others.results ?? [];
  const allCompleted = list.length > 0 && list.every((s) => s.status === 'completed');

  const data: SignPageData = {
    submission: {
      id: submission.id,
      name: submission.name,
      status: submission.status,
      completedAt: submission.completed_at,
      declinedAt: submission.declined_at ?? null,
      declineReason: submission.decline_reason ?? null,
    },
    submitter: {
      id: submitter.id,
      roleName: submitter.role_name,
      name: submitter.name,
      email: submitter.email,
      status: submitter.status,
      completedAt: submitter.completed_at,
      declinedAt: submitter.declined_at ?? null,
      declineReason: submitter.decline_reason ?? null,
    },
    documents: documentsMeta(submission),
    fields: submissionFields(submission).filter((field) => field.submitterId === submitter.template_submitter_id),
    values: safeJsonParse<FieldValues>(submitter.values_json, {}),
    allCompleted,
    canDownloadFinal: submission.status === 'completed' && Boolean(submission.signed_pdf_key),
  };
  return c.json(data);
});

signRoutes.post('/:token/open', async (c) => {
  const loaded = await loadSigner(c.env, c.req.param('token'));
  if (!loaded) return fail(c, 404, 'not_found', 'This signing link is invalid');
  const { submitter, submission } = loaded;
  if (submitter.status === 'pending') {
    const { ip, userAgent } = clientMeta(c);
    const now = nowIso();
    await c.env.DB.prepare("UPDATE submitters SET status = 'opened', opened_at = ?, ip = ?, user_agent = ? WHERE id = ?")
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
  }
  return c.json({ ok: true });
});

signRoutes.get('/:token/documents/:docId', async (c) => {
  const loaded = await loadSigner(c.env, c.req.param('token'));
  if (!loaded) return fail(c, 404, 'not_found', 'This signing link is invalid');
  const doc = snapshotDocuments(loaded.submission).find((d) => d.id === c.req.param('docId'));
  if (!doc) return fail(c, 404, 'not_found', 'Document not found');
  const object = await c.env.DOCS.get(doc.r2_key);
  if (!object) return fail(c, 404, 'not_found', 'Document file is missing from storage');
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="document.pdf"',
      'Cache-Control': 'private, no-store',
    },
  });
});

signRoutes.post('/:token/submit', async (c) => {
  const loaded = await loadSigner(c.env, c.req.param('token'));
  if (!loaded) return fail(c, 404, 'not_found', 'This signing link is invalid');
  const { submitter, submission } = loaded;

  if (submitter.status === 'completed') {
    return fail(c, 409, 'already_completed', 'You have already submitted this document.');
  }
  if (submitter.status === 'declined' || submission.status === 'declined') {
    return fail(c, 409, 'declined', 'Form has been declined.');
  }
  if (submission.status === 'completed') {
    return fail(c, 409, 'already_completed', 'This document has already been completed.');
  }

  const parsed = signSubmitSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));

  const { ip, userAgent } = clientMeta(c);
  const result = await submitSignerValues(c.env, {
    submission,
    submitter,
    values: parsed.data.values,
    ip,
    userAgent,
    origin: new URL(c.req.url).origin,
    waitUntil: waitUntilOf(c),
  });
  if (!result.ok) {
    return fail(c, result.status, result.error, result.message);
  }
  return c.json({
    ok: true,
    submissionCompleted: result.submissionCompleted,
    downloadUrl: result.downloadUrl,
  });
});

signRoutes.post('/:token/decline', async (c) => {
  const loaded = await loadSigner(c.env, c.req.param('token'));
  if (!loaded) return fail(c, 404, 'not_found', 'This signing link is invalid');
  const parsed = signDeclineSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));
  const { ip, userAgent } = clientMeta(c);
  const result = await declineSubmitter(c.env, {
    submission: loaded.submission,
    submitter: loaded.submitter,
    reason: parsed.data.reason,
    ip,
    userAgent,
    origin: new URL(c.req.url).origin,
    waitUntil: waitUntilOf(c),
  });
  if (!result.ok) return fail(c, result.status, result.error, result.message);
  return c.json({ ok: true, status: 'declined', decline_reason: parsed.data.reason.trim() || null });
});

signRoutes.get('/:token/document/final', async (c) => {
  const loaded = await loadSigner(c.env, c.req.param('token'));
  if (!loaded) return fail(c, 404, 'not_found', 'This signing link is invalid');
  const { submission } = loaded;
  if (submission.status !== 'completed' || !submission.signed_pdf_key) {
    return fail(c, 409, 'not_ready', 'The signed document is not ready yet — other signers may still need to sign.');
  }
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
