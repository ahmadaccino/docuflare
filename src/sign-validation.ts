import type { FieldValues, TemplateField } from '@shared/types';
import { decodePngDataUrl } from './pdf/fill';

export type SubmitValidation = { ok: true; values: FieldValues } | { ok: false; message: string };

const MAX_SIGNATURE_BYTES = 500_000;
const MAX_ATTACHMENTS = 10;

function optionValues(field: TemplateField): string[] {
  return (field.options ?? []).map((option, index) => option.value || `Option ${index + 1}`);
}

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
      case 'text':
      case 'cells':
      case 'phone': {
        const text = (value.text ?? '').trim();
        if (!text) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        if (text.length > 500) return { ok: false, message: `${label} must be 500 characters or fewer` };
        if (field.type === 'cells' && typeof field.preferences?.mask === 'string' && field.preferences.mask) {
          // Mask preferences affect flattening only; any entered value is accepted here.
        }
        values[field.id] = { text };
        break;
      }
      case 'number': {
        const text = (value.text ?? '').trim();
        if (!text) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        if (text.length > 100) return { ok: false, message: `${label} must be 100 characters or fewer` };
        if (!/^-?\d+(?:[.,]\d+)?$/.test(text)) return { ok: false, message: `${label} must be a number` };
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
      case 'select':
      case 'radio': {
        const text = (value.text ?? '').trim();
        if (!text) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        if (text.length > 500) return { ok: false, message: `${label} must be 500 characters or fewer` };
        const allowed = optionValues(field);
        if (allowed.length > 0 && !allowed.includes(text)) {
          return { ok: false, message: `${label} has an invalid selection` };
        }
        values[field.id] = { text };
        break;
      }
      case 'multiple': {
        const selections = Array.isArray(value.selections)
          ? value.selections.map((item) => String(item).trim()).filter(Boolean)
          : [];
        if (selections.length === 0) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        const allowed = optionValues(field);
        if (allowed.length > 0 && selections.some((item) => !allowed.includes(item))) {
          return { ok: false, message: `${label} has an invalid selection` };
        }
        values[field.id] = { selections: [...new Set(selections)].slice(0, 100) };
        break;
      }
      case 'image':
      case 'stamp':
      case 'file': {
        const attachments = Array.isArray(value.attachments)
          ? value.attachments.filter((item) => item && typeof item.id === 'string' && item.id.length > 0)
          : [];
        if (attachments.length === 0) {
          if (field.required) return { ok: false, message: `${label} is required` };
          break;
        }
        const max = field.type === 'file' ? MAX_ATTACHMENTS : 1;
        if (attachments.length > max) {
          return { ok: false, message: `${label} accepts at most ${max} file${max === 1 ? '' : 's'}` };
        }
        values[field.id] = {
          attachments: attachments.map((item) => ({
            id: item.id,
            filename: item.filename || 'attachment',
            contentType: item.contentType || 'application/octet-stream',
          })),
        };
        break;
      }
    }
  }
  return { ok: true, values };
}
