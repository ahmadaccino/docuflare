import type { Env } from './env';
import type { FieldValues, TemplateField } from '@shared/types';
import { finalizeSubmissionIfComplete } from './finalize';
import { nowIso } from './lib';
import { validateSubmitterValues } from './sign-validation';
import { insertAudit, submissionFields, type SubmissionRow, type SubmitterRow } from './store';

export type SignerSubmitResult =
  | { ok: true; submissionCompleted: boolean; downloadUrl: string | null }
  | { ok: false; status: 400 | 409; error: string; message: string; fieldUuid?: string };

function fieldHasValue(field: TemplateField, values: FieldValues): boolean {
  const value = values[field.id];
  if (!value) return false;
  switch (field.type) {
    case 'signature':
    case 'initials':
      return Boolean(value.imageDataUrl);
    case 'text':
    case 'date':
      return Boolean(value.text && value.text.trim().length > 0);
    case 'checkbox':
      return value.checked === true;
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
  },
): Promise<SignerSubmitResult> {
  const { submission, submitter } = input;
  if (submitter.status === 'completed') {
    return { ok: false, status: 409, error: 'already_completed', message: 'You have already submitted this document.' };
  }
  if (submission.status === 'completed') {
    return { ok: false, status: 409, error: 'already_completed', message: 'This document has already been completed.' };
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

  const finalize = await finalizeSubmissionIfComplete(env, submission.id);
  return {
    ok: true,
    submissionCompleted: finalize.completed,
    downloadUrl: finalize.completed ? `/api/sign/${submitter.token}/document/final` : null,
  };
}
