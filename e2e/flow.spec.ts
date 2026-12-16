import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const OWNER_FIRST = process.env.E2E_OWNER_FIRST ?? 'Ahmad';
const OWNER_LAST = process.env.E2E_OWNER_LAST ?? 'Owner';
const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com';
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'DocuSeal-E2E-pass-123';
const SHOTS_DIR = process.env.SHOTS_DIR ?? 'test-results/shots';
const FIXTURE = path.resolve(process.cwd(), 'e2e/fixtures/sample.pdf');
const STANDARD_FONTS = `${path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts')}/`;

async function shot(page: Page, tag: string, name: string) {
  await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-${name}.png`), fullPage: true });
}

async function extractPdfText(bytes: Uint8Array): Promise<string[]> {
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS,
    useWorkerFetch: false,
    disableFontFace: true,
  }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
  }
  await pdf.destroy();
  return pages;
}

test('full flow: setup/sign-in, template builder, send, sign, signed PDF', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const tag = testInfo.project.name;
  const isMobile = tag.startsWith('mobile');
  page.setDefaultTimeout(20_000);

  // 1. First run on a fresh instance lands on /setup; later runs sign in with the same owner.
  await page.goto('/login');
  if (page.url().includes('/setup')) {
    await expect(page.getByRole('heading', { name: /Initial Setup/ })).toBeVisible();
    await page.locator('#user_first_name').fill(OWNER_FIRST);
    await page.locator('#user_last_name').fill(OWNER_LAST);
    await page.locator('#user_email').fill(OWNER_EMAIL);
    await page.locator('#user_password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Initial Setup' }).click();
  } else {
    await expect(page.locator('.base-input').first()).toBeVisible();
    await page.locator('#user_email').fill(OWNER_EMAIL);
    await page.locator('#user_password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
  }
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('h1').first()).toContainText('Templates');
  await shot(page, tag, '01-templates');

  // 2. Upload a PDF from the dashboard (dropzone on an empty instance, header upload otherwise).
  const uploadInput = (await page.locator('#file_dropzone_input').count()) > 0 ? '#file_dropzone_input' : '#upload_template';
  await page.setInputFiles(uploadInput, FIXTURE);
  await expect(page).toHaveURL(/\/templates\/[^/]+\/edit$/, { timeout: 30_000 });
  const templateId = page.url().split('/templates/')[1]!.split('/')[0]!;

  // 3. Builder: place Signature, Text, Date and Checkbox fields (upstream template-builder app).
  await expect(page.locator('#signature_type_field_button')).toBeAttached({ timeout: 30_000 });
  await page.waitForFunction(
    () => [...document.querySelectorAll('img')].some((img) => img.src.startsWith('data:image/jpeg') && img.naturalWidth > 0),
    null,
    { timeout: 30_000 },
  );

  if (isMobile) {
    // On the mobile layout the field palette lives in a right-side drawer; open it for each field
    // type, tap the type (which closes the drawer and starts draw mode), then tap the document.
    const openFieldsDrawer = async () => {
      const btn = page.locator('button[title="Fields"]').first();
      if ((await btn.count()) > 0) await btn.click();
      else await page.locator('button.btn-circle').last().click();
      await page.waitForTimeout(400);
    };
    for (const id of ['signature_type_field_button', 'text_type_field_button', 'date_type_field_button', 'checkbox_type_field_button']) {
      await openFieldsDrawer();
      await page.locator(`#${id}`).click();
      await page.waitForTimeout(400);
      await page.mouse.click(195, 420);
      await page.waitForTimeout(800);
    }
  } else {
    const img = await page.evaluate(() => {
      const el = [...document.querySelectorAll('img')].find((i) => i.getBoundingClientRect().width > 300);
      if (!el) throw new Error('Builder page preview image not found');
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const draw = async (id: string, dx: number, dy: number, ox: number, oy: number) => {
      await page.locator(`#${id}`).click();
      await page.waitForTimeout(300);
      const x = img.x + img.w * ox;
      const y = img.y + img.h * oy;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(900);
    };
    await draw('signature_type_field_button', 130, 38, 0.1, 0.1);
    await draw('text_type_field_button', 120, 26, 0.52, 0.14);
    await draw('date_type_field_button', 90, 26, 0.52, 0.22);
    await draw('checkbox_type_field_button', 26, 26, 0.52, 0.3);
  }

  await expect
    .poll(
      async () => {
        const detail = await (await page.request.get(`/api/templates/${templateId}`)).json();
        return (detail.template.fields as Array<{ type: string }>).map((field) => field.type).sort();
      },
      { timeout: 20_000 },
    )
    .toEqual(['checkbox', 'date', 'signature', 'text']);
  await shot(page, tag, '02-builder');

  // 4. Send the template to one signer.
  await page.locator('#send_button').click();
  await expect(page).toHaveURL(/\/templates\/[^/]+\/submissions\/new/);
  await expect(page.getByRole('heading', { name: 'Add New Recipients' })).toBeVisible();
  await page.locator('#signer_name_0').fill('Ada Lovelace');
  await page.locator('#signer_email_0').fill('ada@example.com');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/submissions\/[0-9a-f-]+$/);
  const submissionId = page.url().split('/submissions/')[1]!;

  // Admin submission detail page: preview renders, signer link exists.
  await expect(page.locator('h1').first()).toContainText('sample');
  await expect(page.locator('[data-pdf-page] img').first()).toHaveAttribute('src', /^data:image\/jpeg/, { timeout: 30_000 });
  const signHref = await page.locator('a[href^="/sign/"]').first().getAttribute('href');
  expect(signHref).toBeTruthy();
  await shot(page, tag, '03-submission-detail');

  // 5. Signer page: upstream submission-form Vue app step flow.
  await page.goto(signHref!);
  await expect(page.locator('submission-form')).toBeAttached({ timeout: 30_000 });
  await page.waitForFunction(() => Boolean(document.querySelector('submission-form')?.firstElementChild), null, {
    timeout: 30_000,
  });
  await expect(page.locator('[data-pdf-page] img').first()).toHaveAttribute('src', /^data:image\/jpeg/, {
    timeout: 30_000,
  });

  const ensureSheetOpen = async () => {
    const sheet = page.locator('#form_container');
    if (await sheet.isVisible().catch(() => false)) return;
    const expand = page.locator('#expand_form_button');
    if ((await expand.count()) > 0 && (await expand.isVisible().catch(() => false))) {
      await expand.click();
      await page.waitForTimeout(500);
    }
    await expect(sheet).toBeVisible({ timeout: 15_000 });
  };

  let loopCount = 0;
  let finalShotTaken = false;
  while (!page.url().includes('/completed') && loopCount < 12) {
    loopCount += 1;
    await ensureSheetOpen();
    const sheet = page.locator('#form_container');
    const typeTab = sheet.locator('button', { hasText: /^Type$/ }).first();
    const dateInput = sheet.locator('input[type="date"]').first();
    const typedSignatureInput = sheet.locator('input[placeholder="Type signature here..."]').first();
    const textInput = sheet.locator('input[type="text"]').first();
    const checkbox = sheet.locator('input[type="checkbox"]').first();
    const isVisible = async (locator: typeof typeTab) =>
      (await locator.count()) > 0 && (await locator.isVisible().catch(() => false));

    if (await isVisible(typeTab)) {
      await typeTab.click();
      await page.waitForTimeout(400);
      await expect(typedSignatureInput).toBeVisible();
      await typedSignatureInput.fill('Ada Lovelace');
      await page.waitForTimeout(500);
    } else if (await isVisible(checkbox)) {
      if (!(await checkbox.isChecked())) await checkbox.check();
    } else if (await isVisible(dateInput)) {
      await dateInput.fill('2026-12-16');
    } else if (await isVisible(textInput)) {
      await textInput.fill('Ada Lovelace');
    } else if (await isVisible(typedSignatureInput)) {
      await typedSignatureInput.fill('Ada Lovelace');
    } else {
      await page.waitForTimeout(700);
      continue;
    }

    await page.waitForTimeout(300);
    const nextButton = page.getByRole('button', { name: /^next$/i });
    const finalButtons = page.locator('button', { hasText: /^(Complete|Sign and Complete)$/i });
    let actionToClick: Awaited<ReturnType<typeof nextButton.first>> | null = null;

    if (
      (await nextButton.count()) > 0 &&
      (await nextButton.first().isVisible().catch(() => false)) &&
      (await nextButton.first().isEnabled().catch(() => false))
    ) {
      actionToClick = nextButton.first();
    } else {
      const finalCount = await finalButtons.count();
      for (let i = 0; i < finalCount; i++) {
        const candidate = finalButtons.nth(i);
        if (
          (await candidate.isVisible().catch(() => false)) &&
          (await candidate.isEnabled().catch(() => false))
        ) {
          actionToClick = candidate;
          break;
        }
      }
    }

    if (!actionToClick) {
      await page.waitForTimeout(700);
      continue;
    }
    if (!finalShotTaken) {
      await shot(page, tag, '04-sign-filled');
      finalShotTaken = true;
    }
    await actionToClick.click();
    await page.waitForTimeout(1600);
  }

  await expect(page).toHaveURL(/\/sign\/[^/]+\/completed$/, { timeout: 30_000 });
  await expect(page.getByRole('link', { name: /Download documents/i })).toBeVisible();
  await shot(page, tag, '05-completed');

  // 6. Download and verify the signed PDF (flattened values + audit trail page).
  const [signerDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Download documents/i }).click(),
  ]);
  const signerPath = path.join(SHOTS_DIR, `${tag}-signed.pdf`);
  await signerDownload.saveAs(signerPath);
  const signerBytes = new Uint8Array(readFileSync(signerPath));
  const signerPdf = await PDFDocument.load(signerBytes);
  expect(signerPdf.getPageCount()).toBeGreaterThanOrEqual(2);
  const signerText = await extractPdfText(signerBytes);
  expect(signerText[0]).toContain('Ada Lovelace');
  expect(signerText[signerText.length - 1]).toContain('AUDIT TRAIL');
  expect(signerText[signerText.length - 1]).toContain('submitter.completed');

  // 7. Admin list, detail, audit trail and download.
  await page.goto('/submissions');
  await expect(page.locator('h1').first()).toContainText('Submissions');
  const cardLink = page.locator(`a[href="/submissions/${submissionId}"]`).first();
  await expect(cardLink).toBeVisible();
  await shot(page, tag, '06-submissions');

  await page.goto(`/submissions/${submissionId}`);
  await expect(page.locator('h1').first()).toContainText('sample');
  const adminDownload = page.getByRole('link', { name: /^Download$/i });
  await expect(adminDownload).toBeVisible();
  await expect(page.locator('body')).toContainText('submission.created');
  await expect(page.locator('body')).toContainText('submitter.completed');
  await expect(page.locator('body')).toContainText('document.generated');
  await expect(page.locator('img[src^="data:image/png"]').first()).toBeVisible();
  await shot(page, tag, '07-submitted-detail');

  const [adminPdfDownload] = await Promise.all([page.waitForEvent('download'), adminDownload.click()]);
  const adminPath = path.join(SHOTS_DIR, `${tag}-admin-signed.pdf`);
  await adminPdfDownload.saveAs(adminPath);
  const adminPdf = await PDFDocument.load(readFileSync(adminPath));
  expect(adminPdf.getPageCount()).toBe(signerPdf.getPageCount());
});
