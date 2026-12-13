import { ATTACHMENTS_MAX_FILES } from '@cas/protocol';
import type { AttachmentDTO } from '@cas/protocol';

/**
 * Attachment helpers for the renderer (CAS 0.0.8, E2/E3). Pure and small:
 * the staging itself happens in the Core Host; here we only shape what the
 * composer shows and what the wire carries.
 */

/** The composer's staged file before it is stored (or its staging result). */
export interface StagedAttachment {
  /** Stable local key while staging is in flight; the DTO id once stored. */
  readonly key: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
  readonly kind?: AttachmentDTO['kind'];
  /** The stored record once `attachments.stage`/`pick` answered; null while preparing. */
  readonly record: AttachmentDTO | null;
}

/** Image mime types the lightbox and the thumbnails render directly. */
export const DISPLAY_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

export function isDisplayImage(attachment: Pick<AttachmentDTO, 'mimeType'> | null): boolean {
  return attachment !== null && DISPLAY_IMAGE_TYPES.includes(attachment.mimeType);
}

/** Human-readable size ("1,5 MB", "820 KB", "512 B"); never a raw byte count. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: kb < 10 ? 1 : 0 }).format(kb)} KB`;
  const mb = kb / 1024;
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: mb < 10 ? 1 : 0 }).format(mb)} MB`;
}

/**
 * Files a paste/drop batch may add: image files first (clipboard order), then
 * the rest, cut to the protocol limit. Files over the size bound are reported
 * by the Core Host, so they are sent and counted as skipped there.
 */
export function filesToStage(files: readonly File[], existing: number): { stage: File[]; overLimit: number } {
  const room = Math.max(0, ATTACHMENTS_MAX_FILES - existing);
  const list = files.slice(0, room);
  return { stage: list, overLimit: Math.max(0, files.length - list.length) };
}

/** The base64 of a File's bytes. Falls back to FileReader when arrayBuffer is unavailable. */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(
    typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'));
      reader.readAsArrayBuffer(file);
    }),
  );
  let binary = '';
  const CHUNK = 0x8000;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return btoa(binary);
}

/** A staged file for the composer: name, size and the kind the chip shows. */
export function localStaged(file: File, key: string): StagedAttachment {
  const type = file.type !== '' ? file.type : 'application/octet-stream';
  return {
    key,
    name: file.name,
    sizeBytes: file.size,
    mimeType: type,
    kind: type.startsWith('image/') ? 'image' : isTextualType(type) ? 'document' : 'other',
    record: null,
  };
}

function isTextualType(type: string): boolean {
  return (
    type.startsWith('text/') ||
    ['application/json', 'application/xml', 'application/yaml', 'application/x-yaml', 'application/pdf'].includes(type) ||
    type.endsWith('+json') ||
    type.endsWith('+xml')
  );
}
