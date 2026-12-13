import {
  attachmentDtoSchema,
  attachmentStatusSchema,
  DomainError,
  type AttachmentDTO,
  type AttachmentKind,
  type AttachmentStatus,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { toIso } from './row-helpers';

/**
 * Attachments of conversation messages (CAS 0.0.8, ADR-107). Metadata and
 * relations live here; the content lives in the managed blob store
 * (`<data>/blobs/<sha256>`), owned by the BlobStore, never in SQLite.
 *
 * Lifecycle: `pending` (staged, no message yet) → `ready` (confirmed with a
 * message) → `deleted` (tombstone; the BlobStore removes the copy when no
 * other row references the same hash).
 */

export interface AttachmentStageInput {
  readonly id: string;
  readonly threadId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly kind: AttachmentKind;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly createdAt?: number;
}

export interface AttachmentConfirmInput {
  readonly threadId: string;
  readonly messageId: string;
  readonly ids: readonly string[];
}

export interface AttachmentRecord {
  readonly id: string;
  readonly threadId: string;
  readonly messageId: string | null;
  readonly name: string;
  readonly mimeType: string;
  readonly kind: AttachmentKind;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly status: AttachmentStatus;
  readonly extractedChars: number | null;
  readonly transformed: boolean;
  readonly createdAt: number;
}

interface AttachmentRow {
  readonly id: string;
  readonly thread_id: string;
  readonly message_id: string | null;
  readonly name: string;
  readonly mime_type: string;
  readonly kind: string;
  readonly size_bytes: number;
  readonly sha256: string;
  readonly status: string;
  readonly extracted_chars: number | null;
  readonly transformed: number | null;
  readonly created_at: number;
}

const COLUMNS = `id, thread_id, message_id, name, mime_type, kind, size_bytes, sha256, status,
  extracted_chars, transformed, created_at`;

function toRecord(row: AttachmentRow): AttachmentRecord {
  return {
    id: row.id,
    threadId: row.thread_id,
    messageId: row.message_id,
    name: row.name,
    mimeType: row.mime_type,
    kind: row.kind as AttachmentKind,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    status: row.status as AttachmentStatus,
    extractedChars: row.extracted_chars,
    transformed: row.transformed === 1,
    createdAt: row.created_at,
  };
}

function toDto(record: AttachmentRecord): AttachmentDTO {
  const parsed = attachmentDtoSchema.safeParse({
    id: record.id,
    messageId: record.messageId,
    threadId: record.threadId,
    name: record.name,
    mimeType: record.mimeType,
    kind: record.kind,
    sizeBytes: record.sizeBytes,
    sha256: record.sha256,
    status: record.status,
    extractedChars: record.extractedChars,
    ...(record.transformed ? { transformed: true } : {}),
    createdAt: toIso(record.createdAt),
  });
  if (!parsed.success) {
    // Never throws for stored data the schema rejects: the row is skipped by callers.
    throw new DomainError('INTERNAL', `attachment row "${record.id}" failed validation`);
  }
  return parsed.data;
}

export class AttachmentRepository {
  constructor(private readonly driver: SqlDriver) {}

  /** Persists staged copies of one thread. The blob content was stored by the caller already. */
  stage(input: AttachmentStageInput): AttachmentRecord {
    const createdAt = input.createdAt ?? Date.now();
    const record: AttachmentRecord = {
      id: input.id,
      threadId: input.threadId,
      messageId: null,
      name: input.name,
      mimeType: input.mimeType,
      kind: input.kind,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256,
      status: 'pending',
      extractedChars: null,
      transformed: false,
      createdAt,
    };
    this.driver.run(
      `INSERT INTO attachments (id, thread_id, message_id, name, mime_type, kind, size_bytes, sha256,
         status, extracted_chars, transformed, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`,
      [record.id, record.threadId, record.name, record.mimeType, record.kind, record.sizeBytes, record.sha256, record.createdAt],
    );
    return record;
  }

  get(id: string): AttachmentRecord | null {
    const row = this.driver.get<AttachmentRow>(`SELECT ${COLUMNS} FROM attachments WHERE id = ?`, [id]);
    return row === undefined ? null : toRecord(row);
  }

  /** Pending attachments of a thread (staged but never confirmed), oldest first. */
  listPending(threadId: string): AttachmentRecord[] {
    const rows = this.driver.all<AttachmentRow>(
      `SELECT ${COLUMNS} FROM attachments WHERE thread_id = ? AND status = 'pending' ORDER BY created_at ASC`,
      [threadId],
    );
    return rows.map(toRecord);
  }

  bySha256(sha256: string): AttachmentRecord[] {
    const rows = this.driver.all<AttachmentRow>(`SELECT ${COLUMNS} FROM attachments WHERE sha256 = ?`, [sha256]);
    return rows.map(toRecord);
  }

  /** Binds staged attachments of the thread to a confirmed message; returns the ready ones. */
  confirm(input: AttachmentConfirmInput): AttachmentRecord[] {
    const confirmed: AttachmentRecord[] = [];
    for (const id of input.ids) {
      const record = this.get(id);
      if (record === null || record.threadId !== input.threadId || record.status !== 'pending') {
        continue;
      }
      this.driver.run(`UPDATE attachments SET message_id = ?, status = 'ready' WHERE id = ?`, [input.messageId, id]);
      confirmed.push({ ...record, messageId: input.messageId, status: 'ready' });
    }
    return confirmed;
  }

  /** Attachments of one message, in staging order. */
  listByMessage(messageId: string): AttachmentRecord[] {
    const rows = this.driver.all<AttachmentRow>(
      `SELECT ${COLUMNS} FROM attachments WHERE message_id = ? AND status = 'ready' ORDER BY created_at ASC`,
      [messageId],
    );
    return rows.map(toRecord);
  }

  listByThread(threadId: string, statuses: readonly AttachmentStatus[] = ['ready']): AttachmentRecord[] {
    const rows = this.driver.all<AttachmentRow>(
      `SELECT ${COLUMNS} FROM attachments WHERE thread_id = ? AND status IN (${statuses.map(() => '?').join(', ')})
       ORDER BY created_at ASC`,
      [threadId, ...statuses],
    );
    return rows.map(toRecord);
  }

  /**
   * Tombstones one pending attachment (the person removed it before sending).
   * Returns the record so the caller can decide about its blob.
   */
  markDeleted(id: string): AttachmentRecord | null {
    const record = this.get(id);
    if (record === null) return null;
    this.driver.run(`UPDATE attachments SET status = 'deleted', message_id = NULL WHERE id = ?`, [id]);
    return { ...record, status: 'deleted', messageId: null };
  }

  /** Records what text extraction produced for a ready attachment. */
  setExtractedChars(id: string, chars: number | null, transformed?: boolean): void {
    this.driver.run(
      `UPDATE attachments SET extracted_chars = ?, transformed = ? WHERE id = ?`,
      [chars, transformed === true ? 1 : 0, id],
    );
  }

  /**
   * Drops deleted tombstones that no longer need to exist (cleanup after the
   * blob is gone). Returns the hashes that became unreferenced (the caller
   * removes their blobs); referenced hashes are left alone.
   */
  deleteTombstones(ids: readonly string[]): string[] {
    const unreferenced: string[] = [];
    for (const id of ids) {
      const record = this.get(id);
      if (record === null || record.status !== 'deleted') continue;
      if (!this.referenced(record.sha256)) unreferenced.push(record.sha256);
      this.driver.run(`DELETE FROM attachments WHERE id = ?`, [id]);
    }
    return unreferenced;
  }

  /** Ids of deleted tombstones, for cleanup passes. */
  listDeleted(): AttachmentRecord[] {
    const rows = this.driver.all<AttachmentRow>(`SELECT ${COLUMNS} FROM attachments WHERE status = 'deleted'`);
    return rows.map(toRecord);
  }

  /** Whether any live row still references a hash (its blob must be kept). */
  referenced(sha256: string): boolean {
    const row = this.driver.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM attachments WHERE sha256 = ? AND status <> 'deleted'`,
      [sha256],
    );
    return (row?.n ?? 0) > 0;
  }

  /** Dtos for messages of a thread: messageId → attachments (for message list enrichment). */
  dtosForThread(threadId: string): AttachmentDTO[] {
    return this.listByThread(threadId, ['ready']).map(toDto);
  }
}

export { attachmentStatusSchema };