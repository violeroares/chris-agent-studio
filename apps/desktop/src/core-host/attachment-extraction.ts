import { Buffer } from 'node:buffer';
import { inflateRawSync, inflateSync } from 'node:zlib';
import {
  ATTACHMENT_LIMITS,
  isMultimodalMime,
} from '@cas/persistence';
import type { AttachmentRecord } from '@cas/protocol';

/**
 * Attachment content extraction (CAS 0.0.8, E4; ADR-107). Extracted text is
 * DATA, never instructions: it is framed as such before it reaches the model
 * and the framing lives in the context assembly (core), not here.
 *
 * What is extracted honestly: a scanned PDF or an image inside a DOCX is not
 * interpreted, and the record says so (extractedChars reflects what could be
 * read, `transformed` marks a reduction). Nothing is executed: no macro, no
 * script, no code from the file. Containers are read with strict bounds so a
 * zip bomb cannot exhaust the process.
 */

/** One extraction result: the text (or null) and whether a conversion was applied. */
export interface ExtractionResult {
  readonly text: string | null;
  readonly transformed: boolean;
  /** Why nothing was extracted, when text is null. */
  readonly reason?: string;
}

const TEXT_MIME = new Set([
  'text/plain',
  'text/markdown',
  'application/json',
  'text/csv',
  'application/xml',
  'text/xml',
  'text/yaml',
  'application/javascript',
]);

const MAX_ENTRIES = 2_000;
const MAX_ENTRY_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;

function decodeText(bytes: Uint8Array): string {
  // UTF-8 with a Latin-1 fallback for legacy files: never fail on encoding.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Minimal ZIP reader (store + deflate), bounded: no dependency, no execution. */
function readZipEntries(bytes: Uint8Array): { name: string; data: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  // End of central directory: signature 0x06054b50, search the last 64 KB.
  let eocd = -1;
  const searchFrom = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= searchFrom; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const entries: { name: string; data: Uint8Array }[] = [];
  let total = 0;
  let position = centralOffset;
  for (let index = 0; index < count && entries.length < MAX_ENTRIES; index += 1) {
    if (position + 46 > bytes.length || view.getUint32(position, true) !== 0x02014b50) break;
    const method = view.getUint16(position + 10, true);
    const compressedSize = view.getUint32(position + 20, true);
    const uncompressedSize = view.getUint32(position + 24, true);
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const localOffset = view.getUint32(position + 42, true);
    const name = decoder.decode(bytes.subarray(position + 46, position + 46 + nameLength));
    position += 46 + nameLength + extraLength + commentLength;
    if (uncompressedSize > MAX_ENTRY_BYTES || total + uncompressedSize > MAX_TOTAL_BYTES) {
      // One oversized entry must not sink the whole document: skip it.
      continue;
    }
    if (localOffset + 30 > bytes.length) continue;
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > bytes.length) continue;
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);
    total += uncompressedSize;
    if (method === 0) {
      entries.push({ name, data: raw });
    } else if (method === 8) {
      try {
        // node:zlib inflateRaw; bounded by the sizes checked above.
        entries.push({ name, data: inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }) });
      } catch {
        // Defective entry: skipped, the rest of the document still counts.
      }
    }
  }
  return entries;
}

/** Extracts the readable text of a DOCX: paragraphs of word/document.xml. */
function extractDocx(bytes: Uint8Array): ExtractionResult {
  const entries = readZipEntries(bytes);
  const document = entries.find((entry) => entry.name === 'word/document.xml');
  if (document === undefined) {
    return { text: null, transformed: false, reason: 'no_document_part' };
  }
  const xml = decodeText(document.data);
  // Paragraphs (<w:p>) keep their order; runs (<w:t>) are concatenated per paragraph.
  const paragraphs = xml.split(/<\/w:p>/);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const texts = [...paragraph.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((match) => match[1] ?? '');
    if (texts.length > 0) {
      lines.push(texts.join(''));
    }
  }
  const text = lines.join('\n').trim();
  const hasImages = /<w:drawing|<pic:pic|<a:blip/.test(xml);
  if (text === '') {
    return { text: null, transformed: false, reason: hasImages ? 'no_text' : 'empty' };
  }
  // Images inside a DOCX are not interpreted: say so honestly (E4).
  return { text: clip(text), transformed: hasImages };
}

/**
 * Extracts the text of a PDF with a bounded, dependency-free pass: content
 * streams are decoded (Flate) and the text-showing operators are read.
 * Scanned pages carry no text operators and are reported as such.
 */
function extractPdf(bytes: Uint8Array): ExtractionResult {
  const decoder = new TextDecoder('latin1');
  const raw = decoder.decode(bytes);
  const chunks: string[] = [];
  // Every stream object: `stream ... endstream`.
  const streamPattern = /stream\r?\n?([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;
  let decoded = 0;
  let scanned = 0;
  while ((match = streamPattern.exec(raw)) !== null && decoded < 64) {
    const body = match[1] ?? '';
    if (body.length > MAX_ENTRY_BYTES) continue;
    let text = body;
    if (/\/FlateDecode/.test(raw.slice(Math.max(0, match.index - 400), match.index))) {
      try {
        text = decoder.decode(inflateSync(Buffer.from(body, 'latin1'), { maxOutputLength: MAX_ENTRY_BYTES }));
      } catch {
        continue;
      }
    }
    decoded += 1;
    // Text-showing operators: (string) Tj, [(a) (b)] TJ, <hex> Tj.
    const shown = [...text.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((part) => part[1] ?? '');
    const arrays = [...text.matchAll(/\[((?:\s*\((?:\\.|[^\\()])*\s*)+)\]\s*TJ/g)];
    for (const array of arrays) {
      const pieces = [...(array[1] ?? '').matchAll(/\(((?:\\.|[^\\()])*)\)/g)].map((part) => part[1] ?? '');
      shown.push(pieces.join(''));
    }
    if (shown.length > 0) {
      chunks.push(shown.join(' '));
    } else if (/\/Image|\/XObject/.test(text)) {
      scanned += 1;
    }
  }
  const text = chunks
    .join('\n')
    .replace(/\\([nrt()\\])/g, '$1')
    .trim();
  if (text === '') {
    return {
      text: null,
      transformed: false,
      reason: scanned > 0 ? 'scanned_pages' : 'no_text',
    };
  }
  return { text: clip(text), transformed: scanned > 0 };
}

function clip(text: string): string {
  const limit = ATTACHMENT_LIMITS.maxExtractedChars;
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.7);
  return `${text.slice(0, head)}\n[… ${String(text.length - limit)} characters of this attachment are not shown …]\n${text.slice(text.length - (limit - head))}`;
}

/** Extracts what CAS can read from one attachment; null text when nothing can. */
export function extractAttachment(record: AttachmentRecord, bytes: Uint8Array): ExtractionResult {
  if (record.mimeType === 'application/pdf') {
    return extractPdf(bytes);
  }
  if (record.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return extractDocx(bytes);
  }
  if (TEXT_MIME.has(record.mimeType)) {
    const limit = ATTACHMENT_LIMITS.maxExtractableBytes;
    if (bytes.length > limit) {
      return { text: null, transformed: false, reason: 'too_large_to_extract' };
    }
    return { text: clip(decodeText(bytes)), transformed: false };
  }
  if (isMultimodalMime(record.mimeType)) {
    // Images travel as real multimodal content, never as extracted text.
    return { text: null, transformed: false, reason: 'image' };
  }
  return { text: null, transformed: false, reason: 'unsupported_format' };
}