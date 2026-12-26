import type { Env } from './env';
import { base64Encode, bytesToHex, newId, nowIso, safeJsonParse } from './lib';
import { signedDocumentUrl, signingUrl, submissionUrl } from './urls';

/** Upstream WebhookUrl::EVENTS (subset emitted by this port is listed first). */
export const WEBHOOK_EVENTS = [
  'form.viewed',
  'form.started',
  'form.completed',
  'form.declined',
  'submission.created',
  'submission.completed',
  'submission.expired',
  'submission.archived',
  'template.created',
  'template.updated',
  'template.archived',
  'packet.created',
  'packet.completed',
] as const;

export const DEFAULT_WEBHOOK_EVENTS = ['form.viewed', 'form.started', 'form.completed', 'form.declined'];

export interface WebhookUrlRow {
  id: string;
  url: string;
  events_json: string;
  secret: string;
  hmac_secret: string;
  created_at: string;
  updated_at: string;
}

export interface WebhookEventRow {
  id: string;
  webhook_id: string;
  event_type: string;
  url: string;
  status: string;
  response_status: number | null;
  response_body: string | null;
  created_at: string;
}

export type WaitUntil = (promise: Promise<unknown>) => void;

export function generateHmacSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `whsec_${base64Encode(bytes)}`;
}

export function webhookEvents(row: WebhookUrlRow): string[] {
  return safeJsonParse<string[]>(row.events_json, []);
}

export async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return bytesToHex(new Uint8Array(signature));
}

/** Upstream format: `<timestamp>.<hex hmac sha256 of "timestamp.body">`. */
export async function signWebhookBody(
  secret: string,
  body: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const signature = await hmacHex(secret, `${timestampSeconds}.${body}`);
  return `${timestampSeconds}.${signature}`;
}

/**
 * Signature headers for one delivery, all keyed with the webhook's `hmac_secret`:
 * the upstream DocuSeal header plus GitHub-style and Stripe-style equivalents for generic receivers.
 */
export async function webhookSignatureHeaders(
  secret: string,
  body: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): Promise<Record<string, string>> {
  const [timestamped, bodyOnly] = await Promise.all([
    hmacHex(secret, `${timestampSeconds}.${body}`),
    hmacHex(secret, body),
  ]);
  return {
    'X-Docuseal-Signature': `${timestampSeconds}.${timestamped}`,
    'X-Hub-Signature-256': `sha256=${bodyOnly}`,
    'Webhook-Signature': `t=${timestampSeconds},v1=${timestamped}`,
  };
}

async function deliverWebhook(env: Env, row: WebhookUrlRow, eventType: string, data: unknown): Promise<void> {
  const body = JSON.stringify({ event_type: eventType, timestamp: nowIso(), data });
  let status = 'error';
  let responseStatus: number | null = null;
  let responseBody: string | null = null;
  try {
    const signatures = await webhookSignatureHeaders(row.hmac_secret, body);
    const response = await fetch(row.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'DocuSeal.com Webhook',
        ...signatures,
      },
      body,
      signal: AbortSignal.timeout(10000),
    });
    responseStatus = response.status;
    if (response.status < 400) {
      status = 'success';
    } else {
      responseBody = (await response.text().catch(() => '')).slice(0, 500);
    }
  } catch (error) {
    responseBody = error instanceof Error ? error.message.slice(0, 500) : 'request failed';
  }
  try {
    await env.DB.prepare(
      'INSERT INTO webhook_events (id, webhook_id, event_type, url, status, response_status, response_body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(newId(), row.id, eventType, row.url, status, responseStatus, responseBody, nowIso())
      .run();
  } catch (error) {
    console.error('Failed to record webhook delivery', error instanceof Error ? error.message : 'unknown');
  }
}

/**
 * Fires webhook deliveries for all subscribed URLs. The promise (including D1 delivery logs) runs in
 * the background via ctx.waitUntil when available.
 */
export function dispatchWebhooks(
  env: Env,
  eventType: string,
  data: unknown,
  waitUntil?: WaitUntil,
): Promise<void> {
  const work = (async () => {
    try {
      const result = await env.DB.prepare('SELECT * FROM webhook_urls').all<WebhookUrlRow>();
      const rows = (result.results ?? []).filter((row) => webhookEvents(row).includes(eventType));
      await Promise.all(rows.map((row) => deliverWebhook(env, row, eventType, data)));
    } catch (error) {
      console.error('Webhook dispatch failed', error instanceof Error ? error.message : 'unknown');
    }
  })();
  if (waitUntil) {
    waitUntil(work);
  }
  return work;
}

/** Minimal serialisation of a submitter row for `form.*` webhook payloads. */
export function serializeSubmitterForWebhook(input: {
  id: string;
  submissionId: string;
  roleName: string;
  name: string;
  email: string | null;
  token: string;
  status: string;
  declinedAt?: string | null;
  declineReason?: string | null;
  origin: string;
}): Record<string, unknown> {
  return {
    id: input.id,
    submission_id: input.submissionId,
    uuid: input.id,
    role: input.roleName,
    name: input.name,
    email: input.email,
    slug: input.token,
    status: input.status,
    declined_at: input.declinedAt ?? null,
    decline_reason: input.declineReason ?? null,
    submission_url: signingUrl(input.origin, input.token),
  };
}

export function serializeSubmissionForWebhook(input: {
  id: string;
  templateId: string;
  templateName: string;
  name: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  origin: string;
  /** Any submitter's token; makes the signed PDF link usable without a session once completed. */
  signerToken?: string;
}): Record<string, unknown> {
  return {
    id: input.id,
    template_id: input.templateId,
    template_name: input.templateName,
    name: input.name,
    status: input.status,
    created_at: input.createdAt,
    completed_at: input.completedAt,
    submission_url: submissionUrl(input.origin, input.id),
    signed_document_url:
      input.status === 'completed' && input.signerToken ? signedDocumentUrl(input.origin, input.signerToken) : null,
  };
}
