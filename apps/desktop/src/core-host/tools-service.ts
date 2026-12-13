import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { PlanService, ToolHost, effectivePermissions, wideningChanges, type CheckpointPort, type ToolScope, type ToolScopePort, type LoggerPort, type ClockPort, type StudioEventBus } from '@cas/core';
import {
  APPROVALS_CONTENT_METHOD,
  APPROVALS_DECIDE_METHOD,
  approvalsContentParamsSchema,
  APPROVALS_LIST_METHOD,
  CHECKPOINTS_CREATE_METHOD,
  CHECKPOINTS_DELETE_METHOD,
  CHECKPOINTS_FILES_METHOD,
  CHECKPOINTS_LIST_METHOD,
  CHECKPOINTS_RESTORE_METHOD,
  DEFAULT_AGENT_TOOL_POLICY,
  DomainError,
  JOURNAL_LIST_METHOD,
  JOURNAL_RESOLVE_METHOD,
  PERMISSIONS_GET_SETTINGS_METHOD,
  PERMISSIONS_LIST_METHOD,
  PERMISSIONS_SET_SETTINGS_METHOD,
  permissionsGetSettingsParamsSchema,
  permissionsSetSettingsParamsSchema,
  type PermissionScope,
  PERMISSIONS_REVOKE_METHOD,
  PROJECTS_SET_FOLDER_ACCESS_METHOD,
  PLAN_LIST_METHOD,
  ARTIFACTS_GET_METHOD,
  ARTIFACTS_LIST_METHOD,
  ARTIFACTS_PIN_METHOD,
  ARTIFACTS_REMOVE_METHOD,
  ARTIFACTS_SAVE_METHOD,
  artifactIdParamsSchema,
  artifactsPinParamsSchema,
  artifactsSaveParamsSchema,
  planListParamsSchema,
  TOOLS_LIST_METHOD,
  TOOLS_STATUS_METHOD,
  TOOL_CALLS_LIST_METHOD,
  approvalsDecideParamsSchema,
  approvalsListParamsSchema,
  checkpointsCreateParamsSchema,
  checkpointsDeleteParamsSchema,
  checkpointsFilesParamsSchema,
  checkpointsListParamsSchema,
  checkpointsRestoreParamsSchema,
  journalListParamsSchema,
  journalResolveParamsSchema,
  newEntityId,
  permissionsListParamsSchema,
  permissionsRevokeParamsSchema,
  projectsSetFolderAccessParamsSchema,
  toolCallsListParamsSchema,
  toolsStatusParamsSchema,
  type EffectivePermissions,
  type GrantedFolder,
  type ModelRef,
  type ToolsStatus,
  type ToolsUnavailableReason,
} from '@cas/protocol';
import {
  AgentRepository,
  ApprovalRepository,
  CheckpointRepository,
  JournalRepository,
  PermissionSettingsRepository,
  PlanRepository,
  ArtifactRepository,
  ProjectRepository,
  ThreadRepository,
  ToolCallRepository,
  type SqlDriver,
  withTransaction,
} from '@cas/persistence';
import { CheckpointService, ProcessSupervisor, createFileTools, createTerminalTool } from '@cas/tools';
import type { RequestHandler } from './composition';
import type { ToolCallingSupport } from './provider-registry';

/** Checkpoints kept per project; older ones are deleted with their snapshot files. */
export const CHECKPOINT_RETENTION = 50;

/** Native confirmation (main) before a folder gets write access: the renderer cannot raise it alone. */
export type WriteAccessConfirmer = (info: {
  readonly projectName: string;
  readonly folderPath: string;
  /** What a write will need once granted, under the permissions in force. */
  readonly writes: 'allow' | 'ask' | 'deny';
}) => Promise<boolean>;

/** Native confirmation before a change that widens what agents may do (UX-06). */
export type PermissionConfirmer = (info: {
  readonly scope: PermissionScope;
  readonly name: string;
  readonly changes: readonly string[];
}) => Promise<boolean>;

export interface ToolsServiceOptions {
  readonly driver: SqlDriver;
  readonly bus: StudioEventBus;
  readonly logger?: LoggerPort;
  readonly clock?: ClockPort;
  /** Where checkpoint snapshots live (inside the app data directory). */
  readonly checkpointsDir: string;
  /** Locations of the app itself that tools can never reach. */
  readonly protectedRoots: readonly string[];
  readonly confirmWriteAccess?: WriteAccessConfirmer;
  readonly confirmPermissions?: PermissionConfirmer;
  readonly toolSupport: (modelRef: ModelRef) => Promise<ToolCallingSupport>;
}

/** How the project stands on edits, for the dialog that grants write access to a folder. */
const writesOf = ({ mode, rules }: EffectivePermissions): 'allow' | 'ask' | 'deny' =>
  rules.deny.includes('Edit') ? 'deny' : rules.ask.includes('Edit') || mode === 'manual' ? 'ask' : 'allow';

const sha256Hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export function createToolsService(options: ToolsServiceOptions) {
  const { driver } = options;
  const projects = new ProjectRepository(driver);
  const agents = new AgentRepository(driver);
  const threads = new ThreadRepository(driver);
  const toolCalls = new ToolCallRepository(driver);
  const approvals = new ApprovalRepository(driver);
  const journal = new JournalRepository(driver);
  const plans = new PlanService(new PlanRepository(driver), { now: () => Date.now() }, () => newEntityId('pln'));
  const artifacts = new ArtifactRepository(driver);
  const found = (id: string) => {
    const entry = artifacts.get(id);
    if (entry === null) throw new DomainError('VALIDATION', 'that artifact no longer exists');
    return entry;
  };
  const settings = new PermissionSettingsRepository(driver);
  const layersFor = (projectId: string | null, agentId: string | null) => ({
    global: settings.get('global'),
    project: projectId === null ? {} : settings.get('project', projectId),
    agent: agentId === null ? {} : settings.get('agent', agentId),
  });
  const checkpointRepo = new CheckpointRepository(driver);
  const snapshots = new CheckpointService(options.checkpointsDir);
  const supervisor = new ProcessSupervisor();
  const protectedRoots = [...options.protectedRoots, options.checkpointsDir];

  const scopes: ToolScopePort = {
    resolve(threadId): ToolScope {
      const thread = threads.get(threadId);
      const project = thread?.projectId ? projects.get(thread.projectId) : null;
      const agent = thread?.agentId ? agents.get(thread.agentId) : null;
      return {
        projectId: project?.id ?? null,
        agentId: agent?.id ?? null,
        folders: (project?.folders ?? []).filter((folder) => folder.trusted).map<GrantedFolder>((folder) => ({ id: folder.id, path: folder.path, access: folder.access })),
        policy: agent?.toolPolicy ?? DEFAULT_AGENT_TOOL_POLICY,
        permissions: layersFor(project?.id ?? null, agent?.id ?? null),
      };
    },
  };

  /** Removes a point and its copies; what cannot be removed now stays recorded and is retried. */
  async function removeFiles(id: string): Promise<boolean> {
    try {
      await snapshots.remove(id);
      checkpointRepo.filesRemoved(id);
      return true;
    } catch {
      options.logger?.log('warn', 'restore point files not removed yet', { checkpointId: id });
      return false;
    }
  }

  async function removeCheckpoint(id: string): Promise<boolean> {
    checkpointRepo.release(id);
    return removeFiles(id);
  }

  function pruneCheckpoints(projectId: string | null): void {
    for (const id of checkpointRepo.olderThanNewest(projectId, CHECKPOINT_RETENTION)) {
      void removeCheckpoint(id);
    }
  }

  async function capture(input: {
    folder: GrantedFolder;
    mode: { kind: 'files'; files: readonly string[] } | { kind: 'folder' };
    reason: string;
    projectId: string | null;
    threadId: string | null;
    runId: string | null;
    signal: AbortSignal;
  }) {
    const id = newEntityId('chk');
    const result = await snapshots.capture({ id, folder: input.folder, mode: input.mode, protectedRoots, signal: input.signal });
    try {
      checkpointRepo.create({
        id,
        projectId: input.projectId,
        threadId: input.threadId,
        runId: input.runId,
        folderPath: input.folder.path,
        reason: input.reason,
        fileCount: result.fileCount,
        bytes: result.bytes,
        complete: result.complete,
      });
    } catch (error) {
      await snapshots.remove(id).catch(() => undefined);
      throw error;
    }
    pruneCheckpoints(input.projectId);
    return { id, ...result };
  }

  const checkpointPort: CheckpointPort = {
    capture: (input) => capture({ ...input, threadId: input.threadId, runId: input.runId }),
    recordAfter: (checkpointId, absolutePath, sha256) => snapshots.recordAfter(checkpointId, absolutePath, sha256),
    get: (checkpointId) => checkpointRepo.get(checkpointId),
  };

  const definitions = [
    ...createFileTools({ protectedRoots }),
    createTerminalTool({ supervisor, protectedRoots }),
  ];
  const host = new ToolHost({
    tools: definitions,
    scopes,
    toolCalls,
    approvals,
    journal,
    ruleStore: settings,
    plans,
    artifacts,
    checkpoints: checkpointPort,
    hash: { sha256Hex },
    bus: options.bus,
    uow: { transaction: <T>(work: () => T): T => withTransaction(options.driver, work) },
    ...(options.logger !== undefined ? { logger: options.logger } : {}),
    ...(options.clock !== undefined ? { clock: options.clock } : {}),
  });

  /**
   * Startup recovery (SEGURIDAD §10): nothing can still be waiting for a
   * decision; calls that were running have an uncertain outcome. N1 operations
   * are settled by inspecting the real state; N2 ones are never guessed or
   * repeated — the user decides.
   */
  async function recover(): Promise<{ cancelled: number; unknown: number; reconciled: number }> {
    const cancelledApprovals = approvals.cancelAllPending();
    const recovered = toolCalls.recoverInterrupted();
    let reconciled = 0;
    for (const id of checkpointRepo.pendingFileDeletions()) await removeFiles(id);
    for (const { entry, canonicalJson } of journal.uncertain()) {
      const tool = definitions.find((candidate) => candidate.name === entry.toolName);
      const call = toolCalls.get(entry.toolCallId);
      if (tool?.reconcile === undefined || canonicalJson === null || call === null || tool.trustLevel !== 'N1') {
        continue;
      }
      try {
        const settled = await tool.reconcile(JSON.parse(canonicalJson) as { [key: string]: never }, scopes.resolve(call.threadId).folders);
        if (settled === 'unknown') {
          continue;
        }
        journal.appendOutcome(entry.toolCallId, settled);
        journal.resolve(entry.toolCallId, 'reconciled');
        toolCalls.update(entry.toolCallId, {
          status: settled === 'succeeded' ? 'succeeded' : 'failed',
          errorCode: settled === 'succeeded' ? null : 'TOOL_FAILED',
          endedAt: Date.now(),
        });
        reconciled += 1;
      } catch {
        options.logger?.log('warn', 'journal reconcile failed', { toolCallId: entry.toolCallId });
      }
    }
    return { cancelled: cancelledApprovals.length + recovered.cancelled, unknown: recovered.unknown, reconciled };
  }

  function requireFolder(projectId: string, folderId: string) {
    const project = projects.get(projectId);
    if (project === null) {
      throw new DomainError('VALIDATION', `project "${projectId}" not found`);
    }
    const folder = project.folders.find((candidate) => candidate.id === folderId);
    if (folder === undefined) {
      throw new DomainError('VALIDATION', 'the folder does not belong to the project');
    }
    return { project, folder };
  }

  async function status(threadId: string, modelRef: ModelRef | undefined): Promise<ToolsStatus> {
    const thread = threads.get(threadId);
    if (thread === null) {
      throw new DomainError('VALIDATION', `thread "${threadId}" not found`);
    }
    const scope = scopes.resolve(threadId);
    const reasons: ToolsUnavailableReason[] = [];
    if (scope.projectId === null) reasons.push('no_project');
    else if (scope.folders.length === 0) reasons.push('no_folders');
    if (!scope.policy.files && !scope.policy.terminal) reasons.push('agent_disabled');
    if (modelRef !== undefined) {
      const support = await options.toolSupport(modelRef);
      if (support === 'unsupported') reasons.push('model_unsupported');
      if (support === 'unknown') reasons.push('model_unknown');
    }
    return {
      available: reasons.length === 0,
      reasons,
      files: scope.policy.files,
      terminal: scope.policy.terminal,
      folders: scope.folders.map((folder) => ({ id: folder.id, path: folder.path, access: folder.access })),
    };
  }

  function handlers(): Record<string, RequestHandler> {
    return {
      // The user sees every plan whole; where each text was written stays in the host.
      [PLAN_LIST_METHOD]: (params) => ({ plans: plans.list(planListParamsSchema.parse(params).threadId) }),
      [ARTIFACTS_LIST_METHOD]: () => ({ artifacts: artifacts.list() }),
      [ARTIFACTS_GET_METHOD]: (params) => found(artifactIdParamsSchema.parse(params).id),
      [ARTIFACTS_SAVE_METHOD]: (params) => {
        const { threadId, ...input } = artifactsSaveParamsSchema.parse(params);
        if (threads.get(threadId) === null) throw new DomainError('VALIDATION', 'that conversation no longer exists');
        return found(artifacts.save(threadId, input) ?? '');
      },
      [ARTIFACTS_PIN_METHOD]: (params) => {
        const input = artifactsPinParamsSchema.parse(params);
        artifacts.pin(input.id, input.pinned);
        return found(input.id);
      },
      [ARTIFACTS_REMOVE_METHOD]: (params) => {
        artifacts.remove(artifactIdParamsSchema.parse(params).id);
        return {};
      },
      [TOOLS_LIST_METHOD]: () => ({ tools: host.list() }),
      [TOOLS_STATUS_METHOD]: (params) => {
        const input = toolsStatusParamsSchema.parse(params ?? {});
        return status(input.threadId, input.modelRef);
      },
      [TOOL_CALLS_LIST_METHOD]: (params) => ({
        toolCalls: toolCalls.listByThread(toolCallsListParamsSchema.parse(params ?? {}).threadId),
      }),
      [APPROVALS_LIST_METHOD]: (params) => {
        const input = approvalsListParamsSchema.parse(params ?? {});
        return {
          approvals: approvals.list({
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
            ...(input.limit !== undefined ? { limit: input.limit } : {}),
          }),
        };
      },
      [APPROVALS_CONTENT_METHOD]: (params) => ({ content: host.approvalContent(approvalsContentParamsSchema.parse(params ?? {}).approvalId) }),
      [APPROVALS_DECIDE_METHOD]: (params) => {
        const input = approvalsDecideParamsSchema.parse(params ?? {});
        return { approval: host.decideApproval(input.approvalId, input.decision) };
      },
      [PERMISSIONS_LIST_METHOD]: (params) => ({
        rules: host.rules.list(permissionsListParamsSchema.parse(params ?? {}).projectId),
      }),
      [PERMISSIONS_REVOKE_METHOD]: (params) => {
        if (!host.rules.revoke(permissionsRevokeParamsSchema.parse(params ?? {}))) {
          throw new DomainError('VALIDATION', 'rule not found');
        }
        return { ok: true };
      },
      [PERMISSIONS_GET_SETTINGS_METHOD]: (params) => {
        const input = permissionsGetSettingsParamsSchema.parse(params ?? {});
        const layers = layersFor(input.projectId ?? null, input.agentId ?? null);
        return { ...layers, effective: effectivePermissions(layers) };
      },
      [PERMISSIONS_SET_SETTINGS_METHOD]: async (params) => {
        const input = permissionsSetSettingsParamsSchema.parse(params ?? {});
        if ((input.scope === 'global') !== (input.targetId === undefined)) {
          throw new DomainError('VALIDATION', 'global settings have no target; project and agent settings need one');
        }
        const target =
          input.scope === 'global' ? { name: '' } : input.scope === 'project' ? projects.get(input.targetId!) : agents.get(input.targetId!);
        if (target === null) {
          throw new DomainError('VALIDATION', `${input.scope} not found`);
        }
        const targetId = input.targetId ?? '';
        const before = settings.get(input.scope, targetId);
        const changes = wideningChanges(before, input.layer);
        if (changes.length > 0) {
          const confirmed =
            options.confirmPermissions !== undefined &&
            (await options.confirmPermissions({ scope: input.scope, name: target.name, changes }));
          if (!confirmed) {
            throw new DomainError('PERMISSION_DENIED', 'the change of permissions was not confirmed', { retryable: false });
          }
          // Compared again: what the user confirmed was a change from `before`.
          if (JSON.stringify(settings.get(input.scope, targetId)) !== JSON.stringify(before)) {
            throw new DomainError('VALIDATION', 'the permissions changed while the change waited; nothing was saved');
          }
        }
        settings.set(input.scope, targetId, input.layer);
        return { layer: input.layer };
      },
      [JOURNAL_LIST_METHOD]: (params) => {
        const input = journalListParamsSchema.parse(params ?? {});
        return {
          entries: journal.list({
            ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
            ...(input.uncertainOnly !== undefined ? { uncertainOnly: input.uncertainOnly } : {}),
            ...(input.limit !== undefined ? { limit: input.limit } : {}),
          }),
        };
      },
      [JOURNAL_RESOLVE_METHOD]: (params) => {
        const input = journalResolveParamsSchema.parse(params ?? {});
        const entry = journal.list({ uncertainOnly: true, limit: 500 }).find((candidate) => candidate.id === input.entryId);
        if (entry === undefined) {
          throw new DomainError('VALIDATION', 'the entry is not an unresolved uncertain operation');
        }
        const resolved = journal.resolve(entry.toolCallId, input.action === 'mark_done' ? 'marked_done' : 'dismissed');
        if (resolved === null) {
          throw new DomainError('INTERNAL', 'journal entry vanished');
        }
        return { entry: resolved };
      },
      [CHECKPOINTS_LIST_METHOD]: async (params) => {
        const input = checkpointsListParamsSchema.parse(params ?? {});
        const points = checkpointRepo.list({
            ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
            ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
            ...(input.limit !== undefined ? { limit: input.limit } : {}),
        });
        const deleted = checkpointRepo.deletedConversations(points.flatMap((point) => (point.threadId === null ? [] : [point.threadId])));
        return {
          checkpoints: await Promise.all(
            points.map(async (point) => ({
              ...point,
              conversationDeleted: point.threadId !== null && deleted.has(point.threadId),
              // No manifest: none of what it claims to hold can be restored.
              missingFiles: await snapshots.files(point.id).then(
                (files) => files.filter((file) => file.missing).length,
                () => Math.max(1, point.fileCount),
              ),
            })),
          ),
        };
      },
      [CHECKPOINTS_FILES_METHOD]: async (params) => {
        const input = checkpointsFilesParamsSchema.parse(params ?? {});
        if (checkpointRepo.get(input.checkpointId) === null) {
          throw new DomainError('VALIDATION', 'checkpoint not found');
        }
        return { files: await snapshots.files(input.checkpointId) };
      },
      [CHECKPOINTS_DELETE_METHOD]: async (params) => {
        const input = checkpointsDeleteParamsSchema.parse(params ?? {});
        if (checkpointRepo.get(input.checkpointId) === null) {
          throw new DomainError('VALIDATION', 'checkpoint not found');
        }
        return { filesPending: !(await removeCheckpoint(input.checkpointId)) };
      },
      [CHECKPOINTS_CREATE_METHOD]: async (params) => {
        const input = checkpointsCreateParamsSchema.parse(params ?? {});
        const { folder } = requireFolder(input.projectId, input.folderId);
        if (!folder.trusted) {
          throw new DomainError('PERMISSION_DENIED', 'the project does not trust this folder', { retryable: false });
        }
        const created = await capture({
          folder: { id: folder.id, path: folder.path, access: folder.access },
          mode: { kind: 'folder' },
          reason: 'manual',
          projectId: input.projectId,
          threadId: null,
          runId: null,
          signal: AbortSignal.timeout(5 * 60_000),
        });
        const checkpoint = checkpointRepo.get(created.id);
        if (checkpoint === null) {
          throw new DomainError('INTERNAL', 'checkpoint vanished');
        }
        return { checkpoint };
      },
      [CHECKPOINTS_RESTORE_METHOD]: async (params) => {
        const input = checkpointsRestoreParamsSchema.parse(params ?? {});
        const checkpoint = checkpointRepo.get(input.checkpointId);
        if (checkpoint === null || checkpoint.projectId === null) {
          throw new DomainError('VALIDATION', 'checkpoint not found');
        }
        const project = projects.get(checkpoint.projectId);
        const folder = project?.folders.find((candidate) => candidate.trusted && candidate.path.toLowerCase() === checkpoint.folderPath.toLowerCase());
        if (folder === undefined) {
          throw new DomainError('PERMISSION_DENIED', 'the folder is no longer granted to the project', { retryable: false });
        }
        const report = await snapshots.restore(
          checkpoint.id,
          { id: folder.id, path: folder.path, access: folder.access },
          { force: input.force === true, protectedRoots, signal: AbortSignal.timeout(5 * 60_000) },
        );
        checkpointRepo.markRestored(checkpoint.id);
        return { report };
      },
      [PROJECTS_SET_FOLDER_ACCESS_METHOD]: async (params) => {
        const input = projectsSetFolderAccessParamsSchema.parse(params ?? {});
        const { project, folder } = requireFolder(input.projectId, input.folderId);
        if (input.access === 'write' && folder.access !== 'write') {
          const confirmed = options.confirmWriteAccess === undefined
            ? false
            : await options.confirmWriteAccess({
                projectName: project.name,
                folderPath: folder.path,
                writes: writesOf(effectivePermissions(layersFor(project.id, null))),
              });
          if (!confirmed) {
            throw new DomainError('PERMISSION_DENIED', 'write access was not confirmed', { retryable: false });
          }
        }
        return { project: projects.setFolderAccess(input.projectId, input.folderId, input.access) };
      },
    };
  }

  return {
    host,
    handlers,
    recover,
    checkpoints: checkpointRepo,
    removeCheckpoint,
    /** The points taken for a conversation, removed with their copies when the user asks. */
    removeThreadCheckpoints: async (threadId: string): Promise<void> => {
      for (const id of checkpointRepo.idsOfThread(threadId)) await removeCheckpoint(id);
    },
    dispose: async (): Promise<void> => {
      try {
        host.dispose();
      } catch {
        // With the store already closed, waiting approvals are settled by the next start.
      }
      await supervisor.dispose();
    },
    /** Test seam: remove snapshot files. */
    removeSnapshots: async (): Promise<void> => {
      await rm(options.checkpointsDir, { recursive: true, force: true });
    },
  };
}
