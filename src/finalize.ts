import type { Env } from './env';
import type { FieldValues, TemplateField } from '@shared/types';
import { nowIso, safeJsonParse, sha256Hex } from './lib';
import { buildSignedPdf } from './pdf/fill';
import {
  insertAudit,
  loadSubmissionAttachments,
  snapshotDocuments,
  submissionFields,
  type AuditRow,
  type SubmissionRow,
  type SubmitterRow,
} from './store';
import { dispatchWebhooks, serializeSubmissionForWebhook, type WaitUntil } from './webhooks';

export interface FinalizeResult {
  completed: boolean;
  signedPdfSize: number | null;
}

/**
 * Called after a submitter signs. When every submitter has completed, builds the flattened
 * signed PDF (plus audit trail page), stores it in R2 and marks the submission completed.
 */
export async function finalizeSubmissionIfComplete(
  env: Env,
  submissionId: string,
  waitUntil?: WaitUntil,
): Promise<FinalizeResult> {
  const submission = await env.DB.prepare('SELECT * FROM submissions WHERE id = ?')
    .bind(submissionId)
    .first<SubmissionRow>();
  if (!submission) throw new Error(`Submission ${submissionId} not found`);
  if (submission.status === 'completed' && submission.signed_pdf_key) {
    return { completed: true, signedPdfSize: submission.signed_pdf_size };
  }

  const submitters = await env.DB.prepare(
    'SELECT * FROM submitters WHERE submission_id = ? ORDER BY created_at ASC, rowid ASC',
  )
    .bind(submissionId)
    .all<SubmitterRow>();
  const list = submitters.results ?? [];
  if (list.length === 0 || list.some((s) => s.status !== 'completed')) {
    return { completed: false, signedPdfSize: null };
  }

  const fields = submissionFields(submission);
  const docs = snapshotDocuments(submission);
  if (docs.length === 0) throw new Error(`Submission ${submissionId} has no documents`);

  const documentsForFill = [];
  for (const doc of docs) {
    const object = await env.DOCS.get(doc.r2_key);
    if (!object) throw new Error(`Stored document ${doc.id} is missing for submission ${submissionId}`);
    documentsForFill.push({ id: doc.id, bytes: new Uint8Array(await object.arrayBuffer()) });
  }

  const values: FieldValues = {};
  for (const submitter of list) {
    Object.assign(values, safeJsonParse<FieldValues>(submitter.values_json, {}));
  }

  const eventsResult = await env.DB.prepare(
    'SELECT * FROM audit_events WHERE submission_id = ? ORDER BY created_at ASC, rowid ASC',
  )
    .bind(submissionId)
    .all<AuditRow>();
  const completedAt = nowIso();

  // Resolve uploaded image/file/stamp attachments referenced by signer values from R2.
  const attachmentRows = await loadSubmissionAttachments(env, submissionId);
  const attachments: Record<string, { id: string; bytes: Uint8Array; contentType: string; filename: string }> = {};
  for (const row of attachmentRows) {
    const object = await env.DOCS.get(row.r2_key);
    if (!object) continue;
    attachments[row.id] = {
      id: row.id,
      bytes: new Uint8Array(await object.arrayBuffer()),
      contentType: row.content_type,
      filename: row.filename,
    };
  }

  const bytes = await buildSignedPdf({
    documents: documentsForFill,
    fields,
    values,
    attachments,
    audit: {
      submissionId,
      submissionName: submission.name,
      templateName: submission.template_name,
      createdAt: submission.created_at,
      completedAt,
      submitters: list.map((s) => ({
        roleName: s.role_name,
        name: s.name,
        email: s.email,
        status: s.status,
        openedAt: s.opened_at,
        completedAt: s.completed_at,
        ip: s.ip,
      })),
      events: (eventsResult.results ?? []).map((e) => ({
        type: e.type,
        detail: e.detail,
        createdAt: e.created_at,
      })),
      sourceDocumentNames: docs.map((d) => d.name),
    },
  });

  const sha256 = await sha256Hex(bytes);
  const key = `submissions/${submissionId}/signed.pdf`;
  await env.DOCS.put(key, bytes, {
    httpMetadata: { contentType: 'application/pdf' },
    customMetadata: { submissionId, sha256 },
  });
  await env.DB.prepare(
    'UPDATE submissions SET status = ?, completed_at = ?, signed_pdf_key = ?, signed_pdf_sha256 = ?, signed_pdf_size = ? WHERE id = ?',
  )
    .bind('completed', completedAt, key, sha256, bytes.byteLength, submissionId)
    .run();
  await insertAudit(env, {
    submissionId,
    submitterId: null,
    type: 'document.generated',
    detail: `Final signed PDF generated (${bytes.byteLength} bytes, SHA-256 ${sha256.slice(0, 16)}…)`,
    ip: null,
    userAgent: null,
  });
  dispatchWebhooks(
    env,
    'submission.completed',
    serializeSubmissionForWebhook({
      id: submission.id,
      templateId: submission.template_id,
      templateName: submission.template_name,
      name: submission.name,
      status: 'completed',
      createdAt: submission.created_at,
      completedAt,
    }),
    waitUntil,
  );
  return { completed: true, signedPdfSize: bytes.byteLength };
}
