import type { Env } from './env';
import type { FieldValues, TemplateField } from '@shared/types';
import { trySendSigningEmail } from './email';
import { finalizeSubmissionIfComplete } from './finalize';
import { nowIso, safeJsonParse } from './lib';
import { syncPacketForSubmission } from './packets';
import type { TemplatePreferences } from '@shared/types';
import { validateSubmitterValues } from './sign-validation';
import {
  insertAudit,
  submissionFields,
  type SubmissionRow,
  type SubmitterRow,
} from './store';
import { publicOrigin } from './urls';
import { dispatchWebhooks, serializeSubmitterForWebhook, type WaitUntil } from './webhooks';

export type SignerSubmitResult =
  | { ok: true; submissionCompleted: boolean; downloadUrl: string | null }
  | { ok: false; status: 400 | 409; error: string; message: string; fieldUuid?: string };

export function fieldHasValue(field: TemplateField, values: FieldValues): boolean {
  const value = values[field.id];
  if (!value) return false;
  switch (field.type) {
    case 'signature':
    case 'initials':
      return Boolean(value.imageDataUrl);
    case 'text':
    case 'date':
    case 'number':
    case 'select':
    case 'radio':
    case 'cells':
    case 'phone':
      return Boolean(value.text && value.text.trim().length > 0);
    case 'checkbox':
      return value.checked === true;
    case 'multiple':
      return (value.selections ?? []).length > 0;
    case 'image':
    case 'stamp':
    case 'file':
      return (value.attachments ?? []).length > 0;
  }
}

export function signerFieldsFor(
  submission: SubmissionRow,
  submitter: SubmitterRow,
): TemplateField[] {
  return submissionFields(submission).filter(
    (field) => field.submitterId === submitter.template_submitter_id,
  );
}

/**
 * Whether this submitter may sign now. When the template preserves signing order, every earlier
 * submitter (by creation order) must already be completed.
 */
export async function isSubmitterAllowedToSign(
  env: Env,
  submission: SubmissionRow,
  submitter: SubmitterRow,
): Promise<boolean> {
  if (submission.status !== 'pending') return false;
  const preferences = safeJsonParse<TemplatePreferences>(submission.preferences_json ?? '{}', {});
  if (preferences.signingOrder !== 'preserved') return true;
  const result = await env.DB.prepare(
    "SELECT id FROM submitters WHERE submission_id = ? AND status != 'completed' ORDER BY created_at ASC, rowid ASC",
  )
    .bind(submission.id)
    .all<{ id: string }>();
  const firstPending = (result.results ?? [])[0];
  return !firstPending || firstPending.id === submitter.id;
}

/** Emails the next pending signer when a template preserves signing order. */
async function notifyNextSigner(
  env: Env,
  submission: SubmissionRow,
  origin: string | undefined,
  ip: string | null,
  userAgent: string | null,
  waitUntil?: WaitUntil,
): Promise<void> {
  if (!origin) return;
  const preferences = safeJsonParse<TemplatePreferences>(submission.preferences_json ?? '{}', {});
  if (preferences.signingOrder !== 'preserved') return;
  if (preferences.sendEmail === false) return;
  const next = await env.DB.prepare(
    "SELECT * FROM submitters WHERE submission_id = ? AND status != 'completed' ORDER BY created_at ASC, rowid ASC LIMIT 1",
  )
    .bind(submission.id)
    .first<SubmitterRow>();
  if (!next || !next.email) return;
  const url = `${origin}/sign/${next.token}`;
  const status = await trySendSigningEmail(env, {
    to: next.email,
    signerName: next.name,
    submissionName: submission.name,
    url,
    message: preferences.message,
    subject: preferences.subject,
  });
  await insertAudit(env, {
    submissionId: submission.id,
    submitterId: next.id,
    type: status === 'sent' ? 'link.sent' : 'link.created',
    detail:
      status === 'sent'
        ? `${next.role_name}: Signing link emailed to ${next.email} after the previous party completed`
        : `${next.role_name}: Signing order unlocked — share the signing link manually`,
    ip,
    userAgent,
  });
  void waitUntil;
}

/**
 * Single owner for completing a signer: validates values, marks the submitter completed,
 * records the audit event and generates the final PDF when the last signer finishes.
 * Used by both the JSON API (`/api/sign/:token/submit`) and the upstream-compatible form POST (`/s/:slug`).
 */
export async function submitSignerValues(
  env: Env,
  input: {
    submission: SubmissionRow;
    submitter: SubmitterRow;
    values: FieldValues;
    ip: string | null;
    userAgent: string | null;
    origin?: string;
    waitUntil?: WaitUntil;
  },
): Promise<SignerSubmitResult> {
  const { submission, submitter } = input;
  if (submitter.status === 'completed') {
    return { ok: false, status: 409, error: 'already_completed', message: 'You have already submitted this document.' };
  }
  if (submitter.status === 'declined' || submission.status === 'declined') {
    return { ok: false, status: 409, error: 'declined', message: 'Form has been declined.' };
  }
  if (submission.status === 'completed') {
    return { ok: false, status: 409, error: 'already_completed', message: 'This document has already been completed.' };
  }

  const allowed = await isSubmitterAllowedToSign(env, submission, submitter);
  if (!allowed) {
    return {
      ok: false,
      status: 409,
      error: 'awaiting_other_party',
      message: 'Awaiting completion by the other party.',
    };
  }

  const fields = signerFieldsFor(submission, submitter);
  if (fields.length === 0) {
    return { ok: false, status: 400, error: 'no_fields', message: 'There are no fields assigned to you on this document.' };
  }

  const validation = validateSubmitterValues(fields, input.values);
  if (!validation.ok) {
    const missing = fields.find((field) => field.required && !fieldHasValue(field, input.values));
    return {
      ok: false,
      status: 400,
      error: 'validation_error',
      message: validation.message,
      ...(missing ? { fieldUuid: missing.id } : {}),
    };
  }

  const now = nowIso();
  const fieldCount = Object.keys(validation.values).length;
  await env.DB.prepare(
    "UPDATE submitters SET status = 'completed', values_json = ?, completed_at = ?, ip = ?, user_agent = ? WHERE id = ? AND status != 'completed'",
  )
    .bind(JSON.stringify(validation.values), now, input.ip, input.userAgent, submitter.id)
    .run();
  await insertAudit(env, {
    submissionId: submission.id,
    submitterId: submitter.id,
    type: 'submitter.completed',
    detail: `${submitter.role_name}: ${submitter.name} signed (${fieldCount} field${fieldCount === 1 ? '' : 's'} completed)`,
    ip: input.ip,
    userAgent: input.userAgent,
  });

  dispatchWebhooks(
    env,
    'form.completed',
    serializeSubmitterForWebhook({
      id: submitter.id,
      submissionId: submission.id,
      roleName: submitter.role_name,
      name: submitter.name,
      email: submitter.email,
      token: submitter.token,
      status: 'completed',
      origin: publicOrigin(env, input.origin),
    }),
    input.waitUntil,
  );

  const finalize = await finalizeSubmissionIfComplete(env, submission.id, {
    origin: input.origin,
    waitUntil: input.waitUntil,
  });

  await syncPacketForSubmission(env, submission.id, { origin: input.origin, waitUntil: input.waitUntil });

  if (!finalize.completed) {
    await notifyNextSigner(env, submission, input.origin, input.ip, input.userAgent, input.waitUntil);
  }

  return {
    ok: true,
    submissionCompleted: finalize.completed,
    downloadUrl: finalize.completed ? `/api/sign/${submitter.token}/document/final` : null,
  };
}
