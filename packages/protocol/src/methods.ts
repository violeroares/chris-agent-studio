import {
  PERMISSIONS_GET_SETTINGS_METHOD,
  PERMISSIONS_SET_SETTINGS_METHOD,
  permissionsGetSettingsParamsSchema,
  permissionsSetSettingsParamsSchema,
} from './permissions';
import {
  PRIVACY_STATUS_METHOD,
  PRIVACY_DELETE_PREVIEW_METHOD,
  PRIVACY_CLEANUP_METHOD,
  PRIVACY_DELETE_BACKUP_METHOD,
  PRIVACY_CLEAR_REJECTIONS_METHOD,
  privacyStatusParamsSchema,
  privacyDeletePreviewParamsSchema,
  privacyCleanupParamsSchema,
  privacyDeleteBackupParamsSchema,
  privacyClearRejectionsParamsSchema,
} from './privacy';
import { z } from 'zod';
import { domainErrorDtoSchema } from './domain-errors';
import { CAS_ERROR_CODES } from './errors';
import { entityIdSchema } from './ids';
import {
  chatSendParamsSchema,
  chatSendResultSchema,
  runCancelParamsSchema,
  runYieldParamsSchema,
  runCancelResultSchema,
  runDiscardParamsSchema,
  runResumeParamsSchema,
  runResumeResultSchema,
  runsListParamsSchema,
  runsListResultSchema,
  runActivitySchema,
} from './runs';
import {
  modelsListParamsSchema,
  modelsListResultSchema,
  modelsRefreshParamsSchema,
  providerModelSchema,
  providersDeleteParamsSchema,
  providersListResultSchema,
  providersRemoveCredentialParamsSchema,
  providersSetCredentialParamsSchema,
  providersSetCredentialResultSchema,
  providersTestParamsSchema,
  providersUpsertParamsSchema,
  providersUpsertResultSchema,
  modelsSetToolCallingParamsSchema,
  modelsSetParametersParamsSchema,
  modelsRuntimeParamsSchema,
  modelsLoadParamsSchema,
} from './providers';
import {
  messageDtoSchema,
  replyBoundarySchema,
  messagesListParamsSchema,
  modelRefSchema,
  okResultSchema,
  threadsCreateParamsSchema,
  threadsDeleteParamsSchema,
  threadsGetParamsSchema,
  threadsListParamsSchema,
  threadsRenameParamsSchema,
  threadsSearchParamsSchema,
  threadsAssignParamsSchema,
  threadsForkParamsSchema,
  threadsOrganizeParamsSchema,
  threadSummarySchema,
} from './threads';
import { healthResultSchema } from './models';
import {
  ARTIFACTS_GET_METHOD,
  ARTIFACTS_LIST_METHOD,
  ARTIFACTS_PIN_METHOD,
  ARTIFACTS_REMOVE_METHOD,
  ARTIFACTS_SAVE_METHOD,
  artifactIdParamsSchema,
  artifactsListParamsSchema,
  artifactsPinParamsSchema,
  artifactsSaveParamsSchema,
} from './artifacts';
import { PLAN_LIST_METHOD, planListParamsSchema } from './plan';
import {
  PROFILE_GET_METHOD,
  PROFILE_PICK_AVATAR_METHOD,
  PROFILE_REMOVE_AVATAR_METHOD,
  PROFILE_SET_METHOD,
  profileGetParamsSchema,
  profileSetParamsSchema,
  userProfileSchema,
} from './profile';
import {
  GIT_DIFF_METHOD,
  GIT_STATUS_METHOD,
  GIT_SWITCH_METHOD,
  GIT_WORKTREE_METHOD,
  gitDiffParamsSchema,
  gitStatusParamsSchema,
  gitSwitchParamsSchema,
  gitWorktreeParamsSchema,
} from './git';
import {
  agentsCreateParamsSchema,
  agentsDeleteParamsSchema,
  agentsListParamsSchema,
  agentsUpdateParamsSchema,
  instructionsSchema,
} from './agents';
import {
  projectsAddFolderParamsSchema,
  projectsCreateParamsSchema,
  projectsDeleteParamsSchema,
  projectsListParamsSchema,
  projectsPickFolderParamsSchema,
  projectsRemoveFolderParamsSchema,
  projectsUpdateParamsSchema,
} from './projects';
import {
  memoryCreateParamsSchema,
  memoryDeleteParamsSchema,
  memoryListParamsSchema,
  memoryUpdateParamsSchema,
} from './memory';
import {
  projectDocsCreateParamsSchema,
  projectDocsDeleteParamsSchema,
  projectDocsListParamsSchema,
  projectDocsUpdateParamsSchema,
} from './project-docs';
import {
  projectFileRemoveParamsSchema,
  projectFilesListParamsSchema,
  projectFilesPickParamsSchema,
  projectFolderEntriesParamsSchema,
  projectPinAddParamsSchema,
  projectPinsListParamsSchema,
  projectPinRemoveParamsSchema,
  resourcePreviewParamsSchema,
} from './project-resources';
import {
  approvalsContentParamsSchema,
  approvalsDecideParamsSchema,
  approvalsListParamsSchema,
  checkpointsCreateParamsSchema,
  checkpointsDeleteParamsSchema,
  checkpointsFilesParamsSchema,
  checkpointsListParamsSchema,
  checkpointsRestoreParamsSchema,
  journalListParamsSchema,
  journalResolveParamsSchema,
  permissionsListParamsSchema,
  permissionsRevokeParamsSchema,
  projectsSetFolderAccessParamsSchema,
  projectsSetFolderTrustParamsSchema,
  APPROVALS_CONTENT_METHOD,
  APPROVALS_DECIDE_METHOD,
  APPROVALS_LIST_METHOD,
  CHECKPOINTS_CREATE_METHOD,
  CHECKPOINTS_DELETE_METHOD,
  CHECKPOINTS_FILES_METHOD,
  CHECKPOINTS_LIST_METHOD,
  CHECKPOINTS_RESTORE_METHOD,
  JOURNAL_LIST_METHOD,
  JOURNAL_RESOLVE_METHOD,
  PERMISSIONS_LIST_METHOD,
  PERMISSIONS_REVOKE_METHOD,
  PROJECTS_SET_FOLDER_ACCESS_METHOD,
  PROJECTS_SET_FOLDER_TRUST_METHOD,
  TOOLS_LIST_METHOD,
  TOOLS_STATUS_METHOD,
  TOOL_CALLS_LIST_METHOD,
  DELEGATIONS_LIST_METHOD,
  toolCallsListParamsSchema,
  toolsListParamsSchema,
  toolsStatusParamsSchema,
} from './tools';
import {
  compactionsListParamsSchema,
  contextCancelCompactParamsSchema,
  contextCompactParamsSchema,
  contextGetParamsSchema,
} from './context';
import {
  ATTACHMENTS_STAGE_METHOD,
  ATTACHMENTS_PICK_METHOD,
  ATTACHMENTS_CONFIRM_METHOD,
  ATTACHMENTS_REMOVE_METHOD,
  ATTACHMENTS_RECOVER_QUEUE_METHOD,
  ATTACHMENTS_READ_METHOD,
  ATTACHMENTS_LIST_BY_MESSAGE_METHOD,
  ATTACHMENTS_IMAGE_METHOD,
  attachmentsStageParamsSchema,
  attachmentsPickParamsSchema,
  attachmentsConfirmParamsSchema,
  attachmentsRemoveParamsSchema,
  attachmentsRecoverQueueParamsSchema,
  attachmentsReadParamsSchema,
  attachmentsListByMessageParamsSchema,
  attachmentsImageDataParamsSchema,
} from './attachments';

export const APP_INFO_METHOD = 'app.info';
export const SETTINGS_GET_METHOD = 'settings.get';
export const SETTINGS_SET_METHOD = 'settings.set';

export const APP_READY_EVENT = 'app.ready';

// R1 methods (ROADMAP §R1; CONTRATOS-TECNICOS §2 initial method list).
export const THREADS_CREATE_METHOD = 'threads.create';
export const THREADS_LIST_METHOD = 'threads.list';
export const THREADS_SEARCH_METHOD = 'threads.search';
export const THREADS_GET_METHOD = 'threads.get';
export const THREADS_RENAME_METHOD = 'threads.rename';
export const THREADS_DELETE_METHOD = 'threads.delete';
export const MESSAGES_LIST_METHOD = 'messages.list';
export const CHAT_SEND_METHOD = 'chat.send';
export const RUN_CANCEL_METHOD = 'run.cancel';
/** "Send now": the run closes after the step in progress, so what was written can follow. */
export const RUN_YIELD_METHOD = 'run.yield';
export const RUN_RESUME_METHOD = 'run.resume';
export const RUN_DISCARD_METHOD = 'run.discard';
/** Run discovery by thread/status (R1 block 6: interrupted-run recovery UI). */
export const RUNS_LIST_METHOD = 'runs.list';
export const PROVIDERS_LIST_METHOD = 'providers.list';
export const PROVIDERS_UPSERT_METHOD = 'providers.upsert';
export const PROVIDERS_DELETE_METHOD = 'providers.delete';
export const PROVIDERS_SET_CREDENTIAL_METHOD = 'providers.setCredential';
export const PROVIDERS_REMOVE_CREDENTIAL_METHOD = 'providers.removeCredential';
export const PROVIDERS_TEST_METHOD = 'providers.test';
export const MODELS_LIST_METHOD = 'models.list';
export const MODELS_REFRESH_METHOD = 'models.refresh';

// R2 methods (ROADMAP §R2).
export const AGENTS_LIST_METHOD = 'agents.list';
export const AGENTS_CREATE_METHOD = 'agents.create';
export const AGENTS_UPDATE_METHOD = 'agents.update';
export const AGENTS_DELETE_METHOD = 'agents.delete';
export const PROJECTS_LIST_METHOD = 'projects.list';
export const PROJECTS_CREATE_METHOD = 'projects.create';
export const PROJECTS_UPDATE_METHOD = 'projects.update';
export const PROJECTS_DELETE_METHOD = 'projects.delete';
export const PROJECTS_PICK_FOLDER_METHOD = 'projects.pickFolder';
export const PROJECTS_ADD_FOLDER_METHOD = 'projects.addFolder';
export const PROJECTS_REMOVE_FOLDER_METHOD = 'projects.removeFolder';
export const THREADS_ASSIGN_METHOD = 'threads.assign';
export const THREADS_ORGANIZE_METHOD = 'threads.organize';
export const THREADS_FORK_METHOD = 'threads.fork';
export const MEMORY_LIST_METHOD = 'memory.list';
export const MEMORY_CREATE_METHOD = 'memory.create';
export const MEMORY_UPDATE_METHOD = 'memory.update';
export const MEMORY_DELETE_METHOD = 'memory.delete';
export const PROJECT_DOCS_LIST_METHOD = 'projectDocs.list';
export const PROJECT_DOCS_CREATE_METHOD = 'projectDocs.create';
export const PROJECT_DOCS_UPDATE_METHOD = 'projectDocs.update';
export const PROJECT_DOCS_DELETE_METHOD = 'projectDocs.delete';
// Project context resources: pins, browsing of granted folders, previews and
// incorporated files (the project space's Contexto tab).
export const PROJECT_PINS_LIST_METHOD = 'projectPins.list';
export const PROJECT_PINS_ADD_METHOD = 'projectPins.add';
export const PROJECT_PINS_REMOVE_METHOD = 'projectPins.remove';
export const PROJECT_FOLDER_ENTRIES_METHOD = 'projectFolders.entries';
export const RESOURCE_PREVIEW_METHOD = 'projectResources.preview';
export const PROJECT_FILES_LIST_METHOD = 'projectFiles.list';
export const PROJECT_FILES_PICK_METHOD = 'projectFiles.pick';
export const PROJECT_FILES_REMOVE_METHOD = 'projectFiles.remove';
export const CONTEXT_GET_METHOD = 'context.get';
export const CONTEXT_COMPACT_METHOD = 'context.compact';
export const CONTEXT_CANCEL_COMPACT_METHOD = 'context.cancelCompact';
export const COMPACTIONS_LIST_METHOD = 'compactions.list';

// 0.0.8: conversation attachments (methods and schemas live in ./attachments).
export {
  ATTACHMENTS_STAGE_METHOD,
  ATTACHMENTS_PICK_METHOD,
  ATTACHMENTS_CONFIRM_METHOD,
  ATTACHMENTS_REMOVE_METHOD,
  ATTACHMENTS_RECOVER_QUEUE_METHOD,
  ATTACHMENTS_READ_METHOD,
  ATTACHMENTS_LIST_BY_MESSAGE_METHOD,
  ATTACHMENTS_IMAGE_METHOD,
};

// R3 methods (tools, approvals, journal and checkpoints are in tools.ts).
export const MODELS_SET_TOOL_CALLING_METHOD = 'models.setToolCalling';
export const MODELS_SET_PARAMETERS_METHOD = 'models.setParameters';
export const MODELS_RUNTIME_METHOD = 'models.runtime';
export const MODELS_LOAD_METHOD = 'models.load';
export const MODELS_UNLOAD_METHOD = 'models.unload';

export const appInfoParamsSchema = z.object({}).strict();
export const appInfoResultSchema = z.object({
  name: z.string(),
  version: z.string(),
  protocol: z.number().int().positive(),
  /** Present only in a development run, which keeps its own profile. */
  development: z.literal(true).optional(),
});

export const settingsKeySchema = z.enum([
  'theme',
  'lang',
  'mode',
  'uiFont',
  'responseFont',
  'zoom',
  'chatWidth',
  'motion',
  'contrast',
  'codeFont',
  'codeFontSize',
  'sidebarWidth',
  'sidebarCollapsed',
  // R1-UX.1 (audit §5): the last globally valid model selection; restored
  // at startup and re-validated by the composer (enabled provider + listed
  // model). Not an appearance key — stored here because the settings table
  // is key-generic and needs no migration.
  'selectedModel',
  // R2: user-wide instructions sent with every conversation.
  'globalInstructions',
  // V2.5 (E10): who the person is; written through profile.set.
  'userProfile',
  // V2.5 (UX-16): share of the window at which compaction starts; only lower than the policy.
  'compactionThreshold',
]);
export type SettingsKey = z.infer<typeof settingsKeySchema>;

/**
 * Appearance preference contracts (R0-UX.2). The settings table is
 * key-generic (settings-repository.ts), so adding keys needs no SQL
 * migration; older databases simply return null and the renderer falls
 * back to the documented defaults (@cas/ui APPEARANCE_DEFAULTS).
 */

/** Application zoom presets in percent; 100 is the default. */
export const ZOOM_LEVELS = [80, 90, 100, 110, 125, 150] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];

export const zoomSchema = z.union([
  z.literal(80),
  z.literal(90),
  z.literal(100),
  z.literal(110),
  z.literal(125),
  z.literal(150),
]);

/** Interface/response font roles share the same option ids (system fonts). */
export const uiFontSchema = z.enum(['default', 'system', 'serif']);
export type UiFontId = z.infer<typeof uiFontSchema>;

export const codeFontSchema = z.enum(['default', 'system', 'consolas']);
export type CodeFontId = z.infer<typeof codeFontSchema>;

export const chatWidthSchema = z.enum(['narrow', 'normal', 'wide']);
export type ChatWidth = z.infer<typeof chatWidthSchema>;

export const motionSchema = z.enum(['system', 'normal', 'reduced']);
export type MotionPref = z.infer<typeof motionSchema>;

export const contrastSchema = z.enum(['system', 'normal', 'high']);
export type ContrastPref = z.infer<typeof contrastSchema>;

/** Code font size in px (contract for the R9 Code mode; previewed in Settings). */
export const codeFontSizeSchema = z.number().int().min(11).max(20);

/** Sidebar width bounds mirror @cas/ui LAYOUT (200-420 px, default 264). */
export const sidebarWidthSchema = z.number().int().min(200).max(420);
export const sidebarCollapsedSchema = z.boolean();

export const settingsValueSchemas = {
  theme: z.enum(['light', 'dark', 'auto']),
  lang: z.enum(['es', 'en', 'auto']),
  /**
   * The selected mode. Since CAS 0.0.15 there are two modes (chat, code);
   * 'work' is kept as a LEGACY value so a preference persisted by earlier
   * versions still parses — the renderer classifies it into Chat — while new
   * writes only ever use 'chat' or 'code'. See threads.ts THREAD_MODES.
   */
  mode: z.enum(['chat', 'work', 'code']),
  uiFont: uiFontSchema,
  responseFont: uiFontSchema,
  zoom: zoomSchema,
  chatWidth: chatWidthSchema,
  motion: motionSchema,
  contrast: contrastSchema,
  codeFont: codeFontSchema,
  codeFontSize: codeFontSizeSchema,
  sidebarWidth: sidebarWidthSchema,
  sidebarCollapsed: sidebarCollapsedSchema,
  selectedModel: modelRefSchema,
  globalInstructions: instructionsSchema,
  compactionThreshold: z.union([z.literal(50), z.literal(60), z.literal(70), z.literal(80)]),
  userProfile: userProfileSchema,
} as const;

export const settingsValueSchema = z.union([
  settingsValueSchemas.theme,
  settingsValueSchemas.lang,
  settingsValueSchemas.mode,
  settingsValueSchemas.uiFont,
  settingsValueSchemas.responseFont,
  settingsValueSchemas.zoom,
  settingsValueSchemas.chatWidth,
  settingsValueSchemas.motion,
  settingsValueSchemas.contrast,
  settingsValueSchemas.codeFont,
  settingsValueSchemas.codeFontSize,
  settingsValueSchemas.sidebarWidth,
  settingsValueSchemas.sidebarCollapsed,
  settingsValueSchemas.selectedModel,
  settingsValueSchemas.globalInstructions,
  settingsValueSchemas.compactionThreshold,
  settingsValueSchemas.userProfile,
]);
export type SettingsValue = z.infer<typeof settingsValueSchema>;

export const settingsGetParamsSchema = z.object({ key: settingsKeySchema }).strict();
export const settingsGetResultSchema = z.object({
  key: settingsKeySchema,
  value: settingsValueSchema.nullable(),
});

export const settingsSetParamsSchema = z
  .object({ key: settingsKeySchema, value: settingsValueSchema })
  .strict()
  .refine((params) => settingsValueSchemas[params.key].safeParse(params.value).success, {
    message: 'value does not match the schema of key',
    path: ['value'],
  });
export const settingsSetResultSchema = z.object({ ok: z.literal(true) });

export const appReadyPayloadSchema = z.object({
  startedAt: z.string().datetime(),
});
export type AppReadyPayload = z.infer<typeof appReadyPayloadSchema>;

// ---- R1 result schemas (renderer-side validation of responses) ----

export const threadsCreateResultSchema = z.object({ thread: threadSummarySchema });
export const threadsListResultSchema = z.object({ threads: z.array(threadSummarySchema) });
export const threadsGetResultSchema = z.object({ thread: threadSummarySchema });
export const threadsRenameResultSchema = okResultSchema;
export const threadsDeleteResultSchema = okResultSchema;
export const threadsAssignResultSchema = z.object({ thread: threadSummarySchema });
export const messagesListResultSchema = z.object({
  messages: z.array(messageDtoSchema),
  cancellations: z.array(z.object({ runId: entityIdSchema, triggerMessageId: entityIdSchema })).default([]),
  /** Failed runs of the shown turns, so the cause stays next to the turn after a reload. */
  failures: z
    .array(z.object({ runId: entityIdSchema, triggerMessageId: entityIdSchema, error: domainErrorDtoSchema }))
    .default([]),
  /** The latest run was cancelled without confirming that its operation ended. */
  unconfirmed: z.array(z.object({ runId: entityIdSchema, stillRunning: z.boolean() })).default([]),
  active: z.object({
    runId: entityIdSchema,
    ref: modelRefSchema,
    text: z.string(),
    reasoning: z.string(),
    boundaries: z.array(replyBoundarySchema).optional(),
    needsReconciliation: z.boolean(),
    startedAt: z.string().datetime().optional(),
    /** Cancellation was requested and an operation is still finishing. */
    cancelling: z.boolean().optional(),
    /** What the current inference is doing, for a view that missed the events. */
    activity: runActivitySchema.optional(),
  }).nullable().default(null),
});
export const providersDeleteResultSchema = okResultSchema;
export const providersRemoveCredentialResultSchema = okResultSchema;
export const providersTestResultSchema = healthResultSchema;
export const modelsRefreshResultSchema = z.object({ models: z.array(providerModelSchema) });
export const runDiscardResultSchema = okResultSchema;
export { runsListResultSchema };

export {
  chatSendParamsSchema,
  chatSendResultSchema,
  runCancelParamsSchema,
  runCancelResultSchema,
  runDiscardParamsSchema,
  runResumeParamsSchema,
  runResumeResultSchema,
  runsListParamsSchema,
  modelsListParamsSchema,
  modelsListResultSchema,
  modelsRefreshParamsSchema,
  providersDeleteParamsSchema,
  providersListResultSchema,
  providersRemoveCredentialParamsSchema,
  providersSetCredentialParamsSchema,
  providersSetCredentialResultSchema,
  providersTestParamsSchema,
  providersUpsertParamsSchema,
  providersUpsertResultSchema,
  messagesListParamsSchema,
  threadsCreateParamsSchema,
  threadsDeleteParamsSchema,
  threadsGetParamsSchema,
  threadsListParamsSchema,
  threadsRenameParamsSchema,
  threadsSearchParamsSchema,
  threadsAssignParamsSchema,
  threadsForkParamsSchema,
  threadsOrganizeParamsSchema,
};

export const METHOD_PARAMS_SCHEMAS = {
  [PLAN_LIST_METHOD]: planListParamsSchema,
  [ARTIFACTS_LIST_METHOD]: artifactsListParamsSchema,
  [ARTIFACTS_GET_METHOD]: artifactIdParamsSchema,
  [ARTIFACTS_SAVE_METHOD]: artifactsSaveParamsSchema,
  [ARTIFACTS_PIN_METHOD]: artifactsPinParamsSchema,
  [ARTIFACTS_REMOVE_METHOD]: artifactIdParamsSchema,
  [PROFILE_GET_METHOD]: profileGetParamsSchema,
  [PROFILE_SET_METHOD]: profileSetParamsSchema,
  [PROFILE_PICK_AVATAR_METHOD]: profileGetParamsSchema,
  [PROFILE_REMOVE_AVATAR_METHOD]: profileGetParamsSchema,
  [GIT_STATUS_METHOD]: gitStatusParamsSchema,
  [GIT_DIFF_METHOD]: gitDiffParamsSchema,
  [GIT_SWITCH_METHOD]: gitSwitchParamsSchema,
  [GIT_WORKTREE_METHOD]: gitWorktreeParamsSchema,
  [APP_INFO_METHOD]: appInfoParamsSchema,
  [SETTINGS_GET_METHOD]: settingsGetParamsSchema,
  [SETTINGS_SET_METHOD]: settingsSetParamsSchema,
  [THREADS_CREATE_METHOD]: threadsCreateParamsSchema,
  [THREADS_LIST_METHOD]: threadsListParamsSchema,
  [THREADS_SEARCH_METHOD]: threadsSearchParamsSchema,
  [THREADS_GET_METHOD]: threadsGetParamsSchema,
  [THREADS_RENAME_METHOD]: threadsRenameParamsSchema,
  [THREADS_DELETE_METHOD]: threadsDeleteParamsSchema,
  [THREADS_ORGANIZE_METHOD]: threadsOrganizeParamsSchema,
  [THREADS_FORK_METHOD]: threadsForkParamsSchema,
  [MESSAGES_LIST_METHOD]: messagesListParamsSchema,
  [CHAT_SEND_METHOD]: chatSendParamsSchema,
  [RUN_CANCEL_METHOD]: runCancelParamsSchema,
  [RUN_YIELD_METHOD]: runYieldParamsSchema,
  [RUN_RESUME_METHOD]: runResumeParamsSchema,
  [RUN_DISCARD_METHOD]: runDiscardParamsSchema,
  [RUNS_LIST_METHOD]: runsListParamsSchema,
  [PROVIDERS_LIST_METHOD]: z.object({}).strict(),
  [PROVIDERS_UPSERT_METHOD]: providersUpsertParamsSchema,
  [PROVIDERS_DELETE_METHOD]: providersDeleteParamsSchema,
  [PROVIDERS_SET_CREDENTIAL_METHOD]: providersSetCredentialParamsSchema,
  [PROVIDERS_REMOVE_CREDENTIAL_METHOD]: providersRemoveCredentialParamsSchema,
  [PROVIDERS_TEST_METHOD]: providersTestParamsSchema,
  [MODELS_LIST_METHOD]: modelsListParamsSchema,
  [MODELS_REFRESH_METHOD]: modelsRefreshParamsSchema,
  [AGENTS_LIST_METHOD]: agentsListParamsSchema,
  [AGENTS_CREATE_METHOD]: agentsCreateParamsSchema,
  [AGENTS_UPDATE_METHOD]: agentsUpdateParamsSchema,
  [AGENTS_DELETE_METHOD]: agentsDeleteParamsSchema,
  [PROJECTS_LIST_METHOD]: projectsListParamsSchema,
  [PROJECTS_CREATE_METHOD]: projectsCreateParamsSchema,
  [PROJECTS_UPDATE_METHOD]: projectsUpdateParamsSchema,
  [PROJECTS_DELETE_METHOD]: projectsDeleteParamsSchema,
  [PROJECTS_PICK_FOLDER_METHOD]: projectsPickFolderParamsSchema,
  [PROJECTS_ADD_FOLDER_METHOD]: projectsAddFolderParamsSchema,
  [PROJECTS_REMOVE_FOLDER_METHOD]: projectsRemoveFolderParamsSchema,
  [THREADS_ASSIGN_METHOD]: threadsAssignParamsSchema,
  [MEMORY_LIST_METHOD]: memoryListParamsSchema,
  [MEMORY_CREATE_METHOD]: memoryCreateParamsSchema,
  [MEMORY_UPDATE_METHOD]: memoryUpdateParamsSchema,
  [MEMORY_DELETE_METHOD]: memoryDeleteParamsSchema,
  [PROJECT_DOCS_LIST_METHOD]: projectDocsListParamsSchema,
  [PROJECT_DOCS_CREATE_METHOD]: projectDocsCreateParamsSchema,
  [PROJECT_DOCS_UPDATE_METHOD]: projectDocsUpdateParamsSchema,
  [PROJECT_DOCS_DELETE_METHOD]: projectDocsDeleteParamsSchema,
  [PROJECT_PINS_LIST_METHOD]: projectPinsListParamsSchema,
  [PROJECT_PINS_ADD_METHOD]: projectPinAddParamsSchema,
  [PROJECT_PINS_REMOVE_METHOD]: projectPinRemoveParamsSchema,
  [PROJECT_FOLDER_ENTRIES_METHOD]: projectFolderEntriesParamsSchema,
  [RESOURCE_PREVIEW_METHOD]: resourcePreviewParamsSchema,
  [PROJECT_FILES_LIST_METHOD]: projectFilesListParamsSchema,
  [PROJECT_FILES_PICK_METHOD]: projectFilesPickParamsSchema,
  [PROJECT_FILES_REMOVE_METHOD]: projectFileRemoveParamsSchema,
  [CONTEXT_GET_METHOD]: contextGetParamsSchema,
  [CONTEXT_COMPACT_METHOD]: contextCompactParamsSchema,
  [CONTEXT_CANCEL_COMPACT_METHOD]: contextCancelCompactParamsSchema,
  [COMPACTIONS_LIST_METHOD]: compactionsListParamsSchema,
  [MODELS_SET_TOOL_CALLING_METHOD]: modelsSetToolCallingParamsSchema,
  [MODELS_SET_PARAMETERS_METHOD]: modelsSetParametersParamsSchema,
  [MODELS_RUNTIME_METHOD]: modelsRuntimeParamsSchema,
  [MODELS_LOAD_METHOD]: modelsLoadParamsSchema,
  [MODELS_UNLOAD_METHOD]: modelsLoadParamsSchema,
  [TOOLS_LIST_METHOD]: toolsListParamsSchema,
  [TOOLS_STATUS_METHOD]: toolsStatusParamsSchema,
  [TOOL_CALLS_LIST_METHOD]: toolCallsListParamsSchema,
  [DELEGATIONS_LIST_METHOD]: toolCallsListParamsSchema,
  [APPROVALS_LIST_METHOD]: approvalsListParamsSchema,
  [APPROVALS_CONTENT_METHOD]: approvalsContentParamsSchema,
  [APPROVALS_DECIDE_METHOD]: approvalsDecideParamsSchema,
  [PERMISSIONS_LIST_METHOD]: permissionsListParamsSchema,
  [PERMISSIONS_REVOKE_METHOD]: permissionsRevokeParamsSchema,
  [PERMISSIONS_GET_SETTINGS_METHOD]: permissionsGetSettingsParamsSchema,
  [PERMISSIONS_SET_SETTINGS_METHOD]: permissionsSetSettingsParamsSchema,
  [JOURNAL_LIST_METHOD]: journalListParamsSchema,
  [JOURNAL_RESOLVE_METHOD]: journalResolveParamsSchema,
  [CHECKPOINTS_LIST_METHOD]: checkpointsListParamsSchema,
  [CHECKPOINTS_CREATE_METHOD]: checkpointsCreateParamsSchema,
  [CHECKPOINTS_RESTORE_METHOD]: checkpointsRestoreParamsSchema,
  [CHECKPOINTS_DELETE_METHOD]: checkpointsDeleteParamsSchema,
  [CHECKPOINTS_FILES_METHOD]: checkpointsFilesParamsSchema,
  [PROJECTS_SET_FOLDER_ACCESS_METHOD]: projectsSetFolderAccessParamsSchema,
  [PROJECTS_SET_FOLDER_TRUST_METHOD]: projectsSetFolderTrustParamsSchema,
  [PRIVACY_STATUS_METHOD]: privacyStatusParamsSchema,
  [PRIVACY_DELETE_PREVIEW_METHOD]: privacyDeletePreviewParamsSchema,
  [PRIVACY_CLEANUP_METHOD]: privacyCleanupParamsSchema,
  [PRIVACY_DELETE_BACKUP_METHOD]: privacyDeleteBackupParamsSchema,
  [PRIVACY_CLEAR_REJECTIONS_METHOD]: privacyClearRejectionsParamsSchema,
  [ATTACHMENTS_STAGE_METHOD]: attachmentsStageParamsSchema,
  [ATTACHMENTS_PICK_METHOD]: attachmentsPickParamsSchema,
  [ATTACHMENTS_CONFIRM_METHOD]: attachmentsConfirmParamsSchema,
  [ATTACHMENTS_REMOVE_METHOD]: attachmentsRemoveParamsSchema,
  [ATTACHMENTS_RECOVER_QUEUE_METHOD]: attachmentsRecoverQueueParamsSchema,
  [ATTACHMENTS_READ_METHOD]: attachmentsReadParamsSchema,
  [ATTACHMENTS_LIST_BY_MESSAGE_METHOD]: attachmentsListByMessageParamsSchema,
  [ATTACHMENTS_IMAGE_METHOD]: attachmentsImageDataParamsSchema,
} as const satisfies Record<string, z.ZodType>;

export type KnownMethod = keyof typeof METHOD_PARAMS_SCHEMAS;

export const CAS_ERROR_CODE_VALUES = CAS_ERROR_CODES;
export const bridgeAttemptSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const bridgePortDataSchema = z.object({ attempt: bridgeAttemptSchema, sessionId: bridgeAttemptSchema }).strict();
export const bridgeDisconnectDataSchema = z.object({ sessionId: bridgeAttemptSchema, reason: z.string().max(200) }).strict();
