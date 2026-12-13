import { useCallback, useEffect, useState } from 'react';
import {
  AGENTS_LIST_METHOD,
  CONTEXT_COMPACT_METHOD,
  PROJECTS_PICK_FOLDER_METHOD,
  CONTEXT_GET_METHOD,
  MODELS_LIST_METHOD,
  PROJECTS_LIST_METHOD,
  PROVIDERS_LIST_METHOD,
  THREADS_LIST_METHOD,
  agentsListResultSchema,
  contextGetResultSchema,
  modelsListResultSchema,
  projectsListResultSchema,
  providersListResultSchema,
  threadsListResultSchema,
  type ContextPlanDTO,
  type ThreadUsageDTO,
  type ModelRef,
} from '@cas/protocol';

export interface WorkspaceClient {
  request(method: string, params?: unknown, options?: { timeoutMs?: number }): Promise<unknown>;
  /** Present on the real client; progress is only shown where events arrive. */
  onEvent?(topic: 'compaction.state', listener: (payload: unknown) => void): () => void;
}

/** Summarizing a long conversation takes minutes, far past the default RPC wait. */
const COMPACT_TIMEOUT_MS = 30 * 60_000;
/**
 * The native folder dialog waits for the user, not for the Core Host (H4).
 * Closing the dialog, a disconnection or a Core Host failure still end the
 * request; this bound only covers a main process that never answers.
 */
export const PICK_FOLDER_TIMEOUT_MS = 30 * 60_000;

export function pickFolderPath(client: WorkspaceClient): Promise<unknown> {
  return client.request(PROJECTS_PICK_FOLDER_METHOD, {}, { timeoutMs: PICK_FOLDER_TIMEOUT_MS });
}

export function compactContext(client: WorkspaceClient, threadId: string, modelRef: ModelRef): Promise<unknown> {
  return client.request(CONTEXT_COMPACT_METHOD, { threadId, modelRef }, { timeoutMs: COMPACT_TIMEOUT_MS });
}

interface Schema<T> {
  parse(value: unknown): T;
}

export const errorText = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

/**
 * One request/response read, validated and reloadable. `params` null skips it.
 * A reload keeps the previous data until the new response arrives.
 */
export function useRemote<T>(
  client: WorkspaceClient | null,
  method: string,
  params: object | null,
  schema: Schema<T>,
) {
  const key = params === null ? null : JSON.stringify(params);
  const [state, setState] = useState<{ key: string; data?: T; error?: string; at: number } | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (client === null || key === null) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const data = schema.parse(await client.request(method, JSON.parse(key)));
        if (!cancelled) setState({ key, data, at: Date.now() });
      } catch (cause) {
        if (!cancelled) setState({ key, error: errorText(cause), at: Date.now() });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, key, method, nonce, schema]);

  const current = state !== null && state.key === key ? state : null;
  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { data: current?.data, error: current?.error, updatedAt: current?.at, reload };
}

const NO_PARAMS = {};

export const useAgents = (client: WorkspaceClient | null) =>
  useRemote(client, AGENTS_LIST_METHOD, NO_PARAMS, agentsListResultSchema);
const PROJECTS_CHANGED = 'cas:projects-changed';
/** Said after a folder or its access changes, so what shows them asks again. */
export const announceProjectsChanged = (): void => void window.dispatchEvent(new Event(PROJECTS_CHANGED));
function useProjectsRefresh(reload: () => void): void {
  useEffect(() => {
    window.addEventListener(PROJECTS_CHANGED, reload);
    return () => window.removeEventListener(PROJECTS_CHANGED, reload);
  }, [reload]);
}

const useProjectList = (client: WorkspaceClient | null) =>
  useRemote(client, PROJECTS_LIST_METHOD, NO_PARAMS, projectsListResultSchema);
export const useProjects = (client: WorkspaceClient | null) => {
  const projects = useProjectList(client);
  useProjectsRefresh(projects.reload);
  return projects;
};
export const useThreads = (client: WorkspaceClient | null) =>
  useRemote(client, THREADS_LIST_METHOD, NO_PARAMS, threadsListResultSchema);

export const useContextPlan = (
  client: WorkspaceClient | null,
  threadId: string | null,
  modelRef: ModelRef | null,
) =>
  useRemote<{ plan: ContextPlanDTO; usage: ThreadUsageDTO; compactionCount?: number | undefined }>(
    client,
    CONTEXT_GET_METHOD,
    threadId === null || modelRef === null ? null : { threadId, modelRef },
    contextGetResultSchema,
  );

/** Everything that changes what a conversation's next request holds, or what it has spent. */
const CONTEXT_EVENTS = ['run.usage', 'run.state', 'run.completed', 'run.failed', 'tool.call', 'compaction.created'] as const;
/** Bursts of events are answered with one request. */
export const CONTEXT_REFRESH_MS = 1_500;

/** Reloads while events of a run arrive: at most once per interval, and once after the last one. */
export function useContextRefresh(client: WorkspaceClient | null, threadId: string | null, reload: () => void): void {
  useEffect(() => {
    const events = client as (WorkspaceClient & { onEvent?: (event: string, handler: () => void) => () => void }) | null;
    if (events?.onEvent === undefined || threadId === null) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
      timer ??= setTimeout(() => {
        timer = undefined;
        reload();
      }, CONTEXT_REFRESH_MS);
    };
    const offs = CONTEXT_EVENTS.map((event) => events.onEvent!(event, schedule));
    return () => {
      clearTimeout(timer);
      for (const off of offs) off();
    };
  }, [client, threadId, reload]);
}

export interface ModelOption {
  readonly ref: ModelRef;
  readonly label: string;
}

/** `providerId:modelId`, the value of a model `<option>`. */
export const modelKey = (ref: ModelRef): string => `${ref.providerId}:${ref.modelId}`;

/** Models of every enabled provider. */
export function useModelOptions(client: WorkspaceClient | null): readonly ModelOption[] {
  const providers = useRemote(client, PROVIDERS_LIST_METHOD, NO_PARAMS, providersListResultSchema);
  const models = useRemote(client, MODELS_LIST_METHOD, NO_PARAMS, modelsListResultSchema);
  const enabled = new Map(
    (providers.data?.providers ?? []).filter((p) => p.enabled).map((p) => [p.id, p.name]),
  );
  return (models.data?.models ?? []).flatMap((model) => {
    const provider = enabled.get(model.providerId);
    return provider === undefined
      ? []
      : [{ ref: { providerId: model.providerId, modelId: model.id }, label: `${model.displayName} · ${provider}` }];
  });
}
