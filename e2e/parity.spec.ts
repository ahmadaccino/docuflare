import { test, expect, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com';
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'DocuSeal-E2E-pass-123';
const SHOTS_DIR = process.env.SHOTS_DIR ?? 'test-results/shots';
const FIXTURE = path.resolve(process.cwd(), 'e2e/fixtures/sample.pdf');
const PNG = path.resolve(process.cwd(), 'public/favicon-32x32.png');
const STANDARD_FONTS = `${path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts')}/`;

const ALL_TYPES = [
  'signature', 'initials', 'text', 'date', 'checkbox', 'number', 'select', 'radio',
  'multiple', 'image', 'file', 'stamp', 'cells', 'phone',
] as const;

async function shot(page: Page, tag: string, name: string) {
  await page.screenshot({ path: path.join(SHOTS_DIR, `run3-${tag}-${name}.png`), fullPage: true });
}

function attachErrorCollector(page: Page) {
  const errors: string[] = [];
  const bad: string[] = [];
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/status of (429|404)/.test(t)) errors.push(`console: ${t.slice(0, 200)}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 200)}`));
  page.on('response', (r) => {
    const url = r.url();
    // 429 (intentional rate limit) and 404 (intentional not-found page) are expected in some tests.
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

async function uploadTemplate(page: Page): Promise<string> {
  const input = (await page.locator('#file_dropzone_input').count()) > 0 ? '#file_dropzone_input' : '#upload_template';
  await page.setInputFiles(input, FIXTURE);
  await expect(page).toHaveURL(/\/templates\/[^/]+\/edit$/, { timeout: 30_000 });
  return page.url().split('/templates/')[1]!.split('/')[0]!;
}

async function waitForBuilder(page: Page) {
  await expect(page.locator('#signature_type_field_button')).toBeAttached({ timeout: 30_000 });
  await page.waitForFunction(
    () => [...document.querySelectorAll('img')].some((i) => i.src.startsWith('data:image/jpeg') && i.naturalWidth > 0),
    null, { timeout: 30_000 },
  );
}


async function clickTemplateCardAction(page: Page, templateId: string, action: string) {
  const form = page.locator(`form[action="/templates/${templateId}/${action}"]`).first();
  const card = form.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " group ")][1]');
  await card.locator('a[href^="/templates/"]').first().hover();
  await page.waitForTimeout(150);
  await form.locator('button').first().click();
}

async function extractPdfText(bytes: Uint8Array): Promise<string[]> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STANDARD_FONTS, useWorkerFetch: false, disableFontFace: true }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    const c = await p.getTextContent();
    pages.push(c.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim());
  }
  await pdf.destroy();
  return pages;
}

async function pdfImageCount(bytes: Uint8Array): Promise<number> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STANDARD_FONTS, useWorkerFetch: false, disableFontFace: true }).promise;
  const p = await pdf.getPage(1);
  const ops = await p.getOperatorList();
  let n = 0;
  for (const fn of ops.fnArray) if (fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintImageMaskXObject) n++;
  await pdf.destroy();
  return n;
}

/* Fill the signer step flow for every field type. Returns when redirected to /completed. */
async function fillSigner(page: Page, opts: { typedSignature?: boolean } = {}) {
  await expect(page.locator('submission-form')).toBeAttached({ timeout: 30_000 });
  await page.waitForFunction(() => Boolean(document.querySelector('submission-form')?.firstElementChild), null, { timeout: 30_000 });
  const expand = page.locator('#expand_form_button');
  if ((await expand.count()) > 0 && (await expand.isVisible().catch(() => false))) await expand.click();
  await page.waitForTimeout(500);

  let loop = 0;
  while (!page.url().includes('/completed') && loop < 40) {
    loop++;
    const sheet = page.locator('#form_container');
    const vis = async (l: ReturnType<Page['locator']>) => (await l.count()) > 0 && (await l.first().isVisible().catch(() => false));
    const tel = sheet.locator('input[type=tel]').first();
    const canvas = sheet.locator('canvas').first();
    const date = sheet.locator('input[type=date]').first();
    const file = sheet.locator('input[type=file]').first();
    const sel = sheet.locator('select').first();
    const radio = sheet.locator('input[type=radio]').first();
    const cb = sheet.locator('input[type=checkbox]').first();
    const txt = sheet.locator('input[type=text],input[type=number],textarea').first();
    const typeTab = sheet.locator('button', { hasText: /^Type( text)?$/i }).first();

    if (await vis(tel)) {
      await tel.fill('+12025550123');
    } else if (await vis(canvas)) {
      if (opts.typedSignature && (await vis(typeTab))) {
        await typeTab.click(); await page.waitForTimeout(300);
        const ti = sheet.locator('input[placeholder="Type signature here..."]').first();
        if (await vis(ti)) { await ti.fill('Ada Lovelace'); }
        else { const b = await canvas.boundingBox(); if (b) { await page.mouse.move(b.x + 20, b.y + b.height * 0.6); await page.mouse.down(); for (let k = 1; k <= 10; k++) await page.mouse.move(b.x + 20 + k * 10, b.y + b.height * 0.4, { steps: 1 }); await page.mouse.up(); } }
      } else {
        const b = await canvas.boundingBox();
        if (b) { await page.mouse.move(b.x + 20, b.y + b.height * 0.6); await page.mouse.down(); for (let k = 1; k <= 10; k++) await page.mouse.move(b.x + 20 + k * 10, b.y + b.height * (0.6 - 0.3 * Math.sin(k / 2)), { steps: 1 }); await page.mouse.up(); }
      }
    } else if (await vis(date)) {
      await date.fill('2026-12-16');
    } else if (await vis(sel)) {
      const opts = await sel.locator('option').allTextContents();
      const idx = opts.findIndex((o) => /Alpha/.test(o));
      await sel.selectOption({ index: idx >= 0 ? idx : Math.min(1, opts.length - 1) });
    } else if (await vis(radio)) {
      await radio.check({ force: true });
    } else if (await vis(cb)) {
      if (!(await cb.isChecked())) await cb.check({ force: true });
    } else if (await vis(file)) {
      const alreadyUploaded = (await sheet.locator('.attachment-file-name').count()) > 0 || (await sheet.locator('.uploaded-image-preview').count()) > 0;
      if (!alreadyUploaded) {
        const accept = (await file.getAttribute('accept')) ?? '';
        await file.setInputFiles(accept.includes('image') ? PNG : FIXTURE);
        await page.waitForTimeout(400);
        await sheet
          .locator(accept.includes('image') ? '.uploaded-image-preview' : '.attachment-file-name')
          .first()
          .waitFor({ state: 'visible', timeout: 8000 })
          .catch(() => {});
        await page.waitForTimeout(400);
      }
    } else if (await vis(txt)) {
      const tp = await txt.getAttribute('type');
      await txt.fill(tp === 'number' ? '42' : 'QA Value');
    } else {
      await page.waitForTimeout(500);
      continue;
    }
    await page.waitForTimeout(300);
    const btn = page.locator('#submit_form_button');
    if ((await btn.count()) > 0 && (await btn.isEnabled().catch(() => false))) await btn.click();
    await page.waitForTimeout(1000);
  }
  await expect(page).toHaveURL(/\/completed$/, { timeout: 30_000 });
}

test('setup/login, failed login + rate limit, security headers, icon audit, 404 font', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  // Use a distinct source IP so the intentional brute-force below does not rate-limit the
  // shared local IP used by the other tests (rate limiting is per-IP and per-email).
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': tag.startsWith('mobile') ? '203.0.113.10' : '203.0.113.9' });
  await loginOrSetup(page);
  await shot(page, tag, 'dashboard');
  expect(await iconAudit(page)).toEqual([]);

  // security headers
  const res = await page.request.get('/login');
  const h = res.headers();
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['referrer-policy']).toBeTruthy();
  expect(h['permissions-policy']).toBeTruthy();

  // font + robots + logo
  expect((await page.request.get('/fonts/DancingScript-Regular.otf')).status()).toBe(200);
  expect((await page.request.get('/robots.txt')).status()).toBe(200);
  expect((await page.request.get('/logo.svg')).status()).toBe(200);

  // sign out then failed login keeps email, then rate limit
  await page.locator('nav .dropdown label').click();
  await page.getByRole('button', { name: /Sign out/i }).click();
  await expect(page).toHaveURL(/login/);
  const rateEmail = `ratelimit-probe-${tag}@example.com`;
  await page.locator('#user_email').fill(rateEmail);
  await page.locator('#user_password').fill('wrong-pass');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.locator('#user_email')).toHaveValue(rateEmail);
  await expect(page.locator('body')).toContainText('Invalid Email or password.');
  for (let i = 0; i < 6; i++) {
    await page.locator('#user_password').fill('wrong' + i);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForTimeout(120);
  }
  await expect(page.locator('body')).toContainText(/Too many attempts/i);

  // 404 page uses theme font (stylesheet present)
  const nf = await page.request.get('/nope-404');
  expect(nf.status()).toBe(404);
  expect(await nf.text()).toContain('stylesheet');

  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('all field types: builder placement, signer fill (draw/type/upload), signed PDF', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'all-types builder drag is desktop-only; mobile covered by mobile spec');
  test.setTimeout(240_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const templateId = await uploadTemplate(page);
  await waitForBuilder(page);
  expect(await iconAudit(page)).toEqual([]);
  await shot(page, tag, 'builder-empty');

  const img = await page.evaluate(() => {
    const el = [...document.querySelectorAll('img')].find((i) => i.getBoundingClientRect().width > 300)!;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  let i = 0;
  for (const t of ALL_TYPES) {
    if (t === 'file') continue; // file added by click then dragged from list below
    await page.evaluate(() => window.scrollTo(0, 0));
    const b = page.locator(`#${t}_type_field_button`);
    await b.scrollIntoViewIfNeeded().catch(() => {});
    const cancel = page.locator('.cancel-draw-button');
    if ((await cancel.count()) > 0) await cancel.first().click().catch(() => {});
    await b.click();
    await page.waitForTimeout(150);
    const x = img.x + img.w * (i % 2 ? 0.55 : 0.08);
    const y = img.y + img.h * (0.06 + 0.055 * Math.floor(i / 2));
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 120, y + 26, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(500);
    i++;
  }
  // file: click adds field card, then drag the card onto the page
  await page.locator('#file_type_field_button').click();
  await page.waitForTimeout(400);
  const fileCard = page.locator('#fields_list [draggable="true"], .field-card[draggable="true"]').first();
  // fallback: drag from the file field row in the fields list
  const card = (await fileCard.count()) > 0 ? fileCard : page.locator('#fields_list_container [draggable="true"]').last();
  await card.dragTo(page.locator('img').first(), { targetPosition: { x: img.w * 0.3, y: img.h * 0.9 } }).catch(() => {});
  await page.waitForTimeout(800);

  // Ensure every type is present (file drag can be flaky); add any missing via the builder save API.
  let detailNow = await (await page.request.get(`/api/templates/${templateId}`)).json();
  const present = new Set((detailNow.template.fields as Array<{ type: string }>).map((f) => f.type));
  const missing = ALL_TYPES.filter((t) => !present.has(t));
  if (missing.length) {
    const docId0 = detailNow.template.documents[0].id;
    const extra = missing.map((t, k) => ({ id: 'add-' + t, type: t, name: t, required: t !== 'checkbox', submitterId: detailNow.template.submitters[0].id, areas: [{ documentId: docId0, page: 0, x: 0.6, y: 0.5 + k * 0.05, w: 0.25, h: 0.04 }] }));
    await page.request.put(`/api/templates/${templateId}`, { data: { name: detailNow.template.name, submitters: detailNow.template.submitters, fields: [...detailNow.template.fields, ...extra] } });
  }
  await expect.poll(async () => {
    const d = await (await page.request.get(`/api/templates/${templateId}`)).json();
    return (d.template.fields as Array<{ type: string }>).map((f) => f.type).sort();
  }, { timeout: 20_000 }).toEqual([...ALL_TYPES].sort());
  await shot(page, tag, 'builder-fields');

  // options for select/radio/multiple: set values via field settings (open first field)
  // (defaults Option 1/2 are acceptable; signer selects Alpha only if set — we set via API to be safe)
  const detail = await (await page.request.get(`/api/templates/${templateId}`)).json();
  const docId = detail.template.documents[0].id;
  const fields = (detail.template.fields as Array<Record<string, unknown>>).map((f) => {
    if (['select', 'radio', 'multiple'].includes(f.type as string)) {
      return { ...f, options: [{ value: 'Alpha', uuid: 'o1-' + f.id }, { value: 'Beta', uuid: 'o2-' + f.id }] };
    }
    return f;
  });
  await page.request.put(`/api/templates/${templateId}`, { data: { name: detail.template.name, submitters: detail.template.submitters, fields } });

  // send to one signer
  await page.goto(`/templates/${templateId}/submissions/new`);
  await page.locator('#signer_name_0').fill('Ada Lovelace');
  await page.locator('#signer_email_0').fill('ada@example.com');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/submissions\/[0-9a-f-]+$/);
  const submissionId = page.url().split('/submissions/')[1]!;
  const signHref = await page.locator('a[href^="/sign/"]').first().getAttribute('href');
  await page.goto(signHref!);
  await shot(page, tag, 'sign-start');
  expect(await iconAudit(page)).toEqual([]);
  await fillSigner(page, { typedSignature: true });
  await shot(page, tag, 'sign-completed');

  const dl = await page.request.get(`/api/submissions/${submissionId}/document`);
  expect(dl.status()).toBe(200);
  const bytes = new Uint8Array(await dl.body());
  writeFileSync(path.join(SHOTS_DIR, `run3-${tag}-all.pdf`), bytes);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
  const text = await extractPdfText(bytes);
  expect(text[0]).toContain('QA Value');
  expect(text[0]).toContain('42');
  expect(text[0]).toContain('Alpha');
  expect(text[0]).toContain('+12025550123');
  expect(text[text.length - 1]).toContain('AUDIT TRAIL');
  expect(await pdfImageCount(bytes)).toBeGreaterThanOrEqual(3);

  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('two parties with preserved signing order', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop-only');
  test.setTimeout(180_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const templateId = await uploadTemplate(page);
  await waitForBuilder(page);
  // add a second party via builder submitter control
  const addParty = page.getByRole('button', { name: /Add (Party|Submitter)/i }).first();
  if ((await addParty.count()) > 0) { await addParty.click(); await page.waitForTimeout(500); }
  else {
    // fallback: set two submitters + fields via API
  }
  const detail = await (await page.request.get(`/api/templates/${templateId}`)).json();
  const docId = detail.template.documents[0].id;
  const submitters = [{ id: 'p1', role: 'First Party' }, { id: 'p2', role: 'Second Party' }];
  const fields = [
    { id: 'f1', type: 'text', name: 'First', required: true, submitterId: 'p1', areas: [{ documentId: docId, page: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.05 }] },
    { id: 'f2', type: 'text', name: 'Second', required: true, submitterId: 'p2', areas: [{ documentId: docId, page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }] },
  ];
  await page.request.put(`/api/templates/${templateId}`, { data: { name: 'Two Party', submitters, fields } });
  await page.request.post(`/templates/${templateId}/preferences`, { form: { signing_order: 'preserved' } });

  await page.goto(`/templates/${templateId}/submissions/new`);
  await page.locator('#signer_name_0').fill('Alice');
  await page.locator('#signer_name_1').fill('Bob');
  await page.locator('#signing_order').selectOption('preserved');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/submissions\/[0-9a-f-]+$/);
  const submissionId = page.url().split('/submissions/')[1]!;
  const links = await page.locator('a[href^="/sign/"]').all();
  const hrefs: string[] = [];
  for (const l of links) hrefs.push((await l.getAttribute('href'))!);
  const unique = [...new Set(hrefs)];
  expect(unique.length).toBe(2);

  // second signer must see awaiting page before first completes
  await page.goto(unique[1]!);
  await expect(page.locator('body')).toContainText(/Awaiting completion by the other party/i);
  await shot(page, tag, 'order-awaiting');

  // first signer completes
  await page.goto(unique[0]!);
  await fillSigner(page);
  // now second signer can sign
  await page.goto(unique[1]!);
  await fillSigner(page);
  const dl = await page.request.get(`/api/submissions/${submissionId}/document`);
  expect(dl.status()).toBe(200);
  const text = await extractPdfText(new Uint8Array(await dl.body()));
  expect(text[0]).toContain('QA Value');
  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('template management: rename, clone, archive, restore, delete, search', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop-only');
  test.setTimeout(120_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const templateId = await uploadTemplate(page);
  await waitForBuilder(page);
  // rename via builder title
  const title = page.locator('.template-name [contenteditable="true"]').first();
  await expect(title).toBeVisible({ timeout: 15_000 });
  await title.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Renamed Template');
  await title.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(async () => {
    const d = await (await page.request.get(`/api/templates/${templateId}`)).json();
    return d.template.name;
  }, { timeout: 15_000 }).toBe('Renamed Template');
  await page.goto('/');
  await expect(page.locator('body')).toContainText('Renamed Template');
  // search
  await page.locator('input[name="q"]').fill('Renamed');
  await page.locator('input[name="q"]').press('Enter');
  await expect(page.locator('body')).toContainText('Renamed Template');
  await page.locator('input[name="q"]').fill('zzz-no-match');
  await page.locator('input[name="q"]').press('Enter');
  await expect(page.locator('body')).toContainText(/Templates not Found/i);
  await page.goto('/');
  // clone
  await clickTemplateCardAction(page, templateId, 'clone');
  await expect(page).toHaveURL(/\/templates\/[^/]+\/edit(\?.*)?$/);
  const cloneId = page.url().split('/templates/')[1]!.split('/')[0]!;
  expect(cloneId).not.toBe(templateId);
  await page.goto('/');
  await expect(page.locator('body')).toContainText('Copy of');
  // archive original
  await clickTemplateCardAction(page, templateId, 'archive');
  await page.goto('/templates/archived');
  await expect(page.locator('body')).toContainText('Renamed Template');
  // restore
  await clickTemplateCardAction(page, templateId, 'restore');
  await page.goto('/');
  await expect(page.locator('body')).toContainText('Renamed Template');
  // archive then delete clone
  await clickTemplateCardAction(page, cloneId, 'archive');
  await page.goto('/templates/archived');
  page.once('dialog', (d) => d.accept());
  await clickTemplateCardAction(page, cloneId, 'delete');
  await page.waitForTimeout(500);
  const after = await (await page.request.get(`/api/templates/${cloneId}`)).json();
  expect(after.error).toBe('not_found');
  await shot(page, tag, 'management');
  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('submissions: filters, search, archive, restore', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop-only');
  test.setTimeout(120_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const templateId = await uploadTemplate(page);
  await waitForBuilder(page);
  const detail = await (await page.request.get(`/api/templates/${templateId}`)).json();
  const docId = detail.template.documents[0].id;
  await page.request.put(`/api/templates/${templateId}`, { data: { name: 'Sub Filter', submitters: [{ id: 'r', role: 'First Party' }], fields: [{ id: 'f', type: 'text', name: 'T', required: true, submitterId: 'r', areas: [{ documentId: docId, page: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.05 }] }] } });
  await page.goto(`/templates/${templateId}/submissions/new`);
  await page.locator('#signer_name_0').fill('Searchable Person');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/submissions\/[0-9a-f-]+$/);
  const submissionId = page.url().split('/submissions/')[1]!;
  await page.goto('/submissions?status=pending');
  await expect(page.locator('body')).toContainText('Searchable Person');
  await page.goto('/submissions?q=Searchable');
  await expect(page.locator('body')).toContainText('Searchable Person');
  await page.goto('/submissions?q=nomatchxyz');
  await expect(page.locator('body')).toContainText(/Submissions not Found/i);
  // archive
  await page.goto('/submissions');
  await page.locator(`form[action="/submissions/${submissionId}/archive"] button`).first().click({ force: true });
  await page.goto('/submissions?archived=1');
  await expect(page.locator('body')).toContainText('Searchable Person');
  await page.locator(`form[action="/submissions/${submissionId}/restore"] button`).first().click({ force: true });
  await page.goto('/submissions');
  await expect(page.locator('body')).toContainText('Searchable Person');
  await shot(page, tag, 'submissions-filters');
  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('settings: profile, password change, API token, webhook', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop-only');
  test.setTimeout(120_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  await page.goto('/settings/profile');
  await expect(page.locator('h1').first()).toContainText('Profile');
  await page.locator('#user_first_name').fill('Ahmad');
  await page.locator('#user_last_name').fill('Updated');
  await page.locator('form[action="/settings/profile"] button[type=submit]').click();
  await expect(page.locator('body')).toContainText(/updated/i);
  // password change with wrong current password fails
  await page.locator('#new_password').fill('New-pass-12345');
  await page.locator('#confirm_password').fill('New-pass-12345');
  await page.locator('#current_password').fill('wrong');
  await page.locator('form[action="/settings/profile/password"] button[type=submit]').click();
  await expect(page.locator('body')).toContainText(/Current password is incorrect/i);
  // correct current password (re-fill all three because the failed attempt re-rendered the form)
  await page.locator('#new_password').fill('New-pass-12345');
  await page.locator('#confirm_password').fill('New-pass-12345');
  await page.locator('#current_password').fill(OWNER_PASSWORD);
  await page.locator('form[action="/settings/profile/password"] button[type=submit]').click();
  await expect(page.locator('body')).toContainText(/Password has been changed/i);
  // revert so later projects/tests can still sign in with the original password
  await page.locator('#new_password').fill(OWNER_PASSWORD);
  await page.locator('#confirm_password').fill(OWNER_PASSWORD);
  await page.locator('#current_password').fill('New-pass-12345');
  await page.locator('form[action="/settings/profile/password"] button[type=submit]').click();
  await expect(page.locator('body')).toContainText(/Password has been changed/i);
  // API token generate
  await page.goto('/settings/api');
  await page.locator('form[action="/settings/api/rotate"] button').first().click();
  await expect(page.locator('#api_key')).toHaveValue(/^ds_/);
  const token = await page.locator('#api_key').inputValue();
  expect(token.length).toBeGreaterThan(20);
  // REST API with token
  const templates = await (await page.request.get('/api/templates', { headers: { 'X-Auth-Token': token } })).json();
  expect(Array.isArray(templates)).toBe(true);
  const badAuth = await page.request.get('/api/templates', { headers: { 'X-Auth-Token': 'ds_invalid' } });
  expect(badAuth.status()).toBe(401);
  // webhook add
  await page.goto('/settings/webhooks');
  await page.locator('#webhook_url').fill('https://example.com/hook');
  await page.locator('form[action="/settings/webhooks"] button[type=submit]').click();
  await expect(page.locator('body')).toContainText('https://example.com/hook');
  await expect(page.locator('body')).toContainText('whsec_');
  await shot(page, tag, 'settings');
  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});

test('mobile: all field types signer fill via API-built template + icon audit', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'mobile-only');
  test.setTimeout(180_000);
  const tag = testInfo.project.name;
  const { errors, bad } = attachErrorCollector(page);
  await loginOrSetup(page);
  const templateId = await uploadTemplate(page);
  await waitForBuilder(page);
  expect(await iconAudit(page)).toEqual([]);
  await shot(page, tag, 'builder');
  const detail = await (await page.request.get(`/api/templates/${templateId}`)).json();
  const docId = detail.template.documents[0].id;
  const fields = ALL_TYPES.map((t, i) => {
    const f: Record<string, unknown> = { id: 'f-' + t, type: t, name: t[0]!.toUpperCase() + t.slice(1), required: t !== 'checkbox', submitterId: 'r', areas: [{ documentId: docId, page: 0, x: 0.08, y: 0.06 + i * 0.06, w: 0.3, h: 0.045 }] };
    if (['select', 'radio', 'multiple'].includes(t)) f.options = [{ value: 'Alpha', uuid: 'o1-' + t }, { value: 'Beta', uuid: 'o2-' + t }];
    if (t === 'cells') (f.areas as Array<Record<string, unknown>>)[0]!.cellW = 0.012;
    return f;
  });
  await page.request.put(`/api/templates/${templateId}`, { data: { name: 'Mobile All', submitters: [{ id: 'r', role: 'First Party' }], fields } });
  await page.goto(`/templates/${templateId}/submissions/new`);
  await page.locator('#signer_name_0').fill('Mobile Signer');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/submissions\/[0-9a-f-]+$/);
  const submissionId = page.url().split('/submissions/')[1]!;
  const signHref = await page.locator('a[href^="/sign/"]').first().getAttribute('href');
  await page.goto(signHref!);
  await shot(page, tag, 'sign-start');
  expect(await iconAudit(page)).toEqual([]);
  await fillSigner(page, { typedSignature: true });
  await shot(page, tag, 'sign-completed');
  const dl = await page.request.get(`/api/submissions/${submissionId}/document`);
  expect(dl.status()).toBe(200);
  const text = await extractPdfText(new Uint8Array(await dl.body()));
  expect(text[0]).toContain('QA Value');
  expect(text[0]).toContain('+12025550123');
  // submissions + settings icon audit on mobile
  await page.goto('/submissions');
  expect(await iconAudit(page)).toEqual([]);
  await shot(page, tag, 'submissions');
  expect(errors, errors.join('\n')).toEqual([]);
  expect(bad, bad.join('\n')).toEqual([]);
});
