/** Deleted content, its copies and what is left of it (E11.1a). */
import { z } from 'zod';
import { entityIdSchema } from './ids';

export const PRIVACY_STATUS_METHOD = 'privacy.status';
export const PRIVACY_DELETE_PREVIEW_METHOD = 'privacy.deletePreview';
export const PRIVACY_CLEANUP_METHOD = 'privacy.cleanup';
export const PRIVACY_DELETE_BACKUP_METHOD = 'privacy.deleteBackup';
export const PRIVACY_CLEAR_REJECTIONS_METHOD = 'privacy.clearRejections';

const count = z.number().int().nonnegative();

export const backupDtoSchema = z.object({
  id: z.string().max(200),
  /** `migration`: database only, taken before a schema change. `cleanup`: database and restore points. */
  kind: z.enum(['migration', 'cleanup']),
  path: z.string().max(2_000),
  createdAt: z.string().datetime(),
  bytes: count,
  restorePoints: count,
});
export type BackupDTO = z.infer<typeof backupDtoSchema>;

export const privacyStatusSchema = z.object({
  /** Conversations deleted by an earlier version that still hold content. */
  cleanup: z.object({ conversations: count, restorePoints: count, approvedMemories: count }),
  rejections: count,
  /** Removed records whose files are still on disk. */
  pendingFiles: count,
  backups: z.array(backupDtoSchema),
});
export type PrivacyStatus = z.infer<typeof privacyStatusSchema>;

export const privacyStatusParamsSchema = z.object({}).strict();
export const privacyDeletePreviewParamsSchema = z.object({ threadId: entityIdSchema }).strict();
export const privacyDeletePreviewSchema = z.object({ forks: count, restorePoints: count, approvedMemories: count });
export type PrivacyDeletePreview = z.infer<typeof privacyDeletePreviewSchema>;

export const privacyCleanupParamsSchema = z
  .object({
    approvedMemories: z.enum(['keep', 'delete']),
    restorePoints: z.enum(['keep', 'delete']),
    backup: z.boolean(),
  })
  .strict();
export type PrivacyCleanupParams = z.infer<typeof privacyCleanupParamsSchema>;
export const privacyCleanupResultSchema = z.object({
  conversations: count,
  backupId: z.string().nullable(),
  filesPending: z.boolean(),
});
export const privacyDeleteBackupParamsSchema = z.object({ id: z.string().min(1).max(200) }).strict();
export const privacyClearRejectionsParamsSchema = z.object({}).strict();
export const privacyOkResultSchema = z.object({ ok: z.literal(true) });
