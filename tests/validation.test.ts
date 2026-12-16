import { describe, expect, it } from 'vitest';
import type { FieldValues, TemplateField } from '../shared/types';
import { validateSubmitterValues } from '../src/sign-validation';
import { signSubmitSchema, templateInputSchema } from '../src/schemas';
import { pngDataUrl } from './helpers';

const fields: TemplateField[] = [
  {
    id: 'sig',
    type: 'signature',
    name: 'Signature',
    required: true,
    submitterId: 's1',
    areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }],
  },
  {
    id: 'name',
    type: 'text',
    name: 'Full name',
    required: true,
    submitterId: 's1',
    areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.2, w: 0.2, h: 0.04 }],
  },
  {
    id: 'date',
    type: 'date',
    name: 'Date',
    required: true,
    submitterId: 's1',
    areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.3, w: 0.2, h: 0.04 }],
  },
  {
    id: 'agree',
    type: 'checkbox',
    name: 'Agree',
    required: true,
    submitterId: 's1',
    areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.4, w: 0.03, h: 0.03 }],
  },
  {
    id: 'note',
    type: 'text',
    name: 'Note',
    required: false,
    submitterId: 's1',
    areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.5, w: 0.2, h: 0.04 }],
  },
  {
    id: 'other',
    type: 'text',
    name: 'Other signer field',
    required: false,
    submitterId: 's2',
    areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.6, w: 0.2, h: 0.04 }],
  },
];

function validValues(): FieldValues {
  return {
    sig: { imageDataUrl: pngDataUrl(20, 10) },
    name: { text: '  Ada Lovelace  ' },
    date: { text: '2026-12-16' },
    agree: { checked: true },
  };
}

describe('validateSubmitterValues', () => {
  it('accepts a complete set of values and trims text', () => {
    const result = validateSubmitterValues(fields, validValues());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.values.name).toEqual({ text: 'Ada Lovelace' });
    expect(result.values.note).toBeUndefined();
    expect(result.values.other).toBeUndefined();
  });

  it.each([
    ['signature', { ...validValues(), sig: undefined }, /Signature is required/],
    ['text', { ...validValues(), name: { text: '   ' } }, /Full name is required/],
    ['date missing', { ...validValues(), date: undefined }, /Date is required/],
    ['date invalid', { ...validValues(), date: { text: '16/12/2026' } }, /Date must be a valid date/],
    ['checkbox', { ...validValues(), agree: { checked: false } }, /Agree must be checked/],
  ] as const)('rejects invalid input: %s', (_label, values, message) => {
    const result = validateSubmitterValues(fields, values as FieldValues);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(message);
  });

  it('rejects signature data that is not a PNG', () => {
    const result = validateSubmitterValues(fields, {
      ...validValues(),
      sig: { imageDataUrl: 'data:image/jpeg;base64,aGVsbG8=' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('Signature must be a PNG signature');
  });

  it('rejects values for fields owned by another signer', () => {
    const ownFields = fields.filter((field) => field.submitterId === 's1');
    const result = validateSubmitterValues(ownFields, { ...validValues(), other: { text: 'sneaky' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/does not belong/);
  });

  it('allows omitting optional fields', () => {
    const values = validValues();
    const result = validateSubmitterValues(fields, values);
    expect(result.ok).toBe(true);
  });
});

describe('schemas', () => {
  it('accepts a template whose areas stay within page bounds', () => {
    const parsed = templateInputSchema.safeParse({
      name: 'Template',
      submitters: [{ id: 's1', role: 'Signer 1' }],
      fields: [
        {
          id: 'f1',
          type: 'text',
          name: 'Name',
          required: true,
          submitterId: 's1',
          areas: [{ documentId: 'd1', page: 0, x: 0.1, y: 0.1, w: 0.5, h: 0.2 }],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an area overflowing the page', () => {
    const parsed = templateInputSchema.safeParse({
      name: 'Template',
      submitters: [{ id: 's1', role: 'Signer 1' }],
      fields: [
        {
          id: 'f1',
          type: 'text',
          name: 'Name',
          required: true,
          submitterId: 's1',
          areas: [{ documentId: 'd1', page: 0, x: 0.8, y: 0.1, w: 0.5, h: 0.2 }],
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown field types and extra unknown keys in sign submissions', () => {
    const parsed = signSubmitSchema.safeParse({ values: { f1: { text: 'ok', extra: true } } });
    expect(parsed.success).toBe(false);
  });
});
