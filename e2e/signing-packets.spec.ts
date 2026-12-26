// Named to run after parity.spec.ts, whose settings test expects an instance without an API token.
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const OWNER_EMAIL = process.env.E2E_OWNER_EMAIL ?? 'owner@example.com';
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD ?? 'DocuSeal-E2E-pass-123';
const SHOTS_DIR = process.env.SHOTS_DIR ?? 'test-results/shots';
const PDF = readFileSync(path.resolve(process.cwd(), 'e2e/fixtures/sample.pdf')).toString('base64');
const LONG_TITLE = 'Mutual Non-Disclosure and Confidential Information Exchange Agreement';

mkdirSync(SHOTS_DIR, { recursive: true });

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

interface SentPacket {
  packet_url: string;
  documents: Array<{ submission_id: string }>;
  signers: Array<{ packet_signing_url: string }>;
}

async function sendPacket(page: Page, args: Record<string, unknown> = {}): Promise<SentPacket> {
  await page.goto('/settings/api');
  page.once('dialog', (dialog) => dialog.accept()); // replacing an existing token asks first
  await page.locator('form[action="/settings/api/rotate"] button').first().click();
  await expect(page.locator('#api_key')).toHaveValue(/^ds_[\w-]{20,}$/); // the full token, not the masked previous one
  const token = await page.locator('#api_key').inputValue();
  const res = await page.request.post('/mcp', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'send_packet_for_signature',
        arguments: {
          title: 'New client onboarding',
          documents: [
            { pdf_base64: PDF, title: 'Form W-9' },
            { pdf_base64: PDF, title: LONG_TITLE },
          ],
          signers: [{ name: 'Ada Lovelace', email: 'ada@example.com' }],
          send_email: false,
          ...args,
        },
      },
    },
  });
  const body = await res.json();
  expect(body.result?.structuredContent, JSON.stringify(body).slice(0, 500)).toBeTruthy();
  return body.result.structuredContent;
}

/** Fails when the page scrolls sideways or a step label is cut off. */
async function expectCleanLayout(page: Page) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) out.push(`page overflows: ${root.scrollWidth} > ${root.clientWidth}`);
    for (const step of document.querySelectorAll('[data-packet-step]')) {
      const box = step.getBoundingClientRect();
      const label = step.querySelector('[dir="auto"]')!;
      if (box.left < 0 || box.right > root.clientWidth) out.push(`step outside the page: ${label.textContent}`);
      if (label.scrollWidth > label.clientWidth + 1) out.push(`clipped step: ${label.textContent}`);
    }
    return out;
  });
  expect(problems).toEqual([]);
}

async function shot(page: Page, tag: string, name: string, fullPage = false) {
  await page.waitForTimeout(500); // let the fade between documents finish
  await page.screenshot({ path: path.join(SHOTS_DIR, `packets-${tag}-${name}.png`), fullPage });
}

/** Fills the real signing form (typed signature, then date) and submits it. */
async function signCurrentDocument(page: Page) {
  const sheet = page.locator('#form_container');
  const expand = page.locator('#expand_form_button');
  await expect(sheet.or(expand).first()).toBeVisible({ timeout: 30_000 });
  if (await expand.isVisible()) await expand.click();
  await sheet.locator('button', { hasText: /^Type( text)?$/i }).first().click();
  await sheet.locator('input[placeholder="Type signature here..."]').fill('Ada Lovelace');
  await page.waitForTimeout(500);
  await page.locator('#submit_form_button').click();
  await sheet.locator('input[type="date"]').fill('2026-12-25');
  await page.locator('#submit_form_button').click();
}

test('packet: signs two documents in a row on one page and downloads both', async ({ page }, testInfo) => {
  const tag = testInfo.project.name;
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('response', (res) => res.status() >= 400 && errors.push(`${res.status()} ${res.url()}`));

  await loginOrSetup(page);
  const sent = await sendPacket(page);
  const url = sent.signers[0]!.packet_signing_url;
  const steps = page.locator('[data-packet-step]');
  const progress = page.getByRole('progressbar', { name: 'Documents completed' });

  await page.goto(url);
  await expect(page.locator('#packet_position')).toHaveText('Document 1 of 2');
  await expect(page.locator('#packet_count')).toHaveText('0 of 2 completed');
  await expect(progress).toHaveAttribute('value', '0');
  await expect(progress).toHaveAttribute('max', '2');
  await expect(page.locator('[data-pdf-page] img').first()).toHaveAttribute('src', /^data:image\/jpeg/);
  await expectCleanLayout(page);
  await shot(page, tag, '1-first-document');

  await signCurrentDocument(page);
  await expect(page.locator('#packet_position')).toHaveText('Document 2 of 2', { timeout: 30_000 });
  await expect(page).toHaveURL(url);
  await expect(page.locator('#packet_count')).toHaveText('1 of 2 completed');
  await expect(progress).toHaveAttribute('value', '1');
  await expect(steps.nth(0)).toHaveAttribute('data-packet-step', 'completed');
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[data-pdf-page] img').first()).toHaveAttribute('src', /^data:image\/jpeg/);
  await expectCleanLayout(page);
  await shot(page, tag, '2-second-document');

  await page.reload();
  await expect(page.locator('#packet_position')).toHaveText('Document 2 of 2');
  await steps.nth(0).click();
  await expect(page.getByRole('link', { name: 'Download signed PDF: Form W-9' })).toBeVisible();
  await expectCleanLayout(page);
  await shot(page, tag, '3-completed-step');
  await page.getByRole('link', { name: 'Continue to next document' }).click();
  await expect(page.locator('#packet_position')).toHaveText('Document 2 of 2');

  await signCurrentDocument(page);
  await expect(page.getByRole('heading', { name: 'All documents signed' })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(url);
  await expect(page.locator('#packet_count')).toHaveText('2 of 2 completed');
  await expectCleanLayout(page);
  await shot(page, tag, '4-summary', true);
  const downloads = page.getByRole('link', { name: /^Download signed PDF/ });
  await expect(downloads).toHaveCount(2);
  for (const link of await downloads.all()) {
    const res = await page.request.get((await link.getAttribute('href'))!);
    expect(res.status()).toBe(200);
    expect((await res.body()).subarray(0, 5).toString()).toBe('%PDF-');
  }

  await page.goto('/submissions');
  await page.getByRole('link', { name: 'Packet: New client onboarding' }).first().click();
  await expect(page).toHaveURL(sent.packet_url);
  await expect(page.getByRole('link', { name: /^Download signed PDF/ })).toHaveCount(2);
  await expectCleanLayout(page);
  await shot(page, tag, '5-dashboard', true);
  expect(errors).toEqual([]);
});

test('packet: declining continues, and a later signer waits inside the packet', async ({ page }, testInfo) => {
  const tag = testInfo.project.name;
  await loginOrSetup(page);
  const sent = await sendPacket(page, {
    signers: [
      { name: 'Ada Lovelace', email: 'ada@example.com' },
      { name: 'Bob Byron', email: 'bob@example.com' },
    ],
  });
  const [ada, bob] = sent.signers.map((signer) => signer.packet_signing_url);

  await page.goto(bob!);
  await expect(page.getByText('Awaiting completion by the other party')).toBeVisible();
  await expect(page.locator('#packet_position')).toHaveText('Document 1 of 2');
  await expectCleanLayout(page);
  await shot(page, tag, '6-awaiting');

  await page.goto(ada!);
  await page.locator('#decline_button').click();
  await page.locator('#decline_reason_input').fill('Wrong form');
  await page.locator('#decline_modal form[method="post"] button').click();
  await expect(page).toHaveURL(ada!);
  await expect(page.locator('#packet_position')).toHaveText('Document 2 of 2');
  await expect(page.locator('#packet_count')).toHaveText('0 of 2 completed, 1 declined');
  await expect(page.locator('[data-packet-step]').nth(0)).toHaveAttribute('data-packet-step', 'declined');
  await expectCleanLayout(page);

  await signCurrentDocument(page);
  await expect(page.locator('#packet_summary')).toContainText('You have finished this packet', { timeout: 30_000 });
  await expect(page.getByText('Waiting for other signers')).toBeVisible();
  await expectCleanLayout(page);
  await shot(page, tag, '7-declined-summary', true);
});
