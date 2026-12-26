import type { Env } from './env';

/** Takes a submission out of its packet, removing the packet with its last document. */
async function detachFromPacket(env: Env, submissionId: string): Promise<void> {
  const item = await env.DB.prepare('SELECT id, packet_id FROM signing_packet_items WHERE submission_id = ?')
    .bind(submissionId)
    .first<{ id: string; packet_id: string }>();
  if (!item) return;
  await env.DB.prepare('DELETE FROM signing_packet_signer_items WHERE packet_item_id = ?').bind(item.id).run();
  await env.DB.prepare('DELETE FROM signing_packet_items WHERE id = ?').bind(item.id).run();
  const isEmpty = 'NOT EXISTS (SELECT 1 FROM signing_packet_items WHERE packet_id = ?1)';
  await env.DB.prepare(`DELETE FROM signing_packet_signers WHERE packet_id = ?1 AND ${isEmpty}`).bind(item.packet_id).run();
  await env.DB.prepare(`DELETE FROM signing_packets WHERE id = ?1 AND ${isEmpty}`).bind(item.packet_id).run();
}

/** Permanently deletes a submission and all of its rows/R2 objects (signed PDF, attachments). */
export async function deleteSubmissionCascade(env: Env, submissionId: string): Promise<void> {
  const submission = await env.DB.prepare('SELECT signed_pdf_key FROM submissions WHERE id = ?')
    .bind(submissionId)
    .first<{ signed_pdf_key: string | null }>();
  const attachments = await env.DB.prepare('SELECT r2_key FROM signer_attachments WHERE submission_id = ?')
    .bind(submissionId)
    .all<{ r2_key: string }>();
  await Promise.all([
    ...(attachments.results ?? []).map((row) => env.DOCS.delete(row.r2_key).catch(() => undefined)),
    submission?.signed_pdf_key ? env.DOCS.delete(submission.signed_pdf_key).catch(() => undefined) : Promise.resolve(),
  ]);
  await detachFromPacket(env, submissionId);
  await env.DB.prepare('DELETE FROM signer_attachments WHERE submission_id = ?').bind(submissionId).run();
  await env.DB.prepare('DELETE FROM audit_events WHERE submission_id = ?').bind(submissionId).run();
  await env.DB.prepare('DELETE FROM submitters WHERE submission_id = ?').bind(submissionId).run();
  await env.DB.prepare('DELETE FROM submissions WHERE id = ?').bind(submissionId).run();
}

/** Permanently deletes a template, its documents (R2 + rows) and its submissions. */
export async function deleteTemplateCascade(env: Env, templateId: string): Promise<void> {
  const docs = await env.DB.prepare('SELECT id, r2_key FROM documents WHERE template_id = ?')
    .bind(templateId)
    .all<{ id: string; r2_key: string }>();
  const submissions = await env.DB.prepare('SELECT id FROM submissions WHERE template_id = ?')
    .bind(templateId)
    .all<{ id: string }>();
  for (const submission of submissions.results ?? []) {
    await deleteSubmissionCascade(env, submission.id);
  }
  await Promise.all((docs.results ?? []).map((doc) => env.DOCS.delete(doc.r2_key).catch(() => undefined)));
  await env.DB.prepare('DELETE FROM documents WHERE template_id = ?').bind(templateId).run();
  await env.DB.prepare('DELETE FROM templates WHERE id = ?').bind(templateId).run();
}
