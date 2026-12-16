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
  page.drawText('This is an integration test document for DocuSeal Cloud.', {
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
  assert(links[0].emailStatus === 'not_configured', 'email is not configured locally -> share manually');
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
  const eventTypes = received.map((r) => { try { return JSON.parse(r.body).event_type; } catch { return null; } });
  assert(eventTypes.includes('form.viewed'), 'form.viewed delivered');
  assert(eventTypes.includes('form.completed'), 'form.completed delivered');
  ok('webhooks delivered with valid HMAC: ' + [...new Set(eventTypes)].join(', '));

  console.log('\nAll integration checks passed.');
}

main().catch((error) => {
  console.error('\nIntegration test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
