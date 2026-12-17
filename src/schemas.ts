import * as z from 'zod';
import { FIELD_TYPES } from '@shared/types';

const areaSchema = z
  .object({
    documentId: z.string().min(1).max(64),
    page: z.number().int().min(0).max(5000),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0.004).max(1),
    h: z.number().min(0.004).max(1),
    optionUuid: z.string().max(64).optional(),
    cellW: z.number().min(0.001).max(1).optional(),
  })
  .refine((a) => a.x + a.w <= 1.001 && a.y + a.h <= 1.001, {
    message: 'Field area must stay within the page bounds',
  });

export const templateFieldSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(FIELD_TYPES),
  name: z.string().trim().max(100),
  required: z.boolean(),
  submitterId: z.string().min(1).max(64),
  areas: z.array(areaSchema).min(1).max(50),
  options: z
    .array(z.object({ value: z.string().max(500), uuid: z.string().min(1).max(64) }))
    .max(200)
    .optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
  defaultValue: z.unknown().optional(),
  description: z.string().max(4000).optional(),
  title: z.string().max(400).optional(),
  readonly: z.boolean().optional(),
  validation: z.record(z.string(), z.unknown()).optional(),
});

export const templateSubmitterSchema = z.object({
  id: z.string().min(1).max(64),
  role: z.string().trim().min(1).max(60),
});

export const templateInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  submitters: z.array(templateSubmitterSchema).min(1).max(20),
  fields: z.array(templateFieldSchema).max(300),
});

export const fieldValueSchema = z
  .object({
    text: z.string().max(600).optional(),
    checked: z.boolean().optional(),
    imageDataUrl: z.string().max(1_500_000).optional(),
    selections: z.array(z.string().max(500)).max(100).optional(),
    attachments: z
      .array(
        z.object({
          id: z.string().min(1).max(64),
          filename: z.string().max(200).optional().default('attachment'),
          contentType: z.string().max(100).optional().default('application/octet-stream'),
        }),
      )
      .max(10)
      .optional(),
  })
  .strict();

export const signSubmitSchema = z.object({
  values: z.record(z.string(), fieldValueSchema),
});

export const signDeclineSchema = z.object({
  reason: z.string().max(2000).optional().default(''),
});

export const submissionCreateSchema = z.object({
  templateId: z.string().min(1).max(64),
  name: z.string().trim().max(160).optional(),
  submitters: z
    .array(
      z.object({
        submitterId: z.string().min(1).max(64),
        name: z.string().trim().min(1).max(120),
        email: z.union([z.string().trim().email().max(200), z.literal('')]).optional(),
      }),
    )
    .min(1)
    .max(20),
});

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(200),
  password: z.string().min(8).max(200),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(200),
});

export type TemplateInput = z.infer<typeof templateInputSchema>;
export type SignSubmitInput = z.infer<typeof signSubmitSchema>;
export type SubmissionCreateInput = z.infer<typeof submissionCreateSchema>;
export type TemplateFieldInput = z.infer<typeof templateFieldSchema>;
