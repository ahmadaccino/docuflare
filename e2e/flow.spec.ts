import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';

const OWNER_NAME = process.env.E2E_OWNER_NAME ?? 'Ahmad Owner';
const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com';
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'DocuSeal-E2E-pass-123';
const SHOTS_DIR = process.env.SHOTS_DIR ?? 'test-results/shots';
const FIXTURE = path.resolve(process.cwd(), 'e2e/fixtures/sample.pdf');

async function shot(page: Page, tag: string, name: string) {
  await page.screenshot({ path: path.join(SHOTS_DIR, `${tag}-${name}.png`), fullPage: true });
}

test('full flow: owner, template builder, send, sign, download', async ({ page }, testInfo) => {
  const tag = testInfo.project.name;
  const submissionName = `E2E Contract ${tag}`;
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // 1. Sign up (first run on a fresh instance) or sign in (subsequent viewport run).
  const statusResponse = page.waitForResponse((response) => response.url().includes('/api/auth/status'));
  await page.goto('/login');
  await statusResponse;
  const authHeading = page.locator('.auth-title');
  await expect(authHeading).toBeVisible();

  if ((await authHeading.textContent())?.includes('Create your owner account')) {
    await page.getByLabel('Name', { exact: true }).fill(OWNER_NAME);
    await page.getByLabel('Email').fill(OWNER_EMAIL);
    await page.getByLabel('Password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Create owner account' }).click();
  } else {
    await page.getByLabel('Email').fill(OWNER_EMAIL);
    await page.getByLabel('Password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
  }

  await expect(page).toHaveURL(/\/templates$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Templates' })).toBeVisible();
  await shot(page, tag, '01-templates');

  // 2. New template -> builder auto-creates a draft.
  await page.getByRole('link', { name: 'New template' }).click();
  await expect(page).toHaveURL(/\/templates\/[^/]+\/edit$/);
  await expect(page.locator('#pdf-upload')).toBeAttached();
  await page.getByLabel('Template name').fill(`E2E Template ${tag}`);

  await page.setInputFiles('#pdf-upload', FIXTURE);
  await expect(page.locator('.pdf-page-footer')).toContainText('Page 1', { timeout: 30_000 });
  await expect(page.locator('.pdf-canvas').first()).toBeVisible();

  // 3. Place one field of each MVP type using the palette.
  await page.getByRole('button', { name: 'Add Signature field' }).click();
  await page.getByRole('button', { name: 'Add Text field' }).click();
  await page.locator('#field-label-input').fill('Full name');
  await page.getByRole('button', { name: 'Add Date field' }).click();
  await page.getByRole('button', { name: 'Add Checkbox field' }).click();
  await page.locator('#field-label-input').fill('I agree to the terms');

  await expect(page.locator('.builder-field')).toHaveCount(4);

  await page.getByRole('button', { name: 'Save template' }).click();
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await shot(page, tag, '02-builder');

  // 4. Create a submission and read the signing link.
  await page.getByRole('link', { name: 'Use template' }).click();
  await expect(page).toHaveURL(/\/submissions\/new\?templateId=/);
  await expect(page.locator('#signer-name-0')).toBeVisible();
  await page.locator('#submission-name').fill(submissionName);
  await page.locator('#signer-name-0').fill('Ada Lovelace');
  await page.locator('#signer-email-0').fill('ada@example.com');
  await shot(page, tag, '03-new-submission');

  await page.getByRole('button', { name: 'Create submission & get signing links' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Submission created' })).toBeVisible();
  const linkInput = page.getByLabel('Signing link for Ada Lovelace');
  const signingLink = await linkInput.inputValue();
  expect(signingLink).toContain('/sign/');
  await shot(page, tag, '04-submission-created');

  // 5. Sign as the signer.
  await page.goto(signingLink);
  await expect(page.getByRole('heading', { level: 1, name: submissionName, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your fields' })).toBeVisible();
  await expect(page.locator('.sign-doc .pdf-canvas').first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole('textbox', { name: 'Full name' }).fill('Ada Lovelace');
  await page.locator('.sign-panel input[type="date"]').fill('2026-12-16');
  await page.getByRole('checkbox', { name: /I agree to the terms/ }).check();

  await page.getByRole('button', { name: 'Add signature' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add signature' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Type' }).click();
  await dialog.locator('#typed-signature').fill('Ada Lovelace');
  await dialog.getByRole('button', { name: 'Apply signature' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Change signature' })).toBeVisible();
  await expect(page.getByText('All required fields are complete.')).toBeVisible();
  await shot(page, tag, '05-sign-filled');

  await page.getByRole('button', { name: 'Finish and submit' }).click();
  await expect(page.getByRole('heading', { name: /You're all set, Ada Lovelace/ })).toBeVisible();
  const downloadLink = page.getByRole('link', { name: 'Download signed PDF' });
  await expect(downloadLink).toBeVisible();
  await shot(page, tag, '06-signed-complete');

  // 6. Download and inspect the signed PDF (flattened values + audit trail page).
  const [signerDownload] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
  const signerPath = path.join(SHOTS_DIR, `${tag}-signed.pdf`);
  await signerDownload.saveAs(signerPath);
  const signerPdf = await PDFDocument.load(readFileSync(signerPath));
  expect(signerPdf.getPageCount()).toBeGreaterThanOrEqual(2);

  // 7. Admin views the submission list, detail, audit trail and downloads the PDF.
  await page.goto('/submissions');
  await expect(page.getByRole('heading', { level: 1, name: 'Submissions' })).toBeVisible();
  const row = page.locator('.submission-row-link', { hasText: submissionName });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Completed');
  await expect(row).toContainText('1 / 1 signed');
  await shot(page, tag, '07-submissions');

  await row.click();
  await expect(page).toHaveURL(/\/submissions\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: submissionName, exact: true })).toBeVisible();
  await expect(page.locator('.audit-list')).toContainText('submission.created');
  await expect(page.locator('.audit-list')).toContainText('submitter.completed');
  await expect(page.locator('.audit-list')).toContainText('document.generated');

  const adminDownloadLink = page.getByRole('link', { name: 'Download signed PDF' });
  await expect(adminDownloadLink).toBeVisible();
  await shot(page, tag, '08-submission-detail');

  const [adminDownload] = await Promise.all([page.waitForEvent('download'), adminDownloadLink.click()]);
  const adminPath = path.join(SHOTS_DIR, `${tag}-admin-signed.pdf`);
  await adminDownload.saveAs(adminPath);
  const adminPdf = await PDFDocument.load(readFileSync(adminPath));
  expect(adminPdf.getPageCount()).toBe(signerPdf.getPageCount());

  expect(pageErrors).toEqual([]);
});
