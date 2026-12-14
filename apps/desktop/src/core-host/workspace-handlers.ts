import type { ContextSourcePort, StudioEventBus } from '@cas/core';
import type { PiConversationRuntime } from './pi-runtime';
import {
  AGENTS_CREATE_METHOD,
  AGENTS_DELETE_METHOD,
  AGENTS_LIST_METHOD,
  AGENTS_UPDATE_METHOD,
  COMPACTIONS_LIST_METHOD,
  CONTEXT_CANCEL_COMPACT_METHOD,
  CONTEXT_COMPACT_METHOD,
  CONTEXT_GET_METHOD,
  DomainError,
  MEMORY_CREATE_METHOD,
  MEMORY_DELETE_METHOD,
  MEMORY_LIST_METHOD,
  MEMORY_UPDATE_METHOD,
  PROJECTS_ADD_FOLDER_METHOD,
  PROJECTS_CREATE_METHOD,
  PROJECTS_DELETE_METHOD,
  PROJECTS_LIST_METHOD,
  PROJECTS_PICK_FOLDER_METHOD,
  PROJECTS_REMOVE_FOLDER_METHOD,
  PROJECTS_SET_FOLDER_TRUST_METHOD,
  projectsSetFolderTrustParamsSchema,
  PROJECTS_UPDATE_METHOD,
  PROJECT_DOCS_CREATE_METHOD,
  PROJECT_DOCS_DELETE_METHOD,
  PROJECT_DOCS_LIST_METHOD,
  PROJECT_DOCS_UPDATE_METHOD,
  projectDocsCreateParamsSchema,
  projectDocsDeleteParamsSchema,
  projectDocsListParamsSchema,
  projectDocsUpdateParamsSchema,
  THREADS_ASSIGN_METHOD,
  agentsCreateParamsSchema,
  agentsDeleteParamsSchema,
  agentsUpdateParamsSchema,
  compactionsListParamsSchema,
  contextCancelCompactParamsSchema,
  contextCompactParamsSchema,
  contextGetParamsSchema,
  memoryCreateParamsSchema,
  memoryDeleteParamsSchema,
  memoryListParamsSchema,
  memoryUpdateParamsSchema,
  projectsAddFolderParamsSchema,
  projectsCreateParamsSchema,
  projectsDeleteParamsSchema,
  projectsRemoveFolderParamsSchema,
  projectsUpdateParamsSchema,
  threadsAssignParamsSchema,
  type RunDTO,
  type ThreadUsageDTO,
} from '@cas/protocol';
import {
  AgentRepository,
  CompactionRepository,
  MemoryRepository,
  ProjectDocRepository,
  ProjectRepository,
  RunRepository,
  SettingsRepository,
  ThreadRepository,
  type SqlDriver,
} from '@cas/persistence';
import type { SummaryUsage } from '@cas/core';
import type { RequestHandler } from './composition';
import { inspectFolder, PickedFolders, type FolderPicker } from './folders';

/**
 * R2 workspace: agents, projects, memory and context. `createWorkspace` owns
 * the repositories and feeds the runtime its context sources.
 */
const SUGGESTION_TITLE_LENGTH = 80;
const MEMORY_CONTENT_LENGTH = 4_000;

/**
 * Adds up what every run spent, however it ended. A run keeps one running total across retries and
 * resumptions, so nothing is counted twice. Estimates and gaps are flagged, never mixed in silently.
 */
/** `main` asking the user, in its own window, whether to trust a folder (ADR-104). */
export type TrustConfirmer = (folderPath: string) => Promise<boolean>;

export function threadUsage(runs: readonly RunDTO[], summaries: readonly SummaryUsage[] = []): ThreadUsageDTO {
  const usage: ThreadUsageDTO = { runs: 0, inputTokens: null, outputTokens: null, exact: true, complete: true };
  const add = (input: number | null, output: number | null): void => {
    if (input !== null) usage.inputTokens = (usage.inputTokens ?? 0) + input;
    if (output !== null) usage.outputTokens = (usage.outputTokens ?? 0) + output;
    // A figure nobody reported leaves the sum short, which is not the same as estimated.
    if (input === null || output === null) usage.complete = false;
  };
  for (const run of runs) {
    const reported = run.usage;
    if (reported === null) {
      if (!ACTIVE_STATUSES.has(run.status)) usage.complete = false;
      continue;
    }
    const input = reported.inputTokens ?? reported.estimatedInputTokens;
    if (reported.complete === false) usage.complete = false;
    if (input === null && reported.outputTokens === null) {
      usage.complete = false;
      continue;
    }
    usage.runs += 1;
    add(input, reported.outputTokens);
    if (reported.cachedInputTokens) usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + reported.cachedInputTokens;
    if (reported.cacheCreationInputTokens) usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + reported.cacheCreationInputTokens;
    if (!reported.exact || reported.inputTokens === null || reported.outputTokens === null) usage.exact = false;
  }
  // What compactions spent is part of what the conversation cost.
  for (const summary of summaries) {
    add(summary.inputTokens, summary.outputTokens);
    if (!summary.exact && summary.inputTokens !== null) usage.exact = false;
  }
  return usage;
}

/** A run that has not ended has not had its chance to report. */
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(['queued', 'preparing', 'streaming', 'awaiting_approval', 'executing_tool']);

export function createWorkspace(driver: SqlDriver) {
  const runs = new RunRepository(driver);
  const agents = new AgentRepository(driver);
  const projects = new ProjectRepository(driver);
  const memories = new MemoryRepository(driver);
  const docs = new ProjectDocRepository(driver);
  const compactions = new CompactionRepository(driver);
  const threads = new ThreadRepository(driver);
  const settings = new SettingsRepository(driver);

  const contextSources: ContextSourcePort = {
    load(threadId) {
      const thread = threads.get(threadId);
      const agent = thread?.agentId ? agents.get(thread.agentId) : null;
      const project = thread?.projectId ? projects.get(thread.projectId) : null;
      const globalInstructions = settings.get('globalInstructions');
      return {
        globalInstructions: typeof globalInstructions === 'string' ? globalInstructions : '',
        agent,
        project,
        memories: [
          ...memories.listForContext({ scope: 'global' }),
          ...(project === null ? [] : memories.listForContext({ projectId: project.id })),
        ],
      };
    },
    suggestMemories(threadId, items, access) {
      const projectId = threads.get(threadId)?.projectId;
      if (!projectId) {
        return;
      }
      for (const item of items) {
        const content = item.trim().slice(0, MEMORY_CONTENT_LENGTH);
        if (content === '' || memories.isRejected('project', projectId, content) || memories.list({projectId}).some(m=>m.content===content)) {
          continue;
        }
        memories.create({
          scope: 'project',
          projectId,
          title: content.slice(0, SUGGESTION_TITLE_LENGTH),
          content,
          source: 'agent',
          status: 'suggested',
          sourceThreadId: threadId,
          access,
        });
      }
    },
  };

  const requireAgent = (agentId: string | null | undefined): void => {
    if (agentId && agents.get(agentId) === null) {
      throw new DomainError('VALIDATION', `agent "${agentId}" not found`);
    }
  };
  const requireProject = (projectId: string) => {
    const project = projects.get(projectId);
    if (project === null) {
      throw new DomainError('VALIDATION', `project "${projectId}" not found`);
    }
    return project;
  };

  function handlers(deps: {
    readonly runtime: PiConversationRuntime;
    readonly bus: StudioEventBus;
    readonly pickFolder: FolderPicker;
    readonly confirmTrust: TrustConfirmer;
  }): Record<string, RequestHandler> {
    /** Paths the user chose in the native dialog during this session. */
    const picked = new PickedFolders();
    return {
      [AGENTS_LIST_METHOD]: () => ({ agents: agents.list() }),
      [AGENTS_CREATE_METHOD]: (params) => ({
        agent: agents.create(agentsCreateParamsSchema.parse(params ?? {})),
      }),
      [AGENTS_UPDATE_METHOD]: (params) => {
        const { agentId, ...input } = agentsUpdateParamsSchema.parse(params ?? {});
        requireAgent(agentId);
        return { agent: agents.update(agentId, input) };
      },
      [AGENTS_DELETE_METHOD]: (params) => {
        agents.delete(agentsDeleteParamsSchema.parse(params ?? {}).agentId);
        return { ok: true };
      },

      [PROJECTS_LIST_METHOD]: () => ({ projects: projects.list() }),
      [PROJECTS_CREATE_METHOD]: (params) => {
        const input = projectsCreateParamsSchema.parse(params ?? {});
        requireAgent(input.defaultAgentId);
        return { project: projects.create(input) };
      },
      [PROJECTS_UPDATE_METHOD]: (params) => {
        const { projectId, ...input } = projectsUpdateParamsSchema.parse(params ?? {});
        requireProject(projectId);
        requireAgent(input.defaultAgentId);
        return { project: projects.update(projectId, input) };
      },
      [PROJECTS_DELETE_METHOD]: (params) => {
        projects.delete(projectsDeleteParamsSchema.parse(params ?? {}).projectId);
        return { ok: true };
      },
      [PROJECTS_PICK_FOLDER_METHOD]: async () => {
        const chosen = await deps.pickFolder();
        if (chosen === null) {
          return { path: null };
        }
        const folder = inspectFolder(chosen);
        picked.remember(folder);
        return { path: folder.path };
      },
      [PROJECTS_ADD_FOLDER_METHOD]: async (params) => {
        const input = projectsAddFolderParamsSchema.parse(params ?? {});
        const known = requireProject(input.projectId).folders.find((folder) => folder.path.toLowerCase() === input.path.toLowerCase());
        const { path, kind } = picked.verify(input.path);
        picked.consume(path);
        // ADR-104: a folder is added by trusting it, which grants reading and writing in it. One
        // already trusted is not asked about again and keeps the access it has.
        if (known?.trusted !== true && !(await deps.confirmTrust(path))) {
          return { project: requireProject(input.projectId) };
        }
        return { project: projects.addFolder(input.projectId, { path, kind, access: 'write' }) };
      },
      [PROJECTS_SET_FOLDER_TRUST_METHOD]: async (params) => {
        const input = projectsSetFolderTrustParamsSchema.parse(params ?? {});
        const folder = requireProject(input.projectId).folders.find((candidate) => candidate.id === input.folderId);
        if (folder === undefined) {
          throw new DomainError('VALIDATION', 'that folder is not part of the project');
        }
        if (input.trusted && !folder.trusted && !(await deps.confirmTrust(folder.path))) {
          return { project: requireProject(input.projectId) };
        }
        return { project: projects.setFolderTrust(input.projectId, input.folderId, input.trusted) };
      },
      [PROJECTS_REMOVE_FOLDER_METHOD]: (params) => {
        const input = projectsRemoveFolderParamsSchema.parse(params ?? {});
        requireProject(input.projectId);
        return { project: projects.removeFolder(input.projectId, input.folderId) };
      },

      [PROJECT_DOCS_LIST_METHOD]: (params) => ({
        docs: docs.list(projectDocsListParamsSchema.parse(params ?? {}).projectId),
      }),
      [PROJECT_DOCS_CREATE_METHOD]: (params) => {
        const input = projectDocsCreateParamsSchema.parse(params ?? {});
        requireProject(input.projectId);
        return { doc: docs.create(input) };
      },
      [PROJECT_DOCS_UPDATE_METHOD]: (params) => {
        const { docId, ...input } = projectDocsUpdateParamsSchema.parse(params ?? {});
        if (docs.get(docId) === null) {
          throw new DomainError('VALIDATION', `project document "${docId}" not found`);
        }
        return { doc: docs.update(docId, input) };
      },
      [PROJECT_DOCS_DELETE_METHOD]: (params) => {
        docs.delete(projectDocsDeleteParamsSchema.parse(params ?? {}).docId);
        return { ok: true };
      },

      [THREADS_ASSIGN_METHOD]: (params) => {
        const input = threadsAssignParamsSchema.parse(params ?? {});
        requireAgent(input.agentId);
        if (input.projectId) {
          requireProject(input.projectId);
        }
        const thread = threads.assign(input.threadId, input);
        deps.bus.emit('thread.updated', { threadId: thread.id, reason: 'assigned' });
        return { thread };
      },

      [MEMORY_LIST_METHOD]: (params) => ({
        memories: memories.list(memoryListParamsSchema.parse(params ?? {})),
      }),
      [MEMORY_CREATE_METHOD]: (params) => {
        const input = memoryCreateParamsSchema.parse(params ?? {});
        if (input.projectId !== undefined) {
          requireProject(input.projectId);
        }
        return { memory: memories.create(input) };
      },
      [MEMORY_UPDATE_METHOD]: (params) => {
        const { memoryId, ...input } = memoryUpdateParamsSchema.parse(params ?? {});
        if (memories.get(memoryId) === null) {
          throw new DomainError('VALIDATION', `memory "${memoryId}" not found`);
        }
        return { memory: memories.update(memoryId, input) };
      },
      [MEMORY_DELETE_METHOD]: (params) => {
        const { memoryId, reject } = memoryDeleteParamsSchema.parse(params ?? {});
        if (reject === true) {
          memories.reject(memoryId);
        } else {
          memories.delete(memoryId);
        }
        return { ok: true };
      },

      [CONTEXT_GET_METHOD]: async (params) => {
        const input = contextGetParamsSchema.parse(params ?? {});
        return {
          plan: await deps.runtime.getContextPlan(input.threadId, input.modelRef),
          usage: threadUsage(runs.listByThread(input.threadId), compactions.usageByThread(input.threadId)),
          compactionCount: compactions.list(input.threadId).length,
        };
      },
      [CONTEXT_COMPACT_METHOD]: async (params) => {
        const input = contextCompactParamsSchema.parse(params ?? {});
        return { compaction: await deps.runtime.compactThread(input.threadId, input.modelRef) };
      },
      [CONTEXT_CANCEL_COMPACT_METHOD]: (params) => {
        deps.runtime.cancelCompaction(contextCancelCompactParamsSchema.parse(params ?? {}).threadId);
        return {};
      },
      [COMPACTIONS_LIST_METHOD]: (params) => ({
        compactions: compactions.list(compactionsListParamsSchema.parse(params ?? {}).threadId),
      }),
    };
  }

  return { contextSources, compactions, requireAgent, requireProject, projects, handlers };
}
