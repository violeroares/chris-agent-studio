import { z } from 'zod';
import { entityIdSchema } from './ids';
import { modelRefSchema } from './threads';

/**
 * Tool, approval, journal and checkpoint contracts (R3; CONTRATOS-TECNICOS
 * §6, §14, §15; SEGURIDAD §1, §5–§10; MODELO-DATOS "tool_calls", "approvals",
 * "operation_journal", "checkpoints").
 *
 * Everything here is the serializable surface: what crosses the Core Host ↔
 * renderer boundary and what persistence stores. The in-process contract of a
 * tool (`ToolDefinition`) is in `tool-definition.ts`.
 */

export const TOOL_EFFECTS = ['read_fs', 'write_fs', 'exec', 'network', 'destructive', 'external_side_effect'] as const;
export type ToolEffect = (typeof TOOL_EFFECTS)[number];
export const toolEffectSchema = z.enum(TOOL_EFFECTS);

/** SEGURIDAD §1. N3 does not exist before V1; the type keeps the contract honest. */
export const TRUST_LEVELS = ['N1', 'N2', 'N3'] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];
export const trustLevelSchema = z.enum(TRUST_LEVELS);

export const toolNameSchema = z
  .string()
  .min(3)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'expected <namespace>.<tool>');

/**
 * Provider APIs only accept `[a-zA-Z0-9_-]` in function names, so the wire form
 * replaces the namespace dot. The mapping is reversible because tool names
 * never contain a double underscore.
 */
export function toWireToolName(name: string): string {
  return name.replace('.', '__');
}
export function fromWireToolName(wire: string): string {
  return wire.replace('__', '.');
}

/** Tool definition as the model sees it. */
export const modelToolSpecSchema = z.object({
  name: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  description: z.string().max(2_000),
  inputSchema: z.record(z.string(), z.unknown()),
});
export type ModelToolSpec = z.infer<typeof modelToolSpecSchema>;

export const toolInfoSchema = z.object({
  name: toolNameSchema,
  version: z.string(),
  description: z.string(),
  trustLevel: trustLevelSchema,
  effects: z.array(toolEffectSchema),
  idempotent: z.boolean(),
  group: z.enum(['files', 'terminal']),
  source: z.literal('native'),
});
export type ToolInfo = z.infer<typeof toolInfoSchema>;

/** Warnings the approval dialog must show; the renderer localizes the code. */
export const OPERATION_WARNINGS = [
  'n2_full_permissions',
  'network_not_controlled',
  'sensitive_file',
  'hardlink',
  'overwrites_existing',
  'creates_file',
  'no_checkpoint',
  'checkpoint_partial',
  'command_not_read_only',
  'destructive_command',
  'output_may_be_large',
  'critical_removal',
  /** No longer produced (ADR-108); kept so that stored calls of earlier versions can be read. */
  'repeat_done',
  'repeat_uncertain',
] as const;
export type OperationWarning = (typeof OPERATION_WARNINGS)[number];
export const operationWarningSchema = z.enum(OPERATION_WARNINGS);

/** Longest command line a tool accepts. The approval view and command rules must hold all of it. */
export const MAX_COMMAND_CHARS = 8_000;

/** What the user sees (built by the tool, never by the model). */
export const operationViewSchema = z.object({
  title: z.string().max(200),
  target: z.string().max(MAX_COMMAND_CHARS),
  cwd: z.string().max(2_000).nullable(),
  lines: z.array(z.object({ label: z.string().max(80), value: z.string().max(2_000) })).max(24),
  preview: z.string().max(8_000).nullable(),
  /** The preview leaves something out; while the approval waits, the whole change can be asked for. */
  previewTruncated: z.boolean().optional(),
  warnings: z.array(operationWarningSchema).max(16),
});
export type OperationView = z.infer<typeof operationViewSchema>;

export const TOOL_CALL_STATUSES = [
  /** Recorded from the model turn, not started yet (R3.1). */
  'planned',
  /** Never started: the run stopped first (R3.1). */
  'not_executed',
  'pending_approval',
  'running',
  'succeeded',
  'failed',
  'denied',
  'cancelled',
  'unknown',
] as const;
export type ToolCallStatus = (typeof TOOL_CALL_STATUSES)[number];
export const toolCallStatusSchema = z.enum(TOOL_CALL_STATUSES);

/** Reasons the host refused or failed a call (stable codes; text is localized by the UI). */
export const TOOL_ERROR_CODES = [
  'NOT_EXECUTED',
  'UNKNOWN_TOOL',
  'TOOL_DISABLED',
  'INVALID_ARGUMENTS',
  'PATH_DENIED',
  'ACCESS_NOT_GRANTED',
  'POLICY_DENIED',
  'USER_DENIED',
  'APPROVAL_EXPIRED',
  'APPROVAL_MISMATCH',
  'OPERATION_CHANGED',
  'TOOL_FAILED',
  'TIMEOUT',
  'CANCELLED',
  'LIMIT_EXCEEDED',
  'RESULT_UNCERTAIN',
] as const;
export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];
export const toolErrorCodeSchema = z.enum(TOOL_ERROR_CODES);

export const toolCallDtoSchema = z.object({
  id: entityIdSchema,
  runId: entityIdSchema,
  threadId: entityIdSchema,
  seq: z.number().int().nonnegative(),
  providerCallId: z.string().optional(),
  /** Length of the run's answer when the model asked for the call; null for older rows. */
  textOffset: z.number().int().nonnegative().nullable().optional(),
  toolName: z.string().min(1).max(64),
  toolVersion: z.string().max(32),
  trustLevel: trustLevelSchema,
  effects: z.array(toolEffectSchema),
  status: toolCallStatusSchema,
  /** Arguments as received, with file contents replaced by size and hash. */
  inputSummary: z.string().max(4_000),
  view: operationViewSchema.nullable(),
  resultText: z.string().max(8_000).nullable(),
  resultTruncated: z.boolean(),
  errorCode: toolErrorCodeSchema.nullable(),
  approvalId: entityIdSchema.nullable(),
  operationDigest: z.string().max(64).nullable(),
  checkpointId: entityIdSchema.nullable(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
});
export type ToolCallDTO = z.infer<typeof toolCallDtoSchema>;

export const APPROVAL_STATUSES = ['pending', 'allowed', 'denied', 'expired', 'cancelled'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);

export const APPROVAL_DECISIONS = ['allow_once', 'allow_session', 'allow_always', 'deny'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export const approvalDecisionSchema = z.enum(APPROVAL_DECISIONS);

/** An allow rule the user made from an approval (see permissions.ts for the syntax). */
export const permissionRuleDtoSchema = z.object({
  scope: z.enum(['session', 'always']),
  projectId: entityIdSchema,
  rule: z.string(),
});
export type PermissionRuleDTO = z.infer<typeof permissionRuleDtoSchema>;

export const approvalDtoSchema = z.object({
  id: entityIdSchema,
  runId: entityIdSchema,
  threadId: entityIdSchema,
  projectId: entityIdSchema.nullable(),
  toolCallId: entityIdSchema,
  toolName: z.string().max(64),
  toolVersion: z.string().max(32),
  trustLevel: trustLevelSchema,
  effects: z.array(toolEffectSchema),
  view: operationViewSchema,
  operationDigest: z.string().length(64),
  dataLeavesDevice: z.boolean(),
  /** The allow rule a "session" or "always" answer would create; null = only this once. */
  rule: z.string().nullable(),
  status: approvalStatusSchema,
  decision: approvalDecisionSchema.nullable(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  decidedAt: z.string().datetime().nullable(),
});
export type ApprovalDTO = z.infer<typeof approvalDtoSchema>;


export const JOURNAL_OUTCOMES = ['succeeded', 'failed', 'unknown'] as const;
export const journalEntryDtoSchema = z.object({
  id: entityIdSchema,
  runId: entityIdSchema,
  toolCallId: entityIdSchema,
  toolName: z.string().max(64),
  summary: z.string().max(500),
  operationDigest: z.string().length(64),
  idempotent: z.boolean(),
  trustLevel: trustLevelSchema,
  checkpointId: entityIdSchema.nullable(),
  /** `null` while only the intent is recorded. */
  outcome: z.enum(JOURNAL_OUTCOMES).nullable(),
  /** The user closed an uncertain entry (mark done / dismiss). */
  resolution: z.enum(['marked_done', 'dismissed', 'reconciled']).nullable(),
  intentAt: z.string().datetime(),
  outcomeAt: z.string().datetime().nullable(),
});
export type JournalEntryDTO = z.infer<typeof journalEntryDtoSchema>;

export const checkpointDtoSchema = z.object({
  id: entityIdSchema,
  projectId: entityIdSchema.nullable(),
  threadId: entityIdSchema.nullable(),
  runId: entityIdSchema.nullable(),
  folderPath: z.string().max(1_024),
  reason: z.string().max(64),
  fileCount: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  /** false when a limit stopped the snapshot: restoring covers only what was captured. */
  complete: z.boolean(),
  createdAt: z.string().datetime(),
  restoredAt: z.string().datetime().nullable(),
  /** The conversation that made it was deleted; the point is managed on its own. */
  conversationDeleted: z.boolean().optional(),
  /** Copies it needs that are no longer on disk: it cannot restore those files. */
  missingFiles: z.number().int().nonnegative().optional(),
});
export type CheckpointDTO = z.infer<typeof checkpointDtoSchema>;

export const restoreReportSchema = z.object({
  restored: z.array(z.string()),
  removed: z.array(z.string()),
  /** Files not touched: changed after the checkpoint, or no evidence the current content is what the operation left (`unverified`); `force` overrides. */
  skipped: z.array(z.object({ path: z.string(), reason: z.enum(['changed_since', 'unverified', 'path_denied', 'failed']) })),
  /** Files that exist now and did not when a folder snapshot was taken; never deleted. */
  extras: z.array(z.string()),
});
export type RestoreReport = z.infer<typeof restoreReportSchema>;

// ---- Methods ----

export const TOOLS_LIST_METHOD = 'tools.list';
export const TOOLS_STATUS_METHOD = 'tools.status';
export const TOOL_CALLS_LIST_METHOD = 'toolCalls.list';
export const DELEGATIONS_LIST_METHOD = 'delegations.list';
export const delegationPlanTaskSchema = z.object({
  planId: entityIdSchema,
  taskKey: z.string().min(1).max(80),
}).strict();
export const delegationUpdatedPayloadSchema = z.object({ threadId: entityIdSchema, delegationId: z.string() });
export const delegationActivitySchema = z.object({
  id: z.string(),
  parentRunId: entityIdSchema,
  parentCallId: z.string().nullable().optional(),
  createdAt: z.number().nullable().optional(),
  textOffset: z.number().int().nonnegative().nullable().optional(),
  planTask: delegationPlanTaskSchema.nullable().optional(),
  status: z.enum(['queued', 'running', 'completed', 'partial', 'cancelled', 'interrupted', 'failed']),
  task: z.string().nullable(),
  modelRef: modelRefSchema,
  providerName: z.string().nullable(),
  tools: z.array(z.string()).nullable(),
  folders: z.array(z.string()).nullable(),
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  reasoning: z.string(),
  result: z.string().nullable(),
  diagnostic: z.string().nullable().default(null),
  usage: z.object({
    input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number(),
    measured: z.number(), unknown: z.number(),
  }).nullable(),
});
export const delegationsListResultSchema = z.object({ delegations: z.array(delegationActivitySchema) });
export type DelegationActivity = z.infer<typeof delegationActivitySchema>;
export const APPROVALS_LIST_METHOD = 'approvals.list';
export const APPROVALS_DECIDE_METHOD = 'approvals.decide';
export const APPROVALS_CONTENT_METHOD = 'approvals.content';
export const approvalsContentParamsSchema = z.object({ approvalId: entityIdSchema }).strict();
/** Null once the approval no longer waits. */
export const approvalsContentResultSchema = z.object({ content: z.string().nullable() });
export const PERMISSIONS_LIST_METHOD = 'permissions.list';
export const PERMISSIONS_REVOKE_METHOD = 'permissions.revoke';
export const JOURNAL_LIST_METHOD = 'journal.list';
export const JOURNAL_RESOLVE_METHOD = 'journal.resolve';
export const CHECKPOINTS_LIST_METHOD = 'checkpoints.list';
export const CHECKPOINTS_CREATE_METHOD = 'checkpoints.create';
export const CHECKPOINTS_RESTORE_METHOD = 'checkpoints.restore';
export const CHECKPOINTS_DELETE_METHOD = 'checkpoints.delete';
export const CHECKPOINTS_FILES_METHOD = 'checkpoints.files';
export const PROJECTS_SET_FOLDER_ACCESS_METHOD = 'projects.setFolderAccess';
export const PROJECTS_SET_FOLDER_TRUST_METHOD = 'projects.setFolderTrust';

export const toolsListParamsSchema = z.object({}).strict();
export const toolsListResultSchema = z.object({ tools: z.array(toolInfoSchema) });

export const TOOLS_UNAVAILABLE_REASONS = [
  'no_project',
  'no_folders',
  'model_unsupported',
  'model_unknown',
  'agent_disabled',
] as const;
export type ToolsUnavailableReason = (typeof TOOLS_UNAVAILABLE_REASONS)[number];

export const toolsStatusParamsSchema = z
  .object({ threadId: entityIdSchema, modelRef: modelRefSchema.optional() })
  .strict();
export const toolsStatusResultSchema = z.object({
  available: z.boolean(),
  reasons: z.array(z.enum(TOOLS_UNAVAILABLE_REASONS)),
  offeredNames: z.array(z.string()).optional(),
  files: z.boolean(),
  terminal: z.boolean(),
  folders: z.array(z.object({ id: entityIdSchema, path: z.string(), access: z.enum(['read', 'write']) })),
});
export type ToolsStatus = z.infer<typeof toolsStatusResultSchema>;

export const toolCallsListParamsSchema = z.object({ threadId: entityIdSchema }).strict();
export const toolCallsListResultSchema = z.object({ toolCalls: z.array(toolCallDtoSchema) });

export const approvalsListParamsSchema = z
  .object({
    status: approvalStatusSchema.optional(),
    threadId: entityIdSchema.optional(),
    limit: z.number().int().positive().max(500).optional(),
  })
  .strict();
export const approvalsListResultSchema = z.object({ approvals: z.array(approvalDtoSchema) });

/** The renderer chooses only the decision; the rule pattern is derived by the Core Host. */
export const approvalsDecideParamsSchema = z
  .object({ approvalId: entityIdSchema, decision: approvalDecisionSchema })
  .strict();
export const approvalsDecideResultSchema = z.object({ approval: approvalDtoSchema });

export const permissionsListParamsSchema = z.object({ projectId: entityIdSchema.optional() }).strict();
export const permissionsListResultSchema = z.object({ rules: z.array(permissionRuleDtoSchema) });
export const permissionsRevokeParamsSchema = permissionRuleDtoSchema.strict();

export const journalListParamsSchema = z
  .object({
    threadId: entityIdSchema.optional(),
    uncertainOnly: z.boolean().optional(),
    limit: z.number().int().positive().max(500).optional(),
  })
  .strict();
export const journalListResultSchema = z.object({ entries: z.array(journalEntryDtoSchema) });
export const journalResolveParamsSchema = z
  .object({ entryId: entityIdSchema, action: z.enum(['mark_done', 'dismiss']) })
  .strict();
export const journalResolveResultSchema = z.object({ entry: journalEntryDtoSchema });

export const checkpointsListParamsSchema = z
  .object({ projectId: entityIdSchema.optional(), threadId: entityIdSchema.optional(), limit: z.number().int().positive().max(200).optional() })
  .strict();
export const checkpointsListResultSchema = z.object({ checkpoints: z.array(checkpointDtoSchema) });
export const checkpointsCreateParamsSchema = z
  .object({ projectId: entityIdSchema, folderId: entityIdSchema })
  .strict();
export const checkpointsCreateResultSchema = z.object({ checkpoint: checkpointDtoSchema });
export const checkpointsRestoreParamsSchema = z
  .object({ checkpointId: entityIdSchema, force: z.boolean().optional() })
  .strict();
export const checkpointsRestoreResultSchema = z.object({ report: restoreReportSchema });
export const checkpointsDeleteParamsSchema = z.object({ checkpointId: entityIdSchema }).strict();
/** `filesPending`: the point is gone but its copies could not be removed yet; retried at start. */
export const checkpointsDeleteResultSchema = z.object({ filesPending: z.boolean() });
export const checkpointsFilesParamsSchema = z.object({ checkpointId: entityIdSchema }).strict();
export const checkpointFileSchema = z.object({
  path: z.string(),
  /** false: the file did not exist, so restoring removes it. */
  existed: z.boolean(),
  size: z.number().int().nonnegative(),
  missing: z.boolean(),
});
export type CheckpointFile = z.infer<typeof checkpointFileSchema>;
export const checkpointsFilesResultSchema = z.object({ files: z.array(checkpointFileSchema) });

/**
 * Raising a folder to write access needs the user's confirmation in a native
 * dialog opened by `main` (ADR-051: the renderer never fixes access). Lowering
 * to read needs none.
 */
export const projectsSetFolderAccessParamsSchema = z
  .object({ projectId: entityIdSchema, folderId: entityIdSchema, access: z.enum(['read', 'write']) })
  .strict();

/** Revoking is immediate; trusting again is confirmed in a window of `main` (ADR-104). */
export const projectsSetFolderTrustParamsSchema = z
  .object({ projectId: entityIdSchema, folderId: entityIdSchema, trusted: z.boolean() })
  .strict();

// ---- Events ----

export const approvalResolvedPayloadSchema = z.object({
  approvalId: entityIdSchema,
  runId: entityIdSchema,
  threadId: entityIdSchema,
  status: approvalStatusSchema,
  decision: approvalDecisionSchema.nullable(),
});
export type ApprovalResolvedPayload = z.infer<typeof approvalResolvedPayloadSchema>;
