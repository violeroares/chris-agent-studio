import { basename } from 'node:path';
import { statSync } from 'node:fs';
import { ATTACHMENT_LIMITS } from '@cas/persistence';

/**
 * Native file picker for attachments (CAS 0.0.8, ADR-107): main opens the
 * dialog and answers with the chosen files' content, never with their paths —
 * the Core Host must not gain trust in the folder a file came from (E7).
 *
 * The filter lists the formats CAS supports; anything else can still be
 * chosen ("All files") and is then stored as `other` by content inspection.
 */

export const ATTACHMENT_PICK_MAX_FILES = ATTACHMENT_LIMITS.maxFiles;
/** Bytes one file may carry through the control channel (same bound as storage). */
export const ATTACHMENT_PICK_MAX_BYTES = ATTACHMENT_LIMITS.maxFileBytes;

const FILTERS = [
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
  { name: 'Documents', extensions: ['txt', 'md', 'json', 'csv', 'xml', 'yaml', 'yml', 'pdf', 'docx', 'log'] },
  { name: 'Code', extensions: ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'cs', 'rb', 'php', 'sh', 'ps1', 'sql', 'html', 'css', 'scss'] },
  { name: 'All files', extensions: ['*'] },
];

export interface PickedFile {
  readonly name: string;
  readonly sizeBytes: number;
  /** base64 content; oversized files are skipped instead of failing the batch. */
  readonly data: string;
}

/** Reads the chosen files; null when the dialog was cancelled. */
export async function pickAttachmentFiles(
  showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }>,
): Promise<readonly PickedFile[] | null> {
  const result = await showOpenDialog();
  if (result.canceled) {
    return null;
  }
  const files: PickedFile[] = [];
  for (const path of result.filePaths.slice(0, ATTACHMENT_PICK_MAX_FILES)) {
    try {
      const size = statSync(path).size;
      if (size > ATTACHMENT_PICK_MAX_BYTES) {
        continue; // oversized: the Core Host will explain it when staging, or it stays out
      }
      const { readFileSync } = await import('node:fs');
      const bytes = readFileSync(path);
      files.push({ name: basename(path).slice(0, 255), sizeBytes: bytes.length, data: bytes.toString('base64') });
    } catch {
      // Unreadable file: skipped; the rest of the batch still goes through.
    }
  }
  return files;
}

export { FILTERS as ATTACHMENT_DIALOG_FILTERS };