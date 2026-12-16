import * as z from 'zod';
import {
  FIELD_TYPES,
  OPTION_FIELD_TYPES,
  type FieldArea,
  type FieldOption,
  type TemplateField,
  type TemplateSubmitter,
} from '@shared/types';
import type { DocumentRow, TemplateRow } from './routes/templates';

export interface UpstreamArea {
  attachment_uuid: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  option_uuid?: string;
  cell_w?: number;
}

export interface UpstreamField {
  uuid: string;
  submitter_uuid: string;
  type: string;
  name: string;
  required: boolean;
  areas: UpstreamArea[];
  preferences: Record<string, unknown>;
  /** Only present for select / radio / multiple fields (upstream hides the options editor otherwise). */
  options?: FieldOption[];
  default_value?: unknown;
  description?: string;
  title?: string;
  readonly?: boolean;
  validation?: Record<string, unknown>;
}

export function toUpstreamAreas(areas: FieldArea[]): UpstreamArea[] {
  return areas.map((area) => {
    const out: UpstreamArea = {
      attachment_uuid: area.documentId,
      page: area.page,
      x: area.x,
      y: area.y,
      w: area.w,
      h: area.h,
    };
    if (area.optionUuid) out.option_uuid = area.optionUuid;
    if (typeof area.cellW === 'number' && area.cellW > 0) out.cell_w = area.cellW;
    return out;
  });
}

export function toUpstreamFields(fields: TemplateField[], submitterId?: string): UpstreamField[] {
  return fields
    .filter((field) => !submitterId || field.submitterId === submitterId)
    .map((field) => {
      const out: UpstreamField = {
        uuid: field.id,
        submitter_uuid: field.submitterId,
        type: field.type,
        name: field.name,
        required: field.required,
        areas: toUpstreamAreas(field.areas),
        preferences: field.preferences ? { ...field.preferences } : {},
      };
      if (field.type === 'phone') {
        out.preferences = { ...out.preferences, no_verification: true };
      }
      if (OPTION_FIELD_TYPES.includes(field.type) && field.options) {
        out.options = field.options.map((option) => ({ value: option.value, uuid: option.uuid }));
      }
      if (field.defaultValue !== undefined) out.default_value = field.defaultValue;
      if (field.description) out.description = field.description;
      if (field.title) out.title = field.title;
      if (field.readonly && field.type !== 'stamp') out.readonly = true;
      if (field.validation && Object.keys(field.validation).length > 0) out.validation = { ...field.validation };
      return out;
    });
}

export interface BuilderTemplatePayload {
  id: string;
  name: string;
  slug: string;
  schema: Array<{ attachment_uuid: string; name: string; dynamic: boolean }>;
  fields: UpstreamField[];
  submitters: Array<{ uuid: string; name: string }>;
  variables_schema: null;
  preferences: Record<string, unknown>;
  shared_link: boolean;
  source: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  documents: Array<{
    id: string;
    uuid: string;
    signed_key: string;
    metadata: { pdf: { number_of_pages: number } };
    pdf_url: string;
    preview_images: Array<{
      id: string;
      url: string;
      metadata: { width: number; height: number };
      filename: string;
    }>;
  }>;
}

/** The template JSON shape consumed by upstream's `<template-builder>` Vue app. */
export function builderTemplatePayload(
  template: TemplateRow,
  docs: DocumentRow[],
  submitters: TemplateSubmitter[],
  fields: TemplateField[],
): BuilderTemplatePayload {
  return {
    id: template.id,
    name: template.name,
    slug: template.id,
    schema: docs.map((doc) => ({ attachment_uuid: doc.id, name: doc.name, dynamic: false })),
    fields: toUpstreamFields(fields),
    submitters: submitters.map((submitter) => ({ uuid: submitter.id, name: submitter.role })),
    variables_schema: null,
    preferences: {},
    shared_link: false,
    source: 'native',
    archived_at: template.archived_at ?? null,
    created_at: template.created_at,
    updated_at: template.updated_at,
    documents: docs.map((doc) => ({
      id: doc.id,
      uuid: doc.id,
      signed_key: doc.id,
      metadata: { pdf: { number_of_pages: doc.page_count } },
      pdf_url: `/api/templates/${template.id}/documents/${doc.id}/file`,
      preview_images: Array.from({ length: doc.page_count }, (_, index) => ({
        id: `${doc.id}-${index}`,
        url: '',
        metadata: { width: 1400, height: 1812 },
        filename: String(index),
      })),
    })),
  };
}

const upstreamAreaSchema = z
  .object({
    attachment_uuid: z.string().min(1).max(64),
    page: z.number().int().min(0).max(5000),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    option_uuid: z.string().max(64).optional(),
    cell_w: z.number().optional(),
  })
  .passthrough();

const upstreamOptionSchema = z
  .object({
    value: z.string().max(500).optional().default(''),
    uuid: z.string().max(64).optional(),
  })
  .passthrough();

const upstreamFieldSchema = z
  .object({
    uuid: z.string().min(1).max(64),
    type: z.string().min(1).max(40),
    name: z.string().max(200).optional().default(''),
    required: z.boolean().optional().default(false),
    submitter_uuid: z.string().min(1).max(64),
    areas: z.array(upstreamAreaSchema).optional().default([]),
    options: z.array(upstreamOptionSchema).max(200).optional(),
    preferences: z.record(z.string(), z.unknown()).optional(),
    default_value: z.unknown().optional(),
    description: z.string().max(4000).optional(),
    title: z.string().max(400).optional(),
    readonly: z.boolean().optional(),
    validation: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const upstreamSubmitterSchema = z
  .object({
    uuid: z.string().min(1).max(64),
    name: z.string().max(120).optional().default(''),
  })
  .passthrough();

export const builderSaveSchema = z
  .object({
    template: z
      .object({
        name: z.string().trim().min(1).max(120),
        fields: z.array(upstreamFieldSchema).max(300),
        submitters: z.array(upstreamSubmitterSchema).min(1).max(20),
      })
      .passthrough(),
  })
  .passthrough();

function sanitizePreferences(input: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!input) return undefined;
  const allowedKeys = new Set([
    'format',
    'align',
    'valign',
    'font_size',
    'font',
    'font_type',
    'color',
    'background',
    'mask',
    'with_signature_id',
    'with_logo',
    'method',
    'reason_field_uuid',
    'reasons',
    'formula',
    'conditions',
    'default_value',
  ]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!allowedKeys.has(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      out[key] = typeof value === 'string' ? value.slice(0, 1000) : value;
    } else if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) {
      out[key] = value.slice(0, 50);
    } else if (value && typeof value === 'object' && key === 'conditions') {
      try {
        if (JSON.stringify(value).length <= 4000) out[key] = value;
      } catch {
        // ignore unserializable values
      }
    }
  }
  if (Object.keys(out).length === 0) return undefined;
  try {
    if (JSON.stringify(out).length > 4000) return undefined;
  } catch {
    return undefined;
  }
  return out;
}

function sanitizeDefaultValue(value: unknown): unknown {
  if (typeof value === 'string') return value.slice(0, 500);
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (Array.isArray(value) && value.length <= 50 && value.every((v) => typeof v === 'string')) {
    return value.map((v) => String(v).slice(0, 200));
  }
  return undefined;
}

/** Convert a `/templates/:id` save payload from upstream's builder into this port's stored shapes. */
export function fromBuilderTemplate(input: z.infer<typeof builderSaveSchema>['template']): {
  name: string;
  submitters: TemplateSubmitter[];
  fields: TemplateField[];
} {
  const supported = new Set<string>(FIELD_TYPES);
  const submitters: TemplateSubmitter[] = [];
  const seenSubmitters = new Set<string>();
  for (const submitter of input.submitters) {
    if (seenSubmitters.has(submitter.uuid)) continue;
    seenSubmitters.add(submitter.uuid);
    submitters.push({ id: submitter.uuid, role: submitter.name.trim() || `Signer ${submitters.length + 1}` });
  }

  const fields: TemplateField[] = [];
  const seenFields = new Set<string>();
  for (const field of input.fields) {
    if (!supported.has(field.type) || seenFields.has(field.uuid)) continue;
    if (!seenSubmitters.has(field.submitter_uuid)) continue;
    const areas: FieldArea[] = [];
    for (const area of field.areas) {
      const w = clamp(area.w, 0.005, 1);
      const h = clamp(area.h, 0.005, 1);
      const stored: FieldArea = {
        documentId: area.attachment_uuid,
        page: area.page,
        x: clamp(area.x, 0, 1 - w),
        y: clamp(area.y, 0, 1 - h),
        w,
        h,
      };
      if (area.option_uuid) stored.optionUuid = area.option_uuid.slice(0, 64);
      if (typeof area.cell_w === 'number' && Number.isFinite(area.cell_w) && area.cell_w > 0) {
        stored.cellW = clamp(area.cell_w, 0.001, 1);
      }
      areas.push(stored);
    }
    if (areas.length === 0) continue;
    seenFields.add(field.uuid);

    const storedField: TemplateField = {
      id: field.uuid,
      type: field.type as TemplateField['type'],
      name: field.name.trim().slice(0, 100),
      required: field.required,
      submitterId: field.submitter_uuid,
      areas,
    };

    if (OPTION_FIELD_TYPES.includes(storedField.type) && field.options) {
      storedField.options = field.options.map((option, index) => ({
        value: (option.value ?? '').slice(0, 500),
        uuid: option.uuid?.slice(0, 64) || `${field.uuid}-opt-${index + 1}`,
      }));
    }

    const preferences = sanitizePreferences(field.preferences);
    if (preferences) storedField.preferences = preferences;
    const defaultValue = sanitizeDefaultValue(field.default_value);
    if (defaultValue !== undefined) storedField.defaultValue = defaultValue;
    if (field.description) storedField.description = field.description.slice(0, 4000);
    if (field.title) storedField.title = field.title.slice(0, 400);
    if (field.readonly && storedField.type !== 'stamp') storedField.readonly = true;
    if (field.validation && Object.keys(field.validation).length > 0) {
      try {
        if (JSON.stringify(field.validation).length <= 2000) storedField.validation = field.validation;
      } catch {
        // drop unserializable validation
      }
    }

    fields.push(storedField);
  }

  return { name: input.name.trim(), submitters, fields };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}
