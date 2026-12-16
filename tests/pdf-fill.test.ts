import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import type { TemplateField } from '../shared/types';
import {
  buildSignedPdf,
  decodePngDataUrl,
  formatDateValue,
  sanitizeForWinAnsi,
  type AuditInfo,
} from '../src/pdf/fill';
import { pngDataUrl, samplePdf } from './helpers';

const standardFontDataUrl = `${fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url))}/`;

async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl,
    useWorkerFetch: false,
    disableFontFace: true,
  }).promise;
  const texts: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    texts.push(
      content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
  }
  await pdf.destroy();
  return texts;
}

function audit(overrides: Partial<AuditInfo> = {}): AuditInfo {
  return {
    submissionId: 'sub-123',
    submissionName: 'Service agreement',
    templateName: 'MSA template',
    createdAt: '2026-12-16T10:00:00.000Z',
    completedAt: '2026-12-16T11:00:00.000Z',
    submitters: [
      {
        roleName: 'Client',
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        status: 'completed',
        openedAt: '2026-12-16T10:05:00.000Z',
        completedAt: '2026-12-16T10:30:00.000Z',
        ip: '203.0.113.5',
      },
      {
        roleName: 'Counsel',
        name: 'Grace Hopper',
        email: null,
        status: 'completed',
        openedAt: '2026-12-16T10:40:00.000Z',
        completedAt: '2026-12-16T11:00:00.000Z',
        ip: '203.0.113.9',
      },
    ],
    events: [
      { type: 'submission.created', detail: 'Created from template', createdAt: '2026-12-16T10:00:00.000Z' },
      { type: 'submitter.completed', detail: 'Client: Ada Lovelace signed', createdAt: '2026-12-16T10:30:00.000Z' },
    ],
    sourceDocumentNames: ['contract.pdf', 'appendix.pdf'],
    ...overrides,
  };
}

function baseFields(): TemplateField[] {
  return [
    {
      id: 'f-text',
      type: 'text',
      name: 'Full name',
      required: true,
      submitterId: 's1',
      areas: [{ documentId: 'docA', page: 0, x: 0.1, y: 0.2, w: 0.35, h: 0.045 }],
    },
    {
      id: 'f-sig',
      type: 'signature',
      name: 'Signature',
      required: true,
      submitterId: 's1',
      areas: [{ documentId: 'docA', page: 1, x: 0.08, y: 0.72, w: 0.25, h: 0.07 }],
    },
    {
      id: 'f-date',
      type: 'date',
      name: 'Date',
      required: true,
      submitterId: 's2',
      areas: [{ documentId: 'docB', page: 0, x: 0.55, y: 0.1, w: 0.2, h: 0.04 }],
    },
    {
      id: 'f-check',
      type: 'checkbox',
      name: 'Agree to terms',
      required: true,
      submitterId: 's2',
      areas: [{ documentId: 'docB', page: 0, x: 0.1, y: 0.45, w: 0.03, h: 0.03 }],
    },
    {
      id: 'f-empty',
      type: 'text',
      name: 'Optional note',
      required: false,
      submitterId: 's1',
      areas: [{ documentId: 'docA', page: 0, x: 0.6, y: 0.6, w: 0.2, h: 0.04 }],
    },
  ];
}

describe('pdf text helpers', () => {
  it('sanitizes characters outside WinAnsi and maps typographic punctuation', () => {
    expect(sanitizeForWinAnsi('“Quote” — dashes… fine')).toBe('"Quote" - dashes... fine');
    expect(sanitizeForWinAnsi('Zoë 日本語')).toBe('Zoë ');
  });

  it('formats ISO dates as MM/DD/YYYY', () => {
    expect(formatDateValue('2026-12-16')).toBe('12/16/2026');
    expect(formatDateValue('not a date')).toBe('not a date');
  });

  it('accepts only valid PNG data URLs', () => {
    expect(decodePngDataUrl(pngDataUrl(4, 4))).not.toBeNull();
    expect(decodePngDataUrl('data:image/png;base64,aGVsbG8=')).toBeNull();
    expect(decodePngDataUrl('data:image/jpeg;base64,aGVsbG8=')).toBeNull();
    expect(decodePngDataUrl('not-a-data-url')).toBeNull();
  });
});

describe('buildSignedPdf', () => {
  it('flattens field values onto the pages and appends an audit trail page', async () => {
    const docA = await samplePdf(2);
    const docB = await samplePdf(1, 3);
    const fields = baseFields();

    const bytes = await buildSignedPdf({
      documents: [
        { id: 'docA', bytes: docA },
        { id: 'docB', bytes: docB },
      ],
      fields,
      values: {
        'f-text': { text: 'Ada Lovelace' },
        'f-sig': { imageDataUrl: pngDataUrl(120, 40) },
        'f-date': { text: '2026-12-16' },
        'f-check': { checked: true },
      },
      audit: audit(),
    });

    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBe(4);
    const texts = await pageTexts(bytes);
    expect(texts[0]).toContain('Source page 1');
    expect(texts[0]).toContain('Ada Lovelace');
    expect(texts[1]).toContain('Source page 2');
    expect(texts[2]).toContain('Source page 3');
    expect(texts[2]).toContain('12/16/2026');
    expect(texts[3]).toContain('AUDIT TRAIL');
    expect(texts[3]).toContain('Service agreement');
    expect(texts[3]).toContain('Ada Lovelace');
    expect(texts[3]).toContain('Grace Hopper');
    expect(texts[3]).toContain('submission.created');
  });

  it('draws a signature image and differs from output without the signature', async () => {
    const doc = await samplePdf(1);
    const fields: TemplateField[] = [
      {
        id: 'f-sig',
        type: 'signature',
        name: 'Signature',
        required: true,
        submitterId: 's1',
        areas: [{ documentId: 'doc', page: 0, x: 0.1, y: 0.5, w: 0.3, h: 0.08 }],
      },
    ];
    const withSignature = await buildSignedPdf({
      documents: [{ id: 'doc', bytes: doc }],
      fields,
      values: { 'f-sig': { imageDataUrl: pngDataUrl(200, 60) } },
      audit: audit(),
    });
    const withoutSignature = await buildSignedPdf({
      documents: [{ id: 'doc', bytes: doc }],
      fields,
      values: {},
      audit: audit(),
    });
    expect(withSignature.byteLength).toBeGreaterThan(withoutSignature.byteLength + 200);
    expect((await PDFDocument.load(withSignature)).getPageCount()).toBe(2);
  });

  it('skips values for areas whose page does not exist and tolerates unsupported characters', async () => {
    const doc = await samplePdf(1);
    const fields: TemplateField[] = [
      {
        id: 'f-text',
        type: 'text',
        name: 'Name',
        required: true,
        submitterId: 's1',
        areas: [
          { documentId: 'doc', page: 0, x: 0.1, y: 0.4, w: 0.4, h: 0.05 },
          { documentId: 'doc', page: 7, x: 0.1, y: 0.4, w: 0.4, h: 0.05 },
        ],
      },
    ];
    const bytes = await buildSignedPdf({
      documents: [{ id: 'doc', bytes: doc }],
      fields,
      values: { 'f-text': { text: 'Zoë 日本語 “quoted”' } },
      audit: audit(),
    });
    const texts = await pageTexts(bytes);
    expect(texts[0]).toContain('Zoë');
    expect(texts[0]).toContain('"quoted"');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it('adds continuation audit pages when the event history is long', async () => {
    const doc = await samplePdf(1);
    const longEvents = Array.from({ length: 70 }, (_, index) => ({
      type: `event.number.${index + 1}`,
      detail: 'A long audit detail line that should wrap across the audit page width without crashing the layout engine.',
      createdAt: '2026-12-16T10:00:00.000Z',
    }));
    const bytes = await buildSignedPdf({
      documents: [{ id: 'doc', bytes: doc }],
      fields: [],
      values: {},
      audit: audit({ events: longEvents }),
    });
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBeGreaterThan(3);
    const texts = await pageTexts(bytes);
    expect(texts.join(' ')).toContain('event.number.70');
  });
});
