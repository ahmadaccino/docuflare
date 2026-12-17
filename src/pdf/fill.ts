import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PDFFont, PDFImage, PDFPage, RGB } from 'pdf-lib';
import type { FieldArea, TemplateField, FieldValue, FieldValues } from '@shared/types';
import { base64Decode } from '../lib';

export interface FillDocument {
  id: string;
  bytes: Uint8Array;
}

export interface FillAttachment {
  id: string;
  bytes: Uint8Array;
  contentType: string;
  filename: string;
}

export interface AuditSubmitter {
  roleName: string;
  name: string;
  email: string | null;
  status: string;
  openedAt: string | null;
  completedAt: string | null;
  ip: string | null;
}

export interface AuditEventLine {
  type: string;
  detail: string;
  createdAt: string;
}

export interface AuditInfo {
  submissionId: string;
  submissionName: string;
  templateName: string;
  createdAt: string;
  completedAt: string | null;
  submitters: AuditSubmitter[];
  events: AuditEventLine[];
  sourceDocumentNames: string[];
}

const INK = rgb(0.07, 0.09, 0.15);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.31, 0.27, 0.9);

const WIN_ANSI_REPLACEMENTS: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2026': '...',
  '\u00A0': ' ',
  '\u2022': '-',
};

/** Keep only characters the StandardFonts (WinAnsi) can encode. */
export function sanitizeForWinAnsi(text: string): string {
  let out = '';
  for (const ch of text) {
    const mapped = WIN_ANSI_REPLACEMENTS[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 9 || cp === 10 || cp === 13) {
      out += ' ';
      continue;
    }
    if (cp >= 32 && cp <= 126) {
      out += ch;
      continue;
    }
    // Latin-1 supplement (WinAnsi mostly matches Latin-1 here), skip undefined slots.
    if (cp >= 160 && cp <= 255) {
      out += ch;
      continue;
    }
  }
  return out;
}

export function decodePngDataUrl(dataUrl: string): Uint8Array | null {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match?.[1]) return null;
  try {
    const bytes = base64Decode(match[1]);
    const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 16) return null;
    for (let i = 0; i < pngMagic.length; i++) {
      if (bytes[i] !== pngMagic[i]) return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

export function formatDateValue(value: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!iso) return value;
  return `${iso[2]}/${iso[3]}/${iso[1]}`;
}

function hexToRgb(hex: unknown): RGB | null {
  if (typeof hex !== 'string') return null;
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

interface Box {
  x: number;
  yBottom: number;
  w: number;
  h: number;
  top: number;
}

function boxFor(page: PDFPage, area: FieldArea): Box {
  const { width, height } = page.getSize();
  return {
    x: area.x * width,
    yBottom: height - (area.y + area.h) * height,
    w: area.w * width,
    h: area.h * height,
    top: height - area.y * height,
  };
}

export interface CellsCharLayout {
  char: string;
  /** Left edge of the cell holding this character. */
  cellX: number;
  /** Draw x for the glyph (centered within its cell like upstream). */
  x: number;
  /** Baseline y. */
  y: number;
  size: number;
  cellWidth: number;
}

/**
 * Upstream `GenerateResultAttachments` cells semantics: characters are drawn left-to-right in a
 * single row (never wrapped), one cell per character, at x = area.x + cell_width * index (or from
 * the right edge when right-aligned). The cell width grows to the widest glyph; the font shrinks
 * (÷1.4 then ÷1.9) only when no explicit font size preference is set and a glyph is taller than
 * the field. A partial trailing cell (cells max length rounds up) simply extends past area.w.
 */
export function layoutCells(input: {
  text: string;
  box: Box;
  /** Cell width in PDF points (area.cellW * page width). */
  cellWidth: number;
  fontSize: number;
  font: PDFFont;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'center' | 'bottom';
  hasFixedFontSize?: boolean;
}): CellsCharLayout[] {
  const safe = sanitizeForWinAnsi(input.text);
  if (!safe) return [];
  const chars = safe.split('');
  const ordered = input.align === 'right' ? [...chars].reverse() : chars;
  let size = input.fontSize > 0 ? input.fontSize : 8;
  const baseSize = size;
  if (!input.hasFixedFontSize) {
    if (input.font.heightAtSize(size) > input.box.h) size = Math.max(3, Math.floor(baseSize / 1.4));
    if (input.font.heightAtSize(size) > input.box.h) size = Math.max(2, Math.floor(baseSize / 1.9));
  }
  const lineHeight = size * 1.25;
  let top: number;
  if (input.valign === 'top') top = input.box.top - 1;
  else if (input.valign === 'bottom') top = input.box.yBottom + 1 + lineHeight;
  else top = input.box.top - (input.box.h - lineHeight) / 2;
  const y = top - size * 0.82;

  let currentCellWidth = input.cellWidth;
  const out: CellsCharLayout[] = [];
  ordered.forEach((char, index) => {
    if (!char.trim()) return;
    const charWidth = input.font.widthOfTextAtSize(char, size);
    currentCellWidth = Math.max(currentCellWidth, charWidth);
    const cellX =
      input.align === 'right'
        ? input.box.x + input.box.w - currentCellWidth * (index + 1)
        : input.box.x + currentCellWidth * index;
    out.push({
      char,
      cellX,
      x: cellX + (currentCellWidth - charWidth) / 2,
      y,
      size,
      cellWidth: currentCellWidth,
    });
  });
  return out;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth || !current) {
        if (!current && font.widthOfTextAtSize(word, size) > maxWidth) {
          // Break a single overlong word into chunks.
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = candidate;
        }
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Draws text inside the field box using upstream's defaults: a base font size derived from the page
 * size (11pt on Letter/A4), left aligned and vertically centered, shrinking (÷1.4 then ÷1.9) until
 * the wrapped text fits the box. Gives a 1pt inner margin like upstream's TEXT_LEFT_MARGIN/TOP_MARGIN.
 */
function drawFittedText(
  page: PDFPage,
  rawText: string,
  box: Box,
  font: PDFFont,
  options: { font?: PDFFont; fontSize?: number; color?: RGB; align?: 'left' | 'center' | 'right'; valign?: 'top' | 'center' | 'bottom' } = {},
): void {
  const text = sanitizeForWinAnsi(rawText.trim());
  if (!text) return;
  const drawFont = options.font ?? font;
  const pageMin = Math.min(page.getSize().width, page.getSize().height);
  let size = options.fontSize && options.fontSize > 0 ? options.fontSize : Math.round((pageMin / 595) * 11);
  if (!Number.isFinite(size) || size < 4) size = 8;
  const margin = 1;
  const maxWidth = Math.max(1, box.w - margin * 2);
  const maxHeight = Math.max(1, box.h - margin * 2);
  const align = options.align ?? 'left';
  const valign = options.valign ?? 'center';

  const layout = (candidate: number) => {
    const lines = wrapText(text, drawFont, candidate, maxWidth);
    const lineHeight = candidate * 1.25;
    return { lines, height: lines.length * lineHeight };
  };

  let current = layout(size);
  if (current.height > maxHeight + 1) {
    size = Math.max(4, Math.floor(size / 1.4));
    current = layout(size);
  }
  if (current.height > maxHeight + 1) {
    size = Math.max(3, Math.floor(size / 1.9));
    current = layout(size);
  }
  const lineHeight = size * 1.25;

  let top: number;
  if (valign === 'top') top = box.top - margin;
  else if (valign === 'bottom') top = box.yBottom + margin + current.height;
  else top = box.top - (box.h - current.height) / 2;

  let y = top;
  for (const line of current.lines) {
    const width = drawFont.widthOfTextAtSize(line, size);
    let x = box.x + margin;
    if (align === 'center') x = box.x + (box.w - width) / 2;
    else if (align === 'right') x = box.x + box.w - margin - width;
    page.drawText(line, {
      x,
      y: y - size * 0.82,
      size,
      font: drawFont,
      color: options.color ?? INK,
    });
    y -= lineHeight;
  }
}

/** Upstream draws its check icon uniformly scaled and centered in the field box. */
function drawCheck(page: PDFPage, box: Box, color: RGB): void {
  const size = Math.min(box.w, box.h) * 0.82;
  if (size <= 0.5) return;
  const thickness = Math.max(0.6, size * 0.11);
  const left = box.x + (box.w - size) / 2;
  const bottom = box.yBottom + (box.h - size) / 2;
  page.drawLine({
    start: { x: left + size * 0.14, y: bottom + size * 0.5 },
    end: { x: left + size * 0.4, y: bottom + size * 0.16 },
    thickness,
    color,
  });
  page.drawLine({
    start: { x: left + size * 0.4, y: bottom + size * 0.16 },
    end: { x: left + size * 0.86, y: bottom + size * 0.84 },
    thickness,
    color,
  });
}

async function embedAttachmentImage(out: PDFDocument, attachment: FillAttachment): Promise<PDFImage | null> {
  const bytes = attachment.bytes;
  const magic = new TextDecoder().decode(bytes.slice(0, 4));
  const type = attachment.contentType.toLowerCase();
  if (magic.startsWith('%PDF')) return null;
  if (type === 'image/png' || (bytes[0] === 0x89 && bytes[1] === 0x50)) {
    try {
      return await out.embedPng(bytes);
    } catch {
      return null;
    }
  }
  if (type === 'image/jpeg' || type === 'image/jpg' || (bytes[0] === 0xff && bytes[1] === 0xd8)) {
    try {
      return await out.embedJpg(bytes);
    } catch {
      return null;
    }
  }
  return null;
}

function drawImageContained(page: PDFPage, image: PDFImage, box: Box): void {
  const scale = Math.min(box.w / image.width, box.h / image.height);
  const drawW = image.width * scale;
  const drawH = image.height * scale;
  page.drawImage(image, {
    x: box.x + (box.w - drawW) / 2,
    y: box.yBottom + (box.h - drawH) / 2,
    width: drawW,
    height: drawH,
  });
}

function applyMask(value: string, mask: unknown): string {
  if (typeof mask !== 'string' || !mask) return value;
  // The mask preference is a format string with 0 placeholders (e.g. "000-00-0000").
  let index = 0;
  let out = '';
  for (const ch of mask) {
    if (ch === '0') {
      out += value[index] ?? '';
      index += 1;
    } else {
      out += ch;
    }
  }
  return out || value;
}

async function drawField(
  out: PDFDocument,
  page: PDFPage,
  area: FieldArea,
  field: TemplateField,
  value: FieldValue,
  font: PDFFont,
  attachments: Map<string, FillAttachment>,
): Promise<void> {
  const box = boxFor(page, area);
  const preferences = field.preferences ?? {};
  const color = hexToRgb(preferences.color) ?? INK;
  const bg = hexToRgb(preferences.background);
  const prefsFontSize =
    typeof preferences.font_size === 'number' && preferences.font_size > 0
      ? Math.round(preferences.font_size)
      : typeof preferences.font_size === 'string' && Number(preferences.font_size) > 0
        ? Math.round(Number(preferences.font_size))
        : undefined;
  const align = preferences.align === 'center' || preferences.align === 'right' ? preferences.align : 'left';
  const valign =
    preferences.valign === 'top' || preferences.valign === 'bottom' ? preferences.valign : 'center';

  if (bg) {
    page.drawRectangle({
      x: box.x,
      y: box.yBottom,
      width: box.w,
      height: box.h,
      color: bg,
    });
  }

  if (field.type === 'signature' || field.type === 'initials') {
    if (!value.imageDataUrl) return;
    const png = decodePngDataUrl(value.imageDataUrl);
    if (!png) return;
    try {
      const image = await out.embedPng(png);
      drawImageContained(page, image, box);
    } catch {
      // Ignore invalid embedded image rather than breaking the whole document.
    }
    return;
  }

  if (field.type === 'checkbox') {
    if (value.checked) drawCheck(page, box, color);
    return;
  }

  if (field.type === 'multiple' || field.type === 'radio') {
    if (field.type === 'multiple') {
      if (area.optionUuid) {
        const index = (field.options ?? []).findIndex((option) => option.uuid === area.optionUuid);
        if (index >= 0) {
          const optionName = field.options?.[index]?.value || `Option ${index + 1}`;
          if ((value.selections ?? []).includes(optionName)) drawCheck(page, box, color);
        }
      } else if ((value.selections ?? []).length > 0) {
        drawFittedText(page, value.selections!.join(', '), box, font, { fontSize: prefsFontSize, color, align, valign });
      }
      return;
    }
    if (area.optionUuid) {
      const index = (field.options ?? []).findIndex((option) => option.uuid === area.optionUuid);
      if (index >= 0) {
        const optionName = field.options?.[index]?.value || `Option ${index + 1}`;
        if (value.text === optionName) drawCheck(page, box, color);
      }
    } else if (value.text) {
      drawFittedText(page, value.text, box, font, { fontSize: prefsFontSize, color, align, valign });
    }
    return;
  }

  if (field.type === 'select') {
    if (value.text) drawFittedText(page, value.text, box, font, { fontSize: prefsFontSize, color, align, valign });
    return;
  }

  if (field.type === 'image' || field.type === 'stamp') {
    const attachment = value.attachments?.[0] ? attachments.get(value.attachments[0].id) : undefined;
    if (!attachment) return;
    const image = await embedAttachmentImage(out, attachment);
    if (image) {
      drawImageContained(page, image, box);
    } else {
      drawFittedText(page, attachment.filename, box, font, { fontSize: prefsFontSize, color, align, valign });
    }
    return;
  }

  if (field.type === 'file') {
    const names = (value.attachments ?? [])
      .map((item) => attachments.get(item.id)?.filename ?? item.filename ?? 'attachment')
      .filter(Boolean);
    if (names.length > 0) {
      drawFittedText(page, names.join(', '), box, font, { fontSize: prefsFontSize, color, align, valign });
    }
    return;
  }

  if (field.type === 'cells') {
    const raw = value.text ?? '';
    if (!raw) return;
    const masked = applyMask(raw, preferences.mask);
    // Draw each character in its own cell when cellW is available (upstream single-row layout),
    // otherwise a fitted string.
    const cellW = area.cellW && area.cellW > 0 ? area.cellW * page.getSize().width : 0;
    if (cellW > 0) {
      const pageMin = Math.min(page.getSize().width, page.getSize().height);
      const fontSize = prefsFontSize ?? Math.round((pageMin / 595) * 11);
      const chars = layoutCells({
        text: masked,
        box,
        cellWidth: cellW,
        fontSize,
        font,
        align,
        valign,
        hasFixedFontSize: prefsFontSize !== undefined,
      });
      for (const item of chars) {
        page.drawText(item.char, {
          x: item.x,
          y: item.y,
          size: item.size,
          font,
          color,
        });
      }
    } else {
      drawFittedText(page, masked, box, font, { fontSize: prefsFontSize, color, align, valign });
    }
    return;
  }

  if (field.type === 'date') {
    if (value.text) {
      drawFittedText(page, formatDateValue(value.text), box, font, {
        fontSize: prefsFontSize,
        color,
        align,
        valign,
      });
    }
    return;
  }

  if (value.text) {
    drawFittedText(page, value.text, box, font, { fontSize: prefsFontSize, color, align, valign });
  }
}

interface AuditBlock {
  text: string;
  font: PDFFont;
  size: number;
  color: RGB;
  gapBefore: number;
  indent: number;
}

function addAuditPages(pdf: PDFDocument, bold: PDFFont, regular: PDFFont, audit: AuditInfo): void {
  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 54;
  const top = pageHeight - 54;
  const bottom = 64;
  const maxWidth = pageWidth - marginX * 2;

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = top;
  let pageNumber = 1;

  const startPage = (): void => {
    if (pageNumber > 1) {
      page.drawText('DocuSeal Cloud — Audit Trail (continued)', {
        x: marginX,
        y: pageHeight - 34,
        size: 8,
        font: regular,
        color: MUTED,
      });
    }
    page.drawLine({
      start: { x: marginX, y: 44 },
      end: { x: pageWidth - marginX, y: 44 },
      thickness: 0.5,
      color: rgb(0.85, 0.87, 0.9),
    });
    page.drawText(`Page ${pageNumber}`, {
      x: pageWidth - marginX - 34,
      y: 30,
      size: 8,
      font: regular,
      color: MUTED,
    });
    page.drawText('Generated by DocuSeal Cloud — a Cloudflare-native port of DocuSeal', {
      x: marginX,
      y: 30,
      size: 8,
      font: regular,
      color: MUTED,
    });
  };

  const ensureSpace = (needed: number): void => {
    if (y - needed < bottom) {
      pageNumber += 1;
      page = pdf.addPage([pageWidth, pageHeight]);
      y = top;
      startPage();
    }
  };

  const drawBlock = (block: AuditBlock): void => {
    const safe = sanitizeForWinAnsi(block.text);
    const lines = wrapText(safe, block.font, block.size, maxWidth - block.indent);
    const lineHeight = block.size * 1.35;
    for (const line of lines) {
      ensureSpace(lineHeight);
      y -= block.gapBefore;
      page.drawText(line, {
        x: marginX + block.indent,
        y: y - block.size,
        size: block.size,
        font: block.font,
        color: block.color,
      });
      y -= lineHeight;
    }
  };

  const add = (
    text: string,
    options: { bold?: boolean; size?: number; color?: RGB; gapBefore?: number; indent?: number } = {},
  ): void => {
    drawBlock({
      text,
      font: options.bold ? bold : regular,
      size: options.size ?? 10,
      color: options.color ?? INK,
      gapBefore: options.gapBefore ?? 0,
      indent: options.indent ?? 0,
    });
  };

  startPage();
  add('AUDIT TRAIL', { bold: true, size: 20, color: ACCENT });
  add('Certificate of completion and signing history', { size: 10, color: MUTED, gapBefore: 2 });

  add('DOCUMENT', { bold: true, size: 9.5, color: MUTED, gapBefore: 22 });
  add(`Submission: ${audit.submissionName}`, { size: 11, bold: true, gapBefore: 4 });
  add(`Submission ID: ${audit.submissionId}`, { size: 9.5, gapBefore: 2 });
  add(`Template: ${audit.templateName}`, { size: 9.5, gapBefore: 2 });
  add(`Created: ${audit.createdAt}`, { size: 9.5, gapBefore: 2 });
  add(`Completed: ${audit.completedAt ?? 'Not completed'}`, { size: 9.5, gapBefore: 2 });
  add(`Source documents: ${audit.sourceDocumentNames.join(', ') || 'None'}`, { size: 9.5, gapBefore: 2 });

  add('SIGNERS', { bold: true, size: 9.5, color: MUTED, gapBefore: 22 });
  if (audit.submitters.length === 0) {
    add('No signers recorded.', { size: 9.5, gapBefore: 4 });
  }
  audit.submitters.forEach((signer, index) => {
    add(`${index + 1}. ${signer.roleName} — ${signer.name}`, { bold: true, size: 10.5, gapBefore: 10 });
    add(`Email: ${signer.email ?? 'Not provided'}`, { size: 9.5, gapBefore: 2, indent: 12 });
    add(`Status: ${signer.status}`, { size: 9.5, gapBefore: 2, indent: 12 });
    add(`Opened: ${signer.openedAt ?? 'Not opened'}`, { size: 9.5, gapBefore: 2, indent: 12 });
    add(`Signed: ${signer.completedAt ?? 'Not signed'}`, { size: 9.5, gapBefore: 2, indent: 12 });
    add(`IP address: ${signer.ip ?? 'Unknown'}`, { size: 9.5, gapBefore: 2, indent: 12 });
  });

  add('EVENT HISTORY', { bold: true, size: 9.5, color: MUTED, gapBefore: 22 });
  for (const event of audit.events) {
    const detail = event.detail ? ` — ${event.detail}` : '';
    add(`${event.createdAt}  ${event.type}${detail}`, { size: 8.5, gapBefore: 3 });
  }

  add(
    'This audit trail was generated automatically when the document was finalized. It records the signing events captured by DocuSeal Cloud.',
    { size: 8.5, color: MUTED, gapBefore: 20 },
  );
}

export async function buildSignedPdf(input: {
  documents: FillDocument[];
  fields: TemplateField[];
  values: FieldValues;
  audit: AuditInfo;
  attachments?: Record<string, FillAttachment>;
}): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const attachments = new Map<string, FillAttachment>(Object.entries(input.attachments ?? {}));

  const pagesByDoc = new Map<string, PDFPage[]>();
  for (const doc of input.documents) {
    const source = await PDFDocument.load(doc.bytes, { updateMetadata: false });
    const copied = await out.copyPages(source, source.getPageIndices());
    const pages: PDFPage[] = [];
    for (const page of copied) {
      out.addPage(page);
      pages.push(page);
    }
    pagesByDoc.set(doc.id, pages);
  }

  for (const field of input.fields) {
    const value = input.values[field.id];
    if (!value) continue;
    for (const area of field.areas) {
      const page = pagesByDoc.get(area.documentId)?.[area.page];
      if (!page) continue;
      await drawField(out, page, area, field, value, font, attachments);
    }
  }

  addAuditPages(out, bold, font, input.audit);
  return out.save();
}
