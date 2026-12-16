import { PDFDocument } from 'pdf-lib';
import type { Env } from './env';
import { newId, nowIso, sha256Hex } from './lib';
import type { DocumentRow } from './routes/templates';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export type StorePdfResult =
  | { ok: true; document: DocumentRow }
  | { ok: false; status: 400 | 413; error: string; message: string };

/**
 * Validates an uploaded PDF (magic bytes, readable by pdf-lib, 25 MB limit), stores it in R2
 * and records the document row. Shared by the JSON API and the server-rendered upload flows.
 */
export async function storePdfDocument(
  env: Env,
  input: { templateId: string; file: File; name?: string },
): Promise<StorePdfResult> {
  const { file, templateId } = input;
  if (file.size === 0) return { ok: false, status: 400, error: 'validation_error', message: 'The uploaded file is empty' };
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, error: 'file_too_large', message: 'PDF must be 25 MB or smaller' };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = new TextDecoder().decode(bytes.slice(0, 5));
  if (header !== '%PDF-') return { ok: false, status: 400, error: 'invalid_pdf', message: 'Only PDF files are supported' };

  let pageCount: number;
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    pageCount = pdf.getPageCount();
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'invalid_pdf',
      message: 'Could not read this PDF. Password-protected or encrypted PDFs are not supported.',
    };
  }
  if (pageCount < 1) return { ok: false, status: 400, error: 'invalid_pdf', message: 'The PDF has no pages' };

  const docId = newId();
  const r2Key = `documents/${docId}.pdf`;
  const sha256 = await sha256Hex(bytes);
  const fileName = (input.name || file.name || 'document.pdf').replace(/[\\/]/g, '_').slice(0, 120);
  const now = nowIso();

  await env.DOCS.put(r2Key, bytes, {
    httpMetadata: { contentType: 'application/pdf' },
    customMetadata: { templateId, originalName: fileName },
  });
  await env.DB.prepare(
    'INSERT INTO documents (id, template_id, name, r2_key, size, page_count, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(docId, templateId, fileName, r2Key, bytes.byteLength, pageCount, sha256, now)
    .run();

  return {
    ok: true,
    document: {
      id: docId,
      template_id: templateId,
      name: fileName,
      r2_key: r2Key,
      size: bytes.byteLength,
      page_count: pageCount,
      sha256,
      created_at: now,
    },
  };
}
