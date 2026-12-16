import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const outPath = fileURLToPath(new URL('../e2e/fixtures/sample.pdf', import.meta.url));
mkdirSync(fileURLToPath(new URL('../e2e/fixtures/', import.meta.url)), { recursive: true });

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
const ink = rgb(0.07, 0.09, 0.15);
const muted = rgb(0.4, 0.44, 0.52);

const page = doc.addPage([612, 792]);
page.drawText('INDEPENDENT CONTRACTOR AGREEMENT', { x: 60, y: 720, size: 18, font: bold, color: ink });
page.drawText('DocuSeal Cloud sample document — for signing flow testing', { x: 60, y: 694, size: 10, font, color: muted });

const paragraphs = [
  'This Independent Contractor Agreement (the "Agreement") is entered into between the',
  'Company and the Contractor. The Contractor agrees to provide the services described',
  'in the accompanying statement of work with reasonable care and skill.',
  '',
  '1. Term. This Agreement begins on the Effective Date and continues until the services',
  'are completed, unless terminated earlier in writing by either party.',
  '',
  '2. Compensation. The Company will pay the Contractor the fees agreed in writing for',
  'services performed and approved. Invoices are payable within thirty (30) days.',
  '',
  '3. Confidentiality. The Contractor will keep all non-public information confidential',
  'and will use it only as needed to perform the services.',
  '',
  '4. Independent Status. The Contractor is an independent contractor and not an',
  'employee, partner, or agent of the Company.',
  '',
  '5. Governing Law. This Agreement is governed by the laws of the jurisdiction stated',
  'in the signature block below.',
];
let y = 650;
for (const line of paragraphs) {
  page.drawText(line, { x: 60, y, size: 11, font, color: rgb(0.15, 0.18, 0.25) });
  y -= 19;
}

page.drawLine({ start: { x: 60, y: 262 }, end: { x: 552, y: 262 }, thickness: 0.7, color: rgb(0.82, 0.85, 0.89) });
page.drawText('SIGNATURES', { x: 60, y: 240, size: 9, font: bold, color: muted });

// Field drop zones left intentionally empty: the builder places fields over them.
page.drawText('Contractor name', { x: 60, y: 196, size: 9, font, color: muted });
page.drawLine({ start: { x: 60, y: 160 }, end: { x: 280, y: 160 }, thickness: 0.8, color: rgb(0.78, 0.81, 0.86) });

page.drawText('Date', { x: 360, y: 196, size: 9, font, color: muted });
page.drawLine({ start: { x: 360, y: 160 }, end: { x: 520, y: 160 }, thickness: 0.8, color: rgb(0.78, 0.81, 0.86) });

page.drawText('Contractor signature', { x: 60, y: 112, size: 9, font, color: muted });
page.drawLine({ start: { x: 60, y: 72 }, end: { x: 280, y: 72 }, thickness: 0.8, color: rgb(0.78, 0.81, 0.86) });

page.drawText('Company approval', { x: 360, y: 112, size: 9, font, color: muted });
page.drawLine({ start: { x: 360, y: 72 }, end: { x: 520, y: 72 }, thickness: 0.8, color: rgb(0.78, 0.81, 0.86) });

doc.setTitle('Independent Contractor Agreement');
doc.setAuthor('DocuSeal Cloud sample');
writeFileSync(outPath, await doc.save());
console.log(`wrote ${outPath}`);
