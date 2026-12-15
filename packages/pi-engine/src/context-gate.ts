import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { DomainError, transcriptScopeSchema, type TranscriptScope } from '@cas/protocol';
import type { AgentMessage } from '@earendil-works/pi-agent-core' with { 'resolution-mode': 'import' };
import type {
  SessionManager,
  InlineExtension,
  AgentSession,
  SessionCompactEvent,
} from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };

export const CAS_SCOPE_MARKER = 'cas-scope';
export interface CasScopeMarkerData {
  scope: TranscriptScope;
  runId: string;
  threadId: string;
}
export interface ContextGateRequest {
  readonly messages: readonly AgentMessage[];
  readonly scopes: readonly TranscriptScope[];
  readonly messageScopes: readonly number[];
}
export type ContextGatePort = (request: ContextGateRequest) => readonly AgentMessage[];
export interface ContextGateOptions {
  readonly sampling?: {
    temperature?: number | undefined;
    topP?: number | undefined;
    maxTokens?: number | undefined;
    timeoutMs?: number | undefined;
    effort?: 'off' | 'low' | 'medium' | 'high' | undefined;
    budget?: number | undefined;
  };
  readonly gate: ContextGatePort;
  readonly prepared?: (messages: AgentMessage[], ms: number) => void;
  readonly summarizing?: () => void;
  readonly current: () => TranscriptScope;
  readonly checkRun: (runId: string, threadId: string, scope: TranscriptScope) => boolean;
  readonly assertCurrent: () => void;
  readonly requestInstruction?: () => string | undefined;
  readonly requestTools?: () => ReadonlySet<string> | undefined;
  readonly onCompact?: (entry: SessionCompactEvent['compactionEntry']) => void;
}

function invalid(): never {
  throw new DomainError('INVALID_REQUEST', 'Session provenance is missing or inconsistent');
}

/** Use the whole branch for identity, even when the cut dropped a retained message's marker. */
export function authorizedProjection(
  manager: SessionManager,
  options: ContextGateOptions,
  expected?: AgentMessage[],
  before?: string,
) {
  const projection = manager.buildSessionProjection();
  const visible = projection.messages.filter((m) => m.role !== 'system');
  if (
    expected &&
    !isDeepStrictEqual(
      visible,
      expected.filter((m) => m.role !== 'system'),
    )
  )
    invalid();
  const owners = new Map<string, number>();
  const scopes: TranscriptScope[] = [];
  let segment = -1;
  let userSeen = false;
  for (const entry of manager.getBranch()) {
    if (entry.type === 'custom' && entry.customType === CAS_SCOPE_MARKER) {
      const data = entry.data as Partial<CasScopeMarkerData> | undefined;
      if (typeof data?.runId !== 'string' || typeof data.threadId !== 'string') invalid();
      const scope = transcriptScopeSchema.parse(data.scope);
      if (!scope.toolGroups || !options.checkRun(data.runId, data.threadId, scope)) invalid();
      segment = scopes.push(scope) - 1;
      userSeen = false;
    }
    if (entry.type === 'message' && entry.message.role === 'user') {
      if (userSeen || segment < 0) invalid();
      userSeen = true;
    }
    if (entry.type === 'compaction') {
      const scope = transcriptScopeSchema.parse((entry.details as { scope?: unknown } | undefined)?.scope);
      if (!scope.complete || !scope.toolGroups) invalid();
      owners.set(entry.id, scopes.push(scope) - 1);
    } else owners.set(entry.id, segment);
  }
  const messages: AgentMessage[] = [];
  const messageScopes: number[] = [];
  let found = before === undefined;
  for (const { sourceEntry, messages: parts } of projection.entries) {
    if (sourceEntry.id === before) {
      found = true;
      break;
    }
    for (const m of parts) {
      if (m.role === 'system') continue;
      const owner = owners.get(sourceEntry.id);
      if (owner === undefined || owner < 0) invalid();
      messages.push(m);
      messageScopes.push(owner);
    }
  }
  if (!found) invalid();
  return [...options.gate({ messages, messageScopes, scopes })];
}

export function createContextGateExtension(
  manager: SessionManager,
  options: ContextGateOptions,
  summarize: (
    messages: AgentMessage[],
    signal: AbortSignal,
  ) => Promise<{ text: string; usage: NonNullable<SessionCompactEvent['compactionEntry']['usage']> }>,
): InlineExtension {
  return {
    name: 'cas-context',
    hidden: true,
    factory: async (pi) => {
      pi.on('before_agent_start', (event) => ({ systemPrompt: event.systemPrompt }));
      pi.on('session_before_compact', async (event) => {
        try {
          options.assertCurrent();
          const { firstKeptEntryId, tokensBefore } = event.preparation;
          const messages = authorizedProjection(manager, options, undefined, firstKeptEntryId);
          if (!messages.length) return { cancel: true };
          const scope = { ...options.current(), complete: true as const };
          options.summarizing?.();
          const { text, usage } = await summarize(messages, event.signal);
          options.assertCurrent();
          if (event.signal.aborted || !text.trim()) return { cancel: true };
          const [narrative, metadata] = text.split(/\nCAS_STATE:?\s*/);
          if (!narrative?.trim()) return { cancel: true };
          return {
            compaction: {
              firstKeptEntryId,
              tokensBefore,
              summary: narrative,
              usage,
              details: { scope, metadata, readFiles: [], modifiedFiles: [] },
            },
          };
        } catch {
          return { cancel: true };
        }
      });
      pi.on('session_compact', (event) => {
        options.onCompact?.(event.compactionEntry);
      });
    },
  };
}

/** Extension exceptions are swallowed by Pi. The public agent transform is a hard boundary. */
export function guardSession(
  session: AgentSession,
  manager: SessionManager,
  options: ContextGateOptions,
  transport?: (id: string, url: string, assertCurrent: () => void) => typeof fetch,
) {
  const previous = session.agent.transformContext;
  const stream = session.agent.streamFunction;
  let permitted = false;
  let retryAt = 0;
  session.agent.transformContext = async (messages, signal) => {
    const start = performance.now();
    permitted = false;
    options.assertCurrent();
    const transformed = previous ? await previous(messages, signal) : messages;
    const safe = authorizedProjection(manager, options, transformed);
    const systemMessages = transformed.filter((m) => m.role === 'system');
    if (systemMessages.length > 1) invalid();
    options.prepared?.([...systemMessages, ...safe], performance.now() - start);
    const allowed = options.requestTools?.();
    const system = systemMessages.map((message) => {
      if (!allowed || !message.toolsAdded) return message;
      return { ...message, toolsAdded: message.toolsAdded.filter(({ name }) => allowed.has(name)) };
    });
    permitted = true;
    const instruction = options.requestInstruction?.();
    if (instruction) {
      const previousSystem = system[0];
      const message = previousSystem
        ? { ...previousSystem, content: `${previousSystem.content}\n\n${instruction}` }
        : { role: 'system' as const, content: instruction, timestamp: Date.now() };
      return [message, ...safe];
    }
    return [...system, ...safe];
  };
  session.agent.streamFunction = (model, context, request) => {
    if (!permitted) invalid();
    permitted = false;
    options.assertCurrent();
    const send = transport?.(model.provider, model.baseUrl, () => options.assertCurrent());
    const settings = options.sampling;
    const budget = settings?.budget;
    const maxTokens = settings?.maxTokens;
    return stream(model, context, {
      ...request,
      ...(settings?.temperature !== undefined ? { temperature: settings.temperature } : {}),
      ...(maxTokens
        ? { maxTokens: Math.min(maxTokens, request?.maxTokens ?? model.maxTokens, model.maxTokens) }
        : {}),
      ...(settings?.timeoutMs ? { timeoutMs: settings.timeoutMs } : {}),
      ...(budget ? { thinkingBudgets: { minimal: budget, low: budget, medium: budget, high: budget } } : {}),
      ...(settings?.topP !== undefined
        ? {
            onPayload: async (payload, target) => {
              const body = (await request?.onPayload?.(payload, target)) ?? payload;
              return typeof body === 'object' && body ? { ...body, top_p: settings.topP } : body;
            },
          }
        : {}),
      ...(send
        ? {
            fetch: async (input, init) => {
              if (retryAt > Date.now())
                await delay(retryAt - Date.now(), undefined, { signal: init?.signal ?? request?.signal });
              options.assertCurrent();
              const response = await send(input, init);
              retryAt = response.ok ? 0 : Date.now() + 1000 * Number(response.headers.get('retry-after'));
              return response;
            },
          }
        : {}),
    });
  };
}
