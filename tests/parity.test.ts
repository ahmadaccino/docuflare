import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fromBuilderTemplate, toUpstreamFields, builderSaveSchema } from '../src/compat';
import { buildSignedPdf } from '../src/pdf/fill';
import { validateSubmitterValues } from '../src/sign-validation';
import { checkLoginRateLimit, recordLoginFailure, clearLoginFailures, LOGIN_MAX_FAILURES } from '../src/rate-limit';
import { createApiToken, verifyApiToken } from '../src/api-tokens';
import { signWebhookBody, hmacHex, generateHmacSecret } from '../src/webhooks';
import { sha256Hex } from '../src/lib';
import { makePng } from './helpers';
import type { TemplateField, FieldValues } from '../shared/types';

const STANDARD_FONTS = `${process.cwd()}/node_modules/pdfjs-dist/standard_fonts/`;

function area(x = 0.1, y = 0.1, w = 0.3, h = 0.05) {
  return { documentId: 'd1', page: 0, x, y, w, h };
}

describe('compat options round-trip', () => {
  it('emits options only for select/radio/multiple and preserves them', () => {
    const fields: TemplateField[] = [
      { id: 'sig', type: 'signature', name: 'Sig', required: true, submitterId: 's', areas: [area()] },
      { id: 'sel', type: 'select', name: 'Sel', required: true, submitterId: 's', areas: [area()], options: [{ value: 'A', uuid: 'o1' }, { value: 'B', uuid: 'o2' }] },
      { id: 'txt', type: 'text', name: 'Txt', required: false, submitterId: 's', areas: [area()] },
    ];
    const up = toUpstreamFields(fields);
    expect(up.find((f) => f.uuid === 'sig')!.options).toBeUndefined();
    expect(up.find((f) => f.uuid === 'txt')!.options).toBeUndefined();
    expect(up.find((f) => f.uuid === 'sel')!.options).toEqual([{ value: 'A', uuid: 'o1' }, { value: 'B', uuid: 'o2' }]);

    const parsed = builderSaveSchema.parse({ template: { name: 'T', submitters: [{ uuid: 's', name: 'S' }], fields: up } });
    const back = fromBuilderTemplate(parsed.template);
    expect(back.fields.find((f) => f.id === 'sig')!.options).toBeUndefined();
    expect(back.fields.find((f) => f.id === 'sel')!.options).toEqual([{ value: 'A', uuid: 'o1' }, { value: 'B', uuid: 'o2' }]);
  });

  it('accepts all supported field types and drops unknown ones', () => {
    const types = ['signature', 'initials', 'text', 'date', 'checkbox', 'number', 'select', 'radio', 'multiple', 'image', 'file', 'stamp', 'cells', 'phone', 'payment'];
    const up = types.map((t) => ({ uuid: 'u-' + t, submitter_uuid: 's', type: t, name: t, required: false, areas: [{ attachment_uuid: 'd1', page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }], preferences: {}, options: [] }));
    const parsed = builderSaveSchema.parse({ template: { name: 'T', submitters: [{ uuid: 's', name: 'S' }], fields: up } });
    const back = fromBuilderTemplate(parsed.template);
    expect(back.fields.map((f) => f.type)).not.toContain('payment');
    expect(back.fields.length).toBe(14);
  });

  it('preserves preferences/default_value/readonly and phone no_verification', () => {
    const fields: TemplateField[] = [
      { id: 'd', type: 'date', name: 'D', required: true, submitterId: 's', areas: [area()], preferences: { format: 'MM/DD/YYYY' }, defaultValue: '2026-01-01' },
      { id: 'p', type: 'phone', name: 'P', required: true, submitterId: 's', areas: [area()] },
    ];
    const up = toUpstreamFields(fields);
    expect(up.find((f) => f.uuid === 'd')!.preferences.format).toBe('MM/DD/YYYY');
    expect(up.find((f) => f.uuid === 'd')!.default_value).toBe('2026-01-01');
    expect((up.find((f) => f.uuid === 'p')!.preferences as Record<string, unknown>).no_verification).toBe(true);
  });
});

describe('sign validation for new field types', () => {
  const base = (type: TemplateField['type'], extra: Partial<TemplateField> = {}): TemplateField => ({
    id: 'f', type, name: 'F', required: true, submitterId: 's', areas: [area()], ...extra,
  });
  it('validates number, select, multiple, attachments', () => {
    expect(validateSubmitterValues([base('number')], { f: { text: '42' } }).ok).toBe(true);
    expect(validateSubmitterValues([base('number')], { f: { text: 'abc' } }).ok).toBe(false);
    expect(validateSubmitterValues([base('select', { options: [{ value: 'A', uuid: 'o' }] })], { f: { text: 'A' } }).ok).toBe(true);
    expect(validateSubmitterValues([base('select', { options: [{ value: 'A', uuid: 'o' }] })], { f: { text: 'Z' } }).ok).toBe(false);
    expect(validateSubmitterValues([base('multiple', { options: [{ value: 'A', uuid: 'o' }] })], { f: { selections: ['A'] } }).ok).toBe(true);
    expect(validateSubmitterValues([base('file')], { f: { attachments: [{ id: 'a', filename: 'x.pdf', contentType: 'application/pdf' }] } }).ok).toBe(true);
    expect(validateSubmitterValues([base('image')], { f: {} }).ok).toBe(false);
  });
});

async function sourcePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([612, 792]);
  p.drawText('Source', { x: 50, y: 740, size: 12, font });
  return doc.save();
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STANDARD_FONTS, useWorkerFetch: false, disableFontFace: true }).promise;
  const p = await pdf.getPage(1);
  const c = await p.getTextContent();
  const s = c.items.map((i) => ('str' in i ? i.str : '')).join(' ');
  await pdf.destroy();
  return s;
}

describe('fill.ts new field types', () => {
  it('flattens text/number/select/multiple/cells/phone and image attachments', async () => {
    const png = makePng(40, 20);
    const fields: TemplateField[] = [
      { id: 't', type: 'text', name: 'T', required: true, submitterId: 's', areas: [area(0.1, 0.1)] },
      { id: 'n', type: 'number', name: 'N', required: true, submitterId: 's', areas: [area(0.1, 0.2)] },
      { id: 'sel', type: 'select', name: 'S', required: true, submitterId: 's', areas: [area(0.1, 0.3)], options: [{ value: 'Alpha', uuid: 'o' }] },
      { id: 'mul', type: 'multiple', name: 'M', required: true, submitterId: 's', areas: [area(0.1, 0.4)], options: [{ value: 'Alpha', uuid: 'o' }] },
      { id: 'c', type: 'cells', name: 'C', required: true, submitterId: 's', areas: [{ ...area(0.1, 0.5), cellW: 0.02 }] },
      { id: 'ph', type: 'phone', name: 'P', required: true, submitterId: 's', areas: [area(0.1, 0.6)] },
      { id: 'img', type: 'image', name: 'I', required: true, submitterId: 's', areas: [area(0.5, 0.1, 0.2, 0.1)] },
      { id: 'file', type: 'file', name: 'F', required: true, submitterId: 's', areas: [area(0.5, 0.3)] },
    ];
    const values: FieldValues = {
      t: { text: 'Hello World' },
      n: { text: '42' },
      sel: { text: 'Alpha' },
      mul: { selections: ['Alpha'] },
      c: { text: 'AB12' },
      ph: { text: '+12025550123' },
      img: { attachments: [{ id: 'a1', filename: 'img.png', contentType: 'image/png' }] },
      file: { attachments: [{ id: 'a2', filename: 'contract.pdf', contentType: 'application/pdf' }] },
    };
    const bytes = await buildSignedPdf({
      documents: [{ id: 'd1', bytes: await sourcePdf() }],
      fields,
      values,
      attachments: { a1: { id: 'a1', bytes: png, contentType: 'image/png', filename: 'img.png' } },
      audit: { submissionId: 's1', submissionName: 'S', templateName: 'T', createdAt: '2026-01-01', completedAt: '2026-01-02', submitters: [], events: [], sourceDocumentNames: ['src.pdf'] },
    });
    const text = await pdfText(bytes);
    expect(text).toContain('Hello World');
    expect(text).toContain('42');
    expect(text).toContain('Alpha');
    expect(text).toContain('+12025550123');
    expect(text).toContain('contract.pdf');
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STANDARD_FONTS, useWorkerFetch: false, disableFontFace: true }).promise;
    const p = await pdf.getPage(1);
    const ops = await p.getOperatorList();
    const imgs = ops.fnArray.filter((fn: number) => fn === pdfjs.OPS.paintImageXObject).length;
    await pdf.destroy();
    expect(imgs).toBeGreaterThanOrEqual(1);
  });
});

/* Minimal in-memory D1 mock for the specific queries used by rate-limit / api-tokens. */
function makeFakeDb() {
  const attempts: Array<{ ip: string; email: string; created_at: string }> = [];
  const tokens: Array<{ id: string; user_id: string; token_hash: string; prefix: string; created_at: string; last_used_at: string | null }> = [];
  const users = [{ id: 'u1', email: 'owner@example.com', name: 'Owner' }];
  const prepare = (sql: string) => ({
    bind: (...args: unknown[]) => ({
      first: async () => {
        if (sql.includes('FROM login_attempts') && sql.includes('ip = ?')) {
          const rows = attempts.filter((a) => a.ip === args[0] && a.created_at > (args[1] as string));
          return { count: rows.length, latest: rows.map((r) => r.created_at).sort().pop() ?? null };
        }
        if (sql.includes('FROM login_attempts') && sql.includes('email = ?')) {
          const rows = attempts.filter((a) => a.email === args[0] && a.created_at > (args[1] as string));
          return { count: rows.length, latest: rows.map((r) => r.created_at).sort().pop() ?? null };
        }
        if (sql.includes('FROM api_tokens t JOIN users')) {
          const t = tokens.find((t) => t.token_hash === args[0]);
          if (!t) return null;
          const u = users.find((u) => u.id === t.user_id)!;
          return { token_id: t.id, id: u.id, email: u.email, name: u.name };
        }
        return null;
      },
      all: async () => ({ results: [] }),
      run: async () => {
        if (sql.startsWith('INSERT INTO login_attempts')) attempts.push({ ip: args[1] as string, email: args[2] as string, created_at: args[3] as string });
        if (sql.startsWith('DELETE FROM login_attempts')) {
          for (let i = attempts.length - 1; i >= 0; i--) if (attempts[i]!.ip === args[0] || attempts[i]!.email === args[1]) attempts.splice(i, 1);
        }
        if (sql.startsWith('DELETE FROM api_tokens')) {
          for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i]!.user_id === args[0]) tokens.splice(i, 1);
        }
        if (sql.startsWith('INSERT INTO api_tokens')) tokens.push({ id: args[0] as string, user_id: args[1] as string, token_hash: args[2] as string, prefix: args[3] as string, created_at: args[4] as string, last_used_at: null });
        if (sql.startsWith('UPDATE api_tokens')) { const t = tokens.find((t) => t.id === args[1]); if (t) t.last_used_at = args[0] as string; }
        return { meta: { changes: 1 } };
      },
    }),
  });
  return { prepare } as unknown as D1Database;
}

describe('login rate limiting', () => {
  it('allows up to 4 failures then limits at 5 per email and per ip', async () => {
    const db = makeFakeDb();
    const now = Date.now();
    for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) {
      await recordLoginFailure(db, { ip: '1.2.3.4', email: 'a@b.c', now: now + i });
    }
    expect((await checkLoginRateLimit(db, { ip: '1.2.3.4', email: 'a@b.c', now: now + 10 })).limited).toBe(false);
    await recordLoginFailure(db, { ip: '1.2.3.4', email: 'a@b.c', now: now + 10 });
    const limited = await checkLoginRateLimit(db, { ip: '1.2.3.4', email: 'a@b.c', now: now + 20 });
    expect(limited.limited).toBe(true);
    expect(limited.retryAfterSeconds).toBeGreaterThan(0);
    // different ip but same email still limited
    expect((await checkLoginRateLimit(db, { ip: '9.9.9.9', email: 'a@b.c', now: now + 20 })).limited).toBe(true);
    // after window passes, allowed again
    expect((await checkLoginRateLimit(db, { ip: '1.2.3.4', email: 'a@b.c', now: now + 16 * 60 * 1000 })).limited).toBe(false);
    await clearLoginFailures(db, { ip: '1.2.3.4', email: 'a@b.c' });
    expect((await checkLoginRateLimit(db, { ip: '1.2.3.4', email: 'a@b.c', now: now + 30 })).limited).toBe(false);
  });
});

describe('API token auth', () => {
  it('creates a token, verifies it, and rejects invalid tokens', async () => {
    const db = makeFakeDb();
    const env = { DB: db } as never;
    const created = await createApiToken(env, 'u1');
    expect(created.token.startsWith('ds_')).toBe(true);
    const user = await verifyApiToken(env, created.token);
    expect(user?.id).toBe('u1');
    expect(await verifyApiToken(env, 'ds_wrong')).toBeNull();
    // rotate replaces old token
    const rotated = await createApiToken(env, 'u1');
    expect(await verifyApiToken(env, created.token)).toBeNull();
    expect((await verifyApiToken(env, rotated.token))?.id).toBe('u1');
  });
});

describe('webhook signing', () => {
  it('produces timestamp.hmac format verifiable with the secret', async () => {
    const secret = generateHmacSecret();
    expect(secret.startsWith('whsec_')).toBe(true);
    const body = JSON.stringify({ event_type: 'form.completed', data: { id: 1 } });
    const header = await signWebhookBody(secret, body, 1700000000);
    const [ts, sig] = header.split('.');
    expect(ts).toBe('1700000000');
    const expected = await hmacHex(secret, `${ts}.${body}`);
    expect(sig).toBe(expected);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
  });
});
