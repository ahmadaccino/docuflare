import * as z from 'zod';
import { FIELD_TYPES, type FieldArea, type TemplateField, type TemplateSubmitter } from '@shared/types';
import type { DocumentRow, TemplateRow } from './routes/templates';

export interface UpstreamArea {
  attachment_uuid: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface UpstreamField {
  uuid: string;
  submitter_uuid: string;
  type: string;
  name: string;
  required: boolean;
  areas: UpstreamArea[];
  preferences: Record<string, never>;
  options: never[];
}

export function toUpstreamAreas(areas: FieldArea[]): UpstreamArea[] {
  return areas.map((area) => ({
    attachment_uuid: area.documentId,
    page: area.page,
    x: area.x,
    y: area.y,
    w: area.w,
    h: area.h,
  }));
}

export function toUpstreamFields(fields: TemplateField[], submitterId?: string): UpstreamField[] {
  return fields
    .filter((field) => !submitterId || field.submitterId === submitterId)
    .map((field) => ({
      uuid: field.id,
      submitter_uuid: field.submitterId,
      type: field.type,
      name: field.name,
      required: field.required,
      areas: toUpstreamAreas(field.areas),
      preferences: {},
      options: [],
    }));
}

export interface BuilderTemplatePayload {
  id: string;
  name: string;
  slug: string;
  schema: Array<{ attachment_uuid: string; name: string; dynamic: boolean }>;
  fields: UpstreamField[];
  submitters: Array<{ uuid: string; name: string }>;
  variables_schema: null;
  preferences: Record<string, never>;
  shared_link: boolean;
  source: string;
  archived_at: null;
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
    archived_at: null,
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
      areas.push({
        documentId: area.attachment_uuid,
        page: area.page,
        x: clamp(area.x, 0, 1 - w),
        y: clamp(area.y, 0, 1 - h),
        w,
        h,
      });
    }
    if (areas.length === 0) continue;
    seenFields.add(field.uuid);
    fields.push({
      id: field.uuid,
      type: field.type as TemplateField['type'],
      name: field.name.trim().slice(0, 100),
      required: field.required,
      submitterId: field.submitter_uuid,
      areas,
    });
  }

  return { name: input.name.trim(), submitters, fields };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}
