import { describe, expect, it } from 'vitest';
import {
  DomainError,
  eventPayloadSchemas,
  messageText,
  newEntityId,
} from '@cas/protocol';
import type {
  CompactionDTO,
  DomainErrorDTO,
  EventPayload,
  EventTopic,
  HealthResult,
  MessageDTO,
  ModelEvent,
  ModelInfo,
  ModelProvider,
  ModelRef,
  ModelRequest,
  ProviderKind,
  ProviderLocation,
  ReasoningSettings,
  RunDTO,
  RunPlacement,
  RunStepDTO,
  RunStepPayload,
  RunUsage,
  ThreadSummary,
} from '@cas/protocol';
import { FakeProvider } from '@cas/testing';
import { ConversationRuntime, TERMINAL_PERSISTENCE_FAILURE_MESSAGE } from './conversation-runtime';
import type { ConversationRuntimeOptions } from './conversation-runtime';
import { StudioEventBus } from '../event-bus';
import type { BusEvent } from '../event-bus';
import type {
  ClockPort,
  CompactionStorePort,
  ContextSourcePort,
  LoggerPort,
  MessageStorePort,
  ProviderRegistryPort,
  ResolvedProvider,
  RunStepStorePort,
  RunStorePort,
  ThreadStorePort,
  UnitOfWorkPort,
} from '../ports';

const MODEL_REF: ModelRef = { providerId: 'prv_test', modelId: 'fake-model' };

interface ClockStub extends ClockPort {
  advance(ms: number): void;
}

function makeClock(start = 1_700_000_000_000): ClockStub {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** Advances `step` ms on every read: exercises the partial-flush throttle. */
function makeTickingClock(start = 1_700_000_000_000, step = 100): ClockPort {
  let now = start;
  return {
    now: () => {
      now += step;
      return now;
    },
  };
}

interface LogEntry {
  readonly level: string;
  readonly message: string;
  readonly details?: Record<string, unknown> | undefined;
}

function makeLogger(): { port: LoggerPort; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const port: LoggerPort = {
    log: (level, message, details) => {
      entries.push({ level, message, details });
    },
  };
  return { port, entries };
}

const toIso = (ms: number): string => new Date(ms).toISOString();

interface ThreadRec {
  id: string;
  title: string;
  mode: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

interface MessageRec {
  id: string;
  threadId: string;
  role: string;
  text: string;
  reasoning: string | null;
  modelRef: ModelRef | null;
  runId: string | null;
  tokenCount: number | null;
  tokenCountKind: string | null;
  status: string;
  createdAt: number;
}

interface RunRec {
  id: string;
  threadId: string;
  triggerMessageId: string;
  modelRef: ModelRef;
  placement: RunPlacement;
  status: string;
  priority: number;
  startedAt: number | null;
  endedAt: number | null;
  error: DomainErrorDTO | null;
  usage: RunUsage | null;
  /** The reasoning setting the run's requests use (MOD-01). */
  reasoningSettings: ReasoningSettings | null;
}

interface StepRec {
  id: string;
  runId: string;
  seq: number;
  kind: string;
  payload: RunStepPayload;
  status: string;
  startedAt: number;
  endedAt: number | null;
}

interface Db {
  threads: ThreadRec[];
  messages: MessageRec[];
  runs: RunRec[];
  runSteps: StepRec[];
  clock: ClockStub;
  txDepth: number;
  snapshots: string[];
}

function makeDb(): Db {
  return {
    threads: [],
    messages: [],
    runs: [],
    runSteps: [],
    clock: makeClock(),
    txDepth: 0,
    snapshots: [],
  };
}

function makeUnitOfWork(db: Db): UnitOfWorkPort {
  return {
    transaction<T>(work: () => T): T {
      db.txDepth += 1;
      db.snapshots.push(
        JSON.stringify({
          threads: db.threads,
          messages: db.messages,
          runs: db.runs,
          runSteps: db.runSteps,
        }),
      );
      try {
        const result = work();
        db.txDepth -= 1;
        db.snapshots.pop();
        return result;
      } catch (error) {
        db.txDepth -= 1;
        const snapshot = db.snapshots.pop();
        if (snapshot !== undefined) {
          const restored = JSON.parse(snapshot) as {
            threads: ThreadRec[];
            messages: MessageRec[];
            runs: RunRec[];
            runSteps: StepRec[];
          };
          db.threads = restored.threads;
          db.messages = restored.messages;
          db.runs = restored.runs;
          db.runSteps = restored.runSteps;
        }
        throw error;
      }
    },
  };
}

function makeThreadStore(db: Db): ThreadStorePort {
  const visible = (): ThreadRec[] => db.threads.filter((t) => t.deletedAt === null);
  const lastMessageAt = (threadId: string): number | null => {
    let max: number | null = null;
    for (const m of db.messages) {
      if (m.threadId === threadId && (max === null || m.createdAt > max)) {
        max = m.createdAt;
      }
    }
    return max;
  };
  const toSummary = (t: ThreadRec): ThreadSummary => {
    const last = lastMessageAt(t.id);
    return {
      id: t.id,
      title: t.title,
      mode: t.mode as ThreadSummary['mode'],
      status: 'active',
      createdAt: toIso(t.createdAt),
      updatedAt: toIso(t.updatedAt),
      lastMessageAt: last === null ? null : toIso(last),
    };
  };
  return {
    create: (input) => {
      const now = db.clock.now();
      const rec: ThreadRec = {
        id: newEntityId('thr', now),
        title: input.title,
        mode: input.mode ?? 'chat',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      db.threads.push(rec);
      return toSummary(rec);
    },
    list: (params = {}) => {
      const items = visible().sort((a, b) => b.updatedAt - a.updatedAt);
      const limited = params.limit === undefined ? items : items.slice(0, params.limit);
      return limited.map(toSummary);
    },
    search: (params) => {
      const q = params.query.toLowerCase();
      const items = visible()
        .filter((t) => {
          if (t.title.toLowerCase().includes(q)) {
            return true;
          }
          return db.messages.some((m) => m.threadId === t.id && m.text.toLowerCase().includes(q));
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const limited = params.limit === undefined ? items : items.slice(0, params.limit);
      return limited.map(toSummary);
    },
    get: (threadId) => {
      const rec = db.threads.find((t) => t.id === threadId && t.deletedAt === null);
      return rec === undefined ? null : toSummary(rec);
    },
    // Titles and organization have their own tests against the real repository.
    awaitsTitle: () => false,
    organize: () => {
      throw new Error('not used here');
    },
    fork: () => {
      throw new Error('not used here');
    },
    rename: (threadId, title) => {
      const rec = db.threads.find((t) => t.id === threadId && t.deletedAt === null);
      if (rec === undefined) {
        throw new DomainError('VALIDATION', `thread "${threadId}" not found`);
      }
      rec.title = title;
      rec.updatedAt = db.clock.now();
      return toSummary(rec);
    },
    delete: (threadId) => {
      const rec = db.threads.find((t) => t.id === threadId && t.deletedAt === null);
      if (rec !== undefined) {
        rec.deletedAt = db.clock.now();
        rec.updatedAt = rec.deletedAt;
      }
    },
    touch: (threadId, at = db.clock.now()) => {
      const rec = db.threads.find((t) => t.id === threadId && t.deletedAt === null);
      if (rec !== undefined) {
        rec.updatedAt = at;
      }
    },
  };
}

function makeMessageStore(db: Db): MessageStorePort {
  const toDto = (m: MessageRec): MessageDTO => ({
    id: m.id,
    threadId: m.threadId,
    role: m.role as MessageDTO['role'],
    text: m.text,
    reasoning: m.reasoning,
    modelRef: m.modelRef,
    runId: m.runId,
    tokenCount: m.tokenCount,
    tokenCountKind: m.tokenCountKind as MessageDTO['tokenCountKind'],
    status: m.status as MessageDTO['status'],
    createdAt: toIso(m.createdAt),
  });
  return {
    append: (input) => {
      const createdAt = input.createdAt ?? db.clock.now();
      const rec: MessageRec = {
        id: newEntityId('msg', createdAt),
        threadId: input.threadId,
        role: input.role,
        text: input.text,
        reasoning: input.reasoning ?? null,
        modelRef: input.modelRef ?? null,
        runId: input.runId ?? null,
        tokenCount: input.tokenCount ?? null,
        tokenCountKind: input.tokenCountKind ?? null,
        status: input.status ?? 'complete',
        createdAt,
      };
      db.messages.push(rec);
      return toDto(rec);
    },
    list: (threadId, params = {}) => {
      const items = db.messages
        .filter((m) => m.threadId === threadId)
        .sort((a, b) => a.createdAt - b.createdAt);
      if (params.limit === undefined) {
        return items.map(toDto);
      }
      return items.slice(-params.limit).map(toDto);
    },
    getById: (messageId) => {
      const rec = db.messages.find((m) => m.id === messageId);
      return rec === undefined ? null : toDto(rec);
    },
  };
}

const ACTIVE_STATUSES = ['queued', 'streaming'];

function makeRunStore(db: Db): RunStorePort {
  const toDto = (r: RunRec): RunDTO => ({
    id: r.id,
    threadId: r.threadId,
    triggerMessageId: r.triggerMessageId,
    modelRef: r.modelRef,
    placement: r.placement,
    status: r.status as RunDTO['status'],
    startedAt: r.startedAt === null ? null : toIso(r.startedAt),
    endedAt: r.endedAt === null ? null : toIso(r.endedAt),
    error: r.error,
    usage: r.usage,
    durationMs:
      r.startedAt !== null && r.endedAt !== null ? Math.max(0, r.endedAt - r.startedAt) : null,
  });
  const find = (runId: string): RunRec | undefined => db.runs.find((r) => r.id === runId);
  return {
    create: (input) => {
      const now = db.clock.now();
      const rec: RunRec = {
        id: newEntityId('run', now),
        threadId: input.threadId,
        triggerMessageId: input.triggerMessageId,
        modelRef: input.modelRef,
        placement: input.placement,
        status: 'queued',
        priority: input.priority ?? 0,
        startedAt: null,
        endedAt: null,
        error: null,
        usage: null,
        reasoningSettings: input.reasoningSettings ?? null,
      };
      db.runs.push(rec);
      return toDto(rec);
    },
    get: (runId) => {
      const rec = find(runId);
      return rec === undefined ? null : toDto(rec);
    },
    listByThread: (threadId) => db.runs.filter((r) => r.threadId === threadId).map(toDto),
    findActiveByThread: (threadId) => {
      const rec = db.runs.find((r) => r.threadId === threadId && ACTIVE_STATUSES.includes(r.status));
      return rec === undefined ? null : toDto(rec);
    },
    setModelRef: (runId, modelRef) => {
      const rec = find(runId);
      if (rec !== undefined) rec.modelRef = modelRef;
    },
    setReasoningSettings: (runId, settings) => {
      const rec = find(runId);
      if (rec !== undefined) rec.reasoningSettings = settings;
    },
    markStreaming: (runId, at = db.clock.now()) => {
      const rec = find(runId);
      if (rec === undefined) {
        return;
      }
      rec.status = 'streaming';
      rec.startedAt = at;
    },
    markCompleted: (runId, at, usage) => {
      const rec = find(runId);
      if (rec === undefined) {
        return;
      }
      rec.status = 'completed';
      rec.endedAt = at;
      rec.usage = usage;
    },
    markCancelled: (runId, at) => {
      const rec = find(runId);
      if (rec === undefined) {
        return;
      }
      rec.status = 'cancelled';
      rec.endedAt = at;
    },
    markFailed: (runId, at, error) => {
      const rec = find(runId);
      if (rec === undefined) {
        return;
      }
      rec.status = 'failed';
      rec.endedAt = at;
      rec.error = error;
    },
    markInterrupted: (runId, at = db.clock.now()) => {
      const rec = find(runId);
      if (rec === undefined) {
        return;
      }
      rec.status = 'interrupted';
      rec.endedAt = at;
    },
    markDiscarded: (runId, at = db.clock.now()) => {
      const rec = find(runId);
      if (rec === undefined) {
        return;
      }
      rec.status = 'discarded';
      rec.endedAt = at;
    },
    markActiveRunsInterrupted: (at = db.clock.now()) => {
      const affected = db.runs.filter((r) => ACTIVE_STATUSES.includes(r.status));
      for (const rec of affected) {
        rec.status = 'interrupted';
        rec.endedAt = at;
      }
      return affected.map((r) => r.id);
    },
  };
}

function makeRunStepStore(db: Db): RunStepStorePort {
  const toDto = (s: StepRec): RunStepDTO => ({
    id: s.id,
    runId: s.runId,
    seq: s.seq,
    kind: s.kind as RunStepDTO['kind'],
    payload: s.payload,
    status: s.status as RunStepDTO['status'],
    startedAt: toIso(s.startedAt),
    endedAt: s.endedAt === null ? null : toIso(s.endedAt),
  });
  const updates: string[] = [];
  const store: RunStepStorePort = {
    listByRun: (runId) => db.runSteps.filter((step) => step.runId === runId).map(toDto),
    append: (input) => {
      const now = db.clock.now();
      const siblings = db.runSteps.filter((s) => s.runId === input.runId);
      const seq = siblings.length === 0 ? 0 : Math.max(...siblings.map((s) => s.seq)) + 1;
      const rec: StepRec = {
        id: newEntityId('stp', now),
        runId: input.runId,
        seq,
        kind: input.kind,
        payload: input.payload ?? {},
        status: input.status ?? 'running',
        startedAt: now,
        endedAt: null,
      };
      db.runSteps.push(rec);
      return toDto(rec);
    },
    updatePayload: (stepId, payload) => {
      updates.push(stepId);
      const rec = db.runSteps.find((s) => s.id === stepId);
      if (rec !== undefined) {
        rec.payload = payload;
      }
    },
    close: (stepId, status, at = db.clock.now()) => {
      const rec = db.runSteps.find((s) => s.id === stepId);
      if (rec !== undefined) {
        rec.status = status;
        rec.endedAt = at;
      }
    },
  };
  (store as RunStepStorePort & { updates: string[] }).updates = updates;
  return store;
}

interface RegistryOptions {
  readonly provider?: ModelProvider;
  readonly providerId?: string;
  readonly kind?: ResolvedProvider['kind'];
  readonly location?: ResolvedProvider['location'];
  readonly settings?: ResolvedProvider['settings'];
  readonly modelInfo?: ModelInfo | null;
  /** What the model's reasoning can take (MOD-01); absent = nothing claimed. */
  readonly reasoning?: ResolvedProvider['reasoning'];
  readonly resolveError?: DomainError;
}

function makeRegistry(options: RegistryOptions = {}): ProviderRegistryPort {
  const provider = options.provider ?? new FakeProvider();
  const modelInfo =
    options.modelInfo === undefined
      ? ({
          id: 'fake-model',
          displayName: 'Fake Model',
          contextWindow: 8192,
          maxOutputTokens: 2048,
          capabilities: ['streaming'],
          source: 'user_override',
        } satisfies ModelInfo)
      : options.modelInfo;
  return {
    resolve: async (_modelRef: ModelRef): Promise<ResolvedProvider> => {
      if (options.resolveError !== undefined) {
        throw options.resolveError;
      }
      return {
        providerId: options.providerId ?? 'prv_test',
        kind: options.kind ?? provider.kind,
        location: options.location ?? provider.location,
        provider,
        settings: options.settings ?? null,
        modelInfo,
        ...(options.reasoning === undefined ? {} : { reasoning: options.reasoning }),
      };
    },
  };
}

/**
 * Registry whose resolve stalls on a gate released manually: keeps two
 * operations in flight across the async boundary (P2 audit: "dos envíos y
 * dos reanudaciones con la resolución del proveedor detenida
 * deliberadamente").
 */
function makeGatedRegistry(inner: ProviderRegistryPort): {
  registry: ProviderRegistryPort;
  release: () => void;
} {
  let releaseResolve: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    releaseResolve = resolve;
  });
  return {
    registry: {
      resolve: async (modelRef: ModelRef) => {
        await gate;
        return inner.resolve(modelRef);
      },
    },
    release: () => {
      releaseResolve?.();
    },
  };
}

interface Setup {
  readonly runtime: ConversationRuntime;
  readonly bus: StudioEventBus;
  readonly events: BusEvent[];
  readonly db: Db;
  readonly clock: ClockStub;
  readonly logger: { port: LoggerPort; entries: LogEntry[] };
  readonly provider: ModelProvider;
  readonly stepUpdates: string[];
  readonly send: (
    threadId: string,
    text: string,
    modelRef?: ModelRef,
    reasoningSettings?: ReasoningSettings | null,
  ) => Promise<Awaited<ReturnType<ConversationRuntime['sendChat']>>>;
}

interface SetupOptions {
  readonly provider?: ModelProvider;
  readonly registry?: ProviderRegistryPort;
  readonly clock?: ClockPort;
  readonly shutdownSignal?: AbortSignal;
  readonly partialFlushMs?: number;
  readonly db?: Db;
  readonly runSteps?: RunStepStorePort;
  /** Overrides the in-memory run store (fault-injection tests, P2 audit). */
  readonly runs?: RunStorePort;
  readonly compactions?: CompactionStorePort;
  readonly contextSources?: ContextSourcePort;
}

function setup(options: SetupOptions = {}): Setup {
  const db = options.db ?? makeDb();
  const clock =
    options.clock === undefined ? (db.clock as ClockStub) : (options.clock as ClockStub);
  const logger = makeLogger();
  const bus = new StudioEventBus({ logger: logger.port });
  const events: BusEvent[] = [];
  bus.onAny((event) => {
    events.push(event);
  });
  const provider: ModelProvider = options.provider ?? new FakeProvider();
  const registry = options.registry ?? makeRegistry({ provider });
  const runStepStore = options.runSteps ?? makeRunStepStore(db);
  const runtimeOptions: ConversationRuntimeOptions = {
    threads: makeThreadStore(db),
    messages: makeMessageStore(db),
    runs: options.runs ?? makeRunStore(db),
    runSteps: runStepStore,
    providers: registry,
    uow: makeUnitOfWork(db),
    bus,
    logger: logger.port,
    clock,
    ...(options.compactions === undefined ? {} : { compactions: options.compactions }),
    ...(options.contextSources === undefined ? {} : { contextSources: options.contextSources }),
  };
  if (options.shutdownSignal !== undefined) {
    (runtimeOptions as { shutdownSignal?: AbortSignal }).shutdownSignal = options.shutdownSignal;
  }
  if (options.partialFlushMs !== undefined) {
    (runtimeOptions as { partialFlushMs?: number }).partialFlushMs = options.partialFlushMs;
  }
  const runtime = new ConversationRuntime(runtimeOptions);
  const stepUpdates = (runStepStore as RunStepStorePort & { readonly updates: string[] }).updates;
  return {
    runtime,
    bus,
    events,
    db,
    clock,
    logger,
    provider,
    stepUpdates,
    send: (threadId, text, modelRef = MODEL_REF, reasoningSettings = null) =>
      runtime.sendChat({ threadId, text, modelRef, ...(reasoningSettings === null ? {} : { reasoningSettings }) }),
  };
}

function topics(events: BusEvent[], topic: EventTopic): BusEvent[] {
  return events.filter((event) => event.topic === topic);
}

function payloadsOf<T extends EventTopic>(events: BusEvent[], topic: T): EventPayload<T>[] {
  return events
    .filter((event): event is BusEvent<T> => event.topic === topic)
    .map((event) => event.payload);
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(condition()).toBe(true);
}

async function waitFor(
  events: BusEvent[],
  topic: EventTopic,
  predicate: (event: BusEvent) => boolean = () => true,
  timeoutMs = 3000,
): Promise<BusEvent> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = events.find((event) => event.topic === topic && predicate(event));
    if (found !== undefined) {
      return found;
    }
    if (Date.now() > deadline) {
      throw new Error(`timeout waiting for ${topic}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

function expectRejected(promise: Promise<unknown>, code: string): Promise<DomainError> {
  return promise.then(
    (value) => {
      throw new Error(`expected rejection ${code}, resolved with ${JSON.stringify(value)}`);
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(DomainError);
      const domain = error as DomainError;
      expect(domain.code).toBe(code);
      return domain;
    },
  );
}

describe('ConversationRuntime — lifecycle', () => {
  it('persists user+run atomically and streams the full event lifecycle', async () => {
    const context = setup();
    const thread = context.runtime.createThread({ title: 'Lifecycle' });
    const result = await context.send(thread.id, 'hello runtime');
    const completed = await waitFor(context.events, 'run.completed');
    const completedPayload = expectValidPayload('run.completed', completed.payload);
    expect(completedPayload.runId).toBe(result.runId);
    expect(completedPayload.threadId).toBe(thread.id);
    expect(completedPayload.status).toBe('completed');
    expect(completedPayload.usage).not.toBeNull();

    // Event order and schema validity for the whole lifecycle.
    const createdEvent = topics(context.events, 'run.created')[0];
    expect(createdEvent).toBeDefined();
    expectValidPayload('run.created', createdEvent?.payload);
    const states = payloadsOf(context.events, 'run.state');
    for (const state of states) {
      expectValidPayload('run.state', state);
    }
    expect(states.map((state) => state.status)).toEqual(['streaming', 'completed']);
    const deltas = payloadsOf(context.events, 'run.delta');
    for (const delta of deltas) {
      expectValidPayload('run.delta', delta);
    }
    expect(deltas.map((delta) => delta.text).join('')).toBe('[fake] reply to: hello runtime');
    expect(deltas.every((delta) => delta.part === 'text')).toBe(true);
    for (const usage of payloadsOf(context.events, 'run.usage')) {
      expectValidPayload('run.usage', usage);
    }
    for (const updated of payloadsOf(context.events, 'thread.updated')) {
      expectValidPayload('thread.updated', updated);
    }
    expect(
      payloadsOf(context.events, 'thread.updated').map((update) => update.reason),
    ).toEqual(['created', 'message']);

    // Persistence: user message, assistant message, completed run, placement.
    const messages = context.runtime.listMessages(thread.id);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[0]?.text).toBe('hello runtime');
    expect(messages[1]?.text).toBe('[fake] reply to: hello runtime');
    expect(messages[1]?.runId).toBe(result.runId);
    expect(messages[1]?.modelRef).toEqual(MODEL_REF);
    const threadCount = context.runtime.listThreads().length;
    expect(threadCount).toBe(1);
    const storedRun = context.db.runs[0];
    expect(storedRun?.status).toBe('completed');
    expect(storedRun?.placement.inference.kind).toBe('model');
    expect(storedRun?.placement.inference.providerId).toBe('prv_test');
    expect(storedRun?.placement.inference.location).toBe('local-engine');
    expect(storedRun?.placement.runtime.location).toBe('local');
    expect(context.db.txDepth).toBe(0);
    expect(result.userMessageId).toBe(messages[0]?.id);
  });

  it('emits reasoning deltas separately and persists reasoning apart', async () => {
    const provider = new FakeProvider({ reasoningFor: () => 'thinking hard' });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'why?');
    await waitFor(context.events, 'run.completed');
    const reasoningDeltas = payloadsOf(context.events, 'run.delta').filter(
      (delta) => delta.part === 'reasoning',
    );
    expect(reasoningDeltas.map((delta) => delta.text).join('')).toBe('thinking hard');
    const messages = context.runtime.listMessages(thread.id);
    expect(messages[1]?.reasoning).toBe('thinking hard');
    expect(messages[1]?.text).toContain('reply to');
  });

  it('reports exact usage when the provider provides it', async () => {
    const provider = new FakeProvider({ usageFor: () => ({ inputTokens: 10, outputTokens: 5 }) });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'metrics');
    await waitFor(context.events, 'run.completed');
    const usageEvent = payloadsOf(context.events, 'run.usage')[0];
    expect(usageEvent?.usage).toMatchObject({
      inputTokens: 10,
      outputTokens: 5,
      exact: true,
      estimatedInputTokens: null,
    });
    const messages = context.runtime.listMessages(thread.id);
    expect(messages[1]?.tokenCount).toBe(5);
    expect(messages[1]?.tokenCountKind).toBe('exact');
    expect(context.db.runs[0]?.usage?.exact).toBe(true);
  });

  it('marks estimated usage (never exact) when the provider reports none', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'no metrics');
    const completed = await waitFor(context.events, 'run.completed');
    const usage = expectValidPayload('run.completed', completed.payload).usage;
    expect(usage?.exact).toBe(false);
    expect(usage?.inputTokens).toBeNull();
    expect(usage?.outputTokens).toBeNull();
    expect(usage?.estimatedInputTokens).toBeGreaterThan(0);
    const messages = context.runtime.listMessages(thread.id);
    expect(messages[1]?.tokenCount).toBeNull();
    expect(messages[1]?.tokenCountKind).toBeNull();
  });

  it('rolls the whole user+run transaction back when persistence fails', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    const sabotagedRuns = makeRunStore(context.db);
    sabotagedRuns.create = () => {
      throw new DomainError('INTERNAL', 'simulated persistence failure');
    };
    const runtime = new ConversationRuntime({
      threads: makeThreadStore(context.db),
      messages: makeMessageStore(context.db),
      runs: sabotagedRuns,
      runSteps: makeRunStepStore(context.db),
      providers: makeRegistry({ provider: context.provider }),
      uow: makeUnitOfWork(context.db),
      bus: new StudioEventBus(),
    });
    await expectRejected(
      runtime.sendChat({ threadId: thread.id, text: 'atomic', modelRef: MODEL_REF }),
      'INTERNAL',
    );
    expect(context.db.messages).toHaveLength(0);
    expect(context.db.runs).toHaveLength(0);
    expect(context.db.txDepth).toBe(0);
    expect(context.db.snapshots).toHaveLength(0);
  });
});

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancel = (message: string): void => {
      reject(new DomainError('CANCELLED', message, { retryable: false }));
    };
    if (signal?.aborted === true) {
      cancel('aborted before delay');
      return;
    }
    const handle: { timer?: ReturnType<typeof setTimeout> } = {};
    const onAbort = (): void => {
      if (handle.timer !== undefined) {
        clearTimeout(handle.timer);
      }
      signal?.removeEventListener('abort', onAbort);
      cancel('aborted during delay');
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    handle.timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
  });
}

/**
 * Deterministic provider for cancellation tests: real delays between chunks
 * keep a run mid-stream when the test cancels (FakeProvider streams in one
 * synchronous burst, too fast to cancel reliably).
 */
class ControllableProvider implements ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind = 'openai-compatible';
  readonly location: ProviderLocation = 'local';
  private readonly latencyMs: number;
  private readonly chunkDelayMs: number;
  private readonly chunkSize: number;
  private readonly text: string;
  private readonly reasoning: string | undefined;
  private readonly failWith: unknown;

  constructor(
    options: {
      id?: string;
      latencyMs?: number;
      chunkDelayMs?: number;
      chunkSize?: number;
      text?: string;
      reasoning?: string;
      failWith?: unknown;
    } = {},
  ) {
    this.id = options.id ?? 'controllable';
    this.latencyMs = options.latencyMs ?? 0;
    this.chunkDelayMs = options.chunkDelayMs ?? 0;
    this.chunkSize = options.chunkSize ?? 8;
    this.text = options.text ?? 'controllable reply';
    this.reasoning = options.reasoning;
    this.failWith = options.failWith;
  }

  async listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    if (signal.aborted) {
      throw new DomainError('CANCELLED', 'aborted', { retryable: false });
    }
    return [
      {
        id: 'fake-model',
        displayName: 'Controllable',
        contextWindow: 8192,
        maxOutputTokens: 2048,
        capabilities: ['streaming'],
        source: 'user_override',
      },
    ];
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    if (signal.aborted) {
      throw new DomainError('CANCELLED', 'aborted before start', { retryable: false });
    }
    await delay(this.latencyMs, signal);
    if (this.failWith !== undefined) {
      throw this.failWith;
    }
    if (this.reasoning !== undefined) {
      yield { type: 'reasoning_delta', text: this.reasoning };
    }
    for (let start = 0; start < this.text.length; start += this.chunkSize) {
      await delay(this.chunkDelayMs, signal);
      if (signal.aborted) {
        throw new DomainError('CANCELLED', 'aborted during stream', { retryable: false });
      }
      yield { type: 'text_delta', text: this.text.slice(start, start + this.chunkSize) };
    }
    yield { type: 'stop', reason: 'end_turn' };
  }

  async healthCheck(_signal: AbortSignal): Promise<HealthResult> {
    return { ok: true };
  }
}

/** Wraps a provider to capture the ModelRequest the runtime builds. */
function makeCapturingProvider(inner: ModelProvider): {
  provider: ModelProvider;
  requests: ModelRequest[];
} {
  const requests: ModelRequest[] = [];
  const provider: ModelProvider = {
    id: inner.id,
    kind: inner.kind,
    location: inner.location,
    listModels: (signal) => inner.listModels(signal),
    stream: (request, signal) => {
      requests.push(request);
      return inner.stream(request, signal);
    },
    healthCheck: (signal) => inner.healthCheck(signal),
  };
  if (inner.countTokens !== undefined) {
    const innerCount = inner.countTokens;
    provider.countTokens = (request, signal) => innerCount(request, signal);
  }
  return { provider, requests };
}

/** runId of a run.* payload (BusEvent payloads are a union at the type level). */
function payloadRunId(event: BusEvent): string | undefined {
  return (event.payload as { runId?: string }).runId;
}

/** threadId of a run.* payload. */
function payloadThreadId(event: BusEvent): string | undefined {
  return (event.payload as { threadId?: string }).threadId;
}

/** Validates an emitted payload against the protocol schema and returns it typed. */
function expectValidPayload<T extends EventTopic>(topic: T, payload: unknown): EventPayload<T> {
  const schema = eventPayloadSchemas[topic] as {
    safeParse(value: unknown): { success: boolean; data?: unknown; error?: { issues?: unknown } };
  };
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new Error(`invalid ${topic} payload: ${JSON.stringify(result.error?.issues)}`);
  }
  return result.data as EventPayload<T>;
}

describe('ConversationRuntime — cancellation', () => {
  it('cancels mid-stream in under 500 ms, keeps the partial auditable and the thread usable', async () => {
    const inner = new ControllableProvider({
      chunkDelayMs: 10,
      text: 'x'.repeat(80),
    });
    const captured = makeCapturingProvider(inner);
    const context = setup({ provider: captured.provider });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'cancel me');
    await waitFor(context.events, 'run.delta');
    const startedAt = Date.now();
    const cancelled = context.runtime.cancelRun(result.runId);
    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(cancelled.status).toBe('cancelled');
    await waitFor(context.events, 'run.completed');
    const completedEvents = topics(context.events, 'run.completed');
    expect(completedEvents).toHaveLength(1);
    const payload = expectValidPayload('run.completed', completedEvents[0]?.payload);
    expect(payload.status).toBe('cancelled');
    expect(payload.assistantMessageId).not.toBeNull();
    expect(payload.usage).toBeNull();
    expect(context.db.runs[0]?.status).toBe('cancelled');
    // R1-UX1-D7: the partial is persisted once as a cancelled assistant
    // message (visual history) and stays auditable in run_steps.
    const messages = context.runtime.listMessages(thread.id);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.status).toBe('cancelled');
    expect(messages[1]?.id).toBe(payload.assistantMessageId);
    expect(messages[1]?.text.length).toBeGreaterThan(0);
    const step = context.db.runSteps.find((s) => s.kind === 'model_call');
    expect(step?.status).toBe('cancelled');
    const partial = step?.payload.text ?? '';
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(80);
    // The conversation continues after cancelling.
    const second = await context.send(thread.id, 'again');
    await waitFor(
      context.events,
      'run.completed',
      (event) => payloadRunId(event) === second.runId,
    );
    const finalMessages = context.runtime.listMessages(thread.id);
    expect(finalMessages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(finalMessages[3]?.text).toBe('x'.repeat(80));
    expect(finalMessages[3]?.status).toBe('complete');
    // R1-UX1-D7: the cancelled partial never enters the inference context —
    // the second request carries only the two user messages.
    expect(captured.requests[1]?.messages.map((message) => message.role)).toEqual([
      'user',
      'user',
    ]);
  });

  it('cancel before the first delta writes no assistant message', async () => {
    const provider = new ControllableProvider({ chunkDelayMs: 200, text: 'abc' });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'stop early');
    context.runtime.cancelRun(result.runId);
    await waitFor(context.events, 'run.completed');
    const completedEvents = topics(context.events, 'run.completed');
    expect(completedEvents).toHaveLength(1);
    const payload = expectValidPayload('run.completed', completedEvents[0]?.payload);
    expect(payload.status).toBe('cancelled');
    expect(payload.assistantMessageId).toBeNull();
    expect(context.runtime.listMessages(thread.id).map((message) => message.role)).toEqual([
      'user',
    ]);
    expect(context.db.runs[0]?.status).toBe('cancelled');
  });

  it('discards late provider output after cancellation (A-05 / R1-D5)', async () => {
    const provider = new ControllableProvider({ chunkDelayMs: 15, text: 'y'.repeat(120) });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'late');
    await waitFor(context.events, 'run.delta');
    context.runtime.cancelRun(result.runId);
    const eventsAfterCancel = context.events.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(context.events.length).toBe(eventsAfterCancel);
    expect(topics(context.events, 'run.completed')).toHaveLength(1);
    // R1-UX1-D7: the partial produced before cancellation is persisted once
    // (cancelled) and never grows afterwards — late output stays discarded.
    const messages = context.runtime.listMessages(thread.id);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.status).toBe('cancelled');
    expect(context.db.runs[0]?.status).toBe('cancelled');
  });

  it('cancelRun is idempotent and returns the terminal status', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'quick');
    await waitFor(context.events, 'run.completed');
    const eventsBefore = context.events.length;
    const again = context.runtime.cancelRun(result.runId);
    expect(again.status).toBe('completed');
    expect(context.events.length).toBe(eventsBefore);
  });

  it('cancelRun on an unknown run throws VALIDATION', () => {
    const context = setup();
    let caught: unknown;
    try {
      context.runtime.cancelRun(newEntityId('run'));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DomainError);
    expect((caught as DomainError).code).toBe('VALIDATION');
  });

  it('dispose cancels in-flight runs and refuses further use', async () => {
    const provider = new ControllableProvider({ chunkDelayMs: 10, text: 'z'.repeat(60) });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'shutdown');
    await waitFor(context.events, 'run.delta');
    context.runtime.dispose();
    expect(context.db.runs[0]?.status).toBe('cancelled');
    await expectRejected(
      context.runtime.sendChat({ threadId: thread.id, text: 'more', modelRef: MODEL_REF }),
      'INTERNAL',
    );
    expect(result.runId).toBeTruthy();
  });
});

/**
 * Plants a run left `streaming` in the database (plus its triggering user
 * message): the state a crashed process leaves behind, recovered as
 * `interrupted` at startup (MODELO-DATOS §5).
 */
function plantCrashedRun(context: Setup, threadId: string): { runId: string; userMessageId: string } {
  const db = context.db;
  const now = db.clock.now();
  const userMessageId = newEntityId('msg', now);
  db.messages.push({
    id: userMessageId,
    threadId,
    role: 'user',
    text: 'crashed request',
    reasoning: null,
    modelRef: MODEL_REF,
    runId: null,
    tokenCount: null,
    tokenCountKind: null,
    status: 'complete',
    createdAt: now,
  });
  const runId = newEntityId('run', now);
  db.runs.push({
    id: runId,
    threadId,
    triggerMessageId: userMessageId,
    modelRef: MODEL_REF,
    placement: {
      runtime: { location: 'local' },
      inference: {
        kind: 'model',
        location: 'local-engine',
        providerId: 'prv_test',
        modelId: 'fake-model',
      },
    },
    status: 'streaming',
    priority: 0,
    startedAt: now,
    endedAt: null,
    error: null,
    usage: null,
    reasoningSettings: null,
  });
  return { runId, userMessageId };
}

describe('ConversationRuntime — recovery and resume', () => {
  it('recovers interrupted runs at startup and resumes without duplicating the user message', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    const planted = plantCrashedRun(context, thread.id);
    // Simulate the restart: a fresh runtime over the same database.
    const restarted = setup({ db: context.db, provider: context.provider });
    const recovered = restarted.runtime.recoverInterruptedRuns();
    expect(recovered).toEqual([planted.runId]);
    expect(restarted.db.runs[0]?.status).toBe('interrupted');
    const resumed = await restarted.runtime.resumeRun(planted.runId);
    expect(resumed.status).toBe('streaming');
    await waitFor(restarted.events, 'run.completed');
    const users = restarted.db.messages.filter((message) => message.role === 'user');
    expect(users).toHaveLength(1);
    expect(users[0]?.id).toBe(planted.userMessageId);
    const assistants = restarted.db.messages.filter((message) => message.role === 'assistant');
    expect(assistants).toHaveLength(1);
    expect(assistants[0]?.text).toBe('[fake] reply to: crashed request');
    expect(restarted.db.runs[0]?.status).toBe('completed');
  });

  it('a resumed run keeps the time it had worked, and the pause is not counted', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    const planted = plantCrashedRun(context, thread.id);
    context.runtime.recoverInterruptedRuns();
    const paused = context.db.runs[0]!;
    Object.assign(paused, { startedAt: paused.endedAt! - 90_000 });
    (context.db.clock as ClockStub).advance(3_600_000);
    await context.runtime.resumeRun(planted.runId);
    await waitFor(context.events, 'run.completed');
    const done = context.events.find((event) => event.topic === 'run.completed')!;
    expect((done.payload as { durationMs: number }).durationMs).toBe(90_000);
  });

  it('resumeRun only accepts interrupted runs', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'done');
    await waitFor(context.events, 'run.completed');
    await expectRejected(context.runtime.resumeRun(result.runId), 'INVALID_REQUEST');
    await expectRejected(context.runtime.resumeRun(newEntityId('run')), 'VALIDATION');
  });

  it('a new message discards the paused run, which can no longer be resumed', async () => {
    const provider = new ControllableProvider({ chunkDelayMs: 10, text: 'g'.repeat(40) });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    const planted = plantCrashedRun(context, thread.id);
    context.runtime.recoverInterruptedRuns();
    const active = await context.send(thread.id, 'new question');
    await expectRejected(context.runtime.resumeRun(planted.runId), 'INVALID_REQUEST');
    context.runtime.cancelRun(active.runId);
    await expectRejected(context.runtime.resumeRun(planted.runId), 'INVALID_REQUEST');
    expect(context.db.runs.find((run) => run.id === planted.runId)?.status).toBe('discarded');
  });

  it('discardRun marks interrupted runs discarded and leaves terminal runs untouched', async () => {
    const context = setup();
    const thread = context.runtime.createThread({});
    const planted = plantCrashedRun(context, thread.id);
    context.runtime.recoverInterruptedRuns();
    context.runtime.discardRun(planted.runId);
    expect(context.db.runs[0]?.status).toBe('discarded');
    const result = await context.send(thread.id, 'normal');
    await waitFor(context.events, 'run.completed');
    context.runtime.discardRun(result.runId);
    expect(context.db.runs[1]?.status).toBe('completed');
  });
});

describe('ConversationRuntime — isolation and errors', () => {
  it('isolates failures between threads', async () => {
    const provider = new FakeProvider({
      failureFor: (request) =>
        request.messages.some((message) => messageText(message).includes('fail'))
          ? new DomainError('AUTH_INVALID', 'bad key', { retryable: false })
          : undefined,
    });
    const context = setup({ provider });
    const threadA = context.runtime.createThread({ title: 'A' });
    const threadB = context.runtime.createThread({ title: 'B' });
    await context.send(threadA.id, 'fail me');
    await context.send(threadB.id, 'hello');
    const failed = await waitFor(context.events, 'run.failed');
    const failedPayload = expectValidPayload('run.failed', failed.payload);
    expect(failedPayload.error.code).toBe('AUTH_INVALID');
    expect(failedPayload.threadId).toBe(threadA.id);
    await waitFor(
      context.events,
      'run.completed',
      (event) => payloadThreadId(event) === threadB.id,
    );
    expect(context.runtime.listMessages(threadB.id).map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(context.runtime.listMessages(threadA.id).map((message) => message.role)).toEqual([
      'user',
    ]);
    expect(context.db.runs.find((run) => run.threadId === threadA.id)?.error?.code).toBe(
      'AUTH_INVALID',
    );
    expect(
      context.logger.entries.some((entry) => entry.message === 'run failed' && entry.level === 'error'),
    ).toBe(true);
  });

  it('classifies unexpected throws as INTERNAL', async () => {
    const provider = new ControllableProvider({ failWith: new Error('boom') });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'explode');
    const failed = await waitFor(context.events, 'run.failed');
    const payload = expectValidPayload('run.failed', failed.payload);
    expect(payload.error.code).toBe('INTERNAL');
    expect(payload.error.message).toBe('Run execution failed');
    expect(JSON.stringify({ events: context.events, runs: context.db.runs, steps: context.db.runSteps, logs: context.logger.entries })).not.toContain('boom');
    expect(context.db.runs[0]?.status).toBe('failed');
    expect(context.db.runSteps.some((step) => step.kind === 'error')).toBe(true);
  });

  it('a throwing bus listener never breaks the run (A-09 at runtime level)', async () => {
    const context = setup();
    context.bus.on('run.delta', () => {
      throw new Error('bad listener');
    });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'resilient');
    await waitFor(context.events, 'run.completed');
    expect(context.runtime.listMessages(thread.id)).toHaveLength(2);
    expect(
      context.logger.entries.some(
        (entry) => entry.message === 'event listener failed' && entry.level === 'error',
      ),
    ).toBe(true);
  });

  it('propagates provider resolution failures from sendChat', async () => {
    const context = setup({
      registry: makeRegistry({
        resolveError: new DomainError('AUTH_INVALID', 'credential missing', { retryable: false }),
      }),
    });
    const thread = context.runtime.createThread({});
    await expectRejected(context.send(thread.id, 'no provider'), 'AUTH_INVALID');
    expect(context.db.messages).toHaveLength(0);
    expect(context.db.runs).toHaveLength(0);
  });
});

describe('ConversationRuntime — context protections (R1-D10)', () => {
  it('throws an actionable CONTEXT_OVERFLOW and persists nothing', async () => {
    const context = setup({
      registry: makeRegistry({
        modelInfo: {
          id: 'fake-model',
          displayName: 'Tiny',
          contextWindow: 50,
          maxOutputTokens: 2048,
          capabilities: ['streaming'],
          source: 'user_override',
        },
      }),
    });
    const thread = context.runtime.createThread({});
    const overflow = await expectRejected(
      context.send(thread.id, 'q'.repeat(500)),
      'CONTEXT_OVERFLOW',
    );
    expect(overflow.retryable).toBe(false);
    expect(overflow.details).toMatchObject({ contextWindow: 50, modelId: 'fake-model' });
    expect(context.db.messages).toHaveLength(0);
    expect(context.db.runs).toHaveLength(0);
    expect(topics(context.events, 'run.created')).toHaveLength(0);
  });

  it('applies provider settings and the computed reservation to the request', async () => {
    const capturing = makeCapturingProvider(new FakeProvider());
    const context = setup({
      provider: capturing.provider,
      registry: makeRegistry({
        provider: capturing.provider,
        settings: { maxOutputTokens: 512, temperature: 0.3, reasoningBudgetTokens: 100 },
        modelInfo: {
          id: 'fake-model',
          displayName: 'Fake',
          contextWindow: 8192,
          maxOutputTokens: 4096,
          capabilities: ['streaming'],
          source: 'user_override',
        },
      }),
    });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'settings');
    await waitFor(context.events, 'run.completed');
    const request = capturing.requests[0];
    expect(request).toBeDefined();
    expect(request?.model).toBe('fake-model');
    expect(request?.maxOutputTokens).toBe(512);
    expect(request?.temperature).toBe(0.3);
    // MOD-01: a budget is sent only when the host resolved that the model's
    // provider admits one; the default registry claims nothing, so nothing is.
    expect(request?.reasoning).toBeUndefined();
    expect(request?.messages.at(-1)).toEqual({ role: 'user', parts: [{ type: 'text', text: 'settings' }] });
  });

  it('sends the reasoning effort only within what the model admits (MOD-01)', async () => {
    const capturing = makeCapturingProvider(new FakeProvider());
    const context = setup({
      provider: capturing.provider,
      registry: makeRegistry({
        provider: capturing.provider,
        reasoning: { supported: true, efforts: ['low', 'medium', 'high'], budget: true },
      }),
    });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'with effort', MODEL_REF, { effort: 'high' });
    await waitFor(context.events, 'run.completed');
    expect(capturing.requests[0]?.reasoning?.effort).toBe('high');
    expect(capturing.requests[0]?.reasoning?.budgetTokens).toBeUndefined();

    // A level the model does not admit is not sent at all.
    const rejecting = makeCapturingProvider(new FakeProvider());
    const other = setup({
      provider: rejecting.provider,
      registry: makeRegistry({
        provider: rejecting.provider,
        reasoning: { supported: true, efforts: ['low'], budget: false },
      }),
    });
    const thread2 = other.runtime.createThread({});
    await other.send(thread2.id, 'not admitted', MODEL_REF, { effort: 'high' });
    await waitFor(other.events, 'run.completed');
    expect(rejecting.requests[0]?.reasoning).toBeUndefined();
  });

  it('throttles partial run_steps writes and flushes the full text on completion', async () => {
    const context = setup({
      clock: makeTickingClock(),
      provider: new FakeProvider({ responseFor: () => 'w'.repeat(200) }),
    });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'throttle me');
    await waitFor(context.events, 'run.completed');
    const step = context.db.runSteps.find((s) => s.kind === 'model_call');
    expect(step?.payload.text).toBe('w'.repeat(200));
    // Ticking clock (100 ms/read): intermediate flushes happen, but not on
    // every delta (13 deltas → fewer updates than deltas).
    expect(context.stepUpdates.length).toBeGreaterThanOrEqual(2);
    expect(context.stepUpdates.length).toBeLessThan(13);
  });

  it('does not flush partials faster than partialFlushMs with a frozen clock', async () => {
    const context = setup({ partialFlushMs: 250 });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'frozen');
    await waitFor(context.events, 'run.completed');
    // Frozen clock: no intermediate flush, exactly the final one.
    expect(context.stepUpdates).toHaveLength(1);
  });
});

describe('ConversationRuntime — shutdown signal', () => {
  it('cancels the in-flight run when the shutdown signal aborts', async () => {
    const shutdown = new AbortController();
    const provider = new ControllableProvider({ chunkDelayMs: 10, text: 's'.repeat(60) });
    const context = setup({ provider, shutdownSignal: shutdown.signal });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'shutdown mid-stream');
    await waitFor(context.events, 'run.delta');
    shutdown.abort();
    await waitFor(
      context.events,
      'run.completed',
      (event) => payloadRunId(event) === result.runId,
    );
    expect(context.db.runs[0]?.status).toBe('cancelled');
    expect(result.runId).toBeTruthy();
  });

  it('detaches the shutdown listener when the run finalizes (no leaks)', async () => {
    const shutdown = new AbortController();
    let added = 0;
    let removed = 0;
    const originalAdd = shutdown.signal.addEventListener.bind(shutdown.signal);
    const originalRemove = shutdown.signal.removeEventListener.bind(shutdown.signal);
    shutdown.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      added += 1;
      originalAdd(...args);
    }) as AbortSignal['addEventListener'];
    shutdown.signal.removeEventListener = ((
      ...args: Parameters<AbortSignal['removeEventListener']>
    ) => {
      removed += 1;
      originalRemove(...args);
    }) as AbortSignal['removeEventListener'];
    const context = setup({ shutdownSignal: shutdown.signal });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'leak check');
    await waitFor(context.events, 'run.completed');
    expect(added).toBe(1);
    expect(removed).toBe(1);
    shutdown.abort();
    // Aborting after finalization must not emit or throw.
    const eventsAfterAbort = context.events.length;
    expect(eventsAfterAbort).toBeGreaterThan(0);
  });
});

describe('ConversationRuntime — thread management', () => {
  it('renames and deletes threads with thread.updated events', () => {
    const context = setup();
    const thread = context.runtime.createThread({ title: 'Original' });
    const renamed = context.runtime.renameThread(thread.id, 'Renamed');
    expect(renamed.title).toBe('Renamed');
    context.runtime.deleteThread(thread.id);
    expect(context.runtime.getThread(thread.id)).toBeNull();
    expect(context.runtime.listThreads()).toHaveLength(0);
    const updates = payloadsOf(context.events, 'thread.updated');
    expect(updates.map((update) => update.reason)).toEqual(['created', 'renamed', 'deleted']);
  });

  it('searches threads by title and message content', async () => {
    const context = setup();
    const alpha = context.runtime.createThread({ title: 'Alpha project' });
    context.runtime.createThread({ title: 'Beta' });
    await context.send(alpha.id, 'secret ingredient');
    const byTitle = context.runtime.searchThreads({ query: 'beta' });
    expect(byTitle.map((thread) => thread.id)).toEqual([context.runtime.listThreads()[1]?.id]);
    const byContent = context.runtime.searchThreads({ query: 'secret ingredient' });
    expect(byContent.map((thread) => thread.id)).toEqual([alpha.id]);
    expect(context.runtime.searchThreads({ query: 'nothing here' })).toHaveLength(0);
  });

  it('cancels the active run when its thread is deleted', async () => {
    const provider = new ControllableProvider({ chunkDelayMs: 10, text: 'd'.repeat(60) });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'delete me');
    await waitFor(context.events, 'run.delta');
    context.runtime.deleteThread(thread.id);
    expect(context.db.runs[0]?.status).toBe('cancelled');
    expect(result.runId).toBeTruthy();
  });

  it('rejects sendChat on a missing thread without persisting anything', async () => {
    const context = setup();
    await expectRejected(
      context.runtime.sendChat({ threadId: newEntityId('thr'), text: 'ghost', modelRef: MODEL_REF }),
      'VALIDATION',
    );
    expect(context.db.messages).toHaveLength(0);
    expect(context.db.runs).toHaveLength(0);
  });

  it('gates one active run per thread', async () => {
    const provider = new ControllableProvider({ chunkDelayMs: 10, text: 'g'.repeat(40) });
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    const first = await context.send(thread.id, 'first');
    await waitFor(context.events, 'run.delta');
    await expectRejected(context.send(thread.id, 'second'), 'INVALID_REQUEST');
    context.runtime.cancelRun(first.runId);
    const second = await context.send(thread.id, 'second');
    await waitFor(
      context.events,
      'run.completed',
      (event) => payloadRunId(event) === second.runId,
    );
    // 4 messages: user + cancelled partial (R1-UX1-D7) + user + assistant.
    expect(context.runtime.listMessages(thread.id)).toHaveLength(4);
  });
});

describe('ConversationRuntime — concurrent-run exclusion (P2 audit)', () => {
  it('two overlapping sends on one thread persist a single run and a single inference', async () => {
    const provider = new FakeProvider();
    const gated = makeGatedRegistry(makeRegistry({ provider }));
    const context = setup({ provider, registry: gated.registry });
    const thread = context.runtime.createThread({});
    const first = context.send(thread.id, 'first');
    const second = context.send(thread.id, 'second');
    // Both passed the pre-gate (nothing persisted yet) and stall on resolve.
    expect(context.db.runs).toHaveLength(0);
    gated.release();
    await first;
    // The in-transaction re-check rejects the overlapping send.
    await expectRejected(second, 'INVALID_REQUEST');
    // A single inference and a single valid write.
    expect(context.db.runs).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
    expect(context.db.messages.filter((message) => message.role === 'user')).toHaveLength(1);
    await waitFor(context.events, 'run.completed');
    expect(context.db.messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
    expect(context.db.txDepth).toBe(0);
  });

  it('two overlapping resumes of one interrupted run claim it once', async () => {
    const provider = new FakeProvider();
    const gated = makeGatedRegistry(makeRegistry({ provider }));
    const context = setup({ provider, registry: gated.registry });
    const thread = context.runtime.createThread({});
    const planted = plantCrashedRun(context, thread.id);
    context.runtime.recoverInterruptedRuns();
    expect(context.db.runs[0]?.status).toBe('interrupted');
    const first = context.runtime.resumeRun(planted.runId);
    const second = context.runtime.resumeRun(planted.runId);
    gated.release();
    await first;
    // The conditional claim rejects the overlapping resume.
    await expectRejected(second, 'INVALID_REQUEST');
    expect(context.db.runs).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
    await waitFor(context.events, 'run.completed');
    // The resume did not duplicate the triggering user message.
    expect(context.db.messages.filter((message) => message.role === 'user')).toHaveLength(1);
    expect(context.db.messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
    expect(context.db.txDepth).toBe(0);
  });

  it('thread deletion during provider resolution invalidates the pending send', async () => {
    const gated = makeGatedRegistry(makeRegistry({}));
    const context = setup({ registry: gated.registry });
    const thread = context.runtime.createThread({});
    const pending = context.send(thread.id, 'ghost');
    context.runtime.deleteThread(thread.id);
    gated.release();
    await expectRejected(pending, 'VALIDATION');
    expect(context.db.runs).toHaveLength(0);
    expect(context.db.messages).toHaveLength(0);
    expect(context.db.txDepth).toBe(0);
  });

  it('run discard during provider resolution invalidates the pending resume', async () => {
    const provider = new FakeProvider();
    const gated = makeGatedRegistry(makeRegistry({ provider }));
    const context = setup({ provider, registry: gated.registry });
    const thread = context.runtime.createThread({});
    const planted = plantCrashedRun(context, thread.id);
    context.runtime.recoverInterruptedRuns();
    const pending = context.runtime.resumeRun(planted.runId);
    context.runtime.discardRun(planted.runId);
    gated.release();
    await expectRejected(pending, 'INVALID_REQUEST');
    expect(context.db.runs[0]?.status).toBe('discarded');
    // The rejected resume never reached the provider.
    expect(provider.calls).toHaveLength(0);
    expect(context.db.txDepth).toBe(0);
  });
});

describe('ConversationRuntime — terminal persistence failures (P2 audit)', () => {
  it('reports an unconfirmed failure instead of success when the completion write fails', async () => {
    const db = makeDb();
    const runStore = makeRunStore(db);
    const originalMarkCompleted = runStore.markCompleted;
    runStore.markCompleted = () => {
      throw new DomainError('INTERNAL', 'simulated completion write failure');
    };
    const context = setup({ db, runs: runStore });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'hello');
    const failed = await waitFor(context.events, 'run.failed');
    const payload = expectValidPayload('run.failed', failed.payload);
    expect(payload.runId).toBe(result.runId);
    expect(payload.error.code).toBe('INTERNAL');
    expect(payload.error.message).toBe(TERMINAL_PERSISTENCE_FAILURE_MESSAGE);
    // No false success: no completed event, no consolidated assistant message.
    expect(topics(context.events, 'run.completed')).toHaveLength(0);
    expect(context.db.messages.filter((message) => message.role === 'assistant')).toHaveLength(0);
    expect(payloadsOf(context.events, 'run.state').map((state) => state.status)).toEqual([
      'streaming',
      'failed',
    ]);
    // The compensating write confirmed 'failed' with the fixed CAS message.
    expect(context.db.runs[0]?.status).toBe('failed');
    expect(context.db.runs[0]?.error?.message).toBe(TERMINAL_PERSISTENCE_FAILURE_MESSAGE);
    // The raw persistence error stayed in the log, never in events or the store.
    expect(context.logger.entries.map((entry) => entry.message)).toContain(
      'terminal persistence write failed',
    );
    expect(JSON.stringify(context.events)).not.toContain('simulated completion write failure');
    // The thread recovered: a new run completes normally afterwards.
    runStore.markCompleted = originalMarkCompleted;
    const second = await context.send(thread.id, 'again');
    await waitFor(
      context.events,
      'run.completed',
      (event) => payloadRunId(event) === second.runId,
    );
    expect(context.db.messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
    expect(context.db.txDepth).toBe(0);
  });

  it('reports an unconfirmed failure when the cancellation write fails', async () => {
    const db = makeDb();
    const runStore = makeRunStore(db);
    runStore.markCancelled = () => {
      throw new DomainError('INTERNAL', 'simulated cancel write failure');
    };
    const provider = new ControllableProvider({ chunkDelayMs: 10, text: 'x'.repeat(40) });
    const context = setup({ db, provider, runs: runStore });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'stop me');
    await waitFor(context.events, 'run.delta');
    context.runtime.cancelRun(result.runId);
    const failed = await waitFor(context.events, 'run.failed');
    const payload = expectValidPayload('run.failed', failed.payload);
    expect(payload.runId).toBe(result.runId);
    expect(payload.error.message).toBe(TERMINAL_PERSISTENCE_FAILURE_MESSAGE);
    // No cancelled terminal event and no consolidated assistant message (R1-D6).
    expect(topics(context.events, 'run.completed')).toHaveLength(0);
    expect(context.db.messages.filter((message) => message.role === 'assistant')).toHaveLength(0);
    expect(payloadsOf(context.events, 'run.state').map((state) => state.status)).toEqual([
      'streaming',
      'failed',
    ]);
    // The compensation confirmed 'failed'; the raw error stayed in the log.
    expect(context.db.runs[0]?.status).toBe('failed');
    expect(context.logger.entries.map((entry) => entry.message)).toContain(
      'terminal persistence write failed',
    );
    expect(JSON.stringify(context.events)).not.toContain('simulated cancel write failure');
    expect(context.db.txDepth).toBe(0);
  });

  it('releases the run and allows reconciliation when even the compensation fails', async () => {
    const db = makeDb();
    const runStore = makeRunStore(db);
    const markFailed = runStore.markFailed.bind(runStore);
    runStore.markFailed = () => {
      throw new DomainError('INTERNAL', 'simulated failure write error');
    };
    const provider = new FakeProvider({
      // Not retryable: a transient failure would be tried again instead of failing the run.
      failureFor: () => new DomainError('CONNECTIVITY', 'provider down', { retryable: false }),
    });
    const context = setup({ db, provider, runs: runStore });
    const thread = context.runtime.createThread({});
    const result = await context.send(thread.id, 'doomed');
    const failed = await waitFor(context.events, 'run.failed');
    const payload = expectValidPayload('run.failed', failed.payload);
    // The UI is told the outcome is unconfirmed with the fixed CAS message.
    expect(payload.error.code).toBe('INTERNAL');
    expect(payload.error.message).toBe(TERMINAL_PERSISTENCE_FAILURE_MESSAGE);
    // Both the original write and the compensation failed: the store keeps the
    // run active until reconciliation (startup recovery or cancelRun).
    expect(context.db.runs[0]?.status).toBe('streaming');
    const logs = context.logger.entries.map((entry) => entry.message);
    expect(logs).toContain('terminal persistence write failed');
    expect(logs).toContain('terminal compensation failed; store left unconfirmed');
    // The record was released: cancelRun reconciles the anomalous active state.
    expect(context.runtime.readConversation(thread.id).active?.needsReconciliation).toBe(true);
    runStore.markFailed = markFailed;
    expect(JSON.stringify(context.logger.entries)).not.toContain('simulated failure write error');
    const reconciled = context.runtime.cancelRun(result.runId);
    expect(reconciled.status).toBe('failed');
    expect(context.runtime.readConversation(thread.id).active).toBeNull();
    expect(context.db.txDepth).toBe(0);
  });
});

describe('ConversationRuntime — context manager (R2)', () => {
  const SUMMARY = JSON.stringify({ narrative: 'resumen corto', decisions: ['Usar SQLite'] });

  function memoryCompactions(): CompactionStorePort & { rows: CompactionDTO[] } {
    const rows: CompactionDTO[] = [];
    return {
      rows,
      latest: (threadId) => rows.filter((row) => row.threadId === threadId).at(-1) ?? null,
      create: (input) => {
        const row: CompactionDTO = {
          ...input,
          id: newEntityId('cmp'),
          createdAt: new Date(0).toISOString(),
          supersededBy: null,
        };
        rows.push(row);
        return row;
      },
    };
  }

  const isSummary = (request: ModelRequest) =>
    request.messages[0] !== undefined && messageText(request.messages[0]).startsWith('You compress');

  const smallModel: ModelInfo = {
    id: 'fake-model',
    displayName: 'Small',
    contextWindow: 8192,
    maxOutputTokens: 2048,
    capabilities: ['streaming'],
    source: 'user_override',
  };

  function longContext(failureFor?: (request: ModelRequest) => DomainError | undefined) {
    const capturing = makeCapturingProvider(
      new FakeProvider({
        responseFor: (request) => (isSummary(request) ? SUMMARY : 'r'.repeat(3000)),
        ...(failureFor === undefined ? {} : { failureFor }),
      }),
    );
    const compactions = memoryCompactions();
    const context = setup({
      provider: capturing.provider,
      registry: makeRegistry({ provider: capturing.provider, modelInfo: smallModel }),
      compactions,
    });
    return { ...context, requests: capturing.requests, compactions };
  }

  async function turn(context: ReturnType<typeof longContext>, threadId: string, text: string) {
    const { runId } = await context.send(threadId, text);
    await waitFor(context.events, 'run.state', (event) => {
      const payload = event.payload as { runId: string; status: string };
      return payload.runId === runId && payload.status !== 'streaming';
    });
    return runId;
  }

  it('compacts before answering and keeps every original message', async () => {
    const context = longContext();
    const thread = context.runtime.createThread({});
    for (let index = 0; index < 8; index += 1) {
      await turn(context, thread.id, `${String(index)} ${'p'.repeat(3000)}`);
    }
    expect(context.compactions.rows.length).toBeGreaterThan(0);
    expect(context.runtime.listMessages(thread.id)).toHaveLength(16);
    expect(payloadsOf(context.events, 'run.failed')).toEqual([]);
    const last = context.requests.at(-1)!;
    expect(messageText(last.messages[0]!)).toContain('resumen corto');
    expect(last.messages.length).toBeLessThan(15);
  });

  it('sends the instructions of the context sources', async () => {
    const capturing = makeCapturingProvider(new FakeProvider());
    const context = setup({
      provider: capturing.provider,
      registry: makeRegistry({ provider: capturing.provider }),
      contextSources: {
        load: () => ({ globalInstructions: 'Responde en español', agent: null, project: null, memories: [] }),
        suggestMemories: () => undefined,
      },
    });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'hola');
    await waitFor(context.events, 'run.completed');
    expect(capturing.requests[0]?.messages[0]).toEqual({
      role: 'system',
      parts: [{ type: 'text', text: 'Responde en español' }],
    });
  });

  it('explains that pinned memory is the problem and persists nothing (H5.1)', async () => {
    const capturing = makeCapturingProvider(new FakeProvider());
    const pinned = Array.from({ length: 30 }, (_, index) => ({
      id: `mem_${String(index).padStart(26, '0')}`,
      scope: 'global' as const,
      projectId: null,
      title: `fijada ${String(index)}`,
      content: 'palabra '.repeat(150),
      source: 'user' as const,
      status: 'active' as const,
      pinned: true,
      sourceThreadId: null,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    }));
    const context = setup({
      provider: capturing.provider,
      registry: makeRegistry({
        provider: capturing.provider,
        modelInfo: { id: 'fake-model', displayName: 'Small', contextWindow: 4096, maxOutputTokens: null, capabilities: ['streaming'], source: 'user_override' },
      }),
      contextSources: {
        load: () => ({ globalInstructions: '', agent: null, project: null, memories: pinned }),
        suggestMemories: () => undefined,
      },
    });
    const thread = context.runtime.createThread({});
    const overflow = await expectRejected(context.send(thread.id, 'hola'), 'CONTEXT_OVERFLOW');
    expect(overflow.message).toMatch(/pinned memory/);
    expect(overflow.details).toMatchObject({ cause: 'fixed_context' });
    expect(context.db.messages).toHaveLength(0);
    expect(capturing.requests).toHaveLength(0);
  });

  it('compacts once and retries when the provider reports an overflow', async () => {
    let overflowed = false;
    let armed = false;
    const context = longContext((request) => {
      if (armed && !overflowed && !isSummary(request)) {
        overflowed = true;
        return new DomainError('CONTEXT_OVERFLOW', 'too long', { retryable: false });
      }
      return undefined;
    });
    const thread = context.runtime.createThread({});
    await turn(context, thread.id, 'uno ' + 'p'.repeat(600));
    await turn(context, thread.id, 'dos ' + 'p'.repeat(600));
    expect(context.compactions.rows).toHaveLength(0);
    armed = true;
    const runId = await turn(context, thread.id, 'tres');
    expect(overflowed).toBe(true);
    expect(context.compactions.rows).toHaveLength(1);
    expect(context.db.runs.find((run) => run.id === runId)?.status).toBe('completed');
  });

  it('fails with CONTEXT_OVERFLOW when the retry overflows too', async () => {
    let armed = false;
    const context = longContext((request) =>
      armed && !isSummary(request)
        ? new DomainError('CONTEXT_OVERFLOW', 'too long', { retryable: false })
        : undefined,
    );
    const thread = context.runtime.createThread({});
    await turn(context, thread.id, 'uno ' + 'p'.repeat(600));
    await turn(context, thread.id, 'dos ' + 'p'.repeat(600));
    armed = true;
    const before = context.requests.filter((request) => !isSummary(request)).length;
    const runId = await turn(context, thread.id, 'tres');
    expect(context.db.runs.find((run) => run.id === runId)?.status).toBe('interrupted');
    expect(context.requests.filter((request) => !isSummary(request)).length - before).toBe(2);
  });

  it('does not compact on an out-of-memory error', async () => {
    let armed = false;
    const context = longContext(() =>
      armed ? new DomainError('ENGINE_OUT_OF_MEMORY', 'oom', { retryable: false }) : undefined,
    );
    const thread = context.runtime.createThread({});
    await turn(context, thread.id, 'uno ' + 'p'.repeat(600));
    await turn(context, thread.id, 'dos ' + 'p'.repeat(600));
    armed = true;
    await turn(context, thread.id, 'tres');
    expect(context.compactions.rows).toHaveLength(0);
  });

  it('reports the context plan and compacts on request', async () => {
    const context = longContext();
    const thread = context.runtime.createThread({});
    await turn(context, thread.id, 'uno ' + 'p'.repeat(600));
    await turn(context, thread.id, 'dos ' + 'p'.repeat(600));
    const plan = await context.runtime.getContextPlan(thread.id, MODEL_REF);
    expect(plan.contextWindow).toBe(8192);
    const compaction = await context.runtime.compactThread(thread.id, MODEL_REF);
    expect(compaction).not.toBeNull();
    expect((await context.runtime.getContextPlan(thread.id, MODEL_REF)).compactionId).toBe(compaction!.id);
  });

  it('creates a thread inside a project with an agent', () => {
    const context = setup();
    const projectId = newEntityId('prj');
    const agentId = newEntityId('agt');
    const created: unknown[] = [];
    const threads = makeThreadStore(context.db);
    const runtime = new ConversationRuntime({
      threads: { ...threads, create: (input) => (created.push(input), threads.create(input)) },
      messages: makeMessageStore(context.db),
      runs: makeRunStore(context.db),
      runSteps: makeRunStepStore(context.db),
      providers: makeRegistry(),
      uow: makeUnitOfWork(context.db),
      bus: context.bus,
    });
    runtime.createThread({ title: 't', projectId, agentId });
    expect(created).toEqual([{ title: 't', projectId, agentId }]);
  });
});

describe('ConversationRuntime — failure origin and partial output (R3.1)', () => {
  /** Streams `events`, then throws `failure` on the first call only. */
  function failingProvider(events: ModelEvent[], failure: Error): { provider: ModelProvider; requests: ModelRequest[] } {
    const requests: ModelRequest[] = [];
    const base = new FakeProvider();
    const provider: ModelProvider = {
      id: base.id,
      kind: base.kind,
      location: base.location,
      listModels: (signal) => base.listModels(signal),
      healthCheck: (signal) => base.healthCheck(signal),
      async *stream(request, signal) {
        requests.push(request);
        if (requests.length > 1) {
          yield* base.stream(request, signal);
          return;
        }
        yield* events;
        throw failure;
      },
    };
    return { provider, requests };
  }

  async function failOnce(events: ModelEvent[], failure: Error) {
    const { provider, requests } = failingProvider(events, failure);
    const context = setup({ provider });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'question');
    const failed = await waitFor(context.events, 'run.failed');
    return { context, thread, requests, error: expectValidPayload('run.failed', failed.payload).error };
  }

  it('attributes a provider failure to the provider without publishing its text or details', async () => {
    const failure = new DomainError('PROVIDER_UNAVAILABLE', 'remote said SECRET', { retryable: false, details: { body: 'SECRET' } });
    const { context, error } = await failOnce([], failure);
    expect(error).toEqual({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Provider operation failed',
      retryable: false,
      details: { source: 'provider' },
    });
    expect(JSON.stringify({ events: context.events, db: context.db.runs, logs: context.logger.entries })).not.toContain('SECRET');
    expect(context.db.messages.filter((message) => message.role === 'assistant')).toHaveLength(0);
  });

  it('keeps the partial text and reasoning of a failed run and leaves it out of the next context', async () => {
    const { context, thread, requests } = await failOnce(
      [{ type: 'reasoning_delta', text: 'thinking' }, { type: 'text_delta', text: 'half an answer' }],
      new DomainError('CONNECTIVITY', 'socket closed', { retryable: false }),
    );
    const [, partial] = context.runtime.listMessages(thread.id);
    expect(partial).toMatchObject({ role: 'assistant', status: 'incomplete', text: 'half an answer', reasoning: 'thinking' });
    const second = await context.send(thread.id, 'again');
    await waitFor(context.events, 'run.completed', (event) => payloadRunId(event) === second.runId);
    expect(JSON.stringify(requests[1]!.messages)).not.toContain('half an answer');
  });

  it('attributes a failed partial write to storage', async () => {
    const db = makeDb();
    const { provider } = failingProvider([{ type: 'text_delta', text: 'x' }], new Error('unused'));
    const runSteps = makeRunStepStore(db);
    const update = runSteps.updatePayload;
    let failures = 1;
    runSteps.updatePayload = (stepId, payload) => {
      if (failures-- > 0) throw new Error('disk SECRET');
      update(stepId, payload);
    };
    const context = setup({ db, provider, runSteps, partialFlushMs: 0 });
    const thread = context.runtime.createThread({});
    await context.send(thread.id, 'question');
    await until(() => context.db.runs.some((run) => run.status === 'interrupted'));
    expect(JSON.stringify(context.events)).toContain('persistence_error');
    expect(JSON.stringify(context.events)).not.toContain('SECRET');
  });
});
