import type {
  DomainErrorDTO,
  MessageDTO,
  MessageRole,
  MessageStatus,
  ModelInfo,
  ModelProvider,
  ModelRef,
  ProviderKind,
  ProviderLocation,
  RunDTO,
  RunPlacement,
  RunStepDTO,
  RunStepKind,
  RunStepPayload,
  RunStepStatus,
  RunUsage,
  ThreadMode,
  ThreadSummary,
  TokenCountKind,
} from '@cas/protocol';

/**
 * Ports consumed by the conversation runtime (AGENTS.md: "@cas/core no
 * importa electron ni módulos de E/S de Node; usa puertos"). The Core Host
 * (apps/desktop) wires the concrete adapters: @cas/persistence repositories
 * satisfy these interfaces structurally; the provider registry resolves
 * ModelRefs into live ModelProvider instances; the secret resolver reaches
 * the main-process SecretBroker through the private MessagePort (R1-D7).
 */

export interface LoggerPort {
  log(level: 'debug' | 'warn' | 'error', message: string, details?: Record<string, unknown>): void;
}

export const NULL_LOGGER: LoggerPort = {
  log: () => undefined,
};

export interface ClockPort {
  now(): number;
}

export const SYSTEM_CLOCK: ClockPort = {
  now: () => Date.now(),
};

/** Synchronous atomic unit of work (persistence `withTransaction`). */
export interface UnitOfWorkPort {
  transaction<T>(work: () => T): T;
}

export interface ThreadCreatePortInput {
  readonly title: string;
  readonly mode?: ThreadMode;
}

export interface ThreadListPortParams {
  readonly limit?: number;
}

export interface ThreadSearchPortParams {
  readonly query: string;
  readonly limit?: number;
}

export interface ThreadStorePort {
  create(input: ThreadCreatePortInput): ThreadSummary;
  list(params?: ThreadListPortParams): ThreadSummary[];
  search(params: ThreadSearchPortParams): ThreadSummary[];
  get(threadId: string): ThreadSummary | null;
  rename(threadId: string, title: string): ThreadSummary;
  delete(threadId: string): void;
  touch(threadId: string, at?: number): void;
}

export interface MessageAppendPortInput {
  readonly threadId: string;
  readonly role: MessageRole;
  readonly text: string;
  readonly reasoning?: string | null;
  readonly modelRef?: ModelRef | null;
  readonly runId?: string | null;
  readonly tokenCount?: number | null;
  readonly tokenCountKind?: TokenCountKind | null;
  /** Completion state (R1-UX.1): defaults to `complete`; `cancelled` for stopped partials. */
  readonly status?: MessageStatus;
  readonly createdAt?: number;
}

export interface MessageListPortParams {
  readonly limit?: number;
}

export interface MessageStorePort {
  append(input: MessageAppendPortInput): MessageDTO;
  list(threadId: string, params?: MessageListPortParams): MessageDTO[];
  getById(messageId: string): MessageDTO | null;
}

export interface RunCreatePortInput {
  readonly threadId: string;
  readonly triggerMessageId: string;
  readonly modelRef: ModelRef;
  readonly placement: RunPlacement;
  readonly priority?: number;
}

export interface RunStorePort {
  create(input: RunCreatePortInput): RunDTO;
  get(runId: string): RunDTO | null;
  listByThread(threadId: string): RunDTO[];
  findActiveByThread(threadId: string): RunDTO | null;
  markStreaming(runId: string, at?: number): void;
  markCompleted(runId: string, at: number, usage: RunUsage | null): void;
  markCancelled(runId: string, at: number): void;
  markFailed(runId: string, at: number, error: DomainErrorDTO): void;
  markInterrupted(runId: string, at?: number): void;
  markDiscarded(runId: string, at?: number): void;
  /** Startup recovery: queued/streaming runs become interrupted. */
  markActiveRunsInterrupted(at?: number): string[];
}

export interface RunStepAppendPortInput {
  readonly runId: string;
  readonly kind: RunStepKind;
  readonly payload?: RunStepPayload;
  readonly status?: RunStepStatus;
}

export interface RunStepStorePort {
  listByRun(runId: string): RunStepDTO[];
  append(input: RunStepAppendPortInput): RunStepDTO;
  updatePayload(stepId: string, payload: RunStepPayload): void;
  close(stepId: string, status: RunStepStatus, at?: number): void;
}

/** Per-provider defaults used when building a ModelRequest (R1-B1e). */
export interface ProviderDefaults {
  readonly maxOutputTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly reasoningBudgetTokens?: number | undefined;
}

export interface ResolvedProvider {
  /** Reject a resolution superseded before the Run is admitted. */
  assertCurrent?(): void;
  readonly providerId: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  readonly provider: ModelProvider;
  readonly settings: ProviderDefaults | null;
  /** Catalog entry for the requested model, when known (null = unknown). */
  readonly modelInfo: ModelInfo | null;
}

export interface ProviderRegistryPort {
  /** Resolves a ModelRef into a live provider; rejects when unknown/disabled. */
  resolve(modelRef: ModelRef): Promise<ResolvedProvider>;
}

/**
 * Resolves a credential id to its plaintext key inside the Core Host. The
 * real implementation delegates to the main-process SecretBroker over the
 * private MessagePort (R1-D7); plaintext never reaches the renderer, logs or
 * persistence.
 */
export interface SecretResolverPort {
  resolveSecret(credentialId: string): Promise<string>;
}