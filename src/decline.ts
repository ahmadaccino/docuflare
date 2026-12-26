import type { Env } from './env';
import type { SubmitterStatus } from '@shared/types';
import { isEmailConfigured, sendDeclineNotifications } from './email';
import { nowIso } from './lib';
import { syncPacketForSubmission } from './packets';
import { insertAudit, type SubmissionRow, type SubmitterRow } from './store';
import { publicOrigin } from './urls';
import { dispatchWebhooks, serializeSubmitterForWebhook, type WaitUntil } from './webhooks';

export type DeclineResult =
  | { ok: true }
  | { ok: false; status: 400 | 409; error: string; message: string };

/**
 * Single owner for a signer declining a submission (upstream SubmitFormDeclineController):
 * marks the submitter declined, stops the submission (status 'declined'), clears the submitter's
 * values (upstream resets to defaults), records the audit event, fires `form.declined`, and sends
 * decline notification emails when email is configured.
 */
export async function declineSubmitter(
  env: Env,
  input: {
    submission: SubmissionRow;
    submitter: SubmitterRow;
    reason: string;
    ip: string | null;
    userAgent: string | null;
    origin?: string;
    waitUntil?: WaitUntil;
  },
): Promise<DeclineResult> {
  const { submission, submitter } = input;
  const reason = input.reason.trim().slice(0, 2000);
  if (submitter.status === 'declined' || submission.status === 'declined') {
    return { ok: false, status: 409, error: 'already_declined', message: 'Form has been declined.' };
  }
  if (submitter.status === 'completed') {
    return { ok: false, status: 409, error: 'already_completed', message: 'You have already submitted this document.' };
  }
  if (submission.status === 'completed') {
    return { ok: false, status: 409, error: 'already_completed', message: 'This document has already been completed.' };
  }
  if (submission.archived_at) {
    return { ok: false, status: 409, error: 'archived', message: 'Form has been archived.' };
  }

  const now = nowIso();
  await env.DB.prepare(
    "UPDATE submitters SET status = 'declined', declined_at = ?, decline_reason = ?, values_json = '{}' WHERE id = ? AND status NOT IN ('completed', 'declined')",
  )
    .bind(now, reason || null, submitter.id)
    .run();
  await env.DB.prepare(
    "UPDATE submissions SET status = 'declined', declined_at = ?, decline_reason = ? WHERE id = ? AND status = 'pending'",
  )
    .bind(now, reason || null, submission.id)
    .run();

  await insertAudit(env, {
    submissionId: submission.id,
    submitterId: submitter.id,
    type: 'decline_form',
    detail: reason
      ? `${submitter.role_name}: ${submitter.name} declined the document: ${reason}`
      : `${submitter.role_name}: ${submitter.name} declined the document`,
    ip: input.ip,
    userAgent: input.userAgent,
  });

  dispatchWebhooks(
    env,
    'form.declined',
    serializeSubmitterForWebhook({
      id: submitter.id,
      submissionId: submission.id,
      roleName: submitter.role_name,
      name: submitter.name,
      email: submitter.email,
      token: submitter.token,
      status: 'declined' as SubmitterStatus,
      declinedAt: now,
      declineReason: reason || null,
      origin: publicOrigin(env, input.origin),
    }),
    input.waitUntil,
  );

  await syncPacketForSubmission(env, submission.id, { origin: input.origin, waitUntil: input.waitUntil });

  if (input.origin) {
    try {
      const submittersResult = await env.DB.prepare(
        'SELECT * FROM submitters WHERE submission_id = ? ORDER BY created_at ASC, rowid ASC',
      )
        .bind(submission.id)
        .all<SubmitterRow>();
      const submitters = submittersResult.results ?? [];
      if (await isEmailConfigured(env)) {
        const results = await sendDeclineNotifications(env, {
          origin: input.origin,
          submissionId: submission.id,
          submissionName: submission.name,
          submitters: submitters.map((row) => ({
            name: row.name,
            email: row.email,
            token: row.token,
            roleName: row.role_name,
          })),
          declinerName: submitter.name,
          declinerToken: submitter.token,
          reason,
        });
        for (const result of results) {
          if (result.status === 'sent') {
            await insertAudit(env, {
              submissionId: submission.id,
              submitterId: null,
              type: 'email.sent',
              detail: `${result.role}: Decline notification emailed to ${result.to}`,
              ip: input.ip,
              userAgent: input.userAgent,
            });
          } else if (result.status === 'failed') {
            await insertAudit(env, {
              submissionId: submission.id,
              submitterId: null,
              type: 'email.failed',
              detail: `${result.role}: Decline notification to ${result.to} failed — ${result.error ?? 'unknown error'}`,
              ip: input.ip,
              userAgent: input.userAgent,
            });
          }
        }
      } else {
        await insertAudit(env, {
          submissionId: submission.id,
          submitterId: null,
          type: 'email.not_configured',
          detail: 'Email not configured — decline notification not sent; share the submission link manually',
          ip: input.ip,
          userAgent: input.userAgent,
        });
      }
    } catch (error) {
      await insertAudit(env, {
        submissionId: submission.id,
        submitterId: null,
        type: 'email.failed',
        detail: `Decline notification failed — ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}`,
        ip: input.ip,
        userAgent: input.userAgent,
      }).catch(() => undefined);
    }
  }

  return { ok: true };
}
