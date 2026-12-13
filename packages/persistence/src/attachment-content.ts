/**
 * Attachment content validation (CAS 0.0.8, E7; ADR-107). Pure module: no
 * Node IO, no Electron. The Core Host feeds it real bytes; the renderer's
 * claims (name, extension, MIME) are never trusted — the sniff below works
 * from the content itself.
 */

import type { AttachmentKind } from '@cas/protocol';

/** Bounds (E7 defaults). The Core Host may narrow them via settings but never raise past these. */
export const ATTACHMENT_LIMITS = {
  maxFiles: 8,
  maxFileBytes: 20 * 1024 * 1024,
  maxMessageBytes: 40 * 1024 * 1024,
  /** Maximum characters of extracted text one attachment contributes to the context. */
  maxExtractedChars: 200_000,
  /** Hard ceiling on what extraction may read from a file before giving up. */
  maxExtractableBytes: 5 * 1024 * 1024,
} as const;

export const SUPPORTED_IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** GIF is accepted as a static image: only its first frame is meaningful (E3). */
export const SUPPORTED_IMAGE_MIME_WITH_GIF = [...SUPPORTED_IMAGE_MIME, 'image/gif'] as const;

export const SUPPORTED_DOCUMENT_MIME = [
  'text/plain',
  'text/markdown',
  'application/json',
  'text/csv',
  'application/xml',
  'text/xml',
  'text/yaml',
  'application/pdf',
  // DOCX is a zip container; detected via its content sniff below.
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

export interface ContentInspection {
  readonly mimeType: string;
  readonly kind: AttachmentKind;
  /** false when the content cannot be safely stored or its kind is unknown. */
  readonly accepted: boolean;
  /** Why it was rejected, in English (mapped to localized messages by the UI). */
  readonly reason?: string;
  /** True when the content is an image the model can receive as multimodal input. */
  readonly multimodal: boolean;
  /** True when the bytes are inside a zip-like container (docx): extraction must be bounded. */
  readonly container: boolean;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

function includesBytes(bytes: Uint8Array, signature: readonly number[], from: number, to: number): boolean {
  const end = Math.min(to, bytes.length);
  outer: for (let start = from; start <= end - signature.length; start += 1) {
    for (let index = 0; index < signature.length; index += 1) {
      if (bytes[start + index] !== signature[index]) continue outer;
    }
    return true;
  }
  return false;
}

/** Whether the bytes are valid UTF-8 text (a sample is enough for the heuristic). */
function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8192);
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 9 || (byte > 13 && byte < 32)) control += 1;
  }
  // More than a few control bytes in the sample: binary, not text.
  return control <= sample.length * 0.02;
}

/**
 * Inspects real content and classifies it. Unknown binary content is stored
 * as `other` but flagged: the UI must say it was stored, not processed (E4).
 */
export function inspectContent(bytes: Uint8Array, sizeBytes: number): ContentInspection {
  if (sizeBytes <= 0) {
    return { mimeType: 'application/octet-stream', kind: 'other', accepted: false, reason: 'empty', multimodal: false, container: false };
  }
  if (sizeBytes > ATTACHMENT_LIMITS.maxFileBytes) {
    return {
      mimeType: 'application/octet-stream',
      kind: 'other',
      accepted: false,
      reason: 'too_large',
      multimodal: false,
      container: false,
    };
  }
  // PNG
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', kind: 'image', accepted: true, multimodal: true, container: false };
  }
  // JPEG
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { mimeType: 'image/jpeg', kind: 'image', accepted: true, multimodal: true, container: false };
  }
  // GIF (static representation only; CAS never animates attachments)
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])) {
    return { mimeType: 'image/gif', kind: 'image', accepted: true, multimodal: true, container: false };
  }
  // WebP ("RIFF....WEBP")
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && includesBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8, 12)) {
    return { mimeType: 'image/webp', kind: 'image', accepted: true, multimodal: true, container: false };
  }
  // PDF
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { mimeType: 'application/pdf', kind: 'document', accepted: true, multimodal: false, container: false };
  }
  // ZIP container: docx when it carries the wordprocessing content type.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const isDocx = includesBytes(bytes, [0x77, 0x6f, 0x72, 0x64, 0x2f], 0, Math.min(bytes.length, 65536)); // "word/"
    if (isDocx) {
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        kind: 'document',
        accepted: true,
        multimodal: false,
        container: true,
      };
    }
    // Any other zip: stored but flagged as unprocessable (zip bombs are out of scope).
    return { mimeType: 'application/zip', kind: 'other', accepted: true, multimodal: false, container: true };
  }
  // Text-like content: distinguish by heuristics on the sample.
  if (looksLikeText(bytes)) {
    const sample = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096));
    const trimmed = sample.trimStart();
    if (/^<\?xml/i.test(trimmed) || /^<[a-zA-Z][\w:-]*(\s|>|\/)/.test(trimmed)) {
      return { mimeType: 'application/xml', kind: 'document', accepted: true, multimodal: false, container: false };
    }
    if (/^[[{]/.test(trimmed) && /[\]}]\s*$/.test(sample)) {
      return { mimeType: 'application/json', kind: 'document', accepted: true, multimodal: false, container: false };
    }
    if (/^(?:---|\.\.\.)\s*$/m.test(sample) || /^\s*[\w.-]+:\s/m.test(sample)) {
      return { mimeType: 'text/yaml', kind: 'document', accepted: true, multimodal: false, container: false };
    }
    if (/\.md$|\.markdown$/i.test(sample) || /^#{1,6}\s/m.test(sample)) {
      return { mimeType: 'text/markdown', kind: 'document', accepted: true, multimodal: false, container: false };
    }
    // Comma-separated lines: CSV when most non-empty lines share a separator count.
    const lines = sample.split(/\r?\n/).filter((line) => line.trim() !== '');
    if (lines.length >= 2 && lines.every((line) => line.includes(',') || line.includes(';') || line.includes('\t'))) {
      const counts = lines.map((line) => Math.max(line.split(',').length, line.split(';').length, line.split('\t').length));
      const first = counts[0];
      if (first !== undefined && counts.every((value) => Math.abs(value - first) <= 1)) {
        return { mimeType: 'text/csv', kind: 'document', accepted: true, multimodal: false, container: false };
      }
    }
    return { mimeType: 'text/plain', kind: 'document', accepted: true, multimodal: false, container: false };
  }
  // Unknown binary: stored as `other`, never presented as processed.
  return { mimeType: 'application/octet-stream', kind: 'other', accepted: true, multimodal: false, container: false };
}

/** Whether a provider may receive this content type as real multimodal input. */
export function isMultimodalMime(mimeType: string): boolean {
  return (SUPPORTED_IMAGE_MIME_WITH_GIF as readonly string[]).includes(mimeType);
}