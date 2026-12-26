/* End-to-end API integration check against a running instance (local wrangler dev or deployed).
   Usage: BASE_URL=http://127.0.0.1:8787 node scripts/integration.mjs
   Creates an owner account — only run against a fresh instance (local) or a dedicated test deploy. */
import zlib from 'node:zlib';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const standardFontDataUrl = `${fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url))}/`;
const suffix = Math.random().toString(36).slice(2, 8);
const OWNER = { name: 'Integration Owner', email: `owner-${suffix}@example.com`, password: 'integration-password-123' };

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

function ok(message) {
  console.log(`  ✓ ${message}`);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (0xedb88320 ^ (crc >>> 1)) >>> 0 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  const crcInput = Buffer.concat([out.subarray(4, 8), Buffer.from(data)]);
  out.writeUInt32BE(crc32(crcInput), 8 + data.length);
  return out;
}

function makePngDataUrl(width = 160, height = 48) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * stride + 1 + x * 4;
      const border = y < 4 || y > height - 5 || x < 4 || x > width - 5;
      raw[o] = border ? 20 : 30;
      raw[o + 1] = border ? 24 : 60;
      raw[o + 2] = border ? 40 : 200;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function makeSourcePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  page.drawText('SERVICE AGREEMENT', { x: 60, y: 710, size: 22, font: bold, color: rgb(0.07, 0.09, 0.15) });
  page.drawText('This is an integration test document for DocuFlare.', {
    x: 60,
    y: 670,
    size: 12,
    font,
    color: rgb(0.2, 0.25, 0.35),
  });
  page.drawText('Signed by:', { x: 60, y: 520, size: 11, font: bold, color: rgb(0.2, 0.25, 0.35) });
  return doc.save();
}

let cookie = '';
let csrfCookie = '';
async function request(path, { method = 'GET', body, auth = true, expectStatus, contentType } = {}) {
  const headers = {};
  if (auth && cookie) headers.Cookie = cookie;
  let payload = body;
  if (body !== undefined && !(body instanceof FormData) && !(body instanceof Uint8Array)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: 'manual' });
  if (auth) {
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const entry of setCookies) {
      if (entry.startsWith('ds_session=')) cookie = entry.split(';')[0];
      if (entry.startsWith('ds_csrf=')) csrfCookie = entry.split(';')[0].split('=')[1];
    }
  }
  if (expectStatus !== undefined) {
    assert(res.status === expectStatus, `${method} ${path}: expected ${expectStatus}, got ${res.status}`);
  }
  const type = contentType ?? (res.headers.get('content-type') ?? '');
  if (type.includes('application/json')) {
    return { res, data: await res.json() };
  }
  return { res, data: new Uint8Array(await res.arrayBuffer()), type };
}

async function formPost(path, fields, { expectStatus } = {}) {
  const body = new URLSearchParams({ ...fields, _csrf: csrfCookie });
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `${cookie}; ds_csrf=${csrfCookie}` },
    body,
    redirect: 'manual',
  });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const entry of setCookies) if (entry.startsWith('ds_csrf=')) csrfCookie = entry.split(';')[0].split('=')[1];
  if (expectStatus !== undefined) assert(res.status === expectStatus, `${path}: expected ${expectStatus}, got ${res.status}`);
  return { res, text: await res.text() };
}

let apiToken = '';
async function rest(path, { method = 'GET', body, expectStatus } = {}) {
  const headers = { 'X-Auth-Token': apiToken };
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: 'manual' });
  if (expectStatus !== undefined) assert(res.status === expectStatus, `REST ${method} ${path}: expected ${expectStatus}, got ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  return { res, data: type.includes('application/json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
}

function isJsonError(result, code) {
  assert(result.res.status >= 400, `expected error status, got ${result.res.status}`);
  if (code) assert(result.data && result.data.error === code, `expected error code ${code}, got ${JSON.stringify(result.data)}`);
}

async function pdfText(bytes) {
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
  }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim());
  }
  const pageCount = pdf.numPages;
  await pdf.destroy();
  return { pages, pageCount };
}

const waitFor = async (predicate, timeout = 10000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const found = predicate();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
};

/** Two documents, one signer, one email: signs both over HTTP and follows the packet page. */
async function checkPackets(tool, emails) {
  const pdf_base64 = Buffer.from(await makeSourcePdf()).toString('base64');
  const packetMail = () => emails.filter((e) => e.body.to === 'packet@example.com');
  const sent = await tool('send_packet_for_signature', {
    title: 'Onboarding packet',
    documents: [{ pdf_base64, title: 'Form W-9' }, { pdf_base64, title: 'NDA' }],
    signers: [{ name: 'Pia Packet', email: 'packet@example.com' }],
  });
  const signer = sent.signers[0];
  const url = signer.packet_signing_url;
  if (signer.email_status === 'sent') {
    if (emails.length > 0) {
      await waitFor(() => packetMail().length > 0);
      assert(packetMail().length === 1, `one packet email, got ${packetMail().length}`);
      const text = String(packetMail()[0].body.text);
      assert(text.includes(url) && text.includes('1. Form W-9') && text.includes('2. NDA') && !text.includes('/sign/'), 'email lists documents with only the packet link');
    }
  }
  const page = async () => (await fetch(url)).text();
  assert((await page()).includes('Document 1 of 2'), 'packet opens on document 1');
  for (const [index, document] of sent.documents.entries()) {
    const { signers } = await tool('get_submission', { submission_id: document.submission_id });
    const token = signers[0].signing_url.split('/sign/')[1];
    const data = (await request(`/api/sign/${token}`, { auth: false, expectStatus: 200 })).data;
    const values = Object.fromEntries(data.fields.map((f) => [f.id, f.type === 'date' ? { text: '2026-12-16' } : { imageDataUrl: makePngDataUrl() }]));
    await request(`/api/sign/${token}/submit`, { method: 'POST', auth: false, body: { values }, expectStatus: 200 });
    if (index === 0) assert((await page()).includes('Document 2 of 2'), 'packet resumes on document 2');
  }
  assert((await page()).split('Download signed PDF:').length === 3, 'summary offers both signed PDFs');
  const packet = await tool('get_packet', { packet_id: sent.packet_id });
  assert(packet.status === 'completed' && packet.completed_at && packet.completed_documents === 2, 'packet completed');
  for (const document of packet.documents) assert((await fetch(document.signed_document_url)).status === 200, 'packet PDF downloads');
  assert((await tool('list_packets', { status: 'completed' })).packets.some((p) => p.packet_id === sent.packet_id), 'list_packets finds it');
  assert((await fetch(`${BASE}/packet/nonexistent`)).status === 404, 'unknown packet is 404');
  assert((await fetch(`${BASE}/packets/${sent.packet_id}`, { redirect: 'manual' })).status === 302, 'dashboard packet page needs login');
  ok(`MCP packet: one invitation (${signer.email_status}), same-page progress, completion and downloads`);
}

async function checkMcp(emails) {
  const post = (body, headers) =>
    fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const bearer = { Authorization: `Bearer ${apiToken}` };
  const rpc = async (method, params, headers = bearer) => {
    const res = await post({ jsonrpc: '2.0', id: 1, method, params }, headers);
    assert(res.status === 200, `MCP ${method}: expected 200, got ${res.status}`);
    return res.json();
  };
  const tool = async (name, args) => {
    const { result } = await rpc('tools/call', { name, arguments: args });
    assert(result && !result.isError, `MCP ${name} failed: ${JSON.stringify(result?.content)}`);
    assert(JSON.stringify(JSON.parse(result.content[0].text)) === JSON.stringify(result.structuredContent), `${name} text matches structuredContent`);
    return result.structuredContent;
  };

  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert((await post(ping, {})).status === 401, 'MCP without auth is 401');
  assert((await post(ping, { Cookie: cookie })).status === 401, 'MCP ignores the browser session cookie');
  assert((await post(ping, { Authorization: 'Bearer ds_invalid_token_000000000000' })).status === 401, 'MCP bad bearer is 401');
  assert((await post(ping, { 'X-Auth-Token': 'ds_invalid_token_000000000000' })).status === 401, 'MCP bad X-Auth-Token is 401');
  assert(JSON.stringify((await rpc('ping')).result) === '{}', 'MCP ping with Bearer');
  assert(JSON.stringify((await rpc('ping', undefined, { 'X-Auth-Token': apiToken })).result) === '{}', 'MCP ping with X-Auth-Token');
  ok('MCP auth: 401 without/with bad token, Bearer and X-Auth-Token accepted');

  for (const [asked, expected] of [['2025-06-18', '2025-06-18'], ['2025-03-26', '2025-03-26'], ['2024-11-05', '2024-11-05'], ['1999-01-01', '2025-06-18']]) {
    const init = await rpc('initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 'it', version: '1' } });
    assert(init.result.protocolVersion === expected && init.result.serverInfo.name === 'docuflare', `initialize ${asked} -> ${expected}`);
  }
  const initialized = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, bearer);
  assert(initialized.status === 202 && (await initialized.text()) === '', 'notifications/initialized is 202 with no body');
  const get = await fetch(`${BASE}/mcp`);
  assert(get.status === 405 && get.headers.get('allow') === 'POST, DELETE', 'GET /mcp is 405 with Allow');
  assert((await fetch(`${BASE}/mcp`, { method: 'DELETE' })).status === 204, 'DELETE /mcp is 204');
  const options = await fetch(`${BASE}/mcp`, { method: 'OPTIONS' });
  assert(options.status === 204 && options.headers.get('access-control-allow-origin') === '*', 'OPTIONS /mcp is 204 with CORS');
  assert(options.headers.get('access-control-allow-headers').includes('Authorization'), 'CORS allows Authorization');
  assert((await rpc('nope')).error.code === -32601, 'unknown method is -32601');
  assert((await rpc('tools/call', { name: 'nope' })).error.code === -32602, 'unknown tool is -32602');
  assert((await (await post('{bad', bearer)).json()).error.code === -32700, 'invalid JSON is -32700');
  ok('MCP protocol: initialize, notifications, methods, CORS and errors');

  const toolNames = (await rpc('tools/list')).result.tools.map((t) => t.name);
  assert(toolNames.length === 13, `13 MCP tools listed (got ${toolNames.length})`);

  const mailCount = emails.length;
  const sent = await tool('send_pdf_for_signature', {
    pdf_base64: Buffer.from(await makeSourcePdf()).toString('base64'),
    title: 'MCP Agreement',
    signers: [
      { name: 'Mia One', email: 'mia@example.com', role: 'Client' },
      { name: 'Noa Two', email: 'noa@example.com' },
    ],
    send_email: false,
  });
  assert(sent.submitters.length === 2 && sent.submitters.every((s) => s.email_status === 'skipped' && s.message_id === null), 'two signers, no email');
  assert(sent.submission_url === `${BASE}/submissions/${sent.submission_id}`, 'submission_url is absolute');
  assert(emails.length === mailCount, 'send_email false sends nothing');
  assert((await tool('list_templates', { q: 'MCP Agree' })).templates[0].template_id === sent.template_id, 'list_templates finds it');
  assert((await tool('list_submissions', { status: 'pending', q: 'noa@example.com' })).submissions[0].submission_id === sent.submission_id, 'list_submissions finds it');
  ok('MCP send_pdf_for_signature creates a two-signer submission with auto fields');

  for (const submitter of sent.submitters) {
    const token = submitter.signing_url.split('/sign/')[1];
    const page = await request(`/api/sign/${token}`, { auth: false, expectStatus: 200 });
    assert(page.data.fields.length === 2, `${submitter.role} has a signature and a date field`);
    const values = Object.fromEntries(page.data.fields.map((f) => [f.id, f.type === 'date' ? { text: '2026-12-16' } : { imageDataUrl: makePngDataUrl() }]));
    await request(`/api/sign/${token}/submit`, { method: 'POST', auth: false, body: { values }, expectStatus: 200 });
  }
  const detail = await tool('get_submission', { submission_id: sent.submission_id });
  assert(detail.status === 'completed' && detail.signers.every((s) => s.signed_at), 'get_submission reports completion');
  const signed = await tool('get_signed_document', { submission_id: sent.submission_id, include_base64: true });
  const signedBytes = Buffer.from(signed.pdf_base64, 'base64');
  assert(signed.size_bytes === signedBytes.length && signedBytes.subarray(0, 5).toString() === '%PDF-', 'signed PDF returned inline');
  assert((await fetch(detail.signed_document_url)).status === 200, 'signed_document_url downloads');
  ok('MCP submission can be signed end to end and downloaded');

  await checkPackets(tool, emails);

  const template = await tool('create_template_from_pdf', {
    pdf_base64: Buffer.from(await makeSourcePdf()).toString('base64'),
    filename: 'reusable.pdf',
    roles: ['Client'],
    fields: [{ type: 'signature', page: 1, x: 0.1, y: 0.8, w: 0.3, h: 0.05 }],
  });
  const fromTemplate = await tool('create_submission', { template_id: template.template_id, signers: [{ name: 'Tia', email: 'tia@example.com' }], send_email: false });
  assert(fromTemplate.submitters[0].role === 'Client', 'create_submission maps the signer to the role');
  ok('MCP create_template_from_pdf and create_submission work');

  // Subscribed to an event this script never triggers, so nothing is delivered to the placeholder URL.
  const hook = await tool('create_webhook', { url: 'https://example.com/hook', events: ['submission.expired'] });
  assert(/^[0-9a-f]{64}$/.test(hook.secret), 'generated secret returned once');
  const hooks = await tool('list_webhooks', {});
  assert(hooks.webhooks.some((w) => w.webhook_id === hook.webhook_id), 'list_webhooks includes it');
  assert(!JSON.stringify(hooks).includes(hook.secret) && !JSON.stringify(hooks).includes('whsec_'), 'list_webhooks hides secrets');
  await tool('delete_webhook', { webhook_id: hook.webhook_id });
  assert(!(await tool('list_webhooks', {})).webhooks.some((w) => w.webhook_id === hook.webhook_id), 'webhook deleted');
  const privateHook = await rpc('tools/call', { name: 'create_webhook', arguments: { url: 'https://127.0.0.1/x' } });
  assert(privateHook.result.isError === true, 'private webhook host rejected');
  ok('MCP webhooks: create, list without secrets, delete, private host rejected');
}

async function main() {
  console.log(`Integration run against ${BASE}`);

  console.log('1. Auth & owner bootstrap');
  const status = await request('/api/auth/status', { expectStatus: 200 });
  assert(status.data.needsSetup === true, 'fresh instance must need setup');
  assert(status.data.user === null, 'no user before signup');
  ok('fresh instance reports needsSetup');

  const lockedTemplates = await request('/api/templates');
  isJsonError(lockedTemplates, 'unauthorized');
  ok('templates are protected before login');

  const signup = await request('/api/auth/signup', { method: 'POST', body: OWNER, expectStatus: 201 });
  assert(signup.data.user.email === OWNER.email.toLowerCase(), 'owner email normalized');
  ok('first signup creates the owner and sets a session cookie');

  const afterSignup = await request('/api/auth/status', { expectStatus: 200 });
  assert(afterSignup.data.needsSetup === false, 'setup must be complete after owner signup');
  assert(afterSignup.data.user?.email === OWNER.email.toLowerCase(), 'status returns signed-in owner');

  const secondSignup = await request('/api/auth/signup', {
    method: 'POST',
    body: { name: 'Intruder', email: `intruder-${suffix}@example.com`, password: 'another-password-123' },
  });
  isJsonError(secondSignup, 'signup_locked');
  ok('second signup is locked');

  const badLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: OWNER.email, password: 'wrong-password' },
    auth: false,
  });
  isJsonError(badLogin, 'invalid_credentials');
  ok('wrong password is rejected');

  await request('/api/auth/logout', { method: 'POST' });
  cookie = '';
  const afterLogout = await request('/api/templates');
  isJsonError(afterLogout, 'unauthorized');

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { email: OWNER.email, password: OWNER.password },
    expectStatus: 200,
  });
  assert(login.data.user?.email === OWNER.email.toLowerCase(), 'login returns the owner');
  ok('login works again after logout');

  console.log('2. Template creation, PDF upload and field placement');
  const signerA = crypto.randomUUID();
  const signerB = crypto.randomUUID();
  const templateRes = await request('/api/templates', {
    method: 'POST',
    body: {
      name: 'Integration NDA',
      submitters: [
        { id: signerA, role: 'Client' },
        { id: signerB, role: 'Reviewer' },
      ],
      fields: [],
    },
    expectStatus: 201,
  });
  const templateId = templateRes.data.template.id;
  ok('template created');

  const pdfBytes = await makeSourcePdf();
  const form = new FormData();
  form.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'nda.pdf');
  const uploadRes = await request(`/api/templates/${templateId}/documents`, { method: 'POST', body: form, expectStatus: 201 });
  const docId = uploadRes.data.document.id;
  assert(uploadRes.data.document.pageCount === 1, 'uploaded PDF has 1 page');
  ok('PDF uploaded and stored in R2');

  const badForm = new FormData();
  badForm.append('file', new Blob([new TextEncoder().encode('not a pdf')], { type: 'text/plain' }), 'bad.txt');
  const badUpload = await request(`/api/templates/${templateId}/documents`, { method: 'POST', body: badForm });
  isJsonError(badUpload, 'invalid_pdf');
  ok('non-PDF uploads are rejected');

  const fields = [
    {
      id: 'sig-a',
      type: 'signature',
      name: 'Client signature',
      required: true,
      submitterId: signerA,
      areas: [{ documentId: docId, page: 0, x: 0.08, y: 0.68, w: 0.26, h: 0.07 }],
    },
    {
      id: 'text-a',
      type: 'text',
      name: 'Client name',
      required: true,
      submitterId: signerA,
      areas: [{ documentId: docId, page: 0, x: 0.08, y: 0.3, w: 0.3, h: 0.04 }],
    },
    {
      id: 'date-b',
      type: 'date',
      name: 'Review date',
      required: true,
      submitterId: signerB,
      areas: [{ documentId: docId, page: 0, x: 0.5, y: 0.2, w: 0.2, h: 0.04 }],
    },
    {
      id: 'check-b',
      type: 'checkbox',
      name: 'Review approved',
      required: true,
      submitterId: signerB,
      areas: [{ documentId: docId, page: 0, x: 0.5, y: 0.3, w: 0.03, h: 0.03 }],
    },
  ];
  const putRes = await request(`/api/templates/${templateId}`, {
    method: 'PUT',
    body: { name: 'Integration NDA', submitters: templateRes.data.template.submitters, fields },
    expectStatus: 200,
  });
  assert(putRes.data.template.fields.length === 4, 'all four fields saved');
  ok('fields saved');

  const badPut = await request(`/api/templates/${templateId}`, {
    method: 'PUT',
    body: {
      name: 'Integration NDA',
      submitters: templateRes.data.template.submitters,
      fields: [{ ...fields[0], areas: [{ ...fields[0].areas[0], page: 5 }] }],
    },
  });
  isJsonError(badPut, 'invalid_template');
  ok('field area referencing a missing page is rejected');

  const templateDetail = await request(`/api/templates/${templateId}`, { expectStatus: 200 });
  assert(templateDetail.data.template.documents.length === 1, 'template has the uploaded doc');

  console.log('3. Submission creation and signing links');
  const createRes = await request('/api/submissions', {
    method: 'POST',
    body: {
      templateId,
      name: 'Integration NDA — Acme',
      submitters: [
        { submitterId: signerA, name: 'Ada Lovelace', email: 'ada@example.com' },
        { submitterId: signerB, name: 'Grace Hopper', email: '' },
      ],
    },
    expectStatus: 201,
  });
  const submissionId = createRes.data.submission.id;
  const links = createRes.data.links;
  assert(links.length === 2, 'two signing links created');
  assert(links[0].url.includes('/sign/'), 'signing link points to /sign/<token>');
  // wrangler dev simulates the send_email binding, so the default config reports "sent" without real delivery.
  const newSubmissionPage = await (await fetch(`${BASE}/templates/${templateId}/submissions/new`, { headers: { Cookie: cookie } })).text();
  const expectedEmailStatus = newSubmissionPage.includes('Email is not configured yet') ? 'not_configured' : 'sent';
  assert(links[0].emailStatus === expectedEmailStatus, `signer A email status is ${expectedEmailStatus} (got ${links[0].emailStatus})`);
  assert(links[1].email === null, 'blank email stored as null');
  ok('submission created with two signing links');
  const tokenA = links[0].token;
  const tokenB = links[1].token;

  const adminDetail = await request(`/api/submissions/${submissionId}`, { expectStatus: 200 });
  assert(adminDetail.data.submission.status === 'pending', 'submission starts pending');
  assert(adminDetail.data.submission.submitters[0].token === tokenA, 'admin sees signer token');

  console.log('4. Signer A fields');
  const signA = await request(`/api/sign/${tokenA}`, { auth: false, expectStatus: 200 });
  assert(signA.data.fields.length === 2, 'signer A sees only their 2 fields');
  assert(signA.data.submitter.status === 'pending', 'signer A starts pending');
  assert(signA.data.canDownloadFinal === false, 'no final PDF yet');

  await request(`/api/sign/${tokenA}/open`, { method: 'POST', auth: false, expectStatus: 200 });
  await request(`/api/sign/${tokenA}/open`, { method: 'POST', auth: false, expectStatus: 200 });
  const afterOpen = await request(`/api/submissions/${submissionId}`, { expectStatus: 200 });
  assert(afterOpen.data.submission.submitters[0].status === 'opened', 'opened status recorded');
  const openEvents = afterOpen.data.submission.events.filter((e) => e.type === 'submitter.opened');
  assert(openEvents.length === 1, 'open event recorded once');
  ok('signer open event recorded once');

  const docFromSigner = await request(`/api/sign/${tokenA}/documents/${docId}`, { auth: false, expectStatus: 200, contentType: 'application/pdf' });
  assert(docFromSigner.data instanceof Uint8Array && docFromSigner.data[0] === 0x25, 'signer can download source PDF');

  const missingFields = await request(`/api/sign/${tokenA}/submit`, { method: 'POST', auth: false, body: { values: {} } });
  isJsonError(missingFields, 'validation_error');
  ok('incomplete required fields rejected');

  const forgedField = await request(`/api/sign/${tokenA}/submit`, {
    method: 'POST',
    auth: false,
    body: { values: { 'date-b': { text: '2026-12-16' } } },
  });
  assert(forgedField.res.status === 400, 'cannot submit another signer field');
  ok('fields belonging to another signer are rejected');

  const submitA = await request(`/api/sign/${tokenA}/submit`, {
    method: 'POST',
    auth: false,
    body: {
      values: {
        'sig-a': { imageDataUrl: makePngDataUrl() },
        'text-a': { text: 'Ada Lovelace' },
      },
    },
    expectStatus: 200,
  });
  assert(submitA.data.submissionCompleted === false, 'submission waits for signer B');
  assert(submitA.data.downloadUrl === null, 'no download yet');

  const duplicateA = await request(`/api/sign/${tokenA}/submit`, {
    method: 'POST',
    auth: false,
    body: { values: { 'sig-a': { imageDataUrl: makePngDataUrl() }, 'text-a': { text: 'Ada Lovelace' } } },
  });
  isJsonError(duplicateA, 'already_completed');
  ok('duplicate submit rejected');

  const notReady = await request(`/api/sign/${tokenA}/document/final`, { auth: false });
  isJsonError(notReady, 'not_ready');

  console.log('5. Signer B completes and final PDF generated');
  const signB = await request(`/api/sign/${tokenB}`, { auth: false, expectStatus: 200 });
  assert(signB.data.fields.length === 2, 'signer B sees only their 2 fields');

  const submitB = await request(`/api/sign/${tokenB}/submit`, {
    method: 'POST',
    auth: false,
    body: {
      values: {
        'date-b': { text: '2026-12-16' },
        'check-b': { checked: true },
      },
    },
    expectStatus: 200,
  });
  assert(submitB.data.submissionCompleted === true, 'submission completes after last signer');
  assert(submitB.data.downloadUrl === `/api/sign/${tokenB}/document/final`, 'download url returned');
  ok('submission completed after final signer');

  const finalRes = await request(`/api/sign/${tokenB}/document/final`, { auth: false, expectStatus: 200, contentType: 'application/pdf' });
  assert(finalRes.data[0] === 0x25 && finalRes.data[1] === 0x50, 'final PDF signature bytes');
  const finalPdf = await PDFDocument.load(finalRes.data);
  assert(finalPdf.getPageCount() >= 2, `final PDF has source + audit pages (got ${finalPdf.getPageCount()})`);
  const { pages, pageCount } = await pdfText(finalRes.data);
  assert(pages[0].includes('SERVICE AGREEMENT'), 'source page text preserved');
  assert(pages[0].includes('Ada Lovelace'), 'client name flattened onto page');
  assert(pages[0].includes('12/16/2026'), 'review date flattened onto page');
  const auditText = pages.slice(1).join(' ');
  assert(auditText.includes('AUDIT TRAIL'), 'audit trail page present');
  assert(auditText.includes('Ada Lovelace') && auditText.includes('Grace Hopper'), 'audit lists signers');
  assert(auditText.includes('submission.created'), 'audit lists submission.created');
  assert(auditText.includes('submitter.completed'), 'audit lists submitter.completed');
  ok(`final PDF has ${pageCount} pages with flattened fields and audit trail`);

  const adminPdf = await request(`/api/submissions/${submissionId}/document`, { expectStatus: 200, contentType: 'application/pdf' });
  assert(adminPdf.data.length === finalRes.data.length, 'admin download matches signer download');
  ok('admin can download the signed PDF');

  const signAAfter = await request(`/api/sign/${tokenA}`, { auth: false, expectStatus: 200 });
  assert(signAAfter.data.submitter.status === 'completed', 'signer A status completed');
  assert(signAAfter.data.canDownloadFinal === true, 'signer A can now download final');

  const finished = await request(`/api/submissions/${submissionId}`, { expectStatus: 200 });
  assert(finished.data.submission.status === 'completed', 'submission marked completed');
  assert(finished.data.submission.hasSignedPdf === true, 'signed pdf recorded');
  const types = finished.data.submission.events.map((e) => e.type);
  assert(types.includes('document.generated'), 'document.generated audit event exists');
  assert(finished.data.submission.events.length >= 7, `expected >= 7 audit events, got ${types.length}`);
  ok('audit events: ' + [...new Set(types)].join(', '));

  console.log('6. Lists');
  const templatesList = await request('/api/templates', { expectStatus: 200 });
  assert(templatesList.data.templates.some((t) => t.id === templateId && t.fieldCount === 4 && t.submissionCount === 1), 'template list summary updated');
  const submissionsList = await request('/api/submissions', { expectStatus: 200 });
  const summary = submissionsList.data.submissions.find((s) => s.id === submissionId);
  assert(summary && summary.status === 'completed' && summary.completedCount === 2 && summary.submitterCount === 2, 'submission list summary updated');
  ok('template and submission list summaries are correct');

  const notFound = await fetch(`${BASE}/api/sign/not-a-real-token`);
  assert(notFound.status === 404, 'invalid signing token returns 404');

  console.log('7. REST API with X-Auth-Token');
  // obtain CSRF cookie then rotate an API token via the settings form
  await request('/settings/api', { expectStatus: 200 });
  const rotate = await formPost('/settings/api/rotate', {});
  const tokenMatch = rotate.text.match(/id="api_key"[^>]*value="(ds_[^"]+)"/);
  assert(tokenMatch, 'settings page reveals the new API token once');
  apiToken = tokenMatch[1];
  ok('API token generated from settings (shown once)');

  const restTemplates = await rest('/api/templates', { expectStatus: 200 });
  assert(Array.isArray(restTemplates.data), 'REST GET /api/templates returns an array');
  assert(restTemplates.data.some((t) => t.id === templateId), 'REST list includes the template');
  const restTemplate = await rest(`/api/templates/${templateId}`, { expectStatus: 200 });
  assert(restTemplate.data.id === templateId && Array.isArray(restTemplate.data.fields), 'REST template detail shape');
  // temporarily swap to a bad token then restore
  const goodToken = apiToken; apiToken = 'ds_invalid_token';
  await rest('/api/templates', { expectStatus: 401 });
  apiToken = goodToken;
  ok('REST auth enforced');

  // create a template + submission via REST
  const restCreate = await rest('/api/templates', { method: 'POST', body: { name: 'REST Template', submitters: [{ role: 'First Party' }] }, expectStatus: 201 });
  const restTemplateId = restCreate.data.id;
  const restForm = new FormData();
  restForm.append('file', new Blob([await makeSourcePdf()], { type: 'application/pdf' }), 'rest.pdf');
  const restUpload = await fetch(`${BASE}/api/templates/${restTemplateId}/documents`, { method: 'POST', headers: { 'X-Auth-Token': apiToken }, body: restForm });
  assert(restUpload.status === 201, 'REST multipart document upload');
  const restDoc = (await restUpload.json()).document.id;
  await rest(`/api/templates/${restTemplateId}`, { method: 'PUT', body: { name: 'REST Template', submitters: restCreate.data.submitters.map((s) => ({ id: s.uuid, role: s.name })), fields: [{ id: 'rt', type: 'text', name: 'Name', required: true, submitterId: restCreate.data.submitters[0].uuid, areas: [{ documentId: restDoc, page: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.05 }] }] }, expectStatus: 200 });
  const restSub = await rest('/api/submissions', { method: 'POST', body: { template_id: restTemplateId, submitters: [{ role: 'First Party', name: 'Rest Signer', email: 'rest@example.com', values: { Name: 'Prefilled' } }] }, expectStatus: 201 });
  assert(Array.isArray(restSub.data) && restSub.data[0].slug, 'REST POST /api/submissions returns submitter array');
  const restSubmitterId = restSub.data[0].id;
  const restSubmissionId = restSub.data[0].submission_id;
  const restGetSub = await rest(`/api/submissions/${restSubmissionId}`, { expectStatus: 200 });
  assert(restGetSub.data.id === restSubmissionId && restGetSub.data.submitters.length === 1, 'REST submission detail');
  const restGetSubmitter = await rest(`/api/submitters/${restSubmitterId}`, { expectStatus: 200 });
  assert(restGetSubmitter.data.id === restSubmitterId, 'REST submitter detail');
  assert(restGetSubmitter.data.values.rt?.text === 'Prefilled', 'REST prefill by field name applied');
  ok('REST templates/submissions/submitters + prefill work');

  console.log('8. Webhooks with HMAC signature (local receiver)');
  const received = [];
  const { createServer } = await import('node:http');
  const receiver = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      received.push({ headers: req.headers, body: raw });
      res.writeHead(200); res.end('ok');
    });
  });
  await new Promise((resolve) => receiver.listen(8799, '127.0.0.1', resolve));
  await formPost('/settings/webhooks', { url: 'http://127.0.0.1:8799/hook', 'events[]': 'form.viewed', }, { expectStatus: 303 });
  // add a second webhook subscribing to completion events (formPost single events[] only sends one; add via multiple)
  const whBody = new URLSearchParams({ url: 'http://127.0.0.1:8799/hook2', _csrf: csrfCookie });
  for (const ev of ['form.viewed', 'form.started', 'form.completed', 'submission.completed']) whBody.append('events[]', ev);
  await fetch(`${BASE}/settings/webhooks`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `${cookie}; ds_csrf=${csrfCookie}` }, body: whBody, redirect: 'manual' });
  // read the webhook secret from settings page
  const whPageText = await (await fetch(`${BASE}/settings/webhooks`, { headers: { Cookie: cookie } })).text();
  const secretMatch = whPageText.match(/whsec_[A-Za-z0-9+/=]+/);
  assert(secretMatch, 'webhook HMAC secret displayed');
  const webhookSecret = secretMatch[0];

  // trigger events: open + partial + complete the REST submission via /s/:token
  const slug = restSub.data[0].slug;
  await fetch(`${BASE}/sign/${slug}`); // form.viewed
  const partial = new FormData(); partial.append('values[rt]', 'Partial');
  await fetch(`${BASE}/s/${slug}`, { method: 'POST', body: partial }); // form.started
  const complete = new FormData(); complete.append('values[rt]', 'Rest Signer'); complete.append('completed', 'true');
  const compRes = await fetch(`${BASE}/s/${slug}`, { method: 'POST', body: complete });
  assert(compRes.status === 200, 'signer completes via /s/:token');
  // wait for deliveries
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !received.some((r) => r.body.includes('submission.completed'))) await new Promise((r) => setTimeout(r, 200));
  receiver.close();
  const completedEvent = received.find((r) => r.body.includes('submission.completed'));
  assert(completedEvent, 'submission.completed webhook delivered');
  const sigHeader = completedEvent.headers['x-docuseal-signature'];
  assert(sigHeader && sigHeader.includes('.'), 'X-Docuseal-Signature header present');
  const [ts, sig] = sigHeader.split('.');
  const { createHmac } = await import('node:crypto');
  const expected = createHmac('sha256', webhookSecret).update(`${ts}.${completedEvent.body}`).digest('hex');
  assert(sig === expected, 'webhook HMAC signature verifies against the stored secret');
  const bodyHmac = createHmac('sha256', webhookSecret).update(completedEvent.body).digest('hex');
  assert(completedEvent.headers['x-hub-signature-256'] === `sha256=${bodyHmac}`, 'X-Hub-Signature-256 verifies over the raw body');
  assert(completedEvent.headers['webhook-signature'] === `t=${ts},v1=${expected}`, 'Webhook-Signature shares the timestamp and verifies');
  const completedData = JSON.parse(completedEvent.body).data;
  assert(completedData.submission_url === `${BASE}/submissions/${restSubmissionId}`, 'webhook submission_url is absolute');
  const signedFromWebhook = await fetch(completedData.signed_document_url);
  assert(signedFromWebhook.status === 200 && signedFromWebhook.headers.get('content-type') === 'application/pdf', 'webhook signed_document_url downloads the PDF without auth');
  const eventTypes = received.map((r) => { try { return JSON.parse(r.body).event_type; } catch { return null; } });
  assert(eventTypes.includes('form.viewed'), 'form.viewed delivered');
  assert(eventTypes.includes('form.completed'), 'form.completed delivered');
  ok('webhooks delivered with valid HMAC: ' + [...new Set(eventTypes)].join(', '));

  console.log('9. Email settings, mocked provider delivery, invitations/completion/decline notifications');
  const emails = [];
  const { createServer: createMailServer } = await import('node:http');
  const mailServer = createMailServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      try { emails.push({ headers: req.headers, body: JSON.parse(raw) }); } catch { emails.push({ headers: req.headers, body: { raw } }); }
      res.writeHead(200); res.end('ok');
    });
  });
  await new Promise((resolve) => mailServer.listen(8798, '127.0.0.1', resolve));

  const sendPageHtml = await (await fetch(`${BASE}/templates/${restTemplateId}/submissions/new`, { headers: { Cookie: cookie } })).text();
  const sendEmailInput = /<input[^>]*name="send_email"[^>]*>/.exec(sendPageHtml)?.[0] ?? '';
  if (sendPageHtml.includes('Email is not configured yet')) {
    assert(sendEmailInput.includes('disabled'), 'send_email toggle disabled when email is unconfigured');
    assert(!sendEmailInput.includes('checked'), 'send_email toggle unchecked when email is unconfigured');
    ok('unconfigured send form falls back to copy-link note');
  } else {
    assert(sendEmailInput.includes('checked'), 'send_email toggle checked by default when a provider is configured');
    assert(!sendEmailInput.includes('disabled'), 'send_email toggle enabled when a provider is configured');
    ok('configured send form defaults the send_email toggle on');
  }

  await formPost('/settings/email', { provider: 'resend', from_email: 'notify@example.com', from_name: 'DocuSeal', api_key: 're_integration_secret_1234' }, { expectStatus: 303 });
  const emailPage1 = await (await fetch(`${BASE}/settings/email`, { headers: { Cookie: cookie } })).text();
  assert(!emailPage1.includes('re_integration_secret_1234'), 'stored Resend API key is never rendered');
  assert(emailPage1.includes('••••'), 'stored API key is shown masked');
  ok('email settings persist and mask secrets');

  await formPost('/settings/email', { provider: 'webhook', from_email: 'notify@example.com', from_name: 'DocuSeal', webhook_url: 'http://127.0.0.1:8798/send', webhook_auth: 'relay-secret-token' }, { expectStatus: 303 });
  const emailPage2 = await (await fetch(`${BASE}/settings/email`, { headers: { Cookie: cookie } })).text();
  assert(!emailPage2.includes('relay-secret-token'), 'stored webhook auth secret is never rendered');
  assert(emailPage2.includes('••••••••oken'), 'webhook auth secret shown masked with last 4 chars');
  ok('webhook relay provider saved with masked credentials');

  await formPost('/settings/email/test', { to: 'test-recipient@example.com' }, { expectStatus: 303 });
  const testMail = await waitFor(() => emails.find((e) => e.body.to === 'test-recipient@example.com'));
  assert(testMail, 'test email delivered to the mock relay');
  assert(testMail.headers.authorization === 'Bearer relay-secret-token', 'webhook relay Authorization header sent');
  assert(testMail.body.from === 'DocuSeal <notify@example.com>', 'From name/email formatted');
  assert(testMail.body.subject === 'DocuFlare test email', 'test email subject');
  assert(typeof testMail.body.text === 'string' && testMail.body.html.includes('<p>'), 'test email has text and html bodies');
  ok('send test email uses the configured webhook relay');

  const mailSub = await rest('/api/submissions', {
    method: 'POST',
    body: { template_id: restTemplateId, submitters: [{ role: 'First Party', name: 'Mail Signer', email: 'mailsigner@example.com' }] },
    expectStatus: 201,
  });
  const mailSubmitterId = mailSub.data[0].id;
  const mailSubmissionId = mailSub.data[0].submission_id;
  const mailToken = mailSub.data[0].slug;
  const invitationMail = await waitFor(() => emails.find((e) => e.body.to === 'mailsigner@example.com'));
  assert(invitationMail, 'invitation email sent on submission creation');
  assert(invitationMail.body.text.includes(`/sign/${mailToken}`), 'invitation email contains the signing link');
  ok('invitation email sent automatically with /sign link');

  const resendRes = await formPost(`/submissions/${mailSubmissionId}/submitters/${mailSubmitterId}/resend`, {}, { expectStatus: 303 });
  assert(String(resendRes.res.headers.get('location')).includes('notice='), 're-send email action reports success');
  const resent = await waitFor(() => emails.filter((e) => e.body.to === 'mailsigner@example.com').length >= 2);
  assert(resent, 're-send email sends a second invitation');
  ok('re-send email action delivers via configured provider');

  const skippedCreate = await formPost(`/templates/${restTemplateId}/submissions`, {
    'signers[0][name]': 'Skipped Mail',
    'signers[0][email]': 'skipped@example.com',
    signing_order: 'any',
  }, { expectStatus: 303 });
  assert(String(skippedCreate.res.headers.get('location')).includes('/submissions/'), 'submission created without email toggle');
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert(!emails.some((e) => e.body.to === 'skipped@example.com'), 'unchecked send_email skips the invitation email');
  ok('send_email toggle off skips invitation email');

  const mailComplete = new FormData();
  mailComplete.append('values[rt]', 'Mail Signer');
  mailComplete.append('completed', 'true');
  const mailCompRes = await fetch(`${BASE}/s/${mailToken}`, { method: 'POST', body: mailComplete });
  assert(mailCompRes.status === 200, 'email test submission completed via /s/:token');
  const completionMails = await waitFor(() => {
    const found = emails.filter((e) => String(e.body.subject ?? '').includes('has been completed'));
    return found.length >= 2 ? found : null;
  });
  assert(completionMails, 'completion notification emails sent to owner and submitter');
  assert(completionMails.some((e) => e.body.to === OWNER.email.toLowerCase()), 'owner receives completion notification');
  assert(completionMails.some((e) => e.body.to === 'mailsigner@example.com'), 'submitter receives completion notification');
  const mailAudit = await request(`/api/submissions/${mailSubmissionId}`, { expectStatus: 200 });
  assert(mailAudit.data.submission.events.some((e) => e.type === 'email.sent' && e.detail.includes('Completion notification')), 'completion email outcome logged in audit trail');
  ok('completion notifications sent and logged');

  const declineMailSub = await rest('/api/submissions', {
    method: 'POST',
    body: { template_id: restTemplateId, submitters: [{ role: 'First Party', name: 'Decline Signer', email: 'decliner@example.com' }] },
    expectStatus: 201,
  });
  const declineMailToken = declineMailSub.data[0].slug;
  const declineMailSubmissionId = declineMailSub.data[0].submission_id;
  const declineMailSubmitterId = declineMailSub.data[0].id;
  await waitFor(() => emails.find((e) => e.body.to === 'decliner@example.com'));
  await request(`/api/sign/${declineMailToken}/decline`, { method: 'POST', auth: false, body: { reason: 'Price too high' }, expectStatus: 200 });
  const declineMail = await waitFor(() => emails.find((e) => e.body.to === OWNER.email.toLowerCase() && String(e.body.subject).includes('declined')));
  assert(declineMail, 'decline notification emailed to owner');
  assert(declineMail.body.text.includes('Price too high'), 'decline notification contains the reason');
  ok('decline notification emailed to owner');

  const declinedDetail = await rest(`/api/submissions/${declineMailSubmissionId}`, { expectStatus: 200 });
  assert(declinedDetail.data.status === 'declined', 'REST submission status is declined');
  assert(declinedDetail.data.declined_at && declinedDetail.data.decline_reason === 'Price too high', 'REST submission exposes declined_at/decline_reason');
  assert(declinedDetail.data.submitters[0].status === 'declined', 'REST submitter status is declined');
  assert(declinedDetail.data.submitters[0].declined_at && declinedDetail.data.submitters[0].decline_reason === 'Price too high', 'REST submitter exposes declined_at/decline_reason');
  const declinedSubmitterApi = await rest(`/api/submitters/${declineMailSubmitterId}`, { expectStatus: 200 });
  assert(declinedSubmitterApi.data.status === 'declined' && declinedSubmitterApi.data.decline_reason === 'Price too high', 'REST /api/submitters/:id exposes decline fields');
  const declinedSubmitAttempt = await request(`/api/sign/${declineMailToken}/submit`, {
    method: 'POST',
    auth: false,
    body: { values: { rt: { text: 'QA Value' } } },
  });
  isJsonError(declinedSubmitAttempt, 'declined');
  ok('REST API exposes declined status/reason and blocks signing');

  console.log('10. Declined webhook with HMAC, CSRF on decline POST, multi-party decline');
  const csrfSub = await rest('/api/submissions', {
    method: 'POST',
    body: { template_id: restTemplateId, submitters: [{ role: 'First Party', name: 'CSRF Signer', email: 'csrf@example.com' }] },
    expectStatus: 201,
  });
  const csrfToken = csrfSub.data[0].slug;
  const noCsrfRes = await fetch(`${BASE}/sign/${csrfToken}/decline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'reason=no-csrf',
    redirect: 'manual',
  });
  assert(noCsrfRes.status === 403, `decline POST without CSRF is rejected (got ${noCsrfRes.status})`);
  const signPageRes = await fetch(`${BASE}/sign/${csrfToken}`, { redirect: 'manual' });
  const signPageHtml = await signPageRes.text();
  const csrfCookieEntry = (signPageRes.headers.getSetCookie?.() ?? []).find((entry) => entry.startsWith('ds_csrf='));
  const csrfField = /name="_csrf" value="([^"]+)"/.exec(signPageHtml);
  assert(csrfCookieEntry && csrfField, 'signer page issues CSRF cookie and hidden field');
  const csrfVal = decodeURIComponent(csrfCookieEntry.split(';')[0].split('=')[1]);
  const declineFormRes = await fetch(`${BASE}/sign/${csrfToken}/decline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `ds_csrf=${csrfVal}` },
    body: new URLSearchParams({ reason: 'Declined from the form', _csrf: csrfVal }),
    redirect: 'manual',
  });
  assert(declineFormRes.status === 303, `decline form POST redirects (got ${declineFormRes.status})`);
  const declinedPageHtml = await (await fetch(`${BASE}/sign/${csrfToken}`, { redirect: 'manual' })).text();
  assert(declinedPageHtml.includes('Form has been declined on'), 'signer revisit shows the declined page');
  const csrfDetail = await request(`/api/submissions/${csrfSub.data[0].submission_id}`, { expectStatus: 200 });
  assert(csrfDetail.data.submission.events.some((e) => e.type === 'decline_form' && e.detail.includes('Declined from the form')), 'decline_form audit event recorded');
  ok('decline POST enforces CSRF and shows declined page on revisit');

  const declineEvents = [];
  const declineReceiver = createMailServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { declineEvents.push({ headers: req.headers, body: raw }); res.writeHead(200); res.end('ok'); });
  });
  await new Promise((resolve) => declineReceiver.listen(8797, '127.0.0.1', resolve));
  await formPost('/settings/webhooks', { url: 'http://127.0.0.1:8797/decline', 'events[]': 'form.declined' }, { expectStatus: 303 });
  const whPageHtml = await (await fetch(`${BASE}/settings/webhooks`, { headers: { Cookie: cookie } })).text();
  const hmacSecrets = [...whPageHtml.matchAll(/whsec_[A-Za-z0-9+/=]+/g)].map((m) => m[0]);
  assert(hmacSecrets.length > 0, 'webhook HMAC secrets available');

  const multiSub = await rest('/api/submissions', {
    method: 'POST',
    body: {
      template_id: templateId,
      submitters: [
        { role: 'Client', name: 'Decline Party', email: 'party1@example.com' },
        { role: 'Reviewer', name: 'Other Party', email: 'party2@example.com' },
      ],
    },
    expectStatus: 201,
  });
  const multiTokens = multiSub.data.map((s) => s.slug);
  assert(multiTokens.length === 2, 'multi-party submission has two signers');
  await request(`/api/sign/${multiTokens[0]}/decline`, { method: 'POST', auth: false, body: { reason: 'Terms rejected' }, expectStatus: 200 });
  const formDeclined = await waitFor(() => declineEvents.find((r) => {
    try { return JSON.parse(r.body).event_type === 'form.declined'; } catch { return false; }
  }));
  assert(formDeclined, 'form.declined webhook delivered');
  const signatureHeader = formDeclined.headers['x-docuseal-signature'];
  assert(signatureHeader && signatureHeader.includes('.'), 'form.declined has X-Docuseal-Signature');
  const [sigTs, sigHex] = signatureHeader.split('.');
  const hmacMatches = hmacSecrets.some((secret) => createHmac('sha256', secret).update(`${sigTs}.${formDeclined.body}`).digest('hex') === sigHex);
  assert(hmacMatches, 'form.declined HMAC verifies against a stored webhook secret');
  const declinedPayload = JSON.parse(formDeclined.body);
  assert(declinedPayload.data.status === 'declined' && declinedPayload.data.decline_reason === 'Terms rejected', 'form.declined payload has declined submitter fields');
  ok('form.declined webhook delivered with valid HMAC');

  const multiDetail = await request(`/api/submissions/${multiSub.data[0].submission_id}`, { expectStatus: 200 });
  assert(multiDetail.data.submission.status === 'declined', 'multi-party submission marked declined');
  const otherSignerPage = await (await fetch(`${BASE}/sign/${multiTokens[1]}`, { redirect: 'manual' })).text();
  assert(otherSignerPage.includes('Form has been declined on'), 'other party sees the declined page');
  const otherSignerSubmit = await request(`/api/sign/${multiTokens[1]}/submit`, { method: 'POST', auth: false, body: { values: { 'date-b': { text: '2026-12-16' }, 'check-b': { checked: true } } } });
  isJsonError(otherSignerSubmit, 'declined');
  ok('multi-party decline stops the other party from signing');

  console.log('11. MCP endpoint');
  await checkMcp(emails);

  mailServer.close();
  declineReceiver.close();

  console.log('\nAll integration checks passed.');
}

main().catch((error) => {
  console.error('\nIntegration test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
