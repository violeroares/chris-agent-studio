import { Buffer } from 'node:buffer';
import { join } from 'node:path';
import {
  ATTACHMENTS_CONFIRM_METHOD,
  ATTACHMENTS_IMAGE_METHOD,
  ATTACHMENTS_LIST_BY_MESSAGE_METHOD,
  ATTACHMENTS_PICK_METHOD,
  ATTACHMENTS_READ_METHOD,
  ATTACHMENTS_REMOVE_METHOD,
  ATTACHMENTS_RECOVER_QUEUE_METHOD,
  ATTACHMENTS_STAGE_METHOD,
  attachmentsConfirmParamsSchema,
  attachmentsImageDataParamsSchema,
  attachmentsListByMessageParamsSchema,
  attachmentsPickParamsSchema,
  attachmentsPickResultSchema,
  attachmentsReadParamsSchema,
  attachmentsRemoveParamsSchema,
  attachmentsRecoverQueueParamsSchema,
  attachmentsStageParamsSchema,
  attachmentsStageResultSchema,
  DomainError,
  newEntityId,
  type AttachmentDTO,
  type AttachmentRecord,
} from '@cas/protocol';
import {
  AttachmentRepository,
  BlobStore,
  inspectContent,
  ATTACHMENT_LIMITS,
} from '@cas/persistence';
import type { SqlDriver } from '@cas/persistence';
import type { RequestHandler } from './composition';
import { extractAttachment } from './attachment-extraction';

/**
 * Attachment handlers (CAS 0.0.8, E1/E7; ADR-107). The Core Host is the
 * process authorized to validate and store content: every limit is checked
 * here against the real bytes, never against what the renderer claims.
 *
 * Flow: content arrives over the bridge (paste, drag & drop) or from the
 * native picker (the + button); it is inspected by content, hashed, copied
 * into the managed blob store and recorded as `pending`. `chat.send`
 * confirms the staged copies against the new message; removals tombstone the
 * row and the cleanup pass removes copies nothing references anymore.
 */

/** One file as it crosses the bridge or the control channel. */
export interface AttachmentFileInput {
  readonly name: string;
  readonly sizeBytes: number;
  /** base64 content; the real bytes decide everything else. */
  readonly data: string;
}

export interface AttachmentServiceDeps {
  readonly driver: SqlDriver;
  readonly blobsDir: string;
  readonly clock?: { now(): number };
  /** The native picker (main answers with content, never paths); absent = no + button. */
  readonly pickFiles?: FilePicker;
}

/** What the service needs from the file picker (kept local to avoid an import cycle). */
export type FilePicker = () => Promise<readonly AttachmentFileInput[] | null>;

/** Mutable handle: the composition injects the picker after the service was built. */
export interface AttachmentServiceWithPicker extends AttachmentService {
  /** Rebinds the native picker the handlers use (composition-time injection). */
  setFilePicker(pickFiles: FilePicker | undefined): void;
}

export interface AttachmentService {
  readonly handlers: Record<string, RequestHandler>;
  /** Copies and records the content of one file; throws typed errors. */
  stageFile(threadId: string, file: AttachmentFileInput): Promise<AttachmentRecord>;
  /** Stages several files: a failure leaves the earlier ones staged. */
  stageFiles(threadId: string, files: readonly AttachmentFileInput[]): Promise<AttachmentRecord[]>;
  /** The stored record of an attachment (pending included); null when absent. */
  stagedRecord(attachmentId: string): AttachmentRecord | null;
  /** Content of a ready attachment (for the model request); typed error when missing. */
  content(attachmentId: string): Promise<Uint8Array>;
  /** The content of an attachment that is staged or sent, read at once. */
  contentSync(attachmentId: string): Uint8Array;
  /** What a message was sent with, in the order it was staged. */
  ofMessage(messageId: string): readonly AttachmentRecord[];
  /** Metadata of an attachment, or null. */
  record(attachmentId: string): AttachmentRecord | null;
  /** Removes the blobs of deleted tombstones no longer referenced (cleanup pass). */
  cleanup(): Promise<number>;
  /** Blob usage, for the storage view. */
  usage(): Promise<{ count: number; bytes: number }>;
}

const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function base64ToBytes(data: string): Uint8Array {
  // base64 inflates by ~4/3; the guard keeps a forged huge payload from being decoded.
  if (data.length > Math.ceil(ATTACHMENT_LIMITS.maxFileBytes * 1.4) + 1024) {
    throw new DomainError('VALIDATION', 'the attachment is too large', {
      retryable: false,
      details: { reason: 'too_large' },
    });
  }
  return new Uint8Array(Buffer.from(data, 'base64'));
}

function toDto(item: AttachmentRecord): AttachmentDTO {
  return {
    id: item.id,
    messageId: item.messageId,
    threadId: item.threadId,
    name: item.name,
    mimeType: item.mimeType,
    kind: item.kind,
    sizeBytes: item.sizeBytes,
    sha256: item.sha256,
    status: item.status,
    extractedChars: item.extractedChars,
    ...(item.transformed ? { transformed: true } : {}),
    createdAt: new Date(item.createdAt).toISOString(),
  };
}

export function createAttachmentService(deps: AttachmentServiceDeps): AttachmentServiceWithPicker {
  const repo = new AttachmentRepository(deps.driver);
  // Only reconcile records that already existed at startup. A reconnect must
  // leave attachments staged in the current composer alone.
  const startupPending = new Set(deps.driver.all<{ id: string }>(
    "SELECT id FROM attachments WHERE status = 'pending'",
  ).map(({ id }) => id));
  const blobs = new BlobStore(join(deps.blobsDir));
  const now = deps.clock?.now ?? Date.now;
  // Mutable so the composition can inject the native picker after construction.
  let picker: FilePicker | undefined = deps.pickFiles;

  /**
   * Validates one file against the real bytes and stages it. Typed errors are
   * thrown for single-file calls; the batch paths collect per-file failures so
   * one bad file never sinks the rest.
   */
  async function stageFile(threadId: string, file: AttachmentFileInput): Promise<AttachmentRecord> {
    const pending = repo.listPending(threadId);
    if (pending.length >= ATTACHMENT_LIMITS.maxFiles) {
      throw new DomainError('VALIDATION', `at most ${String(ATTACHMENT_LIMITS.maxFiles)} attachments per message`, {
        retryable: false,
        details: { reason: 'too_many' },
      });
    }
    const bytes = base64ToBytes(file.data);
    if (bytes.length === 0) {
      throw new DomainError('VALIDATION', 'the file is empty', { retryable: false, details: { reason: 'empty' } });
    }
    if (bytes.length > ATTACHMENT_LIMITS.maxFileBytes) {
      throw new DomainError(
        'VALIDATION',
        `the attachment exceeds the ${String(Math.floor(ATTACHMENT_LIMITS.maxFileBytes / (1024 * 1024)))} MB limit`,
        { retryable: false, details: { reason: 'too_large' } },
      );
    }
    const inspection = inspectContent(bytes, bytes.length);
    if (!inspection.accepted) {
      throw new DomainError('VALIDATION', 'the file content is not supported', {
        retryable: false,
        details: { reason: inspection.reason ?? 'unsupported' },
      });
    }
    const total = pending.reduce((sum, item) => sum + item.sizeBytes, 0);
    if (total + bytes.length > ATTACHMENT_LIMITS.maxMessageBytes) {
      throw new DomainError('VALIDATION', 'the attachments of this message exceed the total size limit', {
        retryable: false,
        details: { reason: 'too_large' },
      });
    }
    const sha256 = await blobs.put(bytes);
    const id = newEntityId('att');
    // Extraction happens while the bytes are already in hand, so the record
    // says honestly what could be read (extractedChars, transformed) without
    // a second read of the blob later.
    const extracted = extractAttachment(
      {
        id,
        threadId,
        messageId: null,
        name: file.name.slice(0, 255),
        mimeType: inspection.mimeType,
        kind: inspection.kind,
        sizeBytes: bytes.length,
        sha256,
        status: 'pending',
        extractedChars: null,
        transformed: false,
        createdAt: now(),
      },
      bytes,
    );
    const record = repo.stage({
      id,
      threadId,
      name: file.name.slice(0, 255),
      mimeType: inspection.mimeType,
      kind: inspection.kind,
      sizeBytes: bytes.length,
      sha256,
      createdAt: now(),
    });
    if (extracted.text !== null || extracted.transformed) {
      repo.setExtractedChars(record.id, extracted.text?.length ?? null, extracted.transformed);
    }
    return record;
  }

  async function stageFiles(threadId: string, files: readonly AttachmentFileInput[]): Promise<AttachmentRecord[]> {
    const staged: AttachmentRecord[] = [];
    for (const file of files) {
      staged.push(await stageFile(threadId, file));
    }
    return staged;
  }

  /** The record as the service sees it (pending rows included), for tests and handlers. */
  function stagedRecord(attachmentId: string): AttachmentRecord | null {
    return repo.get(attachmentId);
  }

  async function content(attachmentId: string): Promise<Uint8Array> {
    const record = repo.get(attachmentId);
    if (record === null || record.status !== 'ready') {
      throw new DomainError('VALIDATION', 'the attachment is not available');
    }
    return blobs.get(record.sha256);
  }

  function contentSync(attachmentId: string): Uint8Array {
    const item = repo.get(attachmentId);
    if (item === null || item.status === 'deleted') {
      throw new DomainError('VALIDATION', 'the attachment is not available');
    }
    return blobs.getSync(item.sha256);
  }

  const ofMessage = (messageId: string): readonly AttachmentRecord[] =>
    repo.listByMessage(messageId).filter((item) => item.status === 'ready');

  function record(attachmentId: string): AttachmentRecord | null {
    return repo.get(attachmentId);
  }

  async function removeBlobIfUnreferenced(sha256: string): Promise<void> {
    if (!repo.referenced(sha256)) {
      await blobs.removeIfPresent(sha256);
    }
  }

  async function cleanup(): Promise<number> {
    const deleted = repo.listDeleted();
    if (deleted.length === 0) return 0;
    const unreferenced = repo.deleteTombstones(deleted.map((item) => item.id));
    for (const sha256 of new Set(unreferenced)) {
      await blobs.removeIfPresent(sha256);
    }
    return deleted.length;
  }


  const handlers: Record<string, RequestHandler> = {
    [ATTACHMENTS_RECOVER_QUEUE_METHOD]: async (params) => {
      const retained = new Set(attachmentsRecoverQueueParamsSchema.parse(params).ids);
      for (const id of startupPending) {
        startupPending.delete(id);
        if (retained.has(id) || repo.get(id)?.status !== 'pending') continue;
        const deleted = repo.markDeleted(id);
        if (deleted !== null) await removeBlobIfUnreferenced(deleted.sha256);
      }
      return {};
    },
    [ATTACHMENTS_STAGE_METHOD]: async (params) => {
      const parsed = attachmentsStageParamsSchema.parse(params ?? {});
      const files = (params as { files?: unknown }).files;
      if (!Array.isArray(files) || files.length === 0) {
        // Metadata-only staging is not a thing: content must travel with it.
        throw new DomainError('INVALID_REQUEST', 'attachments.stage requires the file content');
      }
      const staged = await stageFiles(parsed.threadId, files as readonly AttachmentFileInput[]);
      return attachmentsStageResultSchema.parse({ staged: staged.map(toDto) });
    },
    [ATTACHMENTS_CONFIRM_METHOD]: (params) => {
      const parsed = attachmentsConfirmParamsSchema.parse(params ?? {});
      const confirmed = repo.confirm(parsed);
      return { attachments: confirmed.map(toDto) };
    },
    [ATTACHMENTS_REMOVE_METHOD]: async (params) => {
      const parsed = attachmentsRemoveParamsSchema.parse(params ?? {});
      const item = repo.get(parsed.id);
      if (item === null) {
        throw new DomainError('VALIDATION', 'the attachment does not exist');
      }
      if (item.status !== 'pending') {
        // Sent attachments are kept: removing their content from history is a
        // privacy action, not a composer action.
        throw new DomainError('VALIDATION', 'only attachments not sent yet can be removed here');
      }
      const deleted = repo.markDeleted(item.id);
      if (deleted !== null) await removeBlobIfUnreferenced(deleted.sha256);
      return { ok: true };
    },
    [ATTACHMENTS_READ_METHOD]: async (params) => {
      const parsed = attachmentsReadParamsSchema.parse(params ?? {});
      const bytes = await content(parsed.id);
      const item = repo.get(parsed.id);
      if (item === null) {
        throw new DomainError('VALIDATION', 'the attachment is not available');
      }
      return { attachment: toDto(item), data: Buffer.from(bytes).toString('base64') };
    },
    [ATTACHMENTS_LIST_BY_MESSAGE_METHOD]: (params) => {
      const parsed = attachmentsListByMessageParamsSchema.parse(params ?? {});
      return { attachments: repo.listByMessage(parsed.messageId).map(toDto) };
    },
    /**
     * The + button (0.0.8, E2): the native dialog runs in main and answers
     * with content. Files the bounds reject are counted and reported, never
     * stored; a cancelled dialog is an empty result, not an error.
     */
    [ATTACHMENTS_PICK_METHOD]: async (params) => {
      const parsed = attachmentsPickParamsSchema.parse(params ?? {});
      if (picker === undefined) {
        throw new DomainError('INVALID_REQUEST', 'no file picker is available in this build');
      }
      const picked = await picker();
      if (picked === null) {
        return { staged: [], skipped: 0 };
      }
      const staged: AttachmentRecord[] = [];
      let skipped = 0;
      for (const file of picked) {
        try {
          staged.push(await stageFile(parsed.threadId, file));
        } catch (error) {
          if (error instanceof DomainError) {
            skipped += 1;
            continue;
          }
          throw error;
        }
      }
      return attachmentsPickResultSchema.parse({ staged: staged.map(toDto), skipped });
    },
    [ATTACHMENTS_IMAGE_METHOD]: async (params) => {
      const parsed = attachmentsImageDataParamsSchema.parse(params ?? {});
      const item = repo.get(parsed.id);
      // Pending (staged, not sent yet) attachments must also preview in the composer.
      if (item === null || !IMAGE_MIME.has(item.mimeType) || (item.status !== 'ready' && item.status !== 'pending')) {
        return { dataUrl: null };
      }
      const bytes = await blobs.get(item.sha256);
      return { dataUrl: `data:${item.mimeType};base64,${Buffer.from(bytes).toString('base64')}` };
    },
  };

  return {
    handlers,
    stageFile,
    stageFiles,
    stagedRecord,
    content,
    contentSync,
    ofMessage,
    record,
    cleanup,
    usage: () => blobs.usage(),
    setFilePicker: (pickFiles) => {
      picker = pickFiles;
    },
  };
}
