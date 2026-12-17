import type { Env } from './env';
import type {
  AuditEvent,
  DocumentMeta,
  FieldValues,
  SubmissionDetail,
  SubmissionStatus,
  SubmissionSubmitter,
  SubmitterStatus,
  TemplateField,
} from '@shared/types';
import { newId, nowIso, safeJsonParse } from './lib';

export interface SubmissionRow {
  id: string;
  template_id: string;
  template_name: string;
  name: string;
  status: SubmissionStatus;
  fields_json: string;
  submitters_json: string;
  documents_json: string;
  signed_pdf_key: string | null;
  signed_pdf_sha256: string | null;
  signed_pdf_size: number | null;
  created_at: string;
  completed_at: string | null;
  declined_at?: string | null;
  decline_reason?: string | null;
  archived_at?: string | null;
  preferences_json?: string | null;
}

export interface SignerAttachmentRow {
  id: string;
  submission_id: string;
  submitter_id: string;
  r2_key: string;
  filename: string;
  content_type: string;
  created_at: string;
}

export interface SubmitterRow {
  id: string;
  submission_id: string;
  template_submitter_id: string | null;
  role_name: string;
  name: string;
  email: string | null;
  token: string;
  status: SubmitterStatus;
  values_json: string;
  opened_at: string | null;
  completed_at: string | null;
  declined_at?: string | null;
  decline_reason?: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface AuditRow {
  id: string;
  submission_id: string;
  submitter_id: string | null;
  type: string;
  detail: string;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface SnapshotDocument {
  id: string;
  name: string;
  r2_key: string;
  pageCount: number;
  size: number;
}

export function snapshotDocuments(submission: SubmissionRow): SnapshotDocument[] {
  return safeJsonParse<SnapshotDocument[]>(submission.documents_json, []);
}

export function documentsMeta(submission: SubmissionRow): DocumentMeta[] {
  return snapshotDocuments(submission).map((doc) => ({
    id: doc.id,
    name: doc.name,
    pageCount: doc.pageCount,
    size: doc.size,
  }));
}

export function submissionFields(submission: SubmissionRow): TemplateField[] {
  return safeJsonParse<TemplateField[]>(submission.fields_json, []);
}

export function toSubmitter(row: SubmitterRow): SubmissionSubmitter {
  return {
    id: row.id,
    templateSubmitterId: row.template_submitter_id ?? undefined,
    roleName: row.role_name,
    name: row.name,
    email: row.email,
    token: row.token,
    status: row.status,
    openedAt: row.opened_at,
    completedAt: row.completed_at,
    declinedAt: row.declined_at ?? null,
    declineReason: row.decline_reason ?? null,
    values: safeJsonParse<FieldValues>(row.values_json, {}),
  };
}

export function toAuditEvent(row: AuditRow): AuditEvent {
  return {
    id: row.id,
    submissionId: row.submission_id,
    submitterId: row.submitter_id,
    type: row.type,
    detail: row.detail,
    ip: row.ip,
    userAgent: row.user_agent,
    createdAt: row.created_at,
  };
}

export function toSubmissionDetail(
  submission: SubmissionRow,
  submitters: SubmitterRow[],
  events: AuditRow[],
): SubmissionDetail {
  return {
    id: submission.id,
    templateId: submission.template_id,
    templateName: submission.template_name,
    name: submission.name,
    status: submission.status,
    createdAt: submission.created_at,
    completedAt: submission.completed_at,
    declinedAt: submission.declined_at ?? null,
    declineReason: submission.decline_reason ?? null,
    documents: documentsMeta(submission),
    fields: submissionFields(submission),
    submitters: submitters.map(toSubmitter),
    events: events.map(toAuditEvent),
    hasSignedPdf: Boolean(submission.signed_pdf_key),
    signedPdfSize: submission.signed_pdf_size,
    archivedAt: submission.archived_at ?? null,
  };
}

export async function insertAudit(
  env: Env,
  input: {
    submissionId: string;
    submitterId: string | null;
    type: string;
    detail: string;
    ip: string | null;
    userAgent: string | null;
  },
): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO audit_events (id, submission_id, submitter_id, type, detail, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      newId(),
      input.submissionId,
      input.submitterId,
      input.type,
      input.detail,
      input.ip,
      input.userAgent ? input.userAgent.slice(0, 300) : null,
      nowIso(),
    )
    .run();
}

export async function loadSubmissionAttachments(env: Env, submissionId: string): Promise<SignerAttachmentRow[]> {
  const result = await env.DB.prepare(
    'SELECT * FROM signer_attachments WHERE submission_id = ? ORDER BY created_at ASC, rowid ASC',
  )
    .bind(submissionId)
    .all<SignerAttachmentRow>();
  return result.results ?? [];
}

export async function loadSubmissionBundle(
  env: Env,
  submissionId: string,
): Promise<{ submission: SubmissionRow; submitters: SubmitterRow[]; events: AuditRow[] } | null> {
  const submission = await env.DB.prepare('SELECT * FROM submissions WHERE id = ?')
    .bind(submissionId)
    .first<SubmissionRow>();
  if (!submission) return null;
  const [submitters, events] = await Promise.all([
    env.DB.prepare('SELECT * FROM submitters WHERE submission_id = ? ORDER BY created_at ASC, rowid ASC')
      .bind(submissionId)
      .all<SubmitterRow>(),
    env.DB.prepare('SELECT * FROM audit_events WHERE submission_id = ? ORDER BY created_at ASC, rowid ASC')
      .bind(submissionId)
      .all<AuditRow>(),
  ]);
  return { submission, submitters: submitters.results ?? [], events: events.results ?? [] };
}
