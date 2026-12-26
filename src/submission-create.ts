import type { Env } from './env';
import type { SignerLink, TemplateField, TemplatePreferences, TemplateSubmitter } from '@shared/types';
import { sendSigningEmail } from './email';
import { newId, nowIso, randomToken, safeJsonParse } from './lib';
import { insertAudit } from './store';
import { templatePreferences, type DocumentRow, type TemplateRow } from './routes/templates';
import { dispatchWebhooks, serializeSubmissionForWebhook, type WaitUntil } from './webhooks';

export type CreateSubmissionResult =
  | { ok: true; submissionId: string; submissionName: string; links: SignerLink[] }
  | { ok: false; status: 400 | 404; error: string; message: string };

/**
 * Creates a submission snapshot from a template, one submitter per template signer role, and
 * per-signer signing links (attempting email delivery when the optional binding is configured).
 * Shared by the JSON API, the REST API and the upstream-compatible send form.
 */
export async function createSubmission(
  env: Env,
  input: {
    templateId: string;
    name?: string;
    submitters: Array<{ submitterId: string; name: string; email?: string }>;
    origin: string;
    ip: string | null;
    userAgent: string | null;
    preferences?: Partial<TemplatePreferences>;
    /** Send invitation emails (default true). When false links are created without emailing. */
    sendEmail?: boolean;
    waitUntil?: WaitUntil;
  },
): Promise<CreateSubmissionResult> {
  const template = await env.DB.prepare('SELECT * FROM templates WHERE id = ?')
    .bind(input.templateId)
    .first<TemplateRow>();
  if (!template) return { ok: false, status: 404, error: 'not_found', message: 'Template not found' };
  if (template.archived_at) {
    return { ok: false, status: 400, error: 'template_archived', message: 'This template is archived. Restore it before sending.' };
  }

  const docsResult = await env.DB.prepare('SELECT * FROM documents WHERE template_id = ? ORDER BY created_at ASC')
    .bind(template.id)
    .all<DocumentRow>();
  const docs = docsResult.results ?? [];
  const fields = safeJsonParse<TemplateField[]>(template.fields_json, []);
  const roles = safeJsonParse<TemplateSubmitter[]>(template.submitters_json, []);
  if (docs.length === 0) {
    return { ok: false, status: 400, error: 'template_incomplete', message: 'Upload at least one PDF before sending this template' };
  }
  if (fields.length === 0) {
    return { ok: false, status: 400, error: 'template_incomplete', message: 'Place at least one field before sending this template' };
  }
  if (roles.length === 0) {
    return { ok: false, status: 400, error: 'template_incomplete', message: 'Add at least one signer before sending this template' };
  }

  const inputByRole = new Map(input.submitters.map((submitter) => [submitter.submitterId, submitter]));
  if (inputByRole.size !== roles.length || roles.some((role) => !inputByRole.has(role.id))) {
    return { ok: false, status: 400, error: 'validation_error', message: 'Provide a name for each signer role in this template' };
  }
  const preferences: TemplatePreferences = {
    ...templatePreferences(template),
    ...(input.preferences ?? {}),
  };
  const sendEmail = input.sendEmail !== false;
  preferences.sendEmail = sendEmail;
  const submissionId = newId();
  const now = nowIso();
  const submissionName = input.name?.trim() || template.name;
  const snapshotDocs = docs.map((doc) => ({
    id: doc.id,
    name: doc.name,
    r2_key: doc.r2_key,
    pageCount: doc.page_count,
    size: doc.size,
  }));

  await env.DB.prepare(
    `INSERT INTO submissions (id, template_id, template_name, name, status, fields_json, submitters_json, documents_json, preferences_json, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
  )
    .bind(
      submissionId,
      template.id,
      template.name,
      submissionName,
      template.fields_json,
      template.submitters_json,
      JSON.stringify(snapshotDocs),
      JSON.stringify(preferences),
      now,
    )
    .run();

  await insertAudit(env, {
    submissionId,
    submitterId: null,
    type: 'submission.created',
    detail: `Submission created from template "${template.name}"`,
    ip: input.ip,
    userAgent: input.userAgent,
  });

  dispatchWebhooks(
    env,
    'submission.created',
    serializeSubmissionForWebhook({
      id: submissionId,
      templateId: template.id,
      templateName: template.name,
      name: submissionName,
      status: 'pending',
      createdAt: now,
      completedAt: null,
      origin: input.origin,
    }),
    input.waitUntil,
  );

  const links: SignerLink[] = [];
  const preserveOrder = preferences.signingOrder === 'preserved';
  let roleIndex = 0;
  for (const role of roles) {
    const index = roleIndex++;
    const submitterInput = inputByRole.get(role.id)!;
    const email = submitterInput.email?.trim() ? submitterInput.email.trim().toLowerCase() : null;
    const submitterId = newId();
    const token = randomToken(24);
    const link = `${input.origin}/sign/${token}`;

    await env.DB.prepare(
      `INSERT INTO submitters (id, submission_id, template_submitter_id, role_name, name, email, token, status, values_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '{}', ?)`,
    )
      .bind(submitterId, submissionId, role.id, role.role, submitterInput.name, email, token, now)
      .run();

    const deferred = preserveOrder && index > 0;
    let emailStatus: SignerLink['emailStatus'];
    let messageId: string | undefined;
    if (deferred) {
      emailStatus = 'deferred';
    } else if (!sendEmail) {
      emailStatus = 'skipped';
    } else if (email) {
      const sent = await sendSigningEmail(env, {
        to: email,
        signerName: submitterInput.name,
        submissionName,
        url: link,
        message: preferences.message,
        subject: preferences.subject,
      });
      emailStatus = sent.status;
      messageId = sent.messageId;
    } else {
      emailStatus = 'not_configured';
    }

    const detail = deferred
      ? `Signing link created — awaits completion by the previous party (order preserved)`
      : emailStatus === 'sent'
        ? `Signing link emailed to ${email}`
        : emailStatus === 'failed'
          ? `Email to ${email ?? 'signer'} failed — share the signing link manually`
          : emailStatus === 'skipped'
            ? 'Signing link created — email sending disabled'
            : 'Signing link created — email not configured, share manually';
    await insertAudit(env, {
      submissionId,
      submitterId,
      type: emailStatus === 'sent' ? 'link.sent' : 'link.created',
      detail: `${role.role}: ${detail}`,
      ip: input.ip,
      userAgent: input.userAgent,
    });

    links.push({
      submitterId,
      roleName: role.role,
      name: submitterInput.name,
      email,
      token,
      url: link,
      emailStatus,
      ...(messageId ? { messageId } : {}),
    });
  }

  return { ok: true, submissionId, submissionName, links };
}
