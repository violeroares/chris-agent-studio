import { z } from 'zod';
import { entityIdSchema } from './ids';

/**
 * Attachments of a conversation message (CAS 0.0.8, ADR-107). The person
 * attaches files from the composer; CAS copies their content into its managed
 * storage (`<data>/blobs/<sha256>`), persists the metadata here and extracts
 * text only when the model needs it. Attachments the person contributed are
 * distinct from the artifacts an agent produces (`artifacts.ts`).
 *
 * Bounds (E7 defaults, overridable via settings): at most ATTACHMENTS_MAX_FILES
 * per message, ATTACHMENTS_MAX_FILE_BYTES per file and
 * ATTACHMENTS_MAX_MESSAGE_BYTES in total. The Core Host re-validates every
 * limit against the real content; the renderer's claims are never trusted.
 */

export const ATTACHMENTS_MAX_FILES = 8;
export const ATTACHMENTS_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const ATTACHMENTS_MAX_MESSAGE_BYTES = 40 * 1024 * 1024;

/** Content categories CAS handles; everything else is `other`. */
export const ATTACHMENT_KINDS = ['image', 'document', 'other'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * Attachment lifecycle: `ready` is stored and usable; `pending` was staged
 * (copied) but its message was never confirmed (send failed, app closed);
 * `deleted` keeps the metadata row as a tombstone until cleanup removes the
 * blob. Cancelled attachments go straight to `deleted`.
 */
export const ATTACHMENT_STATUSES = ['pending', 'ready', 'deleted'] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];
export const attachmentStatusSchema = z.enum(ATTACHMENT_STATUSES);

export const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** One file as the message shows it. Never carries a local path. */
export const attachmentDtoSchema = z.object({
  id: entityIdSchema,
  /**
   * The message it belongs to; null while it is still staged (`pending`).
   * The DTO keeps the identifier shape of every other row.
   */
  messageId: entityIdSchema.nullable(),
  threadId: entityIdSchema,
  name: z.string().min(1).max(255),
  /** Sniffed from the real content in the Core Host, not taken from the file name. */
  mimeType: z.string().min(3).max(120),
  kind: z.enum(ATTACHMENT_KINDS),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().regex(SHA256_PATTERN),
  status: attachmentStatusSchema,
  /** Text CAS could extract and the model may read (E4); null when there is none. */
  extractedChars: z.number().int().nonnegative().nullable(),
  /** True when the content was reduced or converted before being sent (E3 honesty). */
  transformed: z.boolean().optional(),
  createdAt: z.string().datetime(),
});
export type AttachmentDTO = z.infer<typeof attachmentDtoSchema>;

/**
 * The persisted row (Core Host side). It is not a wire DTO: the content
 * pointer is the hash itself and never crosses the bridge.
 */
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

/** A staged attachment as the bridge sends it: metadata plus real content. */
export const stagedAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().nonnegative(),
  /** base64 of the real content; the Core Host re-validates against the bytes. */
  data: z.string().min(1).max(Math.ceil(ATTACHMENTS_MAX_FILE_BYTES * 1.4) + 1024),
});

export const attachmentsStageParamsSchema = z
  .object({
    threadId: entityIdSchema,
    files: z.array(stagedAttachmentSchema).min(1).max(ATTACHMENTS_MAX_FILES),
  })
  .strict();
export const attachmentsStageResultSchema = z.object({
  staged: z.array(attachmentDtoSchema),
});

/** Marks the staged copies as belonging to a confirmed message (after chat.send). */
export const attachmentsConfirmParamsSchema = z
  .object({
    threadId: entityIdSchema,
    messageId: entityIdSchema,
    ids: z.array(entityIdSchema).min(1).max(ATTACHMENTS_MAX_FILES),
  })
  .strict();
export const attachmentsConfirmResultSchema = z.object({ attachments: z.array(attachmentDtoSchema) });

/** Drops one pending (never-sent) attachment: its blob goes with it when unreferenced. */
export const attachmentsRemoveParamsSchema = z.object({ id: entityIdSchema }).strict();
export const attachmentsRecoverQueueParamsSchema = z.object({ ids: z.array(entityIdSchema) }).strict();

/** The bytes of an attachment, for the model request or the lightbox; only ready ones. */
export const attachmentsReadParamsSchema = z.object({ id: entityIdSchema }).strict();
export const attachmentsReadResultSchema = z.object({
  attachment: attachmentDtoSchema,
  data: z.string(),
});

/** Attachments of one message, newest conversations included. */
export const attachmentsListByMessageParamsSchema = z.object({ messageId: entityIdSchema }).strict();
export const attachmentsListByMessageResultSchema = z.object({ attachments: z.array(attachmentDtoSchema) });

/** The image bytes of an attachment as a data URL for the renderer, when it is an image. */
export const attachmentsImageDataParamsSchema = z.object({ id: entityIdSchema }).strict();
export const attachmentsImageDataResultSchema = z.object({ dataUrl: z.string().nullable() });

/**
 * The native file picker as a bridge method (0.0.8 E2): the Core Host asks
 * main to open the dialog; main answers with content, never with paths (E7).
 * `threadId` only scopes the staging: the Core Host re-validates ownership.
 * A cancelled dialog is `{ staged: [], skipped: 0 }`, never an error.
 */
export const attachmentsPickParamsSchema = z
  .object({ threadId: entityIdSchema })
  .strict();
export const attachmentsPickResultSchema = z.object({
  staged: z.array(attachmentDtoSchema),
  /** Files the content bounds rejected (oversized, unreadable): reported, not stored. */
  skipped: z.number().int().nonnegative().default(0),
});

export const ATTACHMENTS_STAGE_METHOD = 'attachments.stage';
export const ATTACHMENTS_PICK_METHOD = 'attachments.pick';
export const ATTACHMENTS_CONFIRM_METHOD = 'attachments.confirm';
export const ATTACHMENTS_REMOVE_METHOD = 'attachments.remove';
export const ATTACHMENTS_RECOVER_QUEUE_METHOD = 'attachments.recoverQueue';
export const ATTACHMENTS_READ_METHOD = 'attachments.read';
export const ATTACHMENTS_LIST_BY_MESSAGE_METHOD = 'attachments.listByMessage';
export const ATTACHMENTS_IMAGE_METHOD = 'attachments.image';
