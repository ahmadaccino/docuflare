import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TemplateField } from '../shared/types';
import { buildSignedPdf, layoutCells } from '../src/pdf/fill';
import {
  EMAIL_PROVIDERS,
  decryptSecret,
  encryptSecret,
  maskSecret,
  saveEmailSettings,
  sendEmail,
  sendTestEmail,
  trySendSigningEmail,
  type EmailConfig,
} from '../src/email';
import { declineSubmitter } from '../src/decline';
import { settingsEmailBody } from '../src/views/pages';
import type { Env } from '../src/env';
import type { SubmissionRow, SubmitterRow } from '../src/store';

const STANDARD_FONTS = `${fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url))}/`;

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------ */
/* Cells layout (item 4: "QA Val" builder-placed field, w/cellW 5.54)  */
/* ------------------------------------------------------------------ */

describe('cells PDF layout', () => {
  it('draws every character of "QA Val" on a single row at per-cell x positions', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pageWidth = 612;
    const pageHeight = 792;
    const area = { x: 0.55, y: 0.615, w: 0.13636, h: 0.02283, cellW: 0.02462 };
    const box = {
      x: area.x * pageWidth,
      yBottom: pageHeight - (area.y + area.h) * pageHeight,
      w: area.w * pageWidth,
      h: area.h * pageHeight,
      top: pageHeight - area.y * pageHeight,
    };
    const cellWidth = area.cellW * pageWidth;
    const chars = layoutCells({
      text: 'QA Val',
      box,
      cellWidth,
      fontSize: 11,
      font,
      align: 'left',
      valign: 'center',
    });
    expect(chars.map((c) => c.char).join('')).toBe('QAVal');
    expect(new Set(chars.map((c) => c.y)).size).toBe(1);
    expect(chars.every((c) => c.size === 11)).toBe(true);
    // Character indices in the original string: Q=0, A=1, (space=2), V=3, a=4, l=5.
    expect(chars.map((c) => Math.round(c.cellX * 100) / 100)).toEqual([
      0,
      1,
      3,
      4,
      5,
    ].map((index) => Math.round((box.x + cellWidth * index) * 100) / 100));
    // Space at index 2 consumes its cell (Q,A,V,a,l -> cells 0,1,3,4,5).
    const steps = chars.slice(1).map((char, index) => Math.round((char.cellX - chars[index]!.cellX) * 100) / 100);
    expect(steps).toEqual([
      Math.round(cellWidth * 100) / 100,
      Math.round(cellWidth * 2 * 100) / 100,
      Math.round(cellWidth * 100) / 100,
      Math.round(cellWidth * 100) / 100,
    ]);
    // Single row: 5 non-space chars fit the 6-cell box width (w/cellW = 5.54 rounds up).
    expect(chars.length).toBe(5);
    expect(area.w / area.cellW).toBeGreaterThan(5);
    expect(area.w / area.cellW).toBeLessThan(6);
  });

  it('supports right alignment by reversing characters and anchoring at the right edge', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const box = { x: 100, yBottom: 400, w: 90, h: 18, top: 418 };
    const chars = layoutCells({
      text: 'ABC',
      box,
      cellWidth: 15,
      fontSize: 10,
      font,
      align: 'right',
      valign: 'center',
    });
    expect(chars.map((c) => c.char)).toEqual(['C', 'B', 'A']);
    const rightEdge = box.x + box.w;
    expect(Math.round((chars[0]!.cellX + 15) * 100) / 100).toBe(Math.round(rightEdge * 100) / 100);
    expect(chars[1]!.cellX).toBeLessThan(chars[0]!.cellX);
    expect(chars[2]!.cellX).toBeLessThan(chars[1]!.cellX);
  });

  it('shrinks the font (÷1.4 then ÷1.9) when the glyph is taller than the field', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const box = { x: 10, yBottom: 10, w: 100, h: 4, top: 14 };
    const chars = layoutCells({ text: 'AB', box, cellWidth: 10, fontSize: 11, font });
    expect(chars[0]!.size).toBe(Math.floor(11 / 1.9));
    // Fixed font size preference disables shrinking.
    const fixed = layoutCells({ text: 'AB', box, cellWidth: 10, fontSize: 11, font, hasFixedFontSize: true });
    expect(fixed[0]!.size).toBe(11);
  });

  it('flattens a realistic builder-placed cells field onto a single PDF text row', async () => {
    const source = await PDFDocument.create();
    const sourceFont = await source.embedFont(StandardFonts.Helvetica);
    source.addPage([612, 792]).drawText('Source', { x: 50, y: 740, size: 12, font: sourceFont });
    const fields: TemplateField[] = [
      {
        id: 'cells-1',
        type: 'cells',
        name: 'Code',
        required: true,
        submitterId: 's',
        areas: [{ documentId: 'd', page: 0, x: 0.55, y: 0.615, w: 0.13636, h: 0.02283, cellW: 0.02462 }],
      },
    ];
    const bytes = await buildSignedPdf({
      documents: [{ id: 'd', bytes: await source.save() }],
      fields,
      values: { 'cells-1': { text: 'QA Val' } },
      audit: {
        submissionId: 's1',
        submissionName: 'Cells',
        templateName: 'Cells',
        createdAt: '2026-01-01',
        completedAt: '2026-01-02',
        submitters: [],
        events: [],
        sourceDocumentNames: ['cells.pdf'],
      },
    });
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(bytes),
      standardFontDataUrl: STANDARD_FONTS,
      useWorkerFetch: false,
      disableFontFace: true,
    }).promise;
    const page = await pdf.getPage(1);
    const content = await page.getTextContent();
    const items = content.items
      .filter((item) => 'str' in item && item.str.trim().length > 0)
      .map((item) => item as unknown as { str: string; transform: number[] });
    const row = items.filter((item) => item.str.split('').some((ch) => 'QAVal'.includes(ch)));
    expect(row.length).toBeGreaterThanOrEqual(5);
    const ys = new Set(row.map((item) => Math.round(item.transform[5]! * 10) / 10));
    expect(ys.size).toBe(1);
    const xs = row.map((item) => item.transform[4]!);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(row.map((item) => item.str).join('').replace(/\s+/g, '')).toContain('QAVal');
    await pdf.destroy();
  });
});

/* ------------------------------------------------------------------ */
/* Email settings, provider requests (mocked fetch) and secret masking */
/* ------------------------------------------------------------------ */

function emailFakeDb() {
  let row: Record<string, unknown> | null = null;
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            first: async () => {
              if (sql.includes('FROM email_settings')) return row;
              return null;
            },
            all: async () => ({ results: [] }),
            run: async () => {
              if (sql.includes('INSERT INTO email_settings')) {
                row = {
                  id: args[0],
                  provider: args[1],
                  from_email: args[2],
                  from_name: args[3],
                  api_key: args[4],
                  mailgun_domain: args[5],
                  mailgun_region: args[6],
                  webhook_url: args[7],
                  webhook_auth: args[8],
                  updated_at: args[9],
                };
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as D1Database, getRow: () => row };
}

const baseConfig: EmailConfig = {
  provider: 'resend',
  fromEmail: 'notify@example.com',
  fromName: 'DocuSeal',
  apiKey: 're_secret_key_123456',
  mailgunDomain: null,
  mailgunRegion: null,
  webhookUrl: null,
  webhookAuth: null,
};

describe('email providers with mocked fetch', () => {
  it('sends through Resend with bearer auth and JSON body', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'email-1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendEmail({} as never, { to: 'signer@example.com', subject: 'Please sign', text: 'Hello' }, baseConfig);
    expect(result).toEqual({ status: 'sent' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_secret_key_123456');
    const body = JSON.parse(String(init.body));
    expect(body.from).toBe('DocuSeal <notify@example.com>');
    expect(body.to).toEqual(['signer@example.com']);
    expect(body.subject).toBe('Please sign');
    expect(body.text).toBe('Hello');
    expect(body.html).toContain('<p>Hello</p>');
  });

  it('sends through Postmark with the server token header', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendEmail(
      {} as never,
      { to: 'signer@example.com', subject: 'Hi', text: 'Body' },
      { ...baseConfig, provider: 'postmark', apiKey: 'pm-token-xyz' },
    );
    expect(result.status).toBe('sent');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.postmarkapp.com/email');
    expect((init.headers as Record<string, string>)['X-Postmark-Server-Token']).toBe('pm-token-xyz');
    const body = JSON.parse(String(init.body));
    expect(body.From).toBe('DocuSeal <notify@example.com>');
    expect(body.To).toBe('signer@example.com');
    expect(body.TextBody).toBe('Body');
    expect(body.HtmlBody).toContain('<p>Body</p>');
  });

  it('sends through Mailgun with basic auth and form encoding (EU region supported)', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendEmail(
      {} as never,
      { to: 'signer@example.com', subject: 'Hi', text: 'Body' },
      { ...baseConfig, provider: 'mailgun', apiKey: 'key-abc', mailgunDomain: 'mg.example.com', mailgunRegion: 'eu' },
    );
    expect(result.status).toBe('sent');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.eu.mailgun.net/v3/mg.example.com/messages');
    expect(String((init.headers as Record<string, string>).Authorization)).toMatch(/^Basic /);
    const form = init.body as URLSearchParams;
    expect(form.get('to')).toBe('signer@example.com');
    expect(form.get('from')).toBe('DocuSeal <notify@example.com>');
    expect(form.get('text')).toBe('Body');
  });

  it('sends through a custom webhook relay with the required JSON payload', async () => {
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendEmail(
      {} as never,
      { to: 'signer@example.com', subject: 'Hi', text: 'Line one\n\nLine two' },
      {
        ...baseConfig,
        provider: 'webhook',
        webhookUrl: 'https://relay.example.com/send',
        webhookAuth: 'Bearer relay-token',
      },
    );
    expect(result.status).toBe('sent');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://relay.example.com/send');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer relay-token');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      to: 'signer@example.com',
      from: 'DocuSeal <notify@example.com>',
      subject: 'Hi',
      text: 'Line one\n\nLine two',
      html: '<p>Line one</p>\n<p>Line two</p>',
    });
  });

  it('uses the Cloudflare send_email binding with text and html and captures messageId', async () => {
    const sent: unknown[] = [];
    const env = {
      DB: emailFakeDb().db,
      SEND_EMAIL: {
        send: async (message: unknown) => {
          sent.push(message);
          return { messageId: 'cf-message-123' };
        },
      },
      EMAIL_FROM: 'binding@example.com',
    } as never;
    const result = await sendEmail(env, { to: 'signer@example.com', subject: 'Hi', text: 'Line one\n\nLine two' });
    expect(result).toEqual({ status: 'sent', messageId: 'cf-message-123' });
    expect(sent).toEqual([
      {
        to: 'signer@example.com',
        from: 'binding@example.com',
        subject: 'Hi',
        text: 'Line one\n\nLine two',
        html: '<p>Line one</p>\n<p>Line two</p>',
      },
    ]);
  });

  it('reports provider errors without leaking credentials', async () => {
    const secret = 're_super_secret_value_987654';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: `Invalid API key ${secret}` }), { status: 401 })),
    );
    const result = await sendEmail(
      {} as never,
      { to: 'signer@example.com', subject: 'Hi', text: 'Body' },
      { ...baseConfig, apiKey: secret },
    );
    expect(result.status).toBe('failed');
    expect(result.error).toContain('401');
    expect(result.error).not.toContain(secret);
    expect(result.error).toContain('[redacted]');
  });

  it('reports not_configured when no provider settings exist', async () => {
    const { db } = emailFakeDb();
    const result = await trySendSigningEmail({ DB: db } as never, {
      to: 'signer@example.com',
      signerName: 'Ada',
      submissionName: 'NDA',
      url: 'https://example.com/sign/token',
    });
    expect(result).toBe('not_configured');
  });
});

describe('email settings persistence and secret masking', () => {
  it('saves settings, encrypts secrets at rest with APP_SECRET, and keeps blank secrets on re-save', async () => {
    const { db, getRow } = emailFakeDb();
    const env = { DB: db, APP_SECRET: 'unit-test-secret' } as never;
    const saved = await saveEmailSettings(env, {
      provider: 'resend',
      fromEmail: 'Notify@Example.com',
      fromName: 'DocuSeal',
      apiKey: 're_plain_secret_123456',
    });
    expect(saved).toEqual({ ok: true });
    const row = getRow()!;
    expect(String(row.api_key).startsWith('enc:v1:')).toBe(true);
    expect(String(row.api_key)).not.toContain('re_plain_secret_123456');
    expect(row.from_email).toBe('notify@example.com');
    expect(await decryptSecret(env, String(row.api_key))).toBe('re_plain_secret_123456');
    // Re-saving with a blank key keeps the stored secret.
    const again = await saveEmailSettings(env, {
      provider: 'resend',
      fromEmail: 'notify@example.com',
      fromName: 'DocuSeal',
      apiKey: '',
    });
    expect(again).toEqual({ ok: true });
    expect(await decryptSecret(env, String(getRow()!.api_key))).toBe('re_plain_secret_123456');
    expect(await encryptSecret({} as never, 'plain')).toBe('plain');
    expect(await decryptSecret({} as never, 'plain')).toBe('plain');
  });

  it('validates provider requirements on save', async () => {
    const { db } = emailFakeDb();
    const env = { DB: db } as never;
    expect((await saveEmailSettings(env, { provider: 'resend', fromEmail: 'bad', apiKey: 'k' })).ok).toBe(false);
    expect((await saveEmailSettings(env, { provider: 'resend', fromEmail: 'a@b.co', apiKey: '' })).ok).toBe(false);
    expect(
      (await saveEmailSettings(env, { provider: 'mailgun', fromEmail: 'a@b.co', apiKey: 'k', mailgunDomain: '' })).ok,
    ).toBe(false);
    expect(
      (await saveEmailSettings(env, { provider: 'webhook', fromEmail: 'a@b.co', webhookUrl: 'ftp://bad' })).ok,
    ).toBe(false);
    expect((await saveEmailSettings(env, { provider: 'cloudflare', fromEmail: 'a@b.co' })).ok).toBe(false);
  });

  it('masks secrets without revealing the full value', () => {
    const masked = maskSecret('re_secret_key_123456')!;
    expect(masked).toContain('••••');
    expect(masked).not.toContain('re_secret_key_123456');
    expect(masked.endsWith('3456')).toBe(true);
    expect(maskSecret(null)).toBeNull();
    expect(maskSecret('short')).toBe('••••••••');
    expect(EMAIL_PROVIDERS).toContain('webhook');
  });

  it('settings page reports the Cloudflare binding sender when no provider is saved', () => {
    const html = settingsEmailBody({
      settings: null,
      providers: ['resend', 'postmark', 'mailgun', 'webhook', 'cloudflare'],
      hasCloudflareBinding: true,
      cloudflareFrom: 'noreply@notify.agomi.ai',
    });
    expect(html).toContain('Cloudflare Email Sending via noreply@notify.agomi.ai');
    expect(html).toContain('value="noreply@notify.agomi.ai"');
    expect(html).toContain('<option value="cloudflare" selected>');
  });

  it('sendTestEmail returns a clear error when unconfigured', async () => {
    const { db } = emailFakeDb();
    const result = await sendTestEmail({ DB: db } as never, 'owner@example.com');
    expect(result.status).toBe('not_configured');
    expect(result.error).toMatch(/not configured/i);
  });
});

/* ------------------------------------------------------------------ */
/* Decline flow (single-owner logic with an in-memory D1 fake)          */
/* ------------------------------------------------------------------ */

function declineFakeDb(options: { webhookEvents?: string[] } = {}) {
  const audit: Array<{ type: string; detail: string }> = [];
  const updates: Array<{ sql: string; args: unknown[] }> = [];
  const submitters: SubmitterRow[] = [];
  const webhookRows = options.webhookEvents
    ? [
        {
          id: 'wh1',
          url: 'https://hook.example.com/decline',
          events_json: JSON.stringify(options.webhookEvents),
          secret: '{}',
          hmac_secret: 'whsec_unit',
          created_at: '2026-01-01',
          updated_at: '2026-01-01',
        },
      ]
    : [];
  const db = {
    prepare(sql: string) {
      const bound = (args: unknown[]) => ({
        first: async () => null,
        all: async () => {
          if (sql.includes('FROM submitters')) return { results: submitters };
          if (sql.includes('FROM webhook_urls')) return { results: webhookRows };
          return { results: [] };
        },
        run: async () => {
          if (sql.startsWith('UPDATE submitters') || sql.startsWith('UPDATE submissions')) {
            updates.push({ sql, args });
          }
          if (sql.startsWith('INSERT INTO audit_events')) {
            audit.push({ type: String(args[3]), detail: String(args[4]) });
          }
          return { meta: { changes: 1 } };
        },
      });
      return { ...bound([]), bind: (...args: unknown[]) => bound(args) };
    },
  };
  return { db: db as unknown as D1Database, audit, updates, submitters };
}

function declineRows(): { submission: SubmissionRow; submitter: SubmitterRow } {
  const submission: SubmissionRow = {
    id: 'sub-1',
    template_id: 'tpl-1',
    template_name: 'NDA',
    name: 'NDA — Acme',
    status: 'pending',
    fields_json: '[]',
    submitters_json: '[]',
    documents_json: '[]',
    signed_pdf_key: null,
    signed_pdf_sha256: null,
    signed_pdf_size: null,
    created_at: '2026-12-16T10:00:00.000Z',
    completed_at: null,
    declined_at: null,
    decline_reason: null,
  };
  const submitter: SubmitterRow = {
    id: 'subm-1',
    submission_id: 'sub-1',
    template_submitter_id: 'role-1',
    role_name: 'Client',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    token: 'tok-1',
    status: 'opened',
    values_json: '{"f1":{"text":"QA Val"}}',
    opened_at: '2026-12-16T10:05:00.000Z',
    completed_at: null,
    declined_at: null,
    decline_reason: null,
    ip: '203.0.113.5',
    user_agent: 'test',
    created_at: '2026-12-16T10:00:00.000Z',
  };
  return { submission, submitter };
}

describe('decline flow', () => {
  it('marks submitter and submission declined, logs audit and fires form.declined webhook', async () => {
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const fake = declineFakeDb({ webhookEvents: ['form.declined'] });
    const { submission, submitter } = declineRows();
    fake.submitters.push({ ...submitter, ...{} });
    const pending: Promise<unknown>[] = [];
    const result = await declineSubmitter({ DB: fake.db } as unknown as Env, {
      submission,
      submitter,
      reason: 'Terms are wrong',
      ip: '203.0.113.5',
      userAgent: 'test',
      origin: 'https://example.com',
      waitUntil: (promise) => pending.push(promise),
    });
    expect(result).toEqual({ ok: true });
    expect(fake.updates.some((u) => u.sql.startsWith('UPDATE submitters') && u.args[1] === 'Terms are wrong')).toBe(true);
    expect(fake.updates.some((u) => u.sql.startsWith('UPDATE submissions') && u.args[1] === 'Terms are wrong')).toBe(true);
    expect(fake.updates.find((u) => u.sql.startsWith('UPDATE submissions'))!.sql).toContain("status = 'declined'");
    const declineAudit = fake.audit.find((event) => event.type === 'decline_form');
    expect(declineAudit?.detail).toContain('Ada Lovelace');
    expect(declineAudit?.detail).toContain('Terms are wrong');
    await Promise.all(pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://hook.example.com/decline');
    const body = JSON.parse(String(init.body));
    expect(body.event_type).toBe('form.declined');
    expect(body.data.status).toBe('declined');
    expect(body.data.decline_reason).toBe('Terms are wrong');
    expect(body.data.declined_at).toBeTruthy();
    expect((init.headers as Record<string, string>)['X-Docuseal-Signature']).toMatch(/^\d+\.[0-9a-f]{64}$/);
    expect(fake.audit.some((event) => event.type === 'email.not_configured')).toBe(true);
  });

  it('rejects declining an already declined or completed submitter', async () => {
    const fake = declineFakeDb();
    const { submission, submitter } = declineRows();
    const declined = await declineSubmitter({ DB: fake.db } as unknown as Env, {
      submission,
      submitter: { ...submitter, status: 'declined' },
      reason: '',
      ip: null,
      userAgent: null,
    });
    expect(declined).toMatchObject({ ok: false, status: 409, error: 'already_declined' });
    const completed = await declineSubmitter({ DB: fake.db } as unknown as Env, {
      submission,
      submitter: { ...submitter, status: 'completed' },
      reason: '',
      ip: null,
      userAgent: null,
    });
    expect(completed).toMatchObject({ ok: false, status: 409, error: 'already_completed' });
    const declinedSubmission = await declineSubmitter({ DB: fake.db } as unknown as Env, {
      submission: { ...submission, status: 'declined' },
      submitter,
      reason: '',
      ip: null,
      userAgent: null,
    });
    expect(declinedSubmission).toMatchObject({ ok: false, status: 409, error: 'already_declined' });
  });
});
