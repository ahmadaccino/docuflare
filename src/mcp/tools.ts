import * as z from 'zod';
import type { SignerLink, TemplateField, TemplateSubmitter } from '@shared/types';
import type { Env } from '../env';
import { zodMessage } from '../http';
import { base64Encode, bytesToHex, newId, nowIso, safeJsonParse } from '../lib';
import { deleteTemplateCascade } from '../maintenance';
import {
  countCompleted,
  createPacket,
  listPackets,
  loadPacket,
  packetDocumentUrl,
} from '../packets';
import type { TemplateRow } from '../routes/templates';
import { parsePublicHttpsUrl } from '../safe-url';
import { loadSubmissionBundle, type SubmissionRow, type SubmitterRow } from '../store';
import { createSubmission } from '../submission-create';
import { packetSigningUrl, packetUrl, signedDocumentUrl, signingUrl, submissionUrl, templateEditUrl } from '../urls';
import {
  DEFAULT_WEBHOOK_EVENTS,
  WEBHOOK_EVENTS,
  webhookEvents,
  type WaitUntil,
  type WebhookUrlRow,
} from '../webhooks';
import {
  MCP_FIELD_TYPES,
  ToolError,
  assertEveryRoleHasField,
  autoPlaceFields,
  buildRoles,
  createTemplateFromPdf,
  fieldInputSchema,
  placeFields,
} from './pdf-template';

export interface ToolContext {
  env: Env;
  /** Owner of the API token; packets are only visible to the user who created them. */
  userId: string;
  origin: string;
  ip: string | null;
  userAgent: string | null;
  waitUntil?: WaitUntil;
}

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

interface Tool {
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
  run: (context: ToolContext, args: unknown) => Promise<Record<string, unknown>>;
}

/** Largest signed PDF returned inline; bigger files are available through signed_document_url. */
const MAX_INLINE_PDF_BYTES = 5 * 1024 * 1024;
/** The MCP default adds the completion events: they carry the signed document links. */
const MCP_DEFAULT_EVENTS = [...DEFAULT_WEBHOOK_EVENTS, 'submission.completed', 'packet.completed'];

/* ------------------------------------------------------------------ */
/* Input validation (zod) and the matching advertised JSON Schemas      */
/* ------------------------------------------------------------------ */

const id = z.string().min(1).max(64);
const roleName = z.string().trim().min(1).max(60);
const signer = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(200),
    role: roleName.optional(),
  })
  .strict();
const signers = z.array(signer).min(1).max(20);
const order = z.enum(['preserved', 'random']);
const limit = z.number().int().min(1).max(100).default(50);
const pdfSource = {
  pdf_base64: z.string().min(1).optional(),
  pdf_url: z.string().min(1).max(4000).optional(),
  filename: z.string().trim().max(120).optional(),
  title: z.string().trim().max(120).optional(),
};
const fields = z.array(fieldInputSchema).min(1).max(300).optional();

type SignerInput = z.infer<typeof signer>;

const signersJson = {
  type: 'array',
  minItems: 1,
  maxItems: 20,
  description: 'People who must sign, in signing order.',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      email: { type: 'string', format: 'email' },
      role: { type: 'string', description: 'Unique role label, e.g. "Client". Defaults to "First Party", "Second Party", …' },
    },
    required: ['name', 'email'],
    additionalProperties: false,
  },
};
const fraction = (description: string) => ({ type: 'number', minimum: 0, maximum: 1, description });
const fieldsJson = (description: string) => ({
  type: 'array',
  minItems: 1,
  maxItems: 300,
  description,
  items: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: MCP_FIELD_TYPES },
      role: { type: 'string', description: 'Role of the signer who fills this field. Optional with a single signer.' },
      page: { type: 'integer', minimum: 1, description: 'Page number, starting at 1.' },
      x: fraction('Left edge as a fraction of page width.'),
      y: fraction('Top edge as a fraction of page height, measured from the top.'),
      w: fraction('Width as a fraction of page width.'),
      h: fraction('Height as a fraction of page height.'),
      required: { type: 'boolean', default: true },
      name: { type: 'string', description: 'Label shown to the signer.' },
      options: { type: 'array', items: { type: 'string' }, description: 'Choices; required for select fields.' },
    },
    required: ['type', 'page', 'x', 'y', 'w', 'h'],
    additionalProperties: false,
  },
});
const pdfJson = {
  pdf_base64: { type: 'string', description: 'PDF bytes as base64. Provide this or pdf_url, not both. Max 25 MB decoded.' },
  pdf_url: { type: 'string', format: 'uri', description: 'Public https URL to download the PDF from. Max 25 MB.' },
  filename: { type: 'string' },
  title: { type: 'string', description: 'Document name shown to signers. Defaults to the file name.' },
};
const sendEmailJson = {
  type: 'boolean',
  default: true,
  description:
    'Email each signer their signing link. When false, share the returned signing_url yourself. Completion and decline notices are still emailed when email is configured.',
};
const orderJson = (description: string) => ({ type: 'string', enum: ['preserved', 'random'], description });
const limitJson = { type: 'integer', minimum: 1, maximum: 100, default: 50 };
const objectSchema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
const SENDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

function defineTool<Schema extends z.ZodTypeAny>(definition: {
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
  schema: Schema;
  run: (context: ToolContext, args: z.output<Schema>) => Promise<Record<string, unknown>>;
}): Tool {
  const { schema, run, ...rest } = definition;
  return {
    ...rest,
    run: (context, args) => {
      const parsed = schema.safeParse(args);
      if (!parsed.success) throw new ToolError(`Invalid arguments: ${zodMessage(parsed.error)}`);
      return run(context, parsed.data);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                       */
/* ------------------------------------------------------------------ */

function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

async function sendSubmission(
  context: ToolContext,
  input: {
    templateId: string;
    name?: string;
    submitters: Array<{ submitterId: string; name: string; email: string }>;
    sendEmail: boolean;
    order?: z.infer<typeof order>;
  },
): Promise<Record<string, unknown>> {
  const created = await createSubmission(context.env, {
    templateId: input.templateId,
    name: input.name,
    submitters: input.submitters,
    origin: context.origin,
    ip: context.ip,
    userAgent: context.userAgent,
    waitUntil: context.waitUntil,
    sendEmail: input.sendEmail,
    preferences: input.order ? { signingOrder: input.order === 'preserved' ? 'preserved' : 'any' } : undefined,
  });
  if (!created.ok) throw new ToolError(created.message);
  return {
    submission_id: created.submissionId,
    submission_url: submissionUrl(context.origin, created.submissionId),
    status: 'pending',
    submitters: created.links.map((link: SignerLink) => ({
      id: link.submitterId,
      name: link.name,
      email: link.email,
      role: link.roleName,
      signing_url: link.url,
      // "deferred" promises a later email, which never comes when emailing is off.
      email_status: input.sendEmail ? link.emailStatus : 'skipped',
      message_id: link.messageId ?? null,
    })),
  };
}

/** Matches signers to template roles by role name, then fills the remaining roles in order. */
function assignSigners(roles: TemplateSubmitter[], inputs: SignerInput[]) {
  const expected = roles.map((role) => role.role).join(', ');
  if (inputs.length !== roles.length) {
    throw new ToolError(`This template needs ${roles.length} signer(s) (${expected}); got ${inputs.length}`);
  }
  const byRole = new Map<string, SignerInput>();
  for (const input of inputs) {
    if (!input.role) continue;
    const role = roles.find((candidate) => candidate.role.toLowerCase() === input.role!.toLowerCase());
    if (!role) throw new ToolError(`Unknown role "${input.role}"; this template has: ${expected}`);
    if (byRole.has(role.id)) throw new ToolError(`Role "${role.role}" is assigned to more than one signer`);
    byRole.set(role.id, input);
  }
  const unassigned = inputs.filter((input) => !input.role);
  return roles.map((role) => {
    const { name, email } = byRole.get(role.id) ?? unassigned.shift()!;
    return { submitterId: role.id, name, email };
  });
}

async function requireBundle(env: Env, submissionId: string) {
  const bundle = await loadSubmissionBundle(env, submissionId);
  if (!bundle) throw new ToolError('Submission not found');
  return bundle;
}

function signedUrlFor(origin: string, submission: SubmissionRow, submitters: SubmitterRow[]): string | null {
  const token = submitters[0]?.token;
  return submission.status === 'completed' && submission.signed_pdf_key && token ? signedDocumentUrl(origin, token) : null;
}

/* ------------------------------------------------------------------ */
/* Tools                                                                */
/* ------------------------------------------------------------------ */

const TOOLS: Record<string, Tool> = {
  send_pdf_for_signature: defineTool({
    title: 'Send PDF for signature',
    description:
      'Send a PDF to one or more people to sign, in one step. Emails signing links by default and returns a signing_url per signer. Without fields, a signature and date are placed for each signer at the bottom of the last page.',
    inputSchema: objectSchema(
      {
        ...pdfJson,
        signers: signersJson,
        fields: fieldsJson('Where signers fill in the document. Omit to place a signature and date per signer automatically.'),
        send_email: sendEmailJson,
        order: {
          ...orderJson('"preserved": signers sign one after another in the given order. "random": anyone can sign at any time.'),
          default: 'preserved',
        },
      },
      ['signers'],
    ),
    annotations: SENDS,
    schema: z
      .object({ ...pdfSource, signers, fields, send_email: z.boolean().default(true), order: order.default('preserved') })
      .strict(),
    run: async (context, args) => {
      const roles = buildRoles(args.signers.map((item) => item.role));
      const template = await createTemplateFromPdf(context.env, args, roles, (document) => {
        const placed = args.fields ? placeFields(args.fields, roles, document) : autoPlaceFields(roles, document);
        assertEveryRoleHasField(roles, placed);
        return placed;
      });
      try {
        const submission = await sendSubmission(context, {
          templateId: template.id,
          submitters: args.signers.map((item, index) => ({ submitterId: roles[index]!.id, name: item.name, email: item.email })),
          sendEmail: args.send_email,
          order: args.order,
        });
        return { template_id: template.id, template_edit_url: templateEditUrl(context.origin, template.id), ...submission };
      } catch (error) {
        // createSubmission rejects before writing anything, so only the new template needs undoing.
        if (error instanceof ToolError) await deleteTemplateCascade(context.env, template.id);
        throw error;
      }
    },
  }),

  list_templates: defineTool({
    title: 'List templates',
    description: 'List reusable document templates with their signer roles, newest first.',
    inputSchema: objectSchema({
      q: { type: 'string', description: 'Filter by template name.' },
      archived: { type: 'boolean', default: false, description: 'List archived templates instead of active ones.' },
      limit: limitJson,
    }),
    annotations: READ_ONLY,
    schema: z.object({ q: z.string().trim().max(200).default(''), archived: z.boolean().default(false), limit }).strict(),
    run: async ({ env, origin }, args) => {
      const where = `t.archived_at IS ${args.archived ? 'NOT NULL' : 'NULL'} AND t.name LIKE ? ESCAPE '\\'`;
      const pattern = likePattern(args.q);
      const [rows, total] = await Promise.all([
        env.DB.prepare(
          `SELECT t.*,
                  (SELECT COUNT(*) FROM documents d WHERE d.template_id = t.id) AS document_count,
                  (SELECT COUNT(*) FROM submissions s WHERE s.template_id = t.id) AS submission_count
             FROM templates t WHERE ${where} ORDER BY t.created_at DESC LIMIT ?`,
        )
          .bind(pattern, args.limit)
          .all<TemplateRow & { document_count: number; submission_count: number }>(),
        env.DB.prepare(`SELECT COUNT(*) AS count FROM templates t WHERE ${where}`).bind(pattern).first<{ count: number }>(),
      ]);
      return {
        total: total?.count ?? 0,
        templates: (rows.results ?? []).map((row) => ({
          template_id: row.id,
          name: row.name,
          roles: safeJsonParse<TemplateSubmitter[]>(row.submitters_json, []).map((role) => role.role),
          field_count: safeJsonParse<TemplateField[]>(row.fields_json, []).length,
          document_count: row.document_count,
          submission_count: row.submission_count,
          builder_url: templateEditUrl(origin, row.id),
          created_at: row.created_at,
          updated_at: row.updated_at,
          archived_at: row.archived_at ?? null,
        })),
      };
    },
  }),

  create_template_from_pdf: defineTool({
    title: 'Create template from PDF',
    description:
      'Create a reusable template from a PDF without sending it. Without fields, open builder_url to place them before calling create_submission.',
    inputSchema: objectSchema({
      ...pdfJson,
      roles: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        items: { type: 'string' },
        default: ['First Party'],
        description: 'Signer roles in signing order, e.g. ["Client", "Contractor"].',
      },
      fields: fieldsJson('Where signers fill in the document.'),
    }),
    annotations: { ...SENDS, openWorldHint: false },
    schema: z
      .object({ ...pdfSource, roles: z.array(roleName).min(1).max(20).default(['First Party']), fields })
      .strict(),
    run: async ({ env, origin }, args) => {
      const roles = buildRoles(args.roles);
      const template = await createTemplateFromPdf(env, args, roles, (document) =>
        placeFields(args.fields ?? [], roles, document),
      );
      return {
        template_id: template.id,
        name: template.name,
        page_count: template.document.page_count,
        builder_url: templateEditUrl(origin, template.id),
        roles: roles.map((role) => role.role),
        field_count: template.fields.length,
      };
    },
  }),

  create_submission: defineTool({
    title: 'Send template for signature',
    description:
      'Send an existing template to signers. Provide one signer per template role; signers without a role fill the remaining roles in order.',
    inputSchema: objectSchema(
      {
        template_id: { type: 'string' },
        signers: signersJson,
        name: { type: 'string', description: 'Name for this submission. Defaults to the template name.' },
        send_email: sendEmailJson,
        order: orderJson('"preserved": one after another. "random": any time. Defaults to the template setting.'),
      },
      ['template_id', 'signers'],
    ),
    annotations: SENDS,
    schema: z
      .object({
        template_id: id,
        signers,
        name: z.string().trim().max(160).optional(),
        send_email: z.boolean().default(true),
        order: order.optional(),
      })
      .strict(),
    run: async (context, args) => {
      const template = await context.env.DB.prepare('SELECT * FROM templates WHERE id = ?')
        .bind(args.template_id)
        .first<TemplateRow>();
      if (!template) throw new ToolError('Template not found');
      const roles = safeJsonParse<TemplateSubmitter[]>(template.submitters_json, []);
      const submitters = assignSigners(roles, args.signers);
      const templateFields = safeJsonParse<TemplateField[]>(template.fields_json, []);
      if (templateFields.length > 0) assertEveryRoleHasField(roles, templateFields);
      return sendSubmission(context, {
        templateId: template.id,
        name: args.name,
        submitters,
        sendEmail: args.send_email,
        order: args.order,
      });
    },
  }),

  list_submissions: defineTool({
    title: 'List submissions',
    description: 'List documents sent for signature and who has signed, newest first.',
    inputSchema: objectSchema({
      status: { type: 'string', enum: ['pending', 'completed', 'declined'] },
      q: { type: 'string', description: 'Filter by submission or template name, or signer name or email.' },
      template_id: { type: 'string' },
      limit: limitJson,
    }),
    annotations: READ_ONLY,
    schema: z
      .object({
        status: z.enum(['pending', 'completed', 'declined']).optional(),
        q: z.string().trim().max(200).optional(),
        template_id: id.optional(),
        limit,
      })
      .strict(),
    run: async ({ env, origin }, args) => {
      const conditions = ['1 = 1'];
      const bindings: string[] = [];
      if (args.status) {
        conditions.push('s.status = ?');
        bindings.push(args.status);
      }
      if (args.template_id) {
        conditions.push('s.template_id = ?');
        bindings.push(args.template_id);
      }
      if (args.q) {
        conditions.push(
          `(s.name LIKE ? ESCAPE '\\' OR s.template_name LIKE ? ESCAPE '\\' OR EXISTS (
             SELECT 1 FROM submitters p WHERE p.submission_id = s.id
                AND (p.name LIKE ? ESCAPE '\\' OR p.email LIKE ? ESCAPE '\\')))`,
        );
        bindings.push(...Array<string>(4).fill(likePattern(args.q)));
      }
      const where = conditions.join(' AND ');
      const [rows, total] = await Promise.all([
        env.DB.prepare(`SELECT s.* FROM submissions s WHERE ${where} ORDER BY s.created_at DESC LIMIT ?`)
          .bind(...bindings, args.limit)
          .all<SubmissionRow>(),
        env.DB.prepare(`SELECT COUNT(*) AS count FROM submissions s WHERE ${where}`)
          .bind(...bindings)
          .first<{ count: number }>(),
      ]);
      const submissions = rows.results ?? [];
      const people = await env.DB.prepare(
        'SELECT * FROM submitters WHERE submission_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, rowid ASC',
      )
        .bind(JSON.stringify(submissions.map((row) => row.id)))
        .all<SubmitterRow>();
      return {
        total: total?.count ?? 0,
        submissions: submissions.map((row) => ({
          submission_id: row.id,
          name: row.name,
          status: row.status,
          template_id: row.template_id,
          submission_url: submissionUrl(origin, row.id),
          created_at: row.created_at,
          completed_at: row.completed_at,
          declined_at: row.declined_at ?? null,
          archived_at: row.archived_at ?? null,
          signers: (people.results ?? [])
            .filter((person) => person.submission_id === row.id)
            .map((person) => ({ name: person.name, email: person.email, role: person.role_name, status: person.status })),
        })),
      };
    },
  }),

  get_submission: defineTool({
    title: 'Get submission',
    description:
      'Get one submission: status, each signer with their signing link, the audit trail, and signed_document_url once everyone has signed.',
    inputSchema: objectSchema({ submission_id: { type: 'string' } }, ['submission_id']),
    annotations: READ_ONLY,
    schema: z.object({ submission_id: id }).strict(),
    run: async ({ env, origin }, args) => {
      const { submission, submitters, events } = await requireBundle(env, args.submission_id);
      return {
        submission_id: submission.id,
        name: submission.name,
        status: submission.status,
        template_id: submission.template_id,
        template_name: submission.template_name,
        submission_url: submissionUrl(origin, submission.id),
        created_at: submission.created_at,
        completed_at: submission.completed_at,
        declined_at: submission.declined_at ?? null,
        decline_reason: submission.decline_reason ?? null,
        archived_at: submission.archived_at ?? null,
        signed_document_url: signedUrlFor(origin, submission, submitters),
        signers: submitters.map((row) => ({
          id: row.id,
          name: row.name,
          email: row.email,
          role: row.role_name,
          status: row.status,
          signing_url: signingUrl(origin, row.token),
          opened_at: row.opened_at,
          signed_at: row.completed_at,
          declined_at: row.declined_at ?? null,
          decline_reason: row.decline_reason ?? null,
        })),
        events: events.map((event) => ({ type: event.type, detail: event.detail, created_at: event.created_at })),
      };
    },
  }),

  get_signed_document: defineTool({
    title: 'Get signed document',
    description:
      'Get the final signed PDF of a completed submission as a download link that works without signing in. Set include_base64 to also get the bytes (up to 5 MB).',
    inputSchema: objectSchema(
      { submission_id: { type: 'string' }, include_base64: { type: 'boolean', default: false } },
      ['submission_id'],
    ),
    annotations: READ_ONLY,
    schema: z.object({ submission_id: id, include_base64: z.boolean().default(false) }).strict(),
    run: async ({ env, origin }, args) => {
      const { submission, submitters } = await requireBundle(env, args.submission_id);
      const url = signedUrlFor(origin, submission, submitters);
      if (!url) throw new ToolError(`No signed document yet: the submission is ${submission.status}`);
      const object = args.include_base64
        ? await env.DOCS.get(submission.signed_pdf_key!)
        : await env.DOCS.head(submission.signed_pdf_key!);
      if (!object) throw new ToolError('The signed PDF is missing from storage');
      const result: Record<string, unknown> = {
        submission_id: submission.id,
        signed_document_url: url,
        filename: `${submission.name.replace(/[^A-Za-z0-9._ -]+/g, '_').slice(0, 80) || 'signed-document'}.pdf`,
        size_bytes: object.size,
      };
      if (args.include_base64) {
        if (object.size > MAX_INLINE_PDF_BYTES) {
          throw new ToolError(`The signed PDF is ${object.size} bytes, over the 5 MB inline limit. Download it from ${url}`);
        }
        result.pdf_base64 = base64Encode(new Uint8Array(await (object as R2ObjectBody).arrayBuffer()));
      }
      return result;
    },
  }),

  list_webhooks: defineTool({
    title: 'List webhooks',
    description: 'List webhook URLs, their events and the last delivery result. Secrets are never returned.',
    inputSchema: objectSchema({}),
    annotations: READ_ONLY,
    schema: z.object({}).strict(),
    run: async ({ env }) => {
      const rows = await env.DB.prepare(
        `SELECT w.*, e.status AS last_status, e.response_status AS last_response_status, e.created_at AS last_at
           FROM webhook_urls w
           LEFT JOIN webhook_events e ON e.rowid = (
             SELECT rowid FROM webhook_events WHERE webhook_id = w.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
          ORDER BY w.created_at DESC`,
      ).all<WebhookUrlRow & { last_status: string | null; last_response_status: number | null; last_at: string | null }>();
      return {
        webhooks: (rows.results ?? []).map((row) => ({
          webhook_id: row.id,
          url: row.url,
          events: webhookEvents(row),
          created_at: row.created_at,
          last_delivery: row.last_at
            ? { status: row.last_status, response_status: row.last_response_status, created_at: row.last_at }
            : null,
        })),
      };
    },
  }),

  create_webhook: defineTool({
    title: 'Create webhook',
    description:
      'Register an https URL to be called when signing events happen. Returns the signing secret once; store it to verify X-Hub-Signature-256 or Webhook-Signature.',
    inputSchema: objectSchema(
      {
        url: { type: 'string', format: 'uri', description: 'Public https URL.' },
        events: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', enum: WEBHOOK_EVENTS },
          default: MCP_DEFAULT_EVENTS,
          description: 'submission.completed fires when everyone has signed a document and includes signed_document_url. packet.completed fires once every document in a packet is signed.',
        },
        secret: { type: 'string', minLength: 16, maxLength: 256, description: 'Signing secret. Generated when omitted.' },
      },
      ['url'],
    ),
    annotations: { ...SENDS, openWorldHint: false },
    schema: z
      .object({
        url: z.string().max(2000),
        events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
        secret: z.string().min(16).max(256).optional(),
      })
      .strict(),
    run: async ({ env }, args) => {
      const checked = parsePublicHttpsUrl(args.url);
      if (!checked.ok) throw new ToolError(`url ${checked.message}`);
      const webhookId = newId();
      const events = [...new Set<string>(args.events ?? MCP_DEFAULT_EVENTS)];
      const secret = args.secret ?? bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      const now = nowIso();
      await env.DB.prepare(
        'INSERT INTO webhook_urls (id, url, events_json, secret, hmac_secret, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
        .bind(webhookId, checked.url.toString(), JSON.stringify(events), '{}', secret, now, now)
        .run();
      return { webhook_id: webhookId, url: checked.url.toString(), events, secret, created_at: now };
    },
  }),

  delete_webhook: defineTool({
    title: 'Delete webhook',
    description: 'Permanently remove a webhook and its delivery log.',
    inputSchema: objectSchema({ webhook_id: { type: 'string' } }, ['webhook_id']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    schema: z.object({ webhook_id: id }).strict(),
    run: async ({ env }, args) => {
      const row = await env.DB.prepare('SELECT id FROM webhook_urls WHERE id = ?').bind(args.webhook_id).first();
      if (!row) throw new ToolError('Webhook not found');
      await env.DB.prepare('DELETE FROM webhook_events WHERE webhook_id = ?').bind(args.webhook_id).run();
      await env.DB.prepare('DELETE FROM webhook_urls WHERE id = ?').bind(args.webhook_id).run();
      return { webhook_id: args.webhook_id, deleted: true };
    },
  }),

  send_packet_for_signature: defineTool({
    title: 'Send packet for signature',
    description:
      'Send 1 to 20 PDFs to the same people as one packet. Each signer gets one email and one link, and signs the documents one after another on the same page. Every document keeps its own signed PDF. Without fields, a signature and date are placed for each signer at the bottom of the last page of that document.',
    inputSchema: objectSchema(
      {
        title: { type: 'string', maxLength: 120, description: 'Packet name shown to signers, e.g. "Onboarding documents".' },
        documents: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          description: 'Documents in the order they should be signed. The whole request must stay under about 34 MB; use pdf_url for large files.',
          items: objectSchema({
            ...pdfJson,
            fields: fieldsJson('Where signers fill in this document. Omit to place a signature and date per signer automatically.'),
          }),
        },
        signers: signersJson,
        send_email: {
          type: 'boolean',
          default: true,
          description:
            'Email each signer one packet link. When false, share the returned packet_signing_url yourself. Completion and decline notices are still emailed per document when email is configured.',
        },
        order: {
          ...orderJson('"preserved": on each document, signers sign one after another in the given order. "random": anyone can sign at any time.'),
          default: 'preserved',
        },
      },
      ['title', 'documents', 'signers'],
    ),
    annotations: SENDS,
    schema: z
      .object({
        title: z.string().trim().min(1).max(120),
        documents: z.array(z.object({ ...pdfSource, fields }).strict()).min(1).max(20),
        signers,
        send_email: z.boolean().default(true),
        order: order.default('preserved'),
      })
      .strict(),
    run: async (context, args) => {
      const { env, origin } = context;
      const roleNames = args.signers.map((item) => item.role);
      const labels = buildRoles(roleNames).map((role) => role.role);
      const templates: Array<{ templateId: string; title: string; roleIds: string[] }> = [];
      try {
        // Every PDF is checked before the first submission exists, so a bad one announces nothing.
        for (const [index, document] of args.documents.entries()) {
          const roles = buildRoles(roleNames);
          const template = await createTemplateFromPdf(env, document, roles, (stored) => {
            const placed = document.fields ? placeFields(document.fields, roles, stored) : autoPlaceFields(roles, stored);
            assertEveryRoleHasField(roles, placed);
            return placed;
          }).catch((error: unknown) => {
            throw error instanceof ToolError ? new ToolError(`documents.${index}: ${error.message}`) : error;
          });
          templates.push({ templateId: template.id, title: template.name, roleIds: roles.map((role) => role.id) });
        }
        const { packet, emails } = await createPacket(env, {
          name: args.title,
          createdBy: context.userId,
          documents: templates,
          signers: args.signers.map((item, index) => ({ name: item.name, email: item.email, role: labels[index]! })),
          signingOrder: args.order === 'preserved' ? 'preserved' : 'any',
          sendEmail: args.send_email,
          origin,
          ip: context.ip,
          userAgent: context.userAgent,
          waitUntil: context.waitUntil,
        });
        return {
          packet_id: packet.id,
          title: packet.name,
          packet_url: packetUrl(origin, packet.id),
          status: packet.status,
          documents: packet.documents.map((document, index) => ({
            position: document.position,
            title: document.title,
            template_id: templates[index]!.templateId,
            submission_id: document.submissionId,
            submission_url: submissionUrl(origin, document.submissionId),
          })),
          signers: packet.signers.map((item) => ({
            name: item.name,
            email: item.email,
            role: item.role,
            packet_signing_url: packetSigningUrl(origin, item.token),
            email_status: emails.get(item.id)?.status ?? 'skipped',
            message_id: emails.get(item.id)?.messageId ?? null,
          })),
        };
      } catch (error) {
        // Deleting a template also deletes the submissions made from it.
        for (const template of templates) await deleteTemplateCascade(env, template.templateId);
        throw error;
      }
    },
  }),

  get_packet: defineTool({
    title: 'Get packet',
    description:
      'Get one packet: status, progress, each signer with their packet link, and each document with signed_document_url once everyone has signed it. A packet is "declined" as soon as any of its documents is declined.',
    inputSchema: objectSchema({ packet_id: { type: 'string' } }, ['packet_id']),
    annotations: READ_ONLY,
    schema: z.object({ packet_id: id }).strict(),
    run: async ({ env, origin, userId }, args) => {
      const packet = await loadPacket(env, args.packet_id);
      if (!packet || packet.createdBy !== userId) throw new ToolError('Packet not found');
      return {
        packet_id: packet.id,
        title: packet.name,
        packet_url: packetUrl(origin, packet.id),
        status: packet.status,
        completed_documents: countCompleted(packet.documents),
        total_documents: packet.documents.length,
        created_at: packet.createdAt,
        completed_at: packet.completedAt,
        signers: packet.signers.map((item) => ({
          name: item.name,
          email: item.email,
          role: item.role,
          status: item.status,
          packet_signing_url: packetSigningUrl(origin, item.token),
          completed_documents: item.items.filter((entry) => entry.state === 'completed').length,
          total_documents: item.items.length,
        })),
        documents: packet.documents.map((document) => ({
          position: document.position,
          title: document.title,
          submission_id: document.submissionId,
          submission_url: submissionUrl(origin, document.submissionId),
          status: document.status,
          signed_document_url: packetDocumentUrl(packet, document, origin),
        })),
      };
    },
  }),

  list_packets: defineTool({
    title: 'List packets',
    description: 'List signing packets with their status and progress, newest first.',
    inputSchema: objectSchema({ status: { type: 'string', enum: ['pending', 'completed', 'declined'] }, limit: limitJson }),
    annotations: READ_ONLY,
    schema: z.object({ status: z.enum(['pending', 'completed', 'declined']).optional(), limit }).strict(),
    run: async ({ env, origin, userId }, args) => {
      const { total, packets } = await listPackets(env, { userId, status: args.status, limit: args.limit });
      return {
        total,
        packets: packets.map((packet) => ({
          packet_id: packet.id,
          title: packet.name,
          packet_url: packetUrl(origin, packet.id),
          status: packet.status,
          completed_documents: packet.completed_documents,
          total_documents: packet.total_documents,
          created_at: packet.created_at,
          completed_at: packet.completed_at,
        })),
      };
    },
  }),
};

export function isKnownTool(name: string): boolean {
  return Object.hasOwn(TOOLS, name);
}

export function listTools(): Array<Record<string, unknown>> {
  return Object.entries(TOOLS).map(([name, { title, description, inputSchema, annotations }]) => ({
    name,
    title,
    description,
    inputSchema,
    annotations,
  }));
}

/** Runs a known tool. Failures the caller can fix become `isError` results; anything else throws. */
export async function callTool(context: ToolContext, name: string, args: unknown): Promise<ToolResult> {
  try {
    const result = await TOOLS[name]!.run(context, args);
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return { content: [{ type: 'text', text: error.message }], isError: true };
  }
}
