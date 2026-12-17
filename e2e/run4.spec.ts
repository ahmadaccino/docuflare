import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com';
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'DocuSeal-E2E-pass-123';
const SHOTS_DIR = process.env.SHOTS_DIR ?? 'test-results/shots';
const FIXTURE = path.resolve(process.cwd(), 'e2e/fixtures/sample.pdf');
const STANDARD_FONTS = `${path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts')}/`;

mkdirSync(SHOTS_DIR, { recursive: true });

async function shot(page: Page, tag: string, name: string) {
  await page.screenshot({ path: path.join(SHOTS_DIR, `run4-${tag}-${name}.png`), fullPage: true });
}

function attachErrorCollector(page: Page) {
  const errors: string[] = [];
  const bad: string[] = [];
  page.on('console', (m) => {
    const text = m.text();
    if (m.type() === 'error' && !/status of (429|404)/.test(text)) errors.push(`console: ${text.slice(0, 200)}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 200)}`));
  page.on('response', (r) => {
    const url = r.url();
    if (r.status() >= 400 && r.status() !== 429 && r.status() !== 404) bad.push(`${r.status()} ${url}`);
  });
  return { errors, bad };
}

async function iconAudit(page: Page): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(() => {
    const out: Array<Record<string, unknown>> = [];
    for (const svg of document.querySelectorAll('svg')) {
      const r = svg.getBoundingClientRect();
      if (r.width === 0) continue;
      const p = svg.closest('a,button,label,.btn');
      if (!p) continue;
      const pr = p.getBoundingClientRect();
      if (pr.width > 80 || pr.height > 80) continue;
      const dx = r.x + r.width / 2 - (pr.x + pr.width / 2);
      const dy = r.y + r.height / 2 - (pr.y + pr.height / 2);
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2 || r.width > pr.width + 1 || r.height > pr.height + 1) {
        out.push({ parent: p.tagName + '.' + String(p.className).slice(0, 60), dx: Math.round(dx), dy: Math.round(dy) });
      }
    }
    return out;
  });
}

async function loginOrSetup(page: Page) {
  await page.goto('/login');
  if (page.url().includes('/setup')) {
    await page.locator('#user_first_name').fill('Ahmad');
    await page.locator('#user_last_name').fill('Owner');
    await page.locator('#user_email').fill(OWNER_EMAIL);
    await page.locator('#user_password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Initial Setup' }).click();
  } else {
    await page.locator('#user_email').fill(OWNER_EMAIL);
    await page.locator('#user_password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
  }
  await expect(page).toHaveURL(/\/$/);
}

interface FieldDef {
  id: string;
  type: string;
  name: string;
  submitterId: string;
  cellW?: number;
}

async function createTemplate(page: Page, name: string, roles: Array<{ id: string; role: string }>, fieldDefs: FieldDef[]) {
  const created = await page.request.post('/api/templates', { data: { name, submitters: roles, fields: [] } });
  expect(created.ok()).toBeTruthy();
  const templateId = (await created.json()).template.id as string;
  const upload = await page.request.post(`/api/templates/${templateId}/documents`, {
    multipart: { file: { name: 'sample.pdf', mimeType: 'application/pdf', buffer: readFileSync(FIXTURE) } },
  });
  expect(upload.ok()).toBeTruthy();
  const doc = await upload.json();
  const docId = doc.document.id as string;
  const fields = fieldDefs.map((def, index) => ({
    id: def.id,
    type: def.type,
    name: def.name,
    required: true,
    submitterId: def.submitterId,
    areas: [
      {
        documentId: docId,
        page: 0,
        x: 0.1,
        y: 0.1 + index * 0.08,
        w: 0.3,
        h: 0.05,
        ...(def.cellW ? { cellW: def.cellW } : {}),
      },
    ],
  }));
  const put = await page.request.put(`/api/templates/${templateId}`, { data: { name, submitters: roles, fields } });
  expect(put.ok()).toBeTruthy();
  return { templateId, docId };
}

async function createSubmission(
  page: Page,
  templateId: string,
  submitters: Array<{ submitterId: string; name: string; email?: string }>,
) {
  const res = await page.request.post('/api/submissions', { data: { templateId, submitters } });
  expect(res.status()).toBe(201);
  return (await res.json()) as {
    submission: { id: string };
    links: Array<{ submitterId: string; token: string; url: string; emailStatus: string }>;
  };
}

async function startReceiver(port: number): Promise<{ server: Server; received: Array<{ headers: Record<string, string | string[] | undefined>; body: string }> }> {
  const received: Array<{ headers: Record<string, string | string[] | undefined>; body: string }> = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      received.push({ headers: req.headers, body: raw });
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  return { server, received };
}

async function pdfTextItems(bytes: Uint8Array): Promise<Array<{ str: string; x: number; y: number }>> {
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
    .map((item) => {
      const it = item as unknown as { str: string; transform: number[] };
      return { str: it.str, x: it.transform[4]!, y: it.transform[5]! };
    });
  await pdf.destroy();
  return items;
}

test('signer decline end-to-end: UI, badge/reason, filter, webhook HMAC, multi-party', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  const hookUrl = tag.startsWith('mobile') ? 'http://127.0.0.1:8793/hook' : 'http://127.0.0.1:8796/hook';
  const { server, received } = await startReceiver(tag.startsWith('mobile') ? 8793 : 8796);
  try {
    await loginOrSetup(page);
    // Register a webhook subscribed to form.declined through the settings UI.
    await page.goto('/settings/webhooks');
    await page.locator('#webhook_url').fill(hookUrl);
    await page.locator('form[action="/settings/webhooks"] button[type=submit]').click();
    await expect(page.locator('body')).toContainText('Webhook URL has been saved.');
    const cardText = await page.locator('.card', { hasText: hookUrl }).first().innerText();
    const secret = /whsec_[A-Za-z0-9+/=]+/.exec(cardText)?.[0];
    expect(secret).toBeTruthy();

    const { templateId } = await createTemplate(page, `Decline E2E ${tag}`, [{ id: 'r1', role: 'First Party' }], [
      { id: 'f1', type: 'text', name: 'Full name', submitterId: 'r1' },
    ]);
    const created = await createSubmission(page, templateId, [{ submitterId: 'r1', name: 'Decline Tester' }]);
    const token = created.links[0]!.token;
    await page.goto(`/sign/${token}`);
    await expect(page.locator('#decline_button')).toBeVisible();
    await page.locator('#decline_button').click();
    await expect(page.locator('#decline_modal')).toBeVisible();
    await page.locator('#decline_reason_input').fill('I do not agree with the terms');
    await shot(page, tag, 'decline-modal');
    await page.locator('#decline_modal button[type=submit]').click();
    await expect(page).toHaveURL(new RegExp(`/sign/${token}$`));
    await expect(page.locator('body')).toContainText(/Form has been declined on/i);
    await shot(page, tag, 'declined-page');

    // Webhook form.declined with HMAC.
    await expect
      .poll(() => received.some((r) => r.body.includes('"event_type":"form.declined"')))
      .toBe(true);
    const event = received.find((r) => r.body.includes('"event_type":"form.declined"'))!;
    const signature = String(event.headers['x-docuseal-signature'] ?? '');
    const [ts, sig] = signature.split('.');
    const expected = createHmac('sha256', secret!).update(`${ts}.${event.body}`).digest('hex');
    expect(sig).toBe(expected);
    const payload = JSON.parse(event.body);
    expect(payload.data.status).toBe('declined');
    expect(payload.data.decline_reason).toBe('I do not agree with the terms');

    // Admin views: Declined filter, badge + reason on list and detail.
    await page.goto('/submissions?status=declined');
    await expect(page.locator('body')).toContainText('Decline Tester');
    await expect(page.locator('body')).toContainText(/declined/i);
    await expect(page.locator('body')).toContainText('I do not agree with the terms');
    await shot(page, tag, 'submissions-declined-filter');
    await page.goto('/submissions');
    const tabsText = await page.locator('a[href^="/submissions"]').allInnerTexts();
    expect(tabsText.join(' ')).toMatch(/Declined/i);
    await page.goto(`/submissions/${created.submission.id}`);
    await expect(page.locator('body')).toContainText('I do not agree with the terms');
    await expect(page.locator('body')).toContainText(/Declined on/i);
    await expect(page.locator('body')).toContainText('decline_form');
    await shot(page, tag, 'submission-detail-declined');

    // Multi-party: first party declines, other party's link cannot sign.
    const multi = await createTemplate(page, `Multi Decline ${tag}`, [
      { id: 'r1', role: 'Client' },
      { id: 'r2', role: 'Reviewer' },
    ], [
      { id: 'm1', type: 'text', name: 'Client name', submitterId: 'r1' },
      { id: 'm2', type: 'text', name: 'Reviewer name', submitterId: 'r2' },
    ]);
    const multiCreated = await createSubmission(page, multi.templateId, [
      { submitterId: 'r1', name: 'Party One' },
      { submitterId: 'r2', name: 'Party Two' },
    ]);
    const declineRes = await page.request.post(`/api/sign/${multiCreated.links[0]!.token}/decline`, {
      data: { reason: 'Nope' },
    });
    expect(declineRes.status()).toBe(200);
    const otherToken = multiCreated.links[1]!.token;
    await page.goto(`/sign/${otherToken}`);
    await expect(page.locator('body')).toContainText(/Form has been declined on/i);
    const otherSubmit = await page.request.post(`/api/sign/${otherToken}/submit`, {
      data: { values: { m2: { text: 'Nope' } } },
    });
    expect(otherSubmit.status()).toBe(409);
    expect((await otherSubmit.json()).error).toBe('declined');
    const multiDetail = await (await page.request.get(`/api/submissions/${multiCreated.submission.id}`)).json();
    expect(multiDetail.submission.status).toBe('declined');

    expect(errors, errors.join('\n')).toEqual([]);
    expect(bad, bad.join('\n')).toEqual([]);
  } finally {
    server.close();
  }
});

test('cells field renders in a single row in the signed PDF', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop-only');
  test.setTimeout(120_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const { templateId } = await createTemplate(page, 'Cells E2E', [{ id: 'r1', role: 'First Party' }], [
    { id: 'cells-1', type: 'cells', name: 'Code', submitterId: 'r1', cellW: 0.02462 },
  ]);
  // Use the exact realistic builder-placed area from the run-3 verification PDF.
  const detail = await (await page.request.get(`/api/templates/${templateId}`)).json();
  const docId = detail.template.documents[0].id;
  await page.request.put(`/api/templates/${templateId}`, {
    data: {
      name: 'Cells E2E',
      submitters: [{ id: 'r1', role: 'First Party' }],
      fields: [
        {
          id: 'cells-1',
          type: 'cells',
          name: 'Code',
          required: true,
          submitterId: 'r1',
          areas: [{ documentId: docId, page: 0, x: 0.55, y: 0.615, w: 0.13636, h: 0.02283, cellW: 0.02462 }],
        },
      ],
    },
  });
  const created = await createSubmission(page, templateId, [{ submitterId: 'r1', name: 'Cells Signer' }]);
  const token = created.links[0]!.token;
  // Signer page renders the cells field; fill then submit through the JSON API.
  await page.goto(`/sign/${token}`);
  await expect(page.locator('submission-form')).toBeAttached({ timeout: 30_000 });
  const submit = await page.request.post(`/api/sign/${token}/submit`, {
    data: { values: { 'cells-1': { text: 'QA Val' } } },
  });
  expect(submit.status()).toBe(200);
  const dl = await page.request.get(`/api/submissions/${created.submission.id}/document`);
  expect(dl.status()).toBe(200);
  const bytes = new Uint8Array(await dl.body());
  writeFileSync(path.join(SHOTS_DIR, 'run4-cells-signed.pdf'), bytes);
  const items = await pdfTextItems(bytes);
  const row = items.filter((item) => item.x > 330 && item.str.length === 1 && 'QAVal'.includes(item.str));
  expect(row.map((item) => item.str).join('').replace(/\s+/g, '')).toContain('QAVal');
  const ys = new Set(row.map((item) => Math.round(item.y * 10) / 10));
  expect(ys.size).toBe(1);
  const xs = row.map((item) => item.x);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  await page.goto(`/submissions/${created.submission.id}`);
  await shot(page, tag, 'cells-detail');
  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('settings > email: unconfigured fallback, masked secret, test email, mocked invite/completion/decline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop-only');
  test.setTimeout(180_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  const mails: Array<{ headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> }> = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        mails.push({ headers: req.headers, body: JSON.parse(raw) });
      } catch {
        mails.push({ headers: req.headers, body: { raw } });
      }
      res.writeHead(200);
      res.end('ok');
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(8795, '127.0.0.1', () => resolve());
  });
  try {
    await loginOrSetup(page);
    const { templateId } = await createTemplate(page, `Email E2E ${tag}`, [{ id: 'r1', role: 'First Party' }], [
      { id: 'f1', type: 'text', name: 'Full name', submitterId: 'r1' },
    ]);
    // Unconfigured fallback: note + disabled send_email toggle.
    await page.goto(`/templates/${templateId}/submissions/new`);
    await expect(page.locator('body')).toContainText('Email is not configured yet');
    await expect(page.locator('input[name="send_email"]')).toBeDisabled();
    await shot(page, tag, 'send-unconfigured');

    // Configure the custom webhook relay provider from the UI.
    await page.goto('/settings/email');
    await expect(page.locator('a[href="/settings/email"].active')).toBeVisible();
    const relaySecret = 'relay-secret-e2e';
    await page.locator('#email_provider').selectOption('webhook');
    await page.locator('#email_from_email').fill('notify@example.com');
    await page.locator('#email_from_name').fill('DocuSeal');
    await page.locator('#email_webhook_url').fill('http://127.0.0.1:8795/send');
    await page.locator('#email_webhook_auth').fill(relaySecret);
    await page.locator('form[action="/settings/email"] button[type=submit]').click();
    await expect(page.locator('body')).toContainText('Email settings have been saved.');
    await page.reload();
    const settingsHtml = await page.content();
    expect(settingsHtml).not.toContain(relaySecret);
    await expect(page.locator('#email_webhook_auth')).toHaveValue('');
    await expect(page.locator('body')).toContainText('••••');
    await expect(page.locator('#email_provider')).toHaveValue('webhook');
    await shot(page, tag, 'settings-email');

    // Test email through the mock relay.
    await page.locator('#test_email_to').fill('e2e-test@example.com');
    await page.locator('form[action="/settings/email/test"] button[type=submit]').click();
    await expect(page.locator('body')).toContainText('Test email sent to e2e-test@example.com.');
    await expect.poll(() => mails.some((m) => m.body.to === 'e2e-test@example.com')).toBe(true);
    const testMail = mails.find((m) => m.body.to === 'e2e-test@example.com')!;
    expect(testMail.headers.authorization).toBe(`Bearer ${relaySecret}`);
    expect(testMail.body.from).toBe('DocuSeal <notify@example.com>');
    expect(typeof testMail.body.html).toBe('string');

    // Send form now defaults the toggle ON and sends the invitation email.
    await page.goto(`/templates/${templateId}/submissions/new`);
    const toggle = page.locator('input[name="send_email"]');
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked();
    await page.locator('#signer_name_0').fill('Email Signer');
    await page.locator('#signer_email_0').fill('signer-e2e@example.com');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page).toHaveURL(/\/submissions\/[0-9a-f-]+$/);
    const submissionId = page.url().split('/submissions/')[1]!;
    const signHref = await page.locator('a[href^="/sign/"]').first().getAttribute('href');
    const token = signHref!.split('/sign/')[1]!;
    await expect.poll(() => mails.filter((m) => m.body.to === 'signer-e2e@example.com').length).toBe(1);
    const invitationMail = mails.find((m) => m.body.to === 'signer-e2e@example.com')!;
    expect(String(invitationMail.body.text)).toContain(`/sign/${token}`);

    // Re-send email actually sends again.
    await page.locator('form[action$="/resend"] button').first().click();
    await expect(page.locator('body')).toContainText('Email has been sent.');
    await expect.poll(() => mails.filter((m) => m.body.to === 'signer-e2e@example.com').length).toBe(2);

    // Completion notifications to owner and signer.
    const submit = await page.request.post(`/api/sign/${token}/submit`, { data: { values: { f1: { text: 'Email Signer' } } } });
    expect(submit.status()).toBe(200);
    await expect
      .poll(() => mails.filter((m) => String(m.body.subject ?? '').includes('has been completed')).length)
      .toBeGreaterThanOrEqual(2);
    const completion = mails.filter((m) => String(m.body.subject ?? '').includes('has been completed'));
    expect(completion.some((m) => m.body.to === OWNER_EMAIL.toLowerCase())).toBe(true);
    expect(completion.some((m) => m.body.to === 'signer-e2e@example.com')).toBe(true);

    // Decline notification to the owner.
    const declined = await createSubmission(page, templateId, [
      { submitterId: 'r1', name: 'Decliner E2E', email: 'decliner-e2e@example.com' },
    ]);
    const declineRes = await page.request.post(`/api/sign/${declined.links[0]!.token}/decline`, {
      data: { reason: 'Declined in email test' },
    });
    expect(declineRes.status()).toBe(200);
    await expect
      .poll(() => mails.some((m) => String(m.body.subject ?? '').includes('declined') && m.body.to === OWNER_EMAIL.toLowerCase()))
      .toBe(true);
    const declineMail = mails.find(
      (m) => String(m.body.subject ?? '').includes('declined') && m.body.to === OWNER_EMAIL.toLowerCase(),
    )!;
    expect(String(declineMail.body.text)).toContain('Declined in email test');

    expect(errors, errors.join('\n')).toEqual([]);
    expect(bad, bad.join('\n')).toEqual([]);
  } finally {
    server.close();
  }
});

test('mobile submissions: no heading/tab truncation, no overflow, centered toggle icons at 390 and 360', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'mobile-only');
  test.setTimeout(120_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const { templateId } = await createTemplate(page, 'Mobile Header E2E', [{ id: 'r1', role: 'First Party' }], [
    { id: 'f1', type: 'text', name: 'Full name', submitterId: 'r1' },
  ]);
  const pending = await createSubmission(page, templateId, [{ submitterId: 'r1', name: 'Pending Person' }]);
  const complete = await createSubmission(page, templateId, [{ submitterId: 'r1', name: 'Complete Person' }]);
  const declined = await createSubmission(page, templateId, [{ submitterId: 'r1', name: 'Declined Person' }]);
  const completeRes = await page.request.post(`/api/sign/${complete.links[0]!.token}/submit`, {
    data: { values: { f1: { text: 'Done' } } },
  });
  expect(completeRes.status()).toBe(200);
  const declineRes = await page.request.post(`/api/sign/${declined.links[0]!.token}/decline`, {
    data: { reason: 'Mobile decline' },
  });
  expect(declineRes.status()).toBe(200);
  void pending;

  const assertLayout = async (width: number) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/submissions');
    const h1 = page.locator('h1').first();
    await expect(h1).toHaveText('Submissions');
    const heading = await h1.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(heading.scrollWidth, `heading truncated at ${width}px`).toBeLessThanOrEqual(heading.clientWidth + 1);
    for (const label of ['All', 'Pending', 'Completed', 'Declined']) {
      const span = page.locator('span.font-normal', { hasText: new RegExp(`^${label}$`) }).first();
      await expect(span).toBeVisible();
      const sizes = await span.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(sizes.scrollWidth, `${label} tab truncated at ${width}px`).toBeLessThanOrEqual(sizes.clientWidth + 1);
    }
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(overflow.innerWidth);
    expect(await iconAudit(page)).toEqual([]);
  };
  await assertLayout(390);
  await shot(page, tag, 'submissions-390');
  await assertLayout(360);
  await shot(page, tag, 'submissions-360');
  await page.setViewportSize({ width: 390, height: 844 });

  // Declined tab filter works and shows badge + reason.
  await page.goto('/submissions?status=declined');
  await expect(page.locator('body')).toContainText('Declined Person');
  await expect(page.locator('body')).toContainText('Mobile decline');

  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});
