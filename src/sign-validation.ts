import type { FieldValues, TemplateField } from '@shared/types';
import { decodePngDataUrl } from './pdf/fill';

export type SubmitValidation = { ok: true; values: FieldValues } | { ok: false; message: string };

const MAX_SIGNATURE_BYTES = 500_000;

export function validateSubmitterValues(fields: TemplateField[], submitted: FieldValues): SubmitValidation {
  const own = new Map(fields.map((field) => [field.id, field]));
  for (const fieldId of Object.keys(submitted)) {
    if (!own.has(fieldId)) {
      return { ok: false, message: 'Submitted a value for a field that does not belong to this signer' };
    }
  }

  const values: FieldValues = {};
  for (const field of fields) {
    const value = submitted[field.id];
    const label = field.name.trim() || field.type;
    if (value === undefined) {
      if (field.required) return { ok: false, message: `${label} is required` };
      continue;
    }

    switch (field.type) {
      case 'signature':
      case 'initials': {
        if (!value.imageDataUrl) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        if (value.imageDataUrl.length > MAX_SIGNATURE_BYTES * 2) {
          return { ok: false, message: `${label} signature image is too large` };
        }
        const png = decodePngDataUrl(value.imageDataUrl);
        if (!png) return { ok: false, message: `${label} must be a PNG signature` };
        if (png.byteLength > MAX_SIGNATURE_BYTES) {
          return { ok: false, message: `${label} signature image is too large` };
        }
        values[field.id] = { imageDataUrl: value.imageDataUrl };
        break;
      }
      case 'text': {
        const text = (value.text ?? '').trim();
        if (!text) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        if (text.length > 500) return { ok: false, message: `${label} must be 500 characters or fewer` };
        values[field.id] = { text };
        break;
      }
      case 'date': {
        const text = (value.text ?? '').trim();
        if (!text) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN;
        if (Number.isNaN(parsed)) return { ok: false, message: `${label} must be a valid date` };
        values[field.id] = { text };
        break;
      }
      case 'checkbox': {
        const checked = value.checked === true;
        if (field.required && !checked) return { ok: false, message: `${label} must be checked` };
        values[field.id] = { checked };
        break;
      }
    }
  }
  return { ok: true, values };
}
