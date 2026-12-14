import type {
  CompactionDTO,
  CompactionSummary,
  DomainErrorDTO,
  MemoryDTO,
  TranscriptAccess,
  MessageDTO,
  MessageRole,
  MessageStatus,
  ModelInfo,
  ModelProvider,
  ModelRef,
  ReasoningEffort,
  ReasoningSettings,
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
  TranscriptScope,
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
  readonly autoTitle?: boolean;
  readonly title: string;
  readonly mode?: ThreadMode;
  readonly projectId?: string | null;
  readonly agentId?: string | null;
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
  delete(threadId: string, choices?: { readonly approvedMemories?: 'keep' | 'delete' | undefined }): void;
  touch(threadId: string, at?: number): void;
  awaitsTitle(threadId: string): boolean;
  organize(threadId: string, input: { readonly pinned?: boolean | undefined; readonly archived?: boolean | undefined }): ThreadSummary;
  fork(threadId: string, input: { readonly messageId: string; readonly include: boolean; readonly title: string }): ThreadSummary;
}

export interface MessageAppendPortInput {
  readonly threadId: string;
  readonly role: MessageRole;
  readonly text: string;
  readonly reasoning?: string | null;
  readonly boundaries?: MessageDTO['boundaries'];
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
  /** The reasoning setting the run's requests use (MOD-01); absent = provider default. */
  readonly reasoningSettings?: ReasoningSettings | null;
}

export interface RunStorePort {
  create(input: RunCreatePortInput): RunDTO;
  get(runId: string): RunDTO | null;
  listByThread(threadId: string): RunDTO[];
  findActiveByThread(threadId: string): RunDTO | null;
  markStreaming(runId: string, at?: number): void;
  /** The model that answers from now on, when the user continues a run with another one. */
  setModelRef(runId: string, modelRef: ModelRef): void;
  /** The reasoning setting a resumed run adopts (MOD-01); null leaves the stored one. */
  setReasoningSettings(runId: string, settings: ReasoningSettings | null): void;
  markCompleted(runId: string, at: number, usage: RunUsage | null): void;
  markCancelled(runId: string, at: number): void;
  markFailed(runId: string, at: number, error: DomainErrorDTO): void;
  markInterrupted(runId: string, at?: number, reason?: string, detail?: string): void;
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

export interface CompactionCreatePortInput {
  readonly threadId: string;
  readonly coversFromMessageId: string;
  readonly coversToMessageId: string;
  readonly summary: CompactionSummary;
  readonly modelRef: ModelRef;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  /** Set when the cut falls inside a run. */
  readonly coversRunId?: string | null;
  readonly coversToEntrySeq?: number | null;
  /** Set when the summary was built from tool results. */
  readonly scope?: TranscriptScope | null;
}

export interface CompactionStorePort {
  /** The compaction currently in force for a thread. */
  latest(threadId: string): CompactionDTO | null;
  /** Persists a compaction, superseding the previous one. */
  create(input: CompactionCreatePortInput): CompactionDTO;
  /** What one request to the summarizer spent, whether or not a summary came of it. */
  recordUsage?(threadId: string, usage: SummaryUsage): void;
}

/** null = the provider did not report it. */
export interface SummaryUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly exact: boolean;
}

/** Everything outside the history that shapes the context of a thread. */
/**
 * A memory as the context reads it. One the app derived is only sent while what it came from is
 * still granted; approving it does not change that. Null or absent: it cannot be known.
 */
export type ContextMemory = MemoryDTO & { readonly access?: TranscriptAccess | null };

export interface ContextSources {
  readonly globalInstructions: string;
  readonly agent: { readonly name: string; readonly role: string; readonly instructions: string } | null;
  readonly project: { readonly name: string; readonly instructions: string } | null;
  /** Global memory plus the memory of the thread's project. */
  readonly memories: readonly ContextMemory[];
}

export interface ContextSourcePort {
  load(threadId: string): ContextSources;
  /**
   * Stores memory proposals for the thread's project, pending user approval, with what the
   * content they were drawn from depended on.
   */
  suggestMemories(threadId: string, items: readonly string[], access: TranscriptAccess): void;
}

export const EMPTY_CONTEXT_SOURCES: ContextSourcePort = {
  load: () => ({ globalInstructions: '', agent: null, project: null, memories: [] }),
  suggestMemories: () => undefined,
};

/** Per-provider defaults used when building a ModelRequest (R1-B1e). */
export interface ProviderDefaults {
  readonly maxOutputTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly reasoningBudgetTokens?: number | undefined;
  /** The provider's default reasoning effort, when it admits levels (MOD-01). */
  readonly reasoningEffort?: ReasoningEffort | undefined;
}

/**
 * What one model's reasoning can take, from the Core Host (MOD-01, CAS
 * 0.0.9). The renderer reads it to offer only real choices: never a level the
 * provider would reject, never a simulated budget.
 */
export interface ModelReasoningCapabilitiesDTO {
  /** Whether reasoning can be turned on at all for this model. */
  readonly supported: boolean;
  /** The effort levels the provider really admits (may include `off`). */
  readonly efforts: readonly ReasoningEffort[];
  /** Whether a token budget can be set per request. */
  readonly budget: boolean;
}

export interface ResolvedProvider {
  /** Reject a resolution superseded before the Run is admitted. */
  assertCurrent?(): void;
  readonly providerId: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  readonly provider: Omit<ModelProvider,'stream'>;
  readonly settings: ProviderDefaults | null;
  /** Catalog entry for the requested model, when known (null = unknown). */
  readonly modelInfo: ModelInfo | null;
  /** The model may be offered tools (capability or user override); absent = no. */
  readonly supportsTools?: boolean;
  /**
   * What the model's reasoning can take, honest per provider kind (MOD-01).
   * Absent = the host did not compute it; the runtime then sends nothing it
   * cannot be sure the provider admits.
   */
  readonly reasoning?: ModelReasoningCapabilitiesDTO;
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

/**
 * Attachment content for a send (CAS 0.0.8, ADR-107). The Core Host
 * implements it: it resolves staged ids into parts the context can count and
 * the provider can carry. Extracted document text is DATA, never
 * instructions: the framing of the block is part of the port's contract.
 */
export interface AttachmentContentPart {
  /** A real multimodal image: the provider receives the bytes, never a path. */
  readonly kind: 'image';
  readonly mimeType: string;
  readonly data: string;
  readonly attachmentId: string;
  readonly note?: string;
}

export interface AttachmentTextPart {
  readonly kind: 'text';
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly text: string;
  /** True when the content was reduced or converted (E3 honesty). */
  readonly transformed?: boolean;
  /** Why nothing could be extracted; presented as-is, never hidden. */
  readonly reason?: string;
}

export type AttachmentPart = AttachmentContentPart | AttachmentTextPart;

export interface AttachmentContentPort {
  /**
   * Parts of the staged attachments of a send; [] when there are none.
   * `modelRef` decides whether images may travel as real multimodal content
   * or must be reported as not sendable (E5: never silently dropped).
   */
  partsFor(
    threadId: string,
    attachmentIds: readonly string[],
    modelRef: { readonly providerId: string; readonly modelId: string },
  ): Promise<AttachmentPart[]>;
  /**
   * Parts of what a past message was sent with, so later requests still carry it. The same
   * message and model give the same parts, byte for byte, or a prefix cache reads it all again.
   */
  partsOfMessage?(
    messageId: string,
    modelRef: { readonly providerId: string; readonly modelId: string },
  ): readonly AttachmentPart[];
  /**
   * Whether the model may receive images. `unknown` (nothing declared) is
   * treated as "no" for sending: the part carries an honest note instead
   * (E5: never silently dropped, capabilities differentiated).
   */
  visionSupport?(modelRef: { readonly providerId: string; readonly modelId: string }): Promise<'supported' | 'unsupported' | 'unknown'>;
}