import type { Env } from './env';
import { base64Decode, base64Encode, nowIso } from './lib';

export type EmailProvider = 'resend' | 'postmark' | 'mailgun' | 'webhook' | 'cloudflare';

export const EMAIL_PROVIDERS: EmailProvider[] = ['resend', 'postmark', 'mailgun', 'webhook', 'cloudflare'];

export type EmailStatus = 'sent' | 'not_configured' | 'failed' | 'skipped';

export interface EmailSettingsRow {
  id: string;
  provider: EmailProvider;
  from_email: string;
  from_name: string | null;
  api_key: string | null;
  mailgun_domain: string | null;
  mailgun_region: string | null;
  webhook_url: string | null;
  webhook_auth: string | null;
  updated_at: string;
}

/** Decrypted runtime email configuration (never serialized to HTML/JSON). */
export interface EmailConfig {
  provider: EmailProvider;
  fromEmail: string;
  fromName: string | null;
  apiKey: string | null;
  mailgunDomain: string | null;
  mailgunRegion: string | null;
  webhookUrl: string | null;
  webhookAuth: string | null;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSendResult {
  status: EmailStatus;
  error?: string;
  messageId?: string;
}

export interface EmailRecipientResult extends EmailSendResult {
  to: string;
  role: string;
}

const SETTINGS_ID = 'default';

/* ------------------------------------------------------------------ */
/* Credential storage at rest (optional AES-GCM when APP_SECRET is set) */
/* ------------------------------------------------------------------ */

async function settingsKey(env: Env): Promise<CryptoKey | null> {
  if (!env.APP_SECRET) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.APP_SECRET));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(env: Env, plain: string | null): Promise<string | null> {
  if (plain === null || plain === '') return null;
  const key = await settingsKey(env);
  if (!key) return plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), iv.length);
  return `enc:v1:${base64Encode(out)}`;
}

export async function decryptSecret(env: Env, stored: string | null): Promise<string | null> {
  if (stored === null || stored === '') return null;
  if (!stored.startsWith('enc:v1:')) return stored;
  const key = await settingsKey(env);
  if (!key) throw new Error('Stored email credentials cannot be decrypted: APP_SECRET is not configured');
  const bytes = base64Decode(stored.slice('enc:v1:'.length));
  const iv = bytes.slice(0, 12);
  const cipher = bytes.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new TextDecoder().decode(plain);
}

export function maskSecret(secret: string | null): string | null {
  if (!secret) return null;
  if (secret.length < 8) return '••••••••';
  return `••••••••${secret.slice(-4)}`;
}

/* ------------------------------------------------------------------ */
/* Settings persistence                                                */
/* ------------------------------------------------------------------ */

export async function loadEmailSettingsRow(env: Env): Promise<EmailSettingsRow | null> {
  return env.DB.prepare('SELECT * FROM email_settings WHERE id = ?').bind(SETTINGS_ID).first<EmailSettingsRow>();
}

async function loadStoredConfig(env: Env): Promise<EmailConfig | null> {
  const row = await loadEmailSettingsRow(env);
  if (!row) return null;
  return {
    provider: row.provider,
    fromEmail: row.from_email,
    fromName: row.from_name,
    apiKey: await decryptSecret(env, row.api_key),
    mailgunDomain: row.mailgun_domain,
    mailgunRegion: row.mailgun_region,
    webhookUrl: row.webhook_url,
    webhookAuth: await decryptSecret(env, row.webhook_auth),
  };
}

export interface EmailSettingsInput {
  provider: EmailProvider;
  fromEmail: string;
  fromName?: string | null;
  /** Leave undefined/null to keep the currently stored secret. */
  apiKey?: string | null;
  mailgunDomain?: string | null;
  mailgunRegion?: string | null;
  webhookUrl?: string | null;
  webhookAuth?: string | null;
}

export function validateEmailConfig(config: EmailConfig, opts: { hasCloudflareBinding: boolean }): string | null {
  if (!EMAIL_PROVIDERS.includes(config.provider)) return 'Choose an email provider.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.fromEmail)) return 'Enter a valid From email address.';
  if (config.provider === 'resend' || config.provider === 'postmark') {
    if (!config.apiKey) return config.provider === 'resend' ? 'Enter your Resend API key.' : 'Enter your Postmark Server API token.';
  }
  if (config.provider === 'mailgun') {
    if (!config.apiKey) return 'Enter your Mailgun API key.';
    if (!config.mailgunDomain) return 'Enter your Mailgun domain.';
    if (config.mailgunRegion && !['us', 'eu'].includes(config.mailgunRegion)) return 'Mailgun region must be us or eu.';
  }
  if (config.provider === 'webhook') {
    if (!config.webhookUrl) return 'Enter the webhook relay URL.';
    let url: URL;
    try {
      url = new URL(config.webhookUrl);
    } catch {
      return 'Enter a valid webhook relay URL.';
    }
    if (!['http:', 'https:'].includes(url.protocol)) return 'Webhook relay URL must start with http:// or https://.';
  }
  if (config.provider === 'cloudflare' && !opts.hasCloudflareBinding) {
    return 'Cloudflare Email Sending is not available: no send_email binding is configured on this Worker.';
  }
  return null;
}

/** Resolves the effective config: stored provider settings, or the legacy SEND_EMAIL binding. */
export async function effectiveEmailConfig(env: Env): Promise<EmailConfig | null> {
  const stored = await loadStoredConfig(env);
  if (stored) return stored;
  if (env.SEND_EMAIL && env.EMAIL_FROM) {
    return {
      provider: 'cloudflare',
      fromEmail: env.EMAIL_FROM,
      fromName: null,
      apiKey: null,
      mailgunDomain: null,
      mailgunRegion: null,
      webhookUrl: null,
      webhookAuth: null,
    };
  }
  return null;
}

export async function isEmailConfigured(env: Env): Promise<boolean> {
  try {
    const config = await effectiveEmailConfig(env);
    if (!config) return false;
    return validateEmailConfig(config, { hasCloudflareBinding: Boolean(env.SEND_EMAIL) }) === null;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

function formatFrom(config: EmailConfig): string {
  return config.fromName?.trim() ? `${config.fromName.trim()} <${config.fromEmail}>` : config.fromEmail;
}

function redact(message: string, secrets: Array<string | null | undefined>): string {
  let out = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  return out.slice(0, 300);
}

async function readProviderError(response: Response): Promise<string> {
  const raw = await response.text().catch(() => '');
  if (!raw) return `HTTP ${response.status}`;
  try {
    const body = JSON.parse(raw) as Record<string, unknown>;
    const message =
      (typeof body.message === 'string' && body.message) ||
      (typeof body.error === 'string' && body.error) ||
      (typeof body.Message === 'string' && body.Message) ||
      (Array.isArray(body.errors) && typeof body.errors[0] === 'string' && body.errors[0]) ||
      raw;
    return `HTTP ${response.status}: ${String(message)}`.slice(0, 300);
  } catch {
    return `HTTP ${response.status}: ${raw}`.slice(0, 300);
  }
}

async function sendViaProvider(env: Env, config: EmailConfig, message: EmailMessage): Promise<string | null> {
  const html = message.html ?? textToHtml(message.text);
  const from = formatFrom(config);

  if (config.provider === 'cloudflare') {
    if (!env.SEND_EMAIL) throw new Error('Cloudflare Email Sending binding is not configured');
    const result = await env.SEND_EMAIL.send({
      to: message.to,
      from: config.fromEmail,
      subject: message.subject,
      text: message.text,
      html,
    });
    return result?.messageId ?? null;
  }
  if (config.provider === 'resend') {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text, html }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(await readProviderError(response));
    return null;
  }
  if (config.provider === 'postmark') {
    const response = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': config.apiKey ?? '',
      },
      body: JSON.stringify({
        From: from,
        To: message.to,
        Subject: message.subject,
        TextBody: message.text,
        HtmlBody: html,
        MessageStream: 'outbound',
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(await readProviderError(response));
    return null;
  }
  if (config.provider === 'mailgun') {
    const base = config.mailgunRegion === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net';
    const body = new URLSearchParams({
      from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html,
    });
    const response = await fetch(`${base}/v3/${encodeURIComponent(config.mailgunDomain ?? '')}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${base64Encode(new TextEncoder().encode(`api:${config.apiKey ?? ''}`))}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(await readProviderError(response));
    return null;
  }
  if (config.provider === 'webhook') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const auth = config.webhookAuth?.trim();
    if (auth) headers.Authorization = /\s/.test(auth) ? auth : `Bearer ${auth}`;
    const response = await fetch(config.webhookUrl ?? '', {
      method: 'POST',
      headers,
      body: JSON.stringify({ to: message.to, from, subject: message.subject, text: message.text, html }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(await readProviderError(response));
    return null;
  }
  throw new Error('Unsupported email provider');
}

/**
 * Sends one email through the configured provider. Never throws; failures are returned as
 * `{ status: 'failed', error }` with credentials redacted from the provider error message.
 */
export async function sendEmail(
  env: Env,
  message: EmailMessage,
  overrideConfig?: EmailConfig,
): Promise<EmailSendResult> {
  let config: EmailConfig | null = overrideConfig ?? null;
  try {
    if (!config) config = await effectiveEmailConfig(env);
  } catch (error) {
    return {
      status: 'failed',
      error: error instanceof Error ? redact(error.message, [env.APP_SECRET, env.EMAIL_FROM]) : 'Email configuration error',
    };
  }
  if (!config) return { status: 'not_configured' };
  const validationError = validateEmailConfig(config, { hasCloudflareBinding: Boolean(env.SEND_EMAIL) });
  if (validationError) return { status: 'not_configured', error: validationError };
  try {
    const messageId = await sendViaProvider(env, config, message);
    return messageId ? { status: 'sent', messageId } : { status: 'sent' };
  } catch (error) {
    const raw = error instanceof Error ? error.message : 'Email provider request failed';
    const safe = redact(raw, [config.apiKey, config.webhookAuth, env.APP_SECRET]);
    console.error('Email delivery failed', safe);
    return { status: 'failed', error: safe };
  }
}

/* ------------------------------------------------------------------ */
/* App-level email templates                                           */
/* ------------------------------------------------------------------ */

export interface SigningEmailInput {
  to: string;
  signerName: string;
  submissionName: string;
  url: string;
  message?: string;
  subject?: string;
}

export async function trySendSigningEmail(env: Env, input: SigningEmailInput): Promise<EmailStatus> {
  return (await sendSigningEmail(env, input)).status;
}

export async function sendSigningEmail(env: Env, input: SigningEmailInput): Promise<EmailSendResult> {
  if (!(await isEmailConfigured(env))) return { status: 'not_configured' };
  const bodyText = input.message?.trim() || `You have been asked to sign "${input.submissionName}".`;
  const text = [
    `Hi ${input.signerName},`,
    '',
    bodyText,
    `Open your signing link: ${input.url}`,
    '',
    'If you were not expecting this request you can ignore this email.',
  ].join('\n');
  return sendEmail(env, {
    to: input.to,
    subject: input.subject?.trim() || `Please sign: ${input.submissionName}`,
    text,
  });
}

export interface PacketEmailInput {
  to: string;
  signerName: string;
  packetName: string;
  documentTitles: string[];
  url: string;
}

/** The single invitation for a signing packet: every document listed, one link. */
export async function sendPacketEmail(env: Env, input: PacketEmailInput): Promise<EmailSendResult> {
  const count = input.documentTitles.length;
  const documents = `${count} document${count === 1 ? '' : 's'}`;
  const greeting = `Hi ${input.signerName},`;
  const intro = `You have ${documents} to review and sign in "${input.packetName}":`;
  const footer = 'If you were not expecting this request you can ignore this email.';
  const text = [
    greeting,
    '',
    intro,
    ...input.documentTitles.map((title, index) => `${index + 1}. ${title}`),
    '',
    `Open your signing link: ${input.url}`,
    '',
    footer,
  ].join('\n');
  const html = [
    textToHtml(`${greeting}\n\n${intro}`),
    `<ol>${input.documentTitles.map((title) => `<li>${escapeHtml(title)}</li>`).join('')}</ol>`,
    `<p><a href="${escapeHtml(input.url)}" style="display:inline-block;padding:12px 24px;border-radius:24px;background:#291334;color:#ffffff;text-decoration:none;font-weight:bold">Review and sign</a></p>`,
    textToHtml(footer),
  ].join('\n');
  return sendEmail(env, { to: input.to, subject: `Please sign: ${input.packetName} (${documents})`, text, html });
}

export async function sendTestEmail(env: Env, to: string): Promise<EmailSendResult> {
  const config = await effectiveEmailConfig(env).catch(() => null);
  if (!config || validateEmailConfig(config, { hasCloudflareBinding: Boolean(env.SEND_EMAIL) })) {
    return { status: 'not_configured', error: 'Email is not configured yet. Save a provider first.' };
  }
  const text = [
    'Hi there,',
    '',
    `This is a test email from DocuFlare sent through the "${config.provider}" provider.`,
    'If you received it, email delivery is configured correctly.',
  ].join('\n');
  return sendEmail(env, { to, subject: 'DocuFlare test email', text }, config);
}

async function ownerRecipients(env: Env): Promise<Array<{ email: string; name: string }>> {
  try {
    const result = await env.DB.prepare('SELECT email, name FROM users ORDER BY created_at ASC').all<{
      email: string;
      name: string;
    }>();
    return (result.results ?? []).filter((row) => row.email);
  } catch {
    return [];
  }
}

export interface NotificationInput {
  origin: string;
  submissionId: string;
  submissionName: string;
  submitters: Array<{ name: string; email: string | null; token: string; roleName?: string }>;
}

export async function sendCompletionNotifications(
  env: Env,
  input: NotificationInput,
): Promise<EmailRecipientResult[]> {
  const results: EmailRecipientResult[] = [];
  try {
    if (!(await isEmailConfigured(env))) return results;
    const names = input.submitters.map((s) => s.name).filter(Boolean).join(', ') || 'all parties';
    const subject = `"${input.submissionName}" has been completed by ${names}.`;
    const owners = await ownerRecipients(env);
    for (const owner of owners) {
      const link = `${input.origin}/submissions/${input.submissionId}`;
      const text = `Hi there,\n\n"${input.submissionName}" has been completed by ${names}.\n\nOpen: ${link}`;
      const result = await sendEmail(env, { to: owner.email, subject, text });
      results.push({ to: owner.email, role: 'Owner', ...result });
    }
    for (const submitter of input.submitters) {
      if (!submitter.email) continue;
      const link = `${input.origin}/sign/${submitter.token}/completed`;
      const text = `Hi ${submitter.name},\n\n"${input.submissionName}" has been completed.\n\nOpen: ${link}`;
      const result = await sendEmail(env, { to: submitter.email, subject, text });
      results.push({ to: submitter.email, role: submitter.roleName ?? 'Signer', ...result });
    }
  } catch (error) {
    console.error('Completion notification failed', error instanceof Error ? error.message : 'unknown');
  }
  return results;
}

export async function sendDeclineNotifications(
  env: Env,
  input: NotificationInput & { declinerName: string; declinerToken: string; reason: string },
): Promise<EmailRecipientResult[]> {
  const results: EmailRecipientResult[] = [];
  try {
    if (!(await isEmailConfigured(env))) return results;
    const subject = `"${input.submissionName}" declined by ${input.declinerName}`;
    const reasonLine = input.reason.trim() || 'No reason provided.';
    const owners = await ownerRecipients(env);
    for (const owner of owners) {
      const link = `${input.origin}/submissions/${input.submissionId}`;
      const text = `Hi there,\n\n"${input.submissionName}" has been declined by ${input.declinerName} with the following reason:\n\n${reasonLine}\n\nOpen: ${link}`;
      const result = await sendEmail(env, { to: owner.email, subject, text });
      results.push({ to: owner.email, role: 'Owner', ...result });
    }
    for (const submitter of input.submitters) {
      if (!submitter.email || submitter.token === input.declinerToken) continue;
      const link = `${input.origin}/sign/${submitter.token}`;
      const text = `Hi ${submitter.name},\n\n"${input.submissionName}" has been declined by ${input.declinerName} with the following reason:\n\n${reasonLine}\n\nOpen: ${link}`;
      const result = await sendEmail(env, { to: submitter.email, subject, text });
      results.push({ to: submitter.email, role: submitter.roleName ?? 'Signer', ...result });
    }
  } catch (error) {
    console.error('Decline notification failed', error instanceof Error ? error.message : 'unknown');
  }
  return results;
}

export async function saveEmailSettings(env: Env, input: EmailSettingsInput): Promise<{ ok: true } | { ok: false; message: string }> {
  const existing = await loadEmailSettingsRow(env);
  // Keep previously stored secrets when the field is left blank (blank = "keep current").
  const existingApiKey = existing?.api_key ? await decryptSecret(env, existing.api_key).catch(() => null) : null;
  const existingWebhookAuth = existing?.webhook_auth
    ? await decryptSecret(env, existing.webhook_auth).catch(() => null)
    : null;
  const apiKey = input.apiKey?.trim() ? input.apiKey.trim() : existingApiKey;
  const webhookAuth = input.webhookAuth?.trim() ? input.webhookAuth.trim() : existingWebhookAuth;
  const config: EmailConfig = {
    provider: input.provider,
    fromEmail: input.fromEmail.trim().toLowerCase(),
    fromName: input.fromName?.trim() || null,
    apiKey,
    mailgunDomain: input.mailgunDomain?.trim() || null,
    mailgunRegion: input.mailgunRegion?.trim() || null,
    webhookUrl: input.webhookUrl?.trim() || null,
    webhookAuth,
  };
  const validationError = validateEmailConfig(config, { hasCloudflareBinding: Boolean(env.SEND_EMAIL) });
  if (validationError) return { ok: false, message: validationError };
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO email_settings (id, provider, from_email, from_name, api_key, mailgun_domain, mailgun_region, webhook_url, webhook_auth, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       provider = excluded.provider,
       from_email = excluded.from_email,
       from_name = excluded.from_name,
       api_key = excluded.api_key,
       mailgun_domain = excluded.mailgun_domain,
       mailgun_region = excluded.mailgun_region,
       webhook_url = excluded.webhook_url,
       webhook_auth = excluded.webhook_auth,
       updated_at = excluded.updated_at`,
  )
    .bind(
      SETTINGS_ID,
      config.provider,
      config.fromEmail,
      config.fromName,
      await encryptSecret(env, apiKey),
      config.mailgunDomain,
      config.mailgunRegion,
      config.webhookUrl,
      await encryptSecret(env, webhookAuth),
      now,
    )
    .run();
  return { ok: true };
}
