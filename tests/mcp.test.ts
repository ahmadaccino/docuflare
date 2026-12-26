import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { createApiToken } from '../src/api-tokens';
import type { Env } from '../src/env';
import { autoPlaceFields, buildRoles } from '../src/mcp/pdf-template';
import { fetchPublicPdf, parsePublicHttpsUrl } from '../src/safe-url';
import { publicOrigin } from '../src/urls';
import { dispatchWebhooks, signWebhookBody, webhookSignatureHeaders } from '../src/webhooks';
import { makeEnv } from './d1';
import { pngDataUrl, samplePdf } from './helpers';

const ORIGIN = 'https://docs.example.com';
let env: Env;
let token: string;

beforeEach(async () => {
  env = makeEnv();
  await env.DB.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind('u1', 'owner@example.com', 'Owner', 'x', '2026-01-01T00:00:00Z')
    .run();
  token = (await createApiToken(env, 'u1')).token;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function http(method: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return worker.request(
    `${ORIGIN}/mcp`,
    { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) },
    env,
  );
}

const auth = () => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

async function rpc(method: string, params?: unknown): Promise<any> {
  const res = await http('POST', { jsonrpc: '2.0', id: 7, method, params }, auth());
  expect(res.status).toBe(200);
  return res.json();
}

async function tool(name: string, args: unknown = {}): Promise<any> {
  const { result } = await rpc('tools/call', { name, arguments: args });
  expect(result.isError, result.content[0].text).toBeUndefined();
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  return result.structuredContent;
}

async function toolError(name: string, args: unknown): Promise<string> {
  const { result } = await rpc('tools/call', { name, arguments: args });
  expect(result.isError).toBe(true);
  return result.content[0].text;
}

async function count(table: string): Promise<number> {
  return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
}

const pdf = async (pages = 1) => Buffer.from(await samplePdf(pages)).toString('base64');
const ada = { name: 'Ada', email: 'ada@example.com' };
const bob = { name: 'Bob', email: 'bob@example.com' };

describe('MCP transport', () => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };

  it('rejects missing and invalid tokens with 401 and CORS headers', async () => {
    const rejected: Array<Record<string, string>> = [
      {},
      { Authorization: `Bearer ${token}x` },
      { Authorization: `Basic ${token}` },
      { 'X-Auth-Token': 'ds_not_a_real_token_000' },
    ];
    for (const headers of rejected) {
      const res = await http('POST', ping, headers);
      expect(res.status).toBe(401);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('www-authenticate')).toContain('Bearer');
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('accepts Bearer and X-Auth-Token without a CSRF token or JSON content type', async () => {
    const accepted: Array<Record<string, string>> = [{ Authorization: `Bearer ${token}` }, { 'X-Auth-Token': token }];
    for (const headers of accepted) {
      const res = await http('POST', ping, headers);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    }
  });

  it('negotiates the protocol version', async () => {
    for (const version of ['2025-06-18', '2025-03-26', '2024-11-05']) {
      expect((await rpc('initialize', { protocolVersion: version })).result.protocolVersion).toBe(version);
    }
    const { result } = await rpc('initialize', { protocolVersion: '2030-01-01' });
    expect(result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'docuflare', version: '1.0.0' },
      capabilities: { tools: {} },
    });
  });

  it('answers notifications with an empty 202', async () => {
    const res = await http('POST', { jsonrpc: '2.0', method: 'notifications/initialized' }, auth());
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
  });

  it('handles GET, DELETE and OPTIONS', async () => {
    const get = await http('GET');
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST, DELETE');
    expect((await http('DELETE')).status).toBe(204);
    const options = await http('OPTIONS');
    expect(options.status).toBe(204);
    expect(options.headers.get('access-control-allow-origin')).toBe('*');
    expect(options.headers.get('access-control-allow-methods')).toBe('POST, DELETE, OPTIONS');
    for (const name of ['Content-Type', 'Authorization', 'X-Auth-Token', 'Mcp-Session-Id', 'MCP-Protocol-Version']) {
      expect(options.headers.get('access-control-allow-headers')).toContain(name);
    }
  });

  it('returns JSON-RPC errors', async () => {
    const parse = await http('POST', '{nope', auth());
    expect(parse.status).toBe(400);
    expect(await parse.json()).toMatchObject({ id: null, error: { code: -32700 } });
    expect((await rpc('nope')).error.code).toBe(-32601);
    expect((await rpc('tools/call', { name: 'nope' })).error.code).toBe(-32602);
    expect((await rpc('tools/call', { name: 'constructor' })).error.code).toBe(-32602);
    expect((await http('POST', { id: 1, method: 'ping' }, auth())).status).toBe(400);
    expect((await http('POST', ping, { ...auth(), 'MCP-Protocol-Version': '1999-01-01' })).status).toBe(400);
  });

  it('answers batches, leaving out notifications', async () => {
    const res = await http('POST', [ping, { jsonrpc: '2.0', method: 'notifications/x' }, { ...ping, id: 'b' }], auth());
    expect(((await res.json()) as Array<{ id: unknown }>).map((item) => item.id)).toEqual([1, 'b']);
    expect((await http('POST', [], auth())).status).toBe(400);
  });

  it('lists every tool with a closed object schema', async () => {
    const { tools } = (await rpc('tools/list')).result;
    expect(tools.map((item: { name: string }) => item.name)).toEqual([
      'send_pdf_for_signature',
      'list_templates',
      'create_template_from_pdf',
      'create_submission',
      'list_submissions',
      'get_submission',
      'get_signed_document',
      'list_webhooks',
      'create_webhook',
      'delete_webhook',
      'send_packet_for_signature',
      'get_packet',
      'list_packets',
    ]);
    for (const item of tools) {
      expect(item.description).toBeTruthy();
      expect(item.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    }
  });
});

describe('MCP signing tools', () => {
  it('sends a PDF to two signers and tracks it to the signed document', async () => {
    const sent = await tool('send_pdf_for_signature', {
      pdf_base64: await pdf(2),
      title: 'Lease 100%',
      signers: [{ ...ada, role: 'Tenant' }, bob],
      send_email: false,
    });
    expect(sent).toMatchObject({
      template_edit_url: `${ORIGIN}/templates/${sent.template_id}/edit`,
      submission_url: `${ORIGIN}/submissions/${sent.submission_id}`,
      status: 'pending',
      submitters: [
        { ...ada, role: 'Tenant', email_status: 'skipped', message_id: null },
        { ...bob, role: 'Second Party', email_status: 'skipped', message_id: null },
      ],
    });
    expect((await toolError('get_signed_document', { submission_id: sent.submission_id }))).toContain('pending');
    expect((await tool('list_submissions', { q: '100%' })).total).toBe(1);
    expect((await tool('list_submissions', { q: '100_' })).total).toBe(0);
    expect((await tool('list_submissions', { status: 'completed' })).total).toBe(0);
    expect((await tool('list_submissions', { template_id: sent.template_id, q: 'bob@' })).submissions[0].signers).toHaveLength(2);
    expect((await tool('list_templates', { q: 'lease' })).templates[0]).toMatchObject({ field_count: 4, submission_count: 1 });
    expect((await tool('list_templates', { archived: true })).total).toBe(0);

    const sign = async (signingUrl: string) => {
      const path = `/api/sign/${signingUrl.split('/sign/')[1]}`;
      const page = (await (await worker.request(`${ORIGIN}${path}`, {}, env)).json()) as { fields: Array<{ id: string; type: string }> };
      const values = Object.fromEntries(
        page.fields.map((field) => [field.id, field.type === 'date' ? { text: '2026-12-25' } : { imageDataUrl: pngDataUrl() }]),
      );
      return worker.request(
        `${ORIGIN}${path}/submit`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values }) },
        env,
      );
    };
    // Order is preserved by default, so the second signer has to wait.
    expect((await sign(sent.submitters[1].signing_url)).status).toBe(409);
    expect((await sign(sent.submitters[0].signing_url)).status).toBe(200);
    expect((await sign(sent.submitters[1].signing_url)).status).toBe(200);

    const detail = await tool('get_submission', { submission_id: sent.submission_id });
    expect(detail.status).toBe('completed');
    expect(detail.signers.every((row: { signed_at: string }) => row.signed_at)).toBe(true);
    expect(detail.events.map((event: { type: string }) => event.type)).toContain('document.generated');
    const signed = await tool('get_signed_document', { submission_id: sent.submission_id, include_base64: true });
    expect(signed.filename).toBe('Lease 100_.pdf');
    expect(signed.signed_document_url).toBe(detail.signed_document_url);
    const bytes = Buffer.from(signed.pdf_base64, 'base64');
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBe(signed.size_bytes);
  }, 20_000);

  it('emails signers and returns the provider message id', async () => {
    const send = vi.fn(async () => ({ messageId: 'm-1' }));
    env.SEND_EMAIL = { send };
    env.EMAIL_FROM = 'noreply@example.com';
    const sent = await tool('send_pdf_for_signature', { pdf_base64: await pdf(), signers: [ada, bob] });
    expect(sent.submitters.map((row: { email_status: string; message_id: string | null }) => [row.email_status, row.message_id])).toEqual([
      ['sent', 'm-1'],
      ['deferred', null],
    ]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports bad input and leaves nothing behind', async () => {
    const field = { type: 'text', page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.05 };
    const good = await pdf();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ signers: [ada] }, 'exactly one of'],
      [{ pdf_base64: good, pdf_url: 'https://example.com/a.pdf', signers: [ada] }, 'exactly one of'],
      [{ pdf_base64: '***', signers: [ada] }, 'not valid base64'],
      [{ pdf_base64: btoa('hello'), signers: [ada] }, 'Only PDF files'],
      [{ pdf_base64: good, signers: [] }, 'signers'],
      [{ pdf_base64: good, signers: [{ name: 'X', email: 'nope' }] }, 'signers.0.email'],
      [{ pdf_base64: good, signers: [ada], sendEmail: false }, 'sendEmail'],
      [{ pdf_base64: good, signers: [{ ...ada, role: 'A' }, { ...bob, role: 'a' }] }, 'used twice'],
      [{ pdf_base64: good, signers: [ada], fields: [{ ...field, page: 0 }] }, 'numbered from 1'],
      [{ pdf_base64: good, signers: [ada], fields: [{ ...field, page: 2 }] }, 'has 1 page'],
      [{ pdf_base64: good, signers: [ada], fields: [{ ...field, x: 0.9 }] }, 'within the page'],
      [{ pdf_base64: good, signers: [ada], fields: [{ ...field, role: 'Z' }] }, 'does not match'],
      [{ pdf_base64: good, signers: [ada, bob], fields: [field] }, 'role is required'],
      [{ pdf_base64: good, signers: [ada, bob], fields: [{ ...field, role: 'First Party' }] }, 'Second Party'],
    ];
    for (const [args, message] of cases) {
      expect(await toolError('send_pdf_for_signature', args)).toContain(message);
    }
    expect([await count('templates'), await count('documents'), await count('submissions')]).toEqual([0, 0, 0]);
  });

  it('creates a template and sends it with signers matched by role', async () => {
    const field = { type: 'signature', page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.05 };
    const template = await tool('create_template_from_pdf', {
      pdf_base64: await pdf(3),
      filename: 'nda.pdf',
      roles: ['Client', 'Vendor'],
      fields: [{ ...field, role: 'client' }, { ...field, role: 'Vendor', page: 3 }],
    });
    expect(template).toMatchObject({ name: 'nda', page_count: 3, field_count: 2, builder_url: `${ORIGIN}/templates/${template.template_id}/edit` });
    const args = { template_id: template.template_id, send_email: false, order: 'random' };
    const sent = await tool('create_submission', { ...args, name: 'NDA', signers: [bob, { ...ada, role: 'client' }] });
    expect(sent.submitters.map((row: { role: string; name: string }) => [row.role, row.name])).toEqual([['Client', 'Ada'], ['Vendor', 'Bob']]);
    expect(await toolError('create_submission', { ...args, signers: [ada] })).toContain('needs 2 signer(s)');
    expect(await toolError('create_submission', { ...args, signers: [ada, { ...bob, role: 'Boss' }] })).toContain('Unknown role');
    expect(await toolError('create_submission', { ...args, template_id: 'missing', signers: [ada] })).toContain('not found');
  });

  it('stacks automatic fields without overlap for any number of signers', () => {
    for (const total of [1, 2, 7, 20]) {
      const areas = autoPlaceFields(buildRoles(Array(total).fill(undefined)), { id: 'd', page_count: 4 }).map((field) => field.areas[0]!);
      expect(areas).toHaveLength(total * 2);
      for (const [index, a] of areas.entries()) {
        expect(a.page).toBe(3);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.y + a.h).toBeLessThanOrEqual(1);
        for (const b of areas.slice(index + 1)) {
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
        }
      }
    }
  });
});

describe('MCP webhook tools', () => {
  it('returns a secret once, never lists it, and deletes', async () => {
    const created = await tool('create_webhook', { url: 'https://hooks.example.com/x' });
    expect(created.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(created.events).toContain('submission.completed');
    const custom = await tool('create_webhook', { url: 'https://hooks.example.com/y', events: ['form.completed'], secret: 'my-own-secret-value' });
    expect(custom.secret).toBe('my-own-secret-value');
    const listed = await tool('list_webhooks');
    expect(listed.webhooks).toHaveLength(2);
    expect(JSON.stringify(listed)).not.toContain(created.secret);
    expect(JSON.stringify(listed)).not.toContain(custom.secret);
    await tool('delete_webhook', { webhook_id: created.webhook_id });
    expect((await tool('list_webhooks')).webhooks).toHaveLength(1);
    expect(await toolError('delete_webhook', { webhook_id: created.webhook_id })).toContain('not found');
    expect(await toolError('create_webhook', { url: 'http://hooks.example.com' })).toContain('https://');
    expect(await toolError('create_webhook', { url: 'https://10.0.0.1/' })).toContain('private');
  });

  it('delivers events signed with the returned secret and absolute links', async () => {
    const { secret } = await tool('create_webhook', { url: 'https://hooks.example.com/x', events: ['submission.created'] });
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    const sent = await tool('send_pdf_for_signature', { pdf_base64: await pdf(), signers: [ada], send_email: false });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const init = fetchMock.mock.calls[0]![1];
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    const hmac = (payload: string) => createHmac('sha256', secret).update(payload).digest('hex');
    const [timestamp, signature] = headers['X-Docuseal-Signature']!.split('.');
    expect(signature).toBe(hmac(`${timestamp}.${body}`));
    expect(headers['X-Hub-Signature-256']).toBe(`sha256=${hmac(body)}`);
    expect(headers['Webhook-Signature']).toBe(`t=${timestamp},v1=${signature}`);
    expect(JSON.parse(body).data).toMatchObject({ submission_url: sent.submission_url, signed_document_url: null });
  });

  it('keeps X-Docuseal-Signature identical to signWebhookBody', async () => {
    const headers = await webhookSignatureHeaders('s', '{"é":1}', 1700000000);
    expect(headers['X-Docuseal-Signature']).toBe(await signWebhookBody('s', '{"é":1}', 1700000000));
    expect(headers['X-Hub-Signature-256']).toBe(`sha256=${createHmac('sha256', 's').update('{"é":1}').digest('hex')}`);
  });

  it('records a failed delivery without throwing', async () => {
    const { webhook_id: webhookId } = await tool('create_webhook', { url: 'https://hooks.example.com/x' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    await dispatchWebhooks(env, 'form.completed', { id: 1 });
    const { webhooks } = await tool('list_webhooks');
    expect(webhooks[0]).toMatchObject({ webhook_id: webhookId, last_delivery: { status: 'error', response_status: 500 } });
  });

  it('falls back from request origin to APP_URL to the live app', () => {
    expect(publicOrigin({ APP_URL: 'https://a.example/' }, 'https://b.example')).toBe('https://b.example');
    expect(publicOrigin({ APP_URL: 'https://a.example/' })).toBe('https://a.example');
    expect(publicOrigin({})).toBe('https://docuflare.ahmad-096.workers.dev');
  });
});

describe('URL guard', () => {
  it('blocks non-https, internal names and non-public addresses', () => {
    for (const url of [
      'http://example.com/a.pdf', 'ftp://example.com', 'nope', 'https://user:pw@example.com',
      'https://localhost/', 'https://LOCALHOST./', 'https://a.localhost/', 'https://db.internal/', 'https://printer.local/', 'https://intranet/',
      'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://0.0.0.0/', 'https://10.1.2.3/', 'https://172.16.0.1/',
      'https://192.168.1.1/', 'https://169.254.169.254/', 'https://100.64.0.1/', 'https://224.0.0.1/',
      'https://[::1]/', 'https://[::]/', 'https://[::ffff:127.0.0.1]/', 'https://[fe80::1]/', 'https://[fd00::1]/', 'https://[2002:7f00:1::]/', 'https://[64:ff9b::7f00:1]/',
    ]) {
      expect(parsePublicHttpsUrl(url).ok, url).toBe(false);
    }
    for (const url of ['https://example.com/a.pdf', 'https://8.8.8.8/', 'https://172.32.0.1/', 'https://[2606:4700::1111]/']) {
      expect(parsePublicHttpsUrl(url).ok, url).toBe(true);
    }
  });

  it('checks every redirect and caps the size', async () => {
    const respond = (map: Record<string, () => Response>) =>
      vi.stubGlobal('fetch', vi.fn(async (url: string) => map[url]!()));
    const redirect = (location: string) => () => new Response(null, { status: 302, headers: { Location: location } });
    respond({ 'https://a.example/x': redirect('https://127.0.0.1/secret') });
    expect(await fetchPublicPdf('https://a.example/x')).toMatchObject({ ok: false, message: expect.stringContaining('redirect target') });
    respond({ 'https://a.example/x': redirect('/x') });
    expect(await fetchPublicPdf('https://a.example/x')).toMatchObject({ ok: false, message: expect.stringContaining('too many') });
    respond({ 'https://a.example/x': redirect('/y'), 'https://a.example/y': () => new Response('12345') });
    expect(await fetchPublicPdf('https://a.example/x', 5)).toMatchObject({ ok: true });
    expect(await fetchPublicPdf('https://a.example/x', 4)).toMatchObject({ ok: false, message: expect.stringContaining('larger') });
    respond({ 'https://a.example/x': () => new Response('gone', { status: 404 }) });
    expect(await fetchPublicPdf('https://a.example/x')).toMatchObject({ ok: false, message: expect.stringContaining('404') });
  });

  it('sends a PDF fetched from a URL, named after the file', async () => {
    const bytes = await samplePdf(1);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes as Uint8Array<ArrayBuffer>)));
    await tool('send_pdf_for_signature', { pdf_url: 'https://files.example.com/My%20Lease.pdf?sig=1', signers: [ada], send_email: false });
    expect((await tool('list_templates')).templates[0].name).toBe('My Lease');
  });
});
