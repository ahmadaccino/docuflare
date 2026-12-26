import type { SubmissionStatus, SubmitterStatus } from '@shared/types';
import { sendPacketEmail, type EmailSendResult } from './email';
import type { Env } from './env';
import { newId, nowIso, randomToken } from './lib';
import { createSubmission } from './submission-create';
import { packetSigningUrl, packetUrl, publicOrigin, signedDocumentUrl } from './urls';
import { dispatchWebhooks, type WaitUntil } from './webhooks';

/**
 * A packet groups ordinary submissions behind one link per signer. Submissions and submitters stay
 * the source of truth: packet status and progress are always derived from them.
 */
export type PacketStatus = 'pending' | 'completed' | 'declined';

export interface PacketRow {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
  completed_at: string | null;
}

interface PacketSignerRow {
  id: string;
  packet_id: string;
  token: string;
  name: string;
  email: string | null;
  role: string;
  position: number;
  status: PacketStatus;
  completed_at: string | null;
}

export interface PacketDocument {
  itemId: string;
  position: number;
  title: string;
  submissionId: string;
  status: SubmissionStatus;
  hasSignedPdf: boolean;
}

/** One document from one signer's point of view. */
export interface PacketSignerItem extends PacketDocument {
  submitterId: string;
  submitterToken: string;
  /** What this signer still has to do: a document declined by anyone needs no more action. */
  state: PacketStatus;
}

export interface PacketSigner {
  id: string;
  token: string;
  name: string;
  email: string | null;
  role: string;
  storedStatus: PacketStatus;
  status: PacketStatus;
  items: PacketSignerItem[];
}

export interface Packet {
  id: string;
  name: string;
  createdBy: string;
  createdAt: string;
  completedAt: string | null;
  status: PacketStatus;
  documents: PacketDocument[];
  signers: PacketSigner[];
}

export interface PacketContext {
  origin?: string;
  waitUntil?: WaitUntil;
}

export function countCompleted(items: Array<{ status: string }>): number {
  return items.filter((item) => item.status === 'completed').length;
}

/** `declined` as soon as any document is declined: such a packet can never fully complete. */
function packetStatus(documents: PacketDocument[]): PacketStatus {
  if (documents.some((document) => document.status === 'declined')) return 'declined';
  return documents.length > 0 && documents.every((document) => document.status === 'completed') ? 'completed' : 'pending';
}

/** `pending` while the signer has documents left, even when one was already declined. */
function signerStatus(items: PacketSignerItem[]): PacketStatus {
  if (items.some((item) => item.state === 'pending')) return 'pending';
  return items.some((item) => item.state === 'declined') ? 'declined' : 'completed';
}

export async function loadPacket(env: Env, packetId: string): Promise<Packet | null> {
  const row = await env.DB.prepare('SELECT * FROM signing_packets WHERE id = ?').bind(packetId).first<PacketRow>();
  if (!row) return null;
  const [documentRows, signerRows, linkRows] = await Promise.all([
    env.DB.prepare(
      `SELECT i.id, i.position, i.title, i.submission_id, s.status, s.signed_pdf_key
         FROM signing_packet_items i JOIN submissions s ON s.id = i.submission_id
        WHERE i.packet_id = ? ORDER BY i.position`,
    )
      .bind(packetId)
      .all<{ id: string; position: number; title: string; submission_id: string; status: SubmissionStatus; signed_pdf_key: string | null }>(),
    env.DB.prepare('SELECT * FROM signing_packet_signers WHERE packet_id = ? ORDER BY position').bind(packetId).all<PacketSignerRow>(),
    env.DB.prepare(
      `SELECT l.packet_signer_id, l.packet_item_id, p.id AS submitter_id, p.token, p.status
         FROM signing_packet_signer_items l
         JOIN signing_packet_items i ON i.id = l.packet_item_id
         JOIN submitters p ON p.id = l.submitter_id
        WHERE i.packet_id = ? ORDER BY l.position`,
    )
      .bind(packetId)
      .all<{ packet_signer_id: string; packet_item_id: string; submitter_id: string; token: string; status: SubmitterStatus }>(),
  ]);

  const documents = (documentRows.results ?? []).map((item) => ({
    itemId: item.id,
    position: item.position,
    title: item.title,
    submissionId: item.submission_id,
    status: item.status,
    hasSignedPdf: item.status === 'completed' && Boolean(item.signed_pdf_key),
  }));
  const documentById = new Map(documents.map((document) => [document.itemId, document]));
  const signers = (signerRows.results ?? []).map((signer) => {
    const items = (linkRows.results ?? []).flatMap((link): PacketSignerItem[] => {
      const document = documentById.get(link.packet_item_id);
      if (link.packet_signer_id !== signer.id || !document) return [];
      const state =
        document.status === 'declined' || link.status === 'declined'
          ? 'declined'
          : link.status === 'completed'
            ? 'completed'
            : 'pending';
      return [{ ...document, submitterId: link.submitter_id, submitterToken: link.token, state }];
    });
    return {
      id: signer.id,
      token: signer.token,
      name: signer.name,
      email: signer.email,
      role: signer.role,
      storedStatus: signer.status,
      status: signerStatus(items),
      items,
    };
  });
  return {
    id: row.id,
    name: row.name,
    createdBy: row.created_by,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    status: packetStatus(documents),
    documents,
    signers,
  };
}

export async function loadPacketByToken(env: Env, token: string): Promise<{ packet: Packet; signer: PacketSigner } | null> {
  const row = await env.DB.prepare('SELECT packet_id FROM signing_packet_signers WHERE token = ?')
    .bind(token)
    .first<{ packet_id: string }>();
  const packet = row && (await loadPacket(env, row.packet_id));
  const signer = packet?.signers.find((candidate) => candidate.token === token);
  return packet && signer && signer.items.length > 0 ? { packet, signer } : null;
}

export interface PacketSummary extends PacketRow {
  status: PacketStatus;
  total_documents: number;
  completed_documents: number;
}

const SUMMARIES = `
  WITH counted AS (
    SELECT p.*, COUNT(*) AS total_documents,
           SUM(s.status = 'completed') AS completed_documents,
           SUM(s.status = 'declined') AS declined_documents
      FROM signing_packets p
      JOIN signing_packet_items i ON i.packet_id = p.id
      JOIN submissions s ON s.id = i.submission_id
     WHERE p.created_by = ?
     GROUP BY p.id
  ), summaries AS (
    SELECT *, CASE WHEN declined_documents > 0 THEN 'declined'
                   WHEN completed_documents = total_documents THEN 'completed'
                   ELSE 'pending' END AS status
      FROM counted
  )`;

export async function listPackets(
  env: Env,
  input: { userId: string; status?: PacketStatus; limit: number },
): Promise<{ total: number; packets: PacketSummary[] }> {
  const where = input.status ? 'WHERE status = ?' : '';
  const bindings = input.status ? [input.userId, input.status] : [input.userId];
  const [rows, total] = await Promise.all([
    env.DB.prepare(`${SUMMARIES} SELECT * FROM summaries ${where} ORDER BY created_at DESC LIMIT ?`)
      .bind(...bindings, input.limit)
      .all<PacketSummary>(),
    env.DB.prepare(`${SUMMARIES} SELECT COUNT(*) AS count FROM summaries ${where}`)
      .bind(...bindings)
      .first<{ count: number }>(),
  ]);
  return { total: total?.count ?? 0, packets: rows.results ?? [] };
}

export interface PacketBadge {
  packetId: string;
  name: string;
}

/** Packet membership for submission lists, keyed by submission id. */
export async function packetBadges(env: Env, submissionIds: string[]): Promise<Map<string, PacketBadge>> {
  if (submissionIds.length === 0) return new Map();
  const rows = await env.DB.prepare(
    `SELECT i.submission_id, p.id, p.name FROM signing_packet_items i JOIN signing_packets p ON p.id = i.packet_id
      WHERE i.submission_id IN (SELECT value FROM json_each(?))`,
  )
    .bind(JSON.stringify(submissionIds))
    .all<{ submission_id: string; id: string; name: string }>();
  return new Map((rows.results ?? []).map((row) => [row.submission_id, { packetId: row.id, name: row.name }]));
}

/** The packet signer behind a submitter, when that submitter's document was sent in a packet. */
export async function packetSignerForSubmitter(
  env: Env,
  submitterId: string,
): Promise<{ packet: Packet; signer: PacketSigner } | null> {
  const row = await env.DB.prepare(
    `SELECT s.token FROM signing_packet_signer_items l JOIN signing_packet_signers s ON s.id = l.packet_signer_id
      WHERE l.submitter_id = ?`,
  )
    .bind(submitterId)
    .first<{ token: string }>();
  return row ? loadPacketByToken(env, row.token) : null;
}

export function emailPacketSigner(env: Env, packet: Packet, signer: PacketSigner, origin: string): Promise<EmailSendResult> {
  if (!signer.email) return Promise.resolve({ status: 'not_configured' });
  return sendPacketEmail(env, {
    to: signer.email,
    signerName: signer.name,
    packetName: packet.name,
    documentTitles: signer.items.map((item) => item.title),
    url: packetSigningUrl(origin, signer.token),
  });
}

/* ------------------------------------------------------------------ */
/* Creation                                                            */
/* ------------------------------------------------------------------ */

/** Inserts many rows with one bound parameter, well under D1's per-statement parameter limit. */
async function insertRows(env: Env, table: string, rows: Array<Record<string, string | number | null>>): Promise<void> {
  if (rows.length === 0) return;
  const columns = Object.keys(rows[0]!);
  await env.DB.prepare(
    `INSERT INTO ${table} (${columns.join(', ')})
     SELECT ${columns.map((column) => `json_extract(value, '$.${column}')`).join(', ')} FROM json_each(?)`,
  )
    .bind(JSON.stringify(rows))
    .run();
}

async function deletePacketRows(env: Env, packetId: string): Promise<void> {
  await env.DB.prepare(
    'DELETE FROM signing_packet_signer_items WHERE packet_item_id IN (SELECT id FROM signing_packet_items WHERE packet_id = ?)',
  )
    .bind(packetId)
    .run();
  await env.DB.prepare('DELETE FROM signing_packet_items WHERE packet_id = ?').bind(packetId).run();
  await env.DB.prepare('DELETE FROM signing_packet_signers WHERE packet_id = ?').bind(packetId).run();
  await env.DB.prepare('DELETE FROM signing_packets WHERE id = ?').bind(packetId).run();
}

export interface CreatePacketInput extends PacketContext {
  name: string;
  createdBy: string;
  /** One template per document, each with one role per signer in signer order. */
  documents: Array<{ templateId: string; title: string; roleIds: string[] }>;
  signers: Array<{ name: string; email: string; role: string }>;
  signingOrder: 'preserved' | 'any';
  sendEmail: boolean;
  origin: string;
  ip: string | null;
  userAgent: string | null;
}

/**
 * Creates one submission per document, groups them and emails each signer once. On failure the packet
 * rows are removed; the caller owns the templates, and deleting those removes the submissions.
 */
export async function createPacket(
  env: Env,
  input: CreatePacketInput,
): Promise<{ packet: Packet; emails: Map<string, EmailSendResult> }> {
  const packetId = newId();
  const now = nowIso();
  const items: Array<{ id: string; submissionId: string; submitterIds: string[]; title: string }> = [];
  for (const document of input.documents) {
    const created = await createSubmission(env, {
      templateId: document.templateId,
      name: document.title,
      submitters: input.signers.map((signer, index) => ({
        submitterId: document.roleIds[index]!,
        name: signer.name,
        email: signer.email,
      })),
      origin: input.origin,
      ip: input.ip,
      userAgent: input.userAgent,
      preferences: { signingOrder: input.signingOrder },
      // The packet sends one email per signer instead.
      sendEmail: false,
      waitUntil: input.waitUntil,
    });
    if (!created.ok) throw new Error(`Packet document could not be created: ${created.message}`);
    items.push({
      id: newId(),
      submissionId: created.submissionId,
      submitterIds: created.links.map((link) => link.submitterId),
      title: document.title,
    });
  }

  const signers = input.signers.map((signer) => ({ ...signer, id: newId(), token: randomToken(24) }));
  let packet: Packet | null;
  try {
    await insertRows(env, 'signing_packets', [
      { id: packetId, name: input.name, created_by: input.createdBy, created_at: now },
    ]);
    await insertRows(
      env,
      'signing_packet_items',
      items.map((item, index) => ({
        id: item.id,
        packet_id: packetId,
        submission_id: item.submissionId,
        position: index + 1,
        title: item.title,
        created_at: now,
      })),
    );
    await insertRows(
      env,
      'signing_packet_signers',
      signers.map((signer, index) => ({
        id: signer.id,
        packet_id: packetId,
        token: signer.token,
        name: signer.name,
        email: signer.email.toLowerCase(),
        role: signer.role,
        position: index + 1,
        status: 'pending',
        created_at: now,
      })),
    );
    await insertRows(
      env,
      'signing_packet_signer_items',
      signers.flatMap((signer, signerIndex) =>
        items.map((item, index) => ({
          id: newId(),
          packet_signer_id: signer.id,
          packet_item_id: item.id,
          submitter_id: item.submitterIds[signerIndex]!,
          position: index + 1,
        })),
      ),
    );
    packet = await loadPacket(env, packetId);
    if (!packet) throw new Error(`Packet ${packetId} was not stored`);
  } catch (error) {
    await deletePacketRows(env, packetId);
    throw error;
  }

  dispatchWebhooks(
    env,
    'packet.created',
    {
      id: packet.id,
      name: packet.name,
      status: packet.status,
      created_at: packet.createdAt,
      packet_url: packetUrl(publicOrigin(env, input.origin), packet.id),
      documents: packet.documents.map(({ position, title, submissionId }) => ({ position, title, submission_id: submissionId })),
      signers: packet.signers.map(({ name, email, role }) => ({ name, email, role })),
    },
    input.waitUntil,
  );

  const emails = new Map<string, EmailSendResult>();
  for (const signer of packet.signers) {
    emails.set(signer.id, input.sendEmail ? await emailPacketSigner(env, packet, signer, input.origin) : { status: 'skipped' });
  }
  await recordPacketEmails(env, packet, emails, input);
  return { packet, emails };
}

/** Notes the packet email in every document's own audit trail. The emails are already out, so never throws. */
async function recordPacketEmails(
  env: Env,
  packet: Packet,
  emails: Map<string, EmailSendResult>,
  client: { ip: string | null; userAgent: string | null },
): Promise<void> {
  const now = nowIso();
  const events = packet.signers.flatMap((signer) => {
    const status = emails.get(signer.id)?.status;
    if (status !== 'sent' && status !== 'failed') return [];
    return signer.items.map((item) => ({
      id: newId(),
      submission_id: item.submissionId,
      submitter_id: item.submitterId,
      type: status === 'sent' ? 'link.sent' : 'email.failed',
      detail:
        status === 'sent'
          ? `${signer.role}: Packet link for "${packet.name}" emailed to ${signer.email}`
          : `${signer.role}: Packet email to ${signer.email} failed — share the packet link manually`,
      ip: client.ip,
      user_agent: client.userAgent?.slice(0, 300) ?? null,
      created_at: now,
    }));
  });
  try {
    await insertRows(env, 'audit_events', events);
  } catch (error) {
    console.error('Failed to record packet emails', error instanceof Error ? error.message : 'unknown');
  }
}

/* ------------------------------------------------------------------ */
/* Progress                                                            */
/* ------------------------------------------------------------------ */

/**
 * Stores signer statuses and fires `packet.completed` when the last document completes. The
 * conditional UPDATE lets exactly one caller win, so the event is sent once.
 */
export async function syncPacket(env: Env, packet: Packet, context: PacketContext): Promise<void> {
  const now = nowIso();
  for (const signer of packet.signers) {
    if (signer.status === signer.storedStatus) continue;
    await env.DB.prepare('UPDATE signing_packet_signers SET status = ?, completed_at = ? WHERE id = ?')
      .bind(signer.status, signer.status === 'completed' ? now : null, signer.id)
      .run();
  }
  if (packet.status !== 'completed' || packet.completedAt) return;
  const claimed = await env.DB.prepare('UPDATE signing_packets SET completed_at = ? WHERE id = ? AND completed_at IS NULL')
    .bind(now, packet.id)
    .run();
  if (claimed.meta.changes !== 1) return;
  const origin = publicOrigin(env, context.origin);
  dispatchWebhooks(
    env,
    'packet.completed',
    {
      id: packet.id,
      name: packet.name,
      status: 'completed',
      completed_at: now,
      documents: packet.documents.map((document) => ({
        position: document.position,
        title: document.title,
        submission_id: document.submissionId,
        signed_document_url: packetDocumentUrl(packet, document, origin),
      })),
    },
    context.waitUntil,
  );
}

/** Token-scoped signed PDF link for a packet document; null until it is completed. */
export function packetDocumentUrl(packet: Packet, document: PacketDocument, origin: string): string | null {
  if (!document.hasSignedPdf) return null;
  const item = packet.signers.flatMap((signer) => signer.items).find((candidate) => candidate.itemId === document.itemId);
  return item ? signedDocumentUrl(origin, item.submitterToken) : null;
}

/**
 * Call after a submitter signs or declines. The signature is already stored at this point, so a failure
 * is logged rather than shown to the signer; opening the packet page syncs again.
 */
export async function syncPacketForSubmission(env: Env, submissionId: string, context: PacketContext): Promise<void> {
  try {
    const row = await env.DB.prepare('SELECT packet_id FROM signing_packet_items WHERE submission_id = ?')
      .bind(submissionId)
      .first<{ packet_id: string }>();
    const packet = row && (await loadPacket(env, row.packet_id));
    if (packet) await syncPacket(env, packet, context);
  } catch (error) {
    console.error('Packet sync failed', submissionId, error instanceof Error ? error.message : 'unknown');
  }
}
