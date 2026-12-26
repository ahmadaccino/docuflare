import * as z from 'zod';
import type { TemplateField, TemplateSubmitter } from '@shared/types';
import { MAX_UPLOAD_BYTES, storePdfDocument } from '../documents';
import type { Env } from '../env';
import { base64Decode, newId, nowIso } from '../lib';
import { deleteTemplateCascade } from '../maintenance';
import { validateTemplateInput, type DocumentRow } from '../routes/templates';
import { fetchPublicPdf } from '../safe-url';
import { templateInputSchema } from '../schemas';
import { zodMessage } from '../http';

/** A failure the calling agent can act on; reported as an MCP `isError` result. */
export class ToolError extends Error {}

/** Field types that need nothing beyond a box; radio/multiple/cells need builder-only layout data. */
export const MCP_FIELD_TYPES = [
  'signature',
  'initials',
  'text',
  'date',
  'checkbox',
  'number',
  'select',
  'image',
  'file',
  'stamp',
  'phone',
] as const;

export const fieldInputSchema = z
  .object({
    type: z.enum(MCP_FIELD_TYPES),
    role: z.string().trim().min(1).max(60).optional(),
    page: z.number().int().min(1, 'pages are numbered from 1'),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0.004).max(1),
    h: z.number().min(0.004).max(1),
    required: z.boolean().optional(),
    name: z.string().trim().max(100).optional(),
    options: z.array(z.string().min(1).max(500)).min(1).max(200).optional(),
  })
  .strict()
  .refine((field) => field.type !== 'select' || field.options, { message: 'select fields need options' });

export type FieldInput = z.infer<typeof fieldInputSchema>;

export interface PdfSource {
  pdf_base64?: string;
  pdf_url?: string;
  filename?: string;
  title?: string;
}

const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];

/** Names unnamed roles the way DocuSeal does ("First Party", …) and rejects duplicates. */
export function buildRoles(names: Array<string | undefined>): TemplateSubmitter[] {
  const seen = new Set<string>();
  return names.map((name, index) => {
    const role = name?.trim() || (ORDINALS[index] ? `${ORDINALS[index]} Party` : `Party ${index + 1}`);
    const key = role.toLowerCase();
    if (seen.has(key)) throw new ToolError(`Each signer needs a unique role; "${role}" is used twice`);
    seen.add(key);
    return { id: newId(), role };
  });
}

/** Stacks one signature + date row per signer upwards from the bottom of the last page. */
export function autoPlaceFields(roles: TemplateSubmitter[], document: Pick<DocumentRow, 'id' | 'page_count'>): TemplateField[] {
  const bottomMargin = 0.05;
  const rowHeight = Math.min(0.075, 0.88 / roles.length);
  const h = rowHeight * 0.7;
  const page = document.page_count - 1;
  return roles.flatMap((role, index) => {
    const y = 1 - bottomMargin - rowHeight * (roles.length - index);
    const field = (type: 'signature' | 'date', x: number, w: number): TemplateField => ({
      id: newId(),
      type,
      name: `${role.role} ${type}`,
      required: true,
      submitterId: role.id,
      areas: [{ documentId: document.id, page, x, y, w, h }],
    });
    return [field('signature', 0.08, 0.36), field('date', 0.52, 0.2)];
  });
}

export function placeFields(
  inputs: FieldInput[],
  roles: TemplateSubmitter[],
  document: Pick<DocumentRow, 'id' | 'page_count'>,
): TemplateField[] {
  return inputs.map((input, index) => {
    const role = input.role
      ? roles.find((candidate) => candidate.role.toLowerCase() === input.role!.toLowerCase())
      : roles.length === 1
        ? roles[0]
        : undefined;
    if (!role) {
      const known = roles.map((candidate) => candidate.role).join(', ');
      throw new ToolError(
        input.role
          ? `fields.${index}.role "${input.role}" does not match a signer role (${known})`
          : `fields.${index}.role is required when there are several signers (${known})`,
      );
    }
    if (input.page > document.page_count) {
      throw new ToolError(`fields.${index}.page is ${input.page} but the PDF has ${document.page_count} page(s)`);
    }
    return {
      id: newId(),
      type: input.type,
      name: input.name ?? '',
      required: input.required ?? true,
      submitterId: role.id,
      areas: [{ documentId: document.id, page: input.page - 1, x: input.x, y: input.y, w: input.w, h: input.h }],
      ...(input.type === 'select' && input.options
        ? { options: input.options.map((value) => ({ value, uuid: newId() })) }
        : {}),
    };
  });
}

/** A signer with no fields can never complete, which would leave the submission pending forever. */
export function assertEveryRoleHasField(roles: TemplateSubmitter[], fields: TemplateField[]): void {
  const missing = roles.filter((role) => !fields.some((field) => field.submitterId === role.id));
  if (missing.length > 0) {
    throw new ToolError(`Every signer needs at least one field; none for: ${missing.map((role) => role.role).join(', ')}`);
  }
}

function decodeBase64Pdf(value: string): Uint8Array {
  const compact = value
    .replace(/^data:application\/pdf;base64,/i, '')
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (compact.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4) throw new ToolError('PDF must be 25 MB or smaller');
  try {
    return base64Decode(compact);
  } catch {
    throw new ToolError('pdf_base64 is not valid base64');
  }
}

async function loadPdf(source: PdfSource): Promise<{ bytes: Uint8Array; filename: string }> {
  if (Boolean(source.pdf_base64) === Boolean(source.pdf_url)) {
    throw new ToolError('Provide exactly one of pdf_base64 or pdf_url');
  }
  if (source.pdf_base64) {
    return { bytes: decodeBase64Pdf(source.pdf_base64), filename: source.filename || 'document.pdf' };
  }
  const fetched = await fetchPublicPdf(source.pdf_url!);
  if (!fetched.ok) throw new ToolError(fetched.message);
  let urlName = fetched.finalUrl.pathname.split('/').pop() ?? '';
  try {
    urlName = decodeURIComponent(urlName);
  } catch {
    // Malformed percent-encoding: the raw path segment is still a usable name.
  }
  return { bytes: fetched.bytes, filename: source.filename || urlName || 'document.pdf' };
}

export interface CreatedTemplate {
  id: string;
  name: string;
  document: DocumentRow;
  roles: TemplateSubmitter[];
  fields: TemplateField[];
}

/** Creates a template from one PDF. Nothing is left behind in D1/R2 when any step fails. */
export async function createTemplateFromPdf(
  env: Env,
  source: PdfSource,
  roles: TemplateSubmitter[],
  buildFields: (document: DocumentRow) => TemplateField[],
): Promise<CreatedTemplate> {
  const { bytes, filename } = await loadPdf(source);
  const id = newId();
  const now = nowIso();
  const name = (source.title || filename.replace(/\.[^.]+$/, '')).trim().slice(0, 120) || 'Document';
  await env.DB.prepare(
    "INSERT INTO templates (id, name, submitters_json, fields_json, preferences_json, created_at, updated_at) VALUES (?, ?, ?, '[]', '{}', ?, ?)",
  )
    .bind(id, name, JSON.stringify(roles), now, now)
    .run();
  try {
    const file = new File([bytes as Uint8Array<ArrayBuffer>], filename, { type: 'application/pdf' });
    const stored = await storePdfDocument(env, { templateId: id, file });
    if (!stored.ok) throw new ToolError(stored.message);
    const parsed = templateInputSchema.safeParse({ name, submitters: roles, fields: buildFields(stored.document) });
    if (!parsed.success) throw new ToolError(zodMessage(parsed.error));
    const problem = validateTemplateInput(parsed.data, [stored.document]);
    if (problem) throw new ToolError(problem);
    await env.DB.prepare('UPDATE templates SET fields_json = ? WHERE id = ?')
      .bind(JSON.stringify(parsed.data.fields), id)
      .run();
    return { id, name, document: stored.document, roles, fields: parsed.data.fields };
  } catch (error) {
    await deleteTemplateCascade(env, id);
    throw error;
  }
}
