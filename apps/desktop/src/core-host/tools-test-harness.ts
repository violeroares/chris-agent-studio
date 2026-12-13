import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineMetrics } from '@cas/core';
import { createSqlDriver, migrate, type SqlDriver } from '@cas/persistence';
import type { ApprovalDTO, ModelEvent, ModelProvider, ModelRequest, ProjectDTO, ProviderDTO, RunDTO, ThreadSummary, ToolCallDTO } from '@cas/protocol';
import { createCoreHostServices, type CoreHostServices } from './composition';

/** Shared harness of the Core Host integration tests: scripted model, real tools, isolated profile. */
export const cleanups: Array<() => void> = [];
export function runCleanups(): void {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
}

export function tempDir(prefix = 'cas-r3-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** An `Error` among the events is thrown when the stream reaches it. */
export type Step = (request: ModelRequest) => (ModelEvent | Error)[];
export const say = (text: string): ModelEvent[] => [{ type: 'text_delta', text }, { type: 'stop', reason: 'end_turn' }];
export const useTool = (id: string, name: string, args: unknown): ModelEvent[] => [
  { type: 'tool_call', id, name, arguments: JSON.stringify(args) },
  { type: 'stop', reason: 'tool_use' },
];

export async function setup(options: { metrics?: (entry: EngineMetrics) => void; confirmTrust?: boolean; confirmWrite?: boolean; confirmPermissions?: boolean; script?: Step[]; cancelGraceMs?: number; cancelRetryMs?: number; contextWindow?: number; maxOutputTokens?: number; providerKind?: ModelProvider['kind']; summary?: string; maxTranscriptChars?: number; sleep?: (ms: number, signal: AbortSignal) => Promise<void> } = {}) {
  const driver: SqlDriver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const dataDir = tempDir('cas-r3-data-');
  const requests: ModelRequest[] = [];
  /** Waits between retries: recorded, not spent. */
  const waits: number[] = [];
  const script: Step[] = options.script ?? [];
  const provider = (): ModelProvider => ({
    id: 'scripted',
    kind: options.providerKind ?? 'openai',
    location: 'cloud',
    listModels: async () =>
      options.contextWindow === undefined
        ? []
        : [{ id: 'scripted-model', displayName: 'scripted', contextWindow: options.contextWindow, maxOutputTokens: options.maxOutputTokens ?? 1024, capabilities: [], source: 'provider_api' }],
    healthCheck: async () => ({ ok: true }),
    async *stream(request, signal) {
      requests.push(request);
      // Summaries are the only requests without tools.
      if (request.tools === undefined && options.summary !== undefined) {
        yield* say(options.summary);
        return;
      }
      const step = script.shift();
      if (step === undefined) throw new Error('script exhausted');
      for (const event of step(request)) {
        if (signal.aborted) return;
        if (event instanceof Error) throw event;
        yield event;
      }
    },
  });
  const create = (): CoreHostServices => createCoreHostServices({
    ...(options.metrics === undefined ? {} : { metrics: options.metrics }),
    ...(options.cancelGraceMs === undefined ? {} : { cancelGraceMs: options.cancelGraceMs }),
    ...(options.cancelRetryMs === undefined ? {} : { cancelRetryMs: options.cancelRetryMs }),
    ...(options.maxTranscriptChars === undefined ? {} : { maxTranscriptChars: options.maxTranscriptChars }),
    driver,
    retry: {
      random: () => 0.5,
      sleep: async (ms, signal) => {
        waits.push(ms);
        await options.sleep?.(ms, signal);
      },
    },
    secretChannel: { encrypt: async (v) => v, decrypt: async (v) => v, close: () => undefined },
    providerFactory: provider,
    pickFolder: async () => currentPick,
    confirmFolderTrust: async () => options.confirmTrust ?? true,
    dbPath: join(dataDir, 'studio.db'),
    tools: {
      checkpointsDir: join(dataDir, 'checkpoints'),
      protectedRoots: [dataDir],
      confirmWriteAccess: async () => options.confirmWrite ?? true,
      confirmPermissions: async () => options.confirmPermissions ?? false,
    },
  });
  let services = create();
  /**
   * The app closing and opening again over the same profile. The real app kills the Core Host
   * without disposing it, so the old services are just abandoned.
   */
  async function restart(): Promise<void> {
    services = create();
    await services.recoverTools();
    services.runtime.recoverInterruptedRuns();
  }
  let currentPick: string | null = null;
  cleanups.push(() => {
    services.dispose();
    driver.close();
  });
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
    const handler = services.handlers[method];
    if (handler === undefined) throw new Error(`missing handler ${method}`);
    return (await handler(params)) as T;
  };
  const { provider: prv } = await call<{ provider: ProviderDTO }>('providers.upsert', {
    kind: 'openai',
    name: 'cloud',
    location: 'cloud',
    baseUrl: 'https://api.example.test/v1',
  });
  const modelRef = { providerId: prv.id, modelId: 'scripted-model' };
  if (options.contextWindow !== undefined) await call('models.refresh', { providerId: prv.id });

  async function addFolder(projectId: string, folder: string): Promise<ProjectDTO> {
    currentPick = folder;
    const { path } = await call<{ path: string }>('projects.pickFolder');
    return (await call<{ project: ProjectDTO }>('projects.addFolder', { projectId, path })).project;
  }

  async function project(folder: string, access: 'read' | 'write') {
    const { project: created } = await call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const withFolder = await addFolder(created.id, folder);
    const folderId = withFolder.folders[0]!.id;
    if (access === 'read' || options.confirmWrite === false) {
      await call('projects.setFolderAccess', { projectId: created.id, folderId, access: 'read' });
    }
    const { thread } = await call<{ thread: ThreadSummary }>('threads.create', { projectId: created.id });
    return { project: created, folderId, thread };
  }

  async function runUntilSettled(threadId: string, text: string, ref = modelRef): Promise<RunDTO> {
    const { runId } = await call<{ runId: string }>('chat.send', { threadId, text, modelRef: ref });
    for (let i = 0; i < 6000; i += 1) {
      const { runs } = await call<{ runs: RunDTO[] }>('runs.list', { threadId });
      const run = runs.find((candidate) => candidate.id === runId);
      if (run !== undefined && !['queued', 'streaming'].includes(run.status)) return run;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('run did not settle');
  }

  /** Answers every approval request with `decision` as soon as it is announced. */
  function answerApprovals(decision: 'allow_once' | 'allow_session' | 'allow_always' | 'deny') {
    const seen: ApprovalDTO[] = [];
    const off = services.bus.on('approval.requested', (event) => {
      seen.push(event.payload);
      queueMicrotask(() => {
        // Like the UI: rule decisions are only offered when the approval carries a pattern.
        const effective = decision !== 'deny' && decision !== 'allow_once' && event.payload.rule === null ? 'allow_once' : decision;
        void call('approvals.decide', { approvalId: event.payload.id, decision: effective });
      });
    });
    cleanups.push(off);
    return seen;
  }

  const toolCalls = async (threadId: string) =>
    (await call<{ toolCalls: ToolCallDTO[] }>('toolCalls.list', { threadId })).toolCalls;

  return {
    driver,
    call,
    restart,
    get services() {
      return services;
    },
    requests,
    waits,
    script,
    modelRef,
    addFolder,
    project,
    runUntilSettled,
    answerApprovals,
    toolCalls,
    dataDir,
  };
}
