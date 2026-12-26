import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { createApiToken } from '../src/api-tokens';
import { hashPassword } from '../src/auth';
import type { Env } from '../src/env';
import { makeEnv } from './d1';
import { pngDataUrl, samplePdf } from './helpers';

const ORIGIN = 'https://docs.example.com';
const ada = { name: 'Ada', email: 'ada@example.com' };
const bob = { name: 'Bob', email: 'bob@example.com' };
let env: Env;
let token: string;
let pdf: string;

async function addUser(id: string): Promise<string> {
  await env.DB.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, `${id}@example.com`, id, 'x', '2026-01-01T00:00:00Z')
    .run();
  return (await createApiToken(env, id)).token;
}

beforeEach(async () => {
  env = makeEnv();
  token = await addUser('u1');
  pdf = Buffer.from(await samplePdf(1)).toString('base64');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function call(name: string, args: unknown, apiToken = token): Promise<any> {
  const res = await worker.request(
    `${ORIGIN}/mcp`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    },
    env,
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: unknown }).result;
}

async function tool(name: string, args: unknown = {}): Promise<any> {
  const result = await call(name, args);
  expect(result.isError, result.content[0].text).toBeUndefined();
  return result.structuredContent;
}

async function toolError(name: string, args: unknown, apiToken?: string): Promise<string> {
  const result = await call(name, args, apiToken);
  expect(result.isError).toBe(true);
  return result.content[0].text;
}

function sendPacket(overrides: Record<string, unknown> = {}): Promise<any> {
  return tool('send_packet_for_signature', {
    title: 'Onboarding',
    documents: ['Form W-9', 'NDA', 'Contract'].map((title) => ({ pdf_base64: pdf, title })),
    signers: [ada],
    send_email: false,
    ...overrides,
  });
}

async function get(url: string): Promise<{ status: number; html: string }> {
  const res = await worker.request(url, {}, env);
  return { status: res.status, html: await res.text() };
}

async function signingUrl(submissionId: string, signerIndex = 0): Promise<string> {
  return (await tool('get_submission', { submission_id: submissionId })).signers[signerIndex].signing_url;
}

async function sign(submissionId: string, signerIndex = 0): Promise<void> {
  const base = (await signingUrl(submissionId, signerIndex)).replace('/sign/', '/api/sign/');
  const page = (await (await worker.request(base, {}, env)).json()) as { fields: Array<{ id: string; type: string }> };
  const values = Object.fromEntries(
    page.fields.map((field) => [field.id, field.type === 'date' ? { text: '2026-12-25' } : { imageDataUrl: pngDataUrl() }]),
  );
  const res = await worker.request(
    `${base}/submit`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values }) },
    env,
  );
  expect(res.status).toBe(200);
}

function decline(packetSigningUrl: string, position: number, csrf = 'c'.repeat(32)): Promise<Response> {
  return Promise.resolve(
    worker.request(
      `${packetSigningUrl}/documents/${position}/decline`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `ds_csrf=${'c'.repeat(32)}` },
        body: new URLSearchParams({ reason: 'Wrong terms', _csrf: csrf }).toString(),
      },
      env,
    ),
  );
}

async function count(table: string): Promise<number> {
  return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
}

const PACKET_TABLES = ['signing_packets', 'signing_packet_items', 'signing_packet_signers', 'signing_packet_signer_items'];

describe('send_packet_for_signature', () => {
  it('creates one submission per document and one link per signer', async () => {
    const sent = await sendPacket({ signers: [{ ...ada, role: 'Client' }, bob] });
    expect(sent).toMatchObject({
      title: 'Onboarding',
      status: 'pending',
      packet_url: `${ORIGIN}/packets/${sent.packet_id}`,
      documents: [
        { position: 1, title: 'Form W-9' },
        { position: 2, title: 'NDA' },
        { position: 3, title: 'Contract' },
      ],
      signers: [
        { ...ada, role: 'Client', email_status: 'skipped', message_id: null },
        { ...bob, role: 'Second Party', email_status: 'skipped', message_id: null },
      ],
    });
    expect(sent.documents[0].submission_url).toBe(`${ORIGIN}/submissions/${sent.documents[0].submission_id}`);
    expect(sent.signers[0].packet_signing_url).toMatch(/^https:\/\/docs\.example\.com\/packet\/[\w-]{32}$/);
    expect(await Promise.all([...PACKET_TABLES, 'submissions', 'submitters'].map(count))).toEqual([1, 3, 2, 6, 3, 6]);
  });

  it('emails each signer exactly once and never links to a single document', async () => {
    const send = vi.fn(async (_message: { to: string; subject: string; text: string; html: string }) => ({ messageId: 'm-1' }));
    env.SEND_EMAIL = { send } as unknown as Env['SEND_EMAIL'];
    env.EMAIL_FROM = 'noreply@example.com';
    const sent = await sendPacket({ signers: [ada, bob], send_email: true, title: 'A & B' });
    expect(send.mock.calls.map(([message]) => message.to)).toEqual([ada.email, bob.email]);
    expect(sent.signers.map((row: { email_status: string; message_id: string }) => [row.email_status, row.message_id])).toEqual([
      ['sent', 'm-1'],
      ['sent', 'm-1'],
    ]);
    for (const [index, [message]] of send.mock.calls.entries()) {
      const url = sent.signers[index].packet_signing_url;
      expect(message.text).toContain('You have 3 documents to review and sign in "A & B":\n1. Form W-9\n2. NDA\n3. Contract');
      expect(message.text.split(url)).toHaveLength(2);
      expect(message.html.match(/href="[^"]*"/g)).toEqual([`href="${url}"`]);
      expect(message.html).toContain('A &amp; B');
      expect(message.text + message.html).not.toContain('/sign/');
    }
    // The next signer already has the packet link, so finishing a document invites nobody again.
    await sign(sent.documents[0].submission_id);
    expect(send).toHaveBeenCalledTimes(2);
    const { events } = await tool('get_submission', { submission_id: sent.documents[1].submission_id });
    expect(events.filter((event: { type: string }) => event.type === 'link.sent')).toHaveLength(2);
  });

  it('validates limits and leaves nothing behind when a later document fails', async () => {
    const good = { pdf_base64: pdf };
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ documents: [] }, 'documents'],
      [{ documents: Array(21).fill(good) }, 'documents'],
      [{ signers: [] }, 'signers'],
      [{ signers: Array.from({ length: 21 }, (_, i) => ({ name: 'S', email: `s${i}@example.com` })) }, 'signers'],
      [{ title: ' ' }, 'title'],
      [{ order: 'sideways' }, 'order'],
      [{ documents: [good, {}] }, 'documents.1: Provide exactly one of'],
      [{ documents: [good, { pdf_base64: btoa('nope') }] }, 'documents.1: Only PDF files'],
    ];
    for (const [overrides, message] of cases) {
      const args = { title: 'P', documents: [good], signers: [ada], send_email: false, ...overrides };
      expect(await toolError('send_packet_for_signature', args)).toContain(message);
    }
    expect(await Promise.all([...PACKET_TABLES, 'templates', 'documents', 'submissions'].map(count))).toEqual(Array(7).fill(0));
  });

  it('removes everything when storing the packet fails', async () => {
    const prepare = env.DB.prepare.bind(env.DB);
    env.DB.prepare = (sql: string) => {
      if (sql.includes('INSERT INTO signing_packet_signer_items')) throw new Error('disk full');
      return prepare(sql);
    };
    const res = await worker.request(
      `${ORIGIN}/mcp`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'send_packet_for_signature', arguments: { title: 'P', documents: [{ pdf_base64: pdf }], signers: [ada], send_email: false } },
        }),
      },
      env,
    );
    expect(await res.json()).toMatchObject({ error: { code: -32603 } });
    expect(await Promise.all([...PACKET_TABLES, 'templates', 'submissions', 'submitters'].map(count))).toEqual(Array(7).fill(0));
  });

  it('requires a valid token', async () => {
    const res = await worker.request(`${ORIGIN}/mcp`, { method: 'POST', body: '{}' }, env);
    expect(res.status).toBe(401);
  });
});

describe('packet page', () => {
  it('moves through the documents, resumes on reload and ends with every download', async () => {
    const sent = await sendPacket();
    const url = sent.signers[0].packet_signing_url;
    const path = new URL(url).pathname;
    for (const [index, document] of sent.documents.entries()) {
      const { status, html } = await get(url);
      expect(status).toBe(200);
      expect(html).toContain(`Document ${index + 1} of 3`);
      expect(html).toContain(`${index} of 3 completed`);
      expect(html.match(/<submission-form/g)).toHaveLength(1);
      expect(html).toContain(`data-completed-redirect-url="${path}"`);
      expect(html).toContain(`action="${path}/documents/${index + 1}/decline"`);
      await sign(document.submission_id);
    }
    const { html } = await get(url);
    expect(html).toContain('All documents signed');
    expect(html).toContain('3 of 3 completed');
    expect(html).not.toContain('<submission-form');
    const downloads = [...html.matchAll(/href="(\/api\/sign\/[^"]+\/document\/final)"/g)].map((match) => match[1]);
    expect(new Set(downloads).size).toBe(3);
    for (const href of downloads) {
      const res = await worker.request(`${ORIGIN}${href}`, {}, env);
      expect(res.headers.get('content-type')).toBe('application/pdf');
    }
    expect((await get(`${url}?document=2`)).html).toContain('Document 2 of 3');
  }, 20_000);

  it('lets the signer open a later document first', async () => {
    const sent = await sendPacket();
    const url = sent.signers[0].packet_signing_url;
    expect((await get(`${url}?document=3`)).html).toContain('Document 3 of 3');
    await sign(sent.documents[2].submission_id);
    expect((await get(url)).html).toContain('Document 1 of 3');
    expect((await get(`${url}?document=99`)).html).toContain('Document 1 of 3');
  });

  it('continues after a decline and reports the packet as declined', async () => {
    const sent = await sendPacket();
    const url = sent.signers[0].packet_signing_url;
    expect((await decline(url, 1, 'wrong')).status).toBe(403);
    expect((await decline(url, 9)).status).toBe(404);
    const res = await decline(url, 1);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(new URL(url).pathname);
    const { html } = await get(url);
    expect(html).toContain('Document 2 of 3');
    expect(html).toContain('0 of 3 completed, 1 declined');
    expect(html).toContain('data-packet-step="declined"');
    await sign(sent.documents[1].submission_id);
    await sign(sent.documents[2].submission_id);
    expect((await get(url)).html).toContain('You have finished this packet');
    expect(await tool('get_packet', { packet_id: sent.packet_id })).toMatchObject({
      status: 'declined',
      completed_at: null,
      completed_documents: 2,
      signers: [{ status: 'declined', completed_documents: 2 }],
      documents: [{ status: 'declined', signed_document_url: null }, { status: 'completed' }, { status: 'completed' }],
    });
  }, 20_000);

  it('shows the awaiting state until the earlier signer finishes', async () => {
    const sent = await sendPacket({ signers: [ada, bob] });
    const [first, second] = sent.signers.map((row: { packet_signing_url: string }) => row.packet_signing_url);
    const waiting = (await get(second)).html;
    expect(waiting).toContain('Awaiting completion by the other party');
    expect(waiting).toContain('Document 1 of 3');
    expect(waiting).not.toContain('<submission-form');
    await sign(sent.documents[0].submission_id, 0);
    expect((await get(second)).html).toContain('<submission-form');
    expect((await get(`${first}?document=1`)).html).toContain('Other signers still need to sign this document.');
    const anyOrder = await sendPacket({ signers: [ada, bob], order: 'random' });
    expect((await get(anyOrder.signers[1].packet_signing_url)).html).toContain('<submission-form');
  });

  it("never exposes another signer's links and returns 404 for unknown tokens", async () => {
    const sent = await sendPacket({ signers: [ada, bob] });
    const { html } = await get(sent.signers[0].packet_signing_url);
    expect(html).not.toContain(new URL(sent.signers[1].packet_signing_url).pathname);
    for (const document of sent.documents) {
      expect(html).not.toContain((await signingUrl(document.submission_id, 1)).split('/sign/')[1]);
    }
    expect((await get(`${ORIGIN}/packet/nonexistent`)).status).toBe(404);
    const dashboard = await worker.request(sent.packet_url, {}, env);
    expect([dashboard.status, dashboard.headers.get('location')]).toEqual([302, '/login']);
  });
});

describe('packet webhooks', () => {
  it('fires packet.created and a single signed packet.completed', async () => {
    const { secret, events } = await tool('create_webhook', { url: 'https://hooks.example.com/x' });
    expect(events).toContain('packet.completed');
    await tool('create_webhook', { url: 'https://hooks.example.com/created', events: ['packet.created'] });
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    const deliveries = (type: string) =>
      fetchMock.mock.calls.map(([, init]) => init).filter((init) => JSON.parse(init.body as string).event_type === type);

    const sent = await sendPacket();
    await vi.waitFor(() => expect(deliveries('packet.created')).toHaveLength(1));
    expect(JSON.parse(deliveries('packet.created')[0]!.body as string).data).toMatchObject({ id: sent.packet_id, status: 'pending' });

    for (const document of sent.documents) {
      expect(deliveries('packet.completed')).toHaveLength(0);
      await sign(document.submission_id);
    }
    await vi.waitFor(() => expect(deliveries('packet.completed')).toHaveLength(1));
    await vi.waitFor(() => expect(deliveries('submission.completed')).toHaveLength(3));
    await vi.waitFor(() => expect(deliveries('form.completed')).toHaveLength(3));
    await get(sent.signers[0].packet_signing_url);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deliveries('packet.completed')).toHaveLength(1);

    const init = deliveries('packet.completed')[0]!;
    const body = init.body as string;
    const headers = init.headers as Record<string, string>;
    const hmac = (payload: string) => createHmac('sha256', secret).update(payload).digest('hex');
    const [timestamp, signature] = headers['X-Docuseal-Signature']!.split('.');
    expect(signature).toBe(hmac(`${timestamp}.${body}`));
    expect(headers['X-Hub-Signature-256']).toBe(`sha256=${hmac(body)}`);
    expect(headers['Webhook-Signature']).toBe(`t=${timestamp},v1=${signature}`);
    const packet = await tool('get_packet', { packet_id: sent.packet_id });
    expect(JSON.parse(body).data).toEqual({
      id: sent.packet_id,
      name: 'Onboarding',
      status: 'completed',
      completed_at: packet.completed_at,
      documents: packet.documents.map((document: Record<string, unknown>) => ({
        position: document.position,
        title: document.title,
        submission_id: document.submission_id,
        signed_document_url: expect.stringMatching(/\/api\/sign\/[^/]+\/document\/final$/),
      })),
    });
  }, 20_000);

  it('does not fire packet.completed when a document was declined', async () => {
    await tool('create_webhook', { url: 'https://hooks.example.com/x' });
    const types: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      types.push(JSON.parse(init.body as string).event_type);
      return new Response('ok');
    }));
    const sent = await sendPacket();
    await decline(sent.signers[0].packet_signing_url, 3);
    await sign(sent.documents[0].submission_id);
    await sign(sent.documents[1].submission_id);
    await vi.waitFor(() => expect(types.filter((type) => type === 'submission.completed')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(types).toContain('form.declined');
    expect(types).not.toContain('packet.completed');
  }, 20_000);
});

describe('get_packet and list_packets', () => {
  it('tracks progress, filters by status and hides other users\' packets', async () => {
    const done = await sendPacket({ documents: [{ pdf_base64: pdf, title: 'Only' }], title: 'Done' });
    const open = await sendPacket({ title: 'Open' });
    await sign(done.documents[0].submission_id);
    await sign(open.documents[0].submission_id);
    expect(await tool('get_packet', { packet_id: open.packet_id })).toMatchObject({
      status: 'pending',
      completed_documents: 1,
      total_documents: 3,
      signers: [{ packet_signing_url: open.signers[0].packet_signing_url, completed_documents: 1, total_documents: 3 }],
    });
    const listed = async (args = {}) => {
      const { total, packets } = await tool('list_packets', args);
      return [total, packets.map((packet: { title: string }) => packet.title).sort()];
    };
    expect(await listed()).toEqual([2, ['Done', 'Open']]);
    expect(await listed({ status: 'completed' })).toEqual([1, ['Done']]);
    expect(await listed({ status: 'pending' })).toEqual([1, ['Open']]);
    expect(await listed({ status: 'declined' })).toEqual([0, []]);
    expect((await tool('list_packets', { limit: 1 })).packets).toHaveLength(1);
    expect(await toolError('list_packets', { limit: 101 })).toContain('limit');
    expect(await toolError('get_packet', { packet_id: 'missing' })).toContain('not found');

    const other = await addUser('u2');
    expect(await toolError('get_packet', { packet_id: open.packet_id }, other)).toContain('not found');
    expect((await call('list_packets', {}, other)).structuredContent.total).toBe(0);
  }, 20_000);
});

describe('packets in the dashboard', () => {
  async function login(): Promise<(path: string, form?: boolean) => Promise<Response>> {
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword('password-123'), 'u1').run();
    const res = await worker.request(
      `${ORIGIN}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'u1@example.com', password: 'password-123' }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const session = /ds_session=[^;]+/.exec(res.headers.get('set-cookie') ?? '')![0];
    const csrf = 'c'.repeat(32);
    return async (path, form = false) =>
      worker.request(
        `${ORIGIN}${path}`,
        {
          method: form ? 'POST' : 'GET',
          headers: { Cookie: `${session}; ds_csrf=${csrf}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form ? `_csrf=${csrf}` : undefined,
        },
        env,
      );
  }

  it('links documents to the packet page and re-sends the packet link, not a document link', async () => {
    const sent = await sendPacket();
    const request = await login();
    const packetPath = `/packets/${sent.packet_id}`;
    const submissionId = sent.documents[1].submission_id;
    for (const path of ['/submissions', `/submissions/${submissionId}`]) {
      expect(await (await request(path)).text()).toContain(`href="${packetPath}"`);
    }
    expect(await (await request(packetPath)).text()).toContain(`data-copy-value="${sent.signers[0].packet_signing_url}"`);
    expect((await request('/packets/missing')).status).toBe(404);

    const send = vi.fn(async (_message: { text: string }) => ({ messageId: 'm-1' }));
    env.SEND_EMAIL = { send } as unknown as Env['SEND_EMAIL'];
    env.EMAIL_FROM = 'noreply@example.com';
    const { signers } = await tool('get_submission', { submission_id: submissionId });
    await request(`/submissions/${submissionId}/submitters/${signers[0].id}/resend`, true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].text).toContain(sent.signers[0].packet_signing_url);
    expect(send.mock.calls[0]![0].text).not.toContain('/sign/');
  });

  it('keeps the packet usable when a document is deleted and removes it with the last one', async () => {
    const sent = await sendPacket();
    const other = await sendPacket({ title: 'Untouched' });
    const request = await login();
    const url = sent.signers[0].packet_signing_url;
    await request(`/submissions/${sent.documents[0].submission_id}/delete`, true);
    expect((await get(url)).html).toContain('Document 1 of 2');
    for (const document of sent.documents.slice(1)) await request(`/submissions/${document.submission_id}/delete`, true);
    expect((await get(url)).status).toBe(404);
    expect(await Promise.all(PACKET_TABLES.map(count))).toEqual([1, 3, 1, 3]);
    expect((await tool('get_packet', { packet_id: other.packet_id })).total_documents).toBe(3);
  });
});
