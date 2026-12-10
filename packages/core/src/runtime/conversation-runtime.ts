import { DomainError, isAbortError } from '@cas/protocol';
import type {
  ChatSendResult,
  DomainErrorDTO,
  EventPayload,
  InferenceLocation,
  MessageDTO,
  ModelEvent,
  ModelMessage,
  ModelRef,
  ModelRequest,
  ProviderLocation,
  RunDTO,
  RunPlacement,
  RunStepPayload,
  RunUsage,
  StopReason,
  ThreadMode,
  ThreadSummary,
  TokenCountKind,
} from '@cas/protocol';
import {
  NULL_LOGGER,
  SYSTEM_CLOCK,
  type ClockPort,
  type LoggerPort,
  type MessageListPortParams,
  type MessageStorePort,
  type ProviderRegistryPort,
  type ResolvedProvider,
  type RunStepStorePort,
  type RunStorePort,
  type ThreadListPortParams,
  type ThreadSearchPortParams,
  type ThreadStorePort,
  type UnitOfWorkPort,
} from '../ports';
import type { StudioEventBus } from '../event-bus';
import { estimateMessagesTokens, planOutputReservation } from '../context-budget';

/** Default thread title when the caller does not provide one (data, not UI chrome; the renderer passes localized titles). */
export const DEFAULT_THREAD_TITLE = 'New conversation';

/** Maximum age between throttled partial-output writes to run_steps (R1-D6). */
export const DEFAULT_PARTIAL_FLUSH_MS = 250;

/**
 * Fixed CAS-generated message for unconfirmed terminal persistence (P2, audit
 * R1-2026-12-10): the raw persistence error stays in the log and never
 * reaches events, the store or the UI.
 */
export const TERMINAL_PERSISTENCE_FAILURE_MESSAGE =
  'run result could not be persisted; run state is unconfirmed';

export interface SendChatParams {
  readonly threadId: string;
  readonly text: string;
  readonly modelRef: ModelRef;
}

export interface ConversationRuntimeOptions {
  readonly threads: ThreadStorePort;
  readonly messages: MessageStorePort;
  readonly runs: RunStorePort;
  readonly runSteps: RunStepStorePort;
  readonly providers: ProviderRegistryPort;
  readonly uow: UnitOfWorkPort;
  readonly bus: StudioEventBus;
  readonly logger?: LoggerPort;
  readonly clock?: ClockPort;
  /** Aborting it cancels every in-flight run (app shutdown). */
  readonly shutdownSignal?: AbortSignal;
  readonly partialFlushMs?: number;
}

/** Mutable state of a run currently being executed (in-memory only). */
interface ActiveRunRecord {
  readonly runId: string;
  readonly threadId: string;
  readonly modelRef: ModelRef;
  readonly request: ModelRequest;
  readonly resolved: ResolvedProvider;
  readonly estimatedInputTokens: number;
  readonly controller: AbortController;
  readonly startedAt: number;
  cancelRequested: boolean;
  finalized: boolean;
  stepId: string | null;
  text: string;
  reasoning: string;
  usage: RunUsage | null;
  stopReason: StopReason | null;
  lastFlushAt: number;
  detachShutdown: (() => void) | null;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function inferenceLocationFor(location: ProviderLocation): InferenceLocation {
  switch (location) {
    case 'local':
      return 'local-engine';
    case 'cloud':
      return 'cloud';
    case 'remote-server':
      return 'remote-engine';
  }
}

/** RunPlacement (CONTRATOS §13): the R1 runtime always executes locally. */
function buildPlacement(resolved: ResolvedProvider, modelRef: ModelRef): RunPlacement {
  return {
    runtime: { location: 'local' },
    inference: {
      kind: 'model',
      location: inferenceLocationFor(resolved.location),
      providerId: resolved.providerId,
      modelId: modelRef.modelId,
    },
  };
}

/**
 * A-01 fix: MessageRole and ModelMessageRole are the same union, so persisted
 * roles map verbatim; no internal role (e.g. the core's 'agent') can reach the
 * wire because the types do not admit it.
 */
function toModelMessage(message: MessageDTO): ModelMessage {
  return { role: message.role, parts: [{ type: 'text', text: message.text }] };
}

/**
 * Inference context builder (R1-D6 amended by R1-UX1-D7, R1-UX.1 audit):
 * `cancelled` partial messages stay in the visual history but never enter the
 * model context — a stopped generation is not a successful answer the model
 * may rely on.
 */
function contextMessages(history: MessageDTO[]): ModelMessage[] {
  return history.filter((message) => message.status !== 'cancelled').map(toModelMessage);
}

function partialPayload(record: ActiveRunRecord): RunStepPayload {
  return { text: record.text, reasoning: record.reasoning };
}

/**
 * Final usage for persistence/events: provider-exact when reported, otherwise
 * the runtime estimate clearly marked `exact: false` (R1-D10: never mixed).
 */
function finalUsageFor(record: ActiveRunRecord): RunUsage | null {
  if (record.usage !== null) {
    return record.usage;
  }
  return {
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    exact: false,
    estimatedInputTokens: record.estimatedInputTokens,
  };
}

/**
 * Conversation runtime — adapted from the experimental core's orchestrator
 * `runAgentTask` (audit §6: "adaptar la ejecución de agentes propios,
 * incorporando streaming y cancelación por ejecución") over SQLite
 * persistence (conversation.ts → reimplementation). Lifecycle per run:
 *
 *   sendChat → transaction(user message + run + streaming + touch)
 *            → run.created / run.state(streaming) / thread.updated(message)
 *            → provider.stream(request, runSignal)
 *            → run.delta(text|reasoning) + throttled run_steps partials
 *            → completed | cancelled | failed (exactly one terminal event)
 *
 * Guarantees (parity tests: events, cancellation, conversation-independence,
 * error-isolation, no-leaks, resource-release):
 * - one active run per thread (gate); cancelling never breaks the thread;
 * - per-run AbortController linked to the shutdown signal (A-05 fix);
 * - a late provider response after cancellation is discarded (R1-D5); a
 *   partial produced before cancellation is persisted as a `cancelled`
 *   message — visible in the visual history, never sent as inference
 *   context (R1-D6 as amended by R1-UX1-D7);
 * - listener/store failures inside one run never affect other threads;
 * - every record is released (listeners, timers, partial state).
 */
export class ConversationRuntime {
  private readonly threads: ThreadStorePort;
  private readonly messages: MessageStorePort;
  private readonly runs: RunStorePort;
  private readonly runSteps: RunStepStorePort;
  private readonly providers: ProviderRegistryPort;
  private readonly uow: UnitOfWorkPort;
  private readonly bus: StudioEventBus;
  private readonly logger: LoggerPort;
  private readonly clock: ClockPort;
  private readonly shutdownSignal: AbortSignal | undefined;
  private readonly partialFlushMs: number;
  private readonly activeRuns = new Map<string, ActiveRunRecord>();
  private disposed = false;

  constructor(options: ConversationRuntimeOptions) {
    this.threads = options.threads;
    this.messages = options.messages;
    this.runs = options.runs;
    this.runSteps = options.runSteps;
    this.providers = options.providers;
    this.uow = options.uow;
    this.bus = options.bus;
    this.logger = options.logger ?? NULL_LOGGER;
    this.clock = options.clock ?? SYSTEM_CLOCK;
    this.shutdownSignal = options.shutdownSignal;
    this.partialFlushMs = options.partialFlushMs ?? DEFAULT_PARTIAL_FLUSH_MS;
  }

  /**
   * Startup recovery (MODELO-DATOS §5): runs left queued/streaming when the
   * process died become `interrupted` so the UI can offer resume/discard.
   */
  recoverInterruptedRuns(): string[] {
    const runIds = this.runs.markActiveRunsInterrupted();
    for (const runId of runIds) {
      this.logger.log('warn', 'run interrupted by previous shutdown', { runId });
    }
    return runIds;
  }

  createThread(params: { readonly title?: string; readonly mode?: ThreadMode } = {}): ThreadSummary {
    const thread = this.threads.create({
      title: params.title ?? DEFAULT_THREAD_TITLE,
      ...(params.mode !== undefined ? { mode: params.mode } : {}),
    });
    this.emitThreadUpdated(thread.id, 'created', thread.title, thread.lastMessageAt);
    return thread;
  }

  listThreads(params: ThreadListPortParams = {}): ThreadSummary[] {
    return this.threads.list(params);
  }

  searchThreads(params: ThreadSearchPortParams): ThreadSummary[] {
    return this.threads.search(params);
  }

  getThread(threadId: string): ThreadSummary | null {
    return this.threads.get(threadId);
  }

  renameThread(threadId: string, title: string): ThreadSummary {
    const thread = this.threads.rename(threadId, title);
    this.emitThreadUpdated(threadId, 'renamed', thread.title);
    return thread;
  }

  deleteThread(threadId: string): void {
    const active = this.runs.findActiveByThread(threadId);
    if (active !== null) {
      this.cancelRun(active.id);
    }
    this.threads.delete(threadId);
    this.emitThreadUpdated(threadId, 'deleted');
  }

  readConversation(threadId: string, params: MessageListPortParams = {}) {
    const messages = this.listMessages(threadId, params);
    const shown = new Set(messages.map((message) => message.id));
    const partials = new Set(messages.filter((message) => message.status === 'cancelled').map((message) => message.runId));
    const cancellations = this.runs.listByThread(threadId)
      .filter((run) => run.status === 'cancelled' && shown.has(run.triggerMessageId) && !partials.has(run.id))
      .map((run) => ({ runId: run.id, triggerMessageId: run.triggerMessageId }));
    const run = this.runs.findActiveByThread(threadId);
    const live = run === null ? undefined : this.activeRuns.get(run.id);
    const active = run === null ? null : {
      runId: run.id, ref: run.modelRef,
      text: live?.text ?? '', reasoning: live?.reasoning ?? '',
      needsReconciliation: live === undefined,
    };
    return { messages, cancellations, active };
  }

  listMessages(threadId: string, params: MessageListPortParams = {}): MessageDTO[] {
    return this.messages.list(threadId, params);
  }

  /**
   * Fire-and-forget chat send (R1-D4): persists user message + run in one
   * transaction, returns identifiers immediately; assistant content streams
   * through bus events. Throws before persisting when the thread is missing
   * or already has an active run (gate), when the provider cannot be
   * resolved, or when the request does not fit the context window
   * (CONTEXT_OVERFLOW, actionable, no automatic retry — R1-D10).
   */
  async sendChat(params: SendChatParams): Promise<ChatSendResult> {
    this.assertUsable();
    const thread = this.threads.get(params.threadId);
    if (thread === null) {
      throw new DomainError('VALIDATION', `thread "${params.threadId}" not found`);
    }
    const active = this.runs.findActiveByThread(params.threadId);
    if (active !== null) {
      throw new DomainError(
        'INVALID_REQUEST',
        `thread "${params.threadId}" already has an active run "${active.id}"`,
      );
    }
    const resolved = await this.providers.resolve(params.modelRef);
    const history = this.messages.list(params.threadId);
    const modelMessages: ModelMessage[] = contextMessages(history);
    modelMessages.push({ role: 'user', parts: [{ type: 'text', text: params.text }] });
    const estimatedInputTokens = estimateMessagesTokens(modelMessages);
    const reservation = planOutputReservation({
      estimatedInputTokens,
      contextWindow: resolved.modelInfo?.contextWindow ?? null,
      modelMaxOutputTokens: resolved.modelInfo?.maxOutputTokens,
      providerMaxOutputTokens: resolved.settings?.maxOutputTokens,
      modelId: params.modelRef.modelId,
    });
    const settings = resolved.settings;
    const request: ModelRequest = {
      model: params.modelRef.modelId,
      messages: modelMessages,
      ...(reservation !== undefined ? { maxOutputTokens: reservation } : {}),
      ...(settings?.temperature !== undefined ? { temperature: settings.temperature } : {}),
      ...(settings?.reasoningBudgetTokens !== undefined
        ? { reasoning: { budgetTokens: settings.reasoningBudgetTokens } }
        : {}),
    };
    const placement = buildPlacement(resolved, params.modelRef);
    const startedAt = this.clock.now();
    // P2 (audit R1): the pre-gate ran before the async provider resolve; the
    // thread may have been deleted or another run claimed meanwhile. The
    // exclusion is re-verified inside the transaction (atomic under BEGIN
    // IMMEDIATE, backed by the 0004 partial unique index) so overlapping
    // sends can never double-persist or double-infer.
    const persisted = this.uow.transaction(() => {
      resolved.assertCurrent?.();
      const threadStill = this.threads.get(params.threadId);
      if (threadStill === null) {
        throw new DomainError('VALIDATION', `thread "${params.threadId}" not found`);
      }
      const concurrent = this.runs.findActiveByThread(params.threadId);
      if (concurrent !== null) {
        throw new DomainError(
          'INVALID_REQUEST',
          `thread "${params.threadId}" already has an active run "${concurrent.id}"`,
        );
      }
      const userMessage = this.messages.append({
        threadId: params.threadId,
        role: 'user',
        text: params.text,
      });
      const run = this.runs.create({
        threadId: params.threadId,
        triggerMessageId: userMessage.id,
        modelRef: params.modelRef,
        placement,
      });
      this.runs.markStreaming(run.id, startedAt);
      this.threads.touch(params.threadId, startedAt);
      return { userMessage, run, title: threadStill.title };
    });
    const record: ActiveRunRecord = {
      runId: persisted.run.id,
      threadId: params.threadId,
      modelRef: params.modelRef,
      request,
      resolved,
      estimatedInputTokens,
      controller: new AbortController(),
      startedAt,
      cancelRequested: false,
      finalized: false,
      stepId: null,
      text: '',
      reasoning: '',
      usage: null,
      stopReason: null,
      lastFlushAt: startedAt,
      detachShutdown: null,
    };
    this.attachShutdown(record);
    this.activeRuns.set(record.runId, record);
    this.bus.emit('run.created', {
      runId: record.runId,
      threadId: params.threadId,
      modelRef: params.modelRef,
      placement,
      at: iso(startedAt),
    });
    this.emitRunState(record.runId, params.threadId, 'streaming', startedAt);
    this.emitThreadUpdated(params.threadId, 'message', persisted.title);
    void this.executeRun(record).catch(() => {
      // executeRun finalizes on every path; this catch only guards against
      // unexpected failures inside finalization itself (error isolation).
      this.logger.log('error', 'run execution failed unexpectedly', {
        runId: record.runId,
      });
    });
    return {
      threadId: params.threadId,
      runId: record.runId,
      userMessageId: persisted.userMessage.id,
    };
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new DomainError('INTERNAL', 'conversation runtime is disposed');
    }
  }

  private emitThreadUpdated(
    threadId: string,
    reason: EventPayload<'thread.updated'>['reason'],
    title?: string,
    lastMessageAt?: string | null,
  ): void {
    const payload: EventPayload<'thread.updated'> = { threadId, reason };
    if (title !== undefined) {
      payload.title = title;
    }
    if (lastMessageAt !== undefined) {
      payload.lastMessageAt = lastMessageAt;
    }
    this.bus.emit('thread.updated', payload);
  }

  private emitRunState(
    runId: string,
    threadId: string,
    status: EventPayload<'run.state'>['status'],
    at: number,
    modelRef?: ModelRef,
  ): void {
    this.bus.emit('run.state', { runId, threadId, status, at: iso(at), ...(modelRef === undefined ? {} : { modelRef }) });
  }

  private attachShutdown(record: ActiveRunRecord): void {
    const signal = this.shutdownSignal;
    if (signal === undefined) {
      return;
    }
    const onShutdown = (): void => {
      record.cancelRequested = true;
      record.controller.abort();
    };
    if (signal.aborted) {
      onShutdown();
      return;
    }
    signal.addEventListener('abort', onShutdown, { once: true });
    record.detachShutdown = () => {
      signal.removeEventListener('abort', onShutdown);
    };
  }

  /**
   * Streams the model reply for an already-persisted run. Every exit path
   * finalizes exactly once (completed | cancelled | failed); unexpected
   * internal errors are logged, never rethrown into the caller.
   */
  private async executeRun(record: ActiveRunRecord): Promise<void> {
    const signal = record.controller.signal;
    try {
      const step = this.runSteps.append({
        runId: record.runId,
        kind: 'model_call',
        payload: { text: '', reasoning: '' },
      });
      record.stepId = step.id;
      for await (const event of record.resolved.provider.stream(record.request, signal)) {
        if (record.cancelRequested || signal.aborted) {
          break;
        }
        this.applyEvent(record, event);
      }
      if (record.cancelRequested || signal.aborted) {
        this.finalizeCancelled(record);
        return;
      }
      this.finalizeCompleted(record);
    } catch (error) {
      if (
        record.cancelRequested ||
        signal.aborted ||
        isAbortError(error) ||
        (error instanceof DomainError && error.code === 'CANCELLED')
      ) {
        // A late error after cancellation is discarded, never surfaced (R1-D5).
        this.finalizeCancelled(record);
        return;
      }
      const domain = error instanceof DomainError
        ? new DomainError(error.code, 'Provider operation failed', { retryable: error.retryable })
        : new DomainError('INTERNAL', 'Run execution failed');
      this.logger.log('error', 'run failed', {
        runId: record.runId,
        threadId: record.threadId,
        code: domain.code,
      });
      this.finalizeFailed(record, domain);
    }
  }

  private applyEvent(record: ActiveRunRecord, event: ModelEvent): void {
    switch (event.type) {
      case 'text_delta':
        record.text += event.text;
        this.bus.emit('run.delta', {
          runId: record.runId,
          threadId: record.threadId,
          part: 'text',
          offset: record.text.length - event.text.length,
          text: event.text,
        });
        this.maybeFlushPartial(record);
        break;
      case 'reasoning_delta':
        record.reasoning += event.text;
        this.bus.emit('run.delta', {
          runId: record.runId,
          threadId: record.threadId,
          part: 'reasoning',
          offset: record.reasoning.length - event.text.length,
          text: event.text,
        });
        this.maybeFlushPartial(record);
        break;
      case 'usage': {
        const usage: RunUsage = {
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          cachedInputTokens: event.cachedInputTokens ?? null,
          exact: event.exact,
          estimatedInputTokens: event.exact ? null : record.estimatedInputTokens,
        };
        record.usage = usage;
        this.bus.emit('run.usage', { runId: record.runId, usage });
        break;
      }
      case 'stop':
        record.stopReason = event.reason;
        break;
    }
  }

  /** Throttled partial-output write (R1-D6): at most one per partialFlushMs. */
  private maybeFlushPartial(record: ActiveRunRecord): void {
    const now = this.clock.now();
    if (now - record.lastFlushAt < this.partialFlushMs) {
      return;
    }
    record.lastFlushAt = now;
    this.flushPartial(record);
  }

  private flushPartial(record: ActiveRunRecord): void {
    if (record.stepId !== null) {
      this.runSteps.updatePayload(record.stepId, partialPayload(record));
    }
  }

  private finalizeCompleted(record: ActiveRunRecord): void {
    if (record.finalized) {
      return;
    }
    const endedAt = this.clock.now();
    const usage = finalUsageFor(record);
    let tokenCount: number | null = null;
    let tokenCountKind: TokenCountKind | null = null;
    if (usage !== null && usage.outputTokens !== null) {
      tokenCount = usage.outputTokens;
      tokenCountKind = usage.exact ? 'exact' : 'estimate';
    }
    let assistantMessage: MessageDTO;
    try {
      assistantMessage = this.uow.transaction(() => {
        const message = this.messages.append({
          threadId: record.threadId,
          role: 'assistant',
          text: record.text,
          reasoning: record.reasoning === '' ? null : record.reasoning,
          modelRef: record.modelRef,
          runId: record.runId,
          tokenCount,
          tokenCountKind,
        });
        this.runs.markCompleted(record.runId, endedAt, usage);
        this.threads.touch(record.threadId, endedAt);
        this.flushPartial(record);
        if (record.stepId !== null) {
          this.runSteps.close(record.stepId, 'completed', endedAt);
        }
        return message;
      });
    } catch {
      this.handleTerminalWriteFailure(record, 'completed');
      return;
    }
    // P2 (audit R1): the in-memory terminal state is tied to a CONFIRMED
    // write; success is reported only once the transaction committed.
    record.finalized = true;
    this.emitRunState(record.runId, record.threadId, 'completed', endedAt);
    this.bus.emit('run.completed', {
      runId: record.runId,
      threadId: record.threadId,
      status: 'completed',
      assistantMessageId: assistantMessage.id,
      usage,
      durationMs: Math.max(0, endedAt - record.startedAt),
    });
    this.releaseRecord(record);
  }

  /**
   * Cancellation finalization: the run is marked cancelled. The partial text
   * stays auditable in run_steps AND is persisted as a `cancelled` assistant
   * message when the run produced content, so the stopped-generation state
   * remains part of the visual history of the original turn (R1-UX.1 audit;
   * R1-D6 amended by R1-UX1-D7): that message never enters the inference
   * context and never reads as a completed successful answer. Empty partials
   * write no message; the UI notice covers the turn.
   */
  private finalizeCancelled(record: ActiveRunRecord): void {
    if (record.finalized) {
      return;
    }
    const endedAt = this.clock.now();
    const hasPartial = record.text !== '' || record.reasoning !== '';
    let assistantMessageId: string | null;
    try {
      assistantMessageId = this.uow.transaction(() => {
        let messageId: string | null = null;
        if (hasPartial) {
          const message = this.messages.append({
            threadId: record.threadId,
            role: 'assistant',
            text: record.text,
            reasoning: record.reasoning === '' ? null : record.reasoning,
            modelRef: record.modelRef,
            runId: record.runId,
            tokenCount: null,
            tokenCountKind: null,
            status: 'cancelled',
          });
          messageId = message.id;
        }
        this.runs.markCancelled(record.runId, endedAt);
        this.flushPartial(record);
        if (record.stepId !== null) {
          this.runSteps.close(record.stepId, 'cancelled', endedAt);
        }
        return messageId;
      });
    } catch {
      this.handleTerminalWriteFailure(record, 'cancelled');
      return;
    }
    // P2 (audit R1): terminal state tied to a confirmed write (see finalizeCompleted).
    record.finalized = true;
    this.emitRunState(record.runId, record.threadId, 'cancelled', endedAt);
    this.bus.emit('run.completed', {
      runId: record.runId,
      threadId: record.threadId,
      status: 'cancelled',
      assistantMessageId,
      usage: null,
      durationMs: Math.max(0, endedAt - record.startedAt),
    });
    this.releaseRecord(record);
  }

  private finalizeFailed(record: ActiveRunRecord, error: DomainError): void {
    if (record.finalized) {
      return;
    }
    const endedAt = this.clock.now();
    const dto: DomainErrorDTO = error.toJSON();
    try {
      this.uow.transaction(() => {
        this.runs.markFailed(record.runId, endedAt, dto);
        this.flushPartial(record);
        if (record.stepId !== null) {
          this.runSteps.close(record.stepId, 'failed', endedAt);
        }
        this.runSteps.append({
          runId: record.runId,
          kind: 'error',
          payload: { detail: { error: dto } },
          status: 'failed',
        });
      });
    } catch {
      this.handleTerminalWriteFailure(record, 'failed');
      return;
    }
    // P2 (audit R1): terminal state tied to a confirmed write (see finalizeCompleted).
    record.finalized = true;
    this.emitRunState(record.runId, record.threadId, 'failed', endedAt);
    this.bus.emit('run.failed', { runId: record.runId, threadId: record.threadId, error: dto });
    this.releaseRecord(record);
  }

  /**
   * P2 (audit R1): a terminal persistence write could not be confirmed. The
   * run must never report success nor stay active (an active run would keep
   * the thread occupied until the next startup recovery). A compensating
   * write marks the run failed with the fixed CAS-generated message — the
   * logs record only operation and identifiers — then the
   * record is released and the UI is told the outcome is unconfirmed. If the
   * compensation also fails, startup recovery (markActiveRunsInterrupted)
   * reconciles the store on the next launch.
   */
  private handleTerminalWriteFailure(
    record: ActiveRunRecord,
    intended: 'completed' | 'cancelled' | 'failed',
  ): void {
    const endedAt = this.clock.now();
    const dto: DomainErrorDTO = new DomainError(
      'INTERNAL',
      TERMINAL_PERSISTENCE_FAILURE_MESSAGE,
    ).toJSON();
    this.logger.log('error', 'terminal persistence write failed', {
      runId: record.runId,
      threadId: record.threadId,
      intended,
    });
    let persistenceUnconfirmed = false;
    try {
      this.uow.transaction(() => {
        this.runs.markFailed(record.runId, endedAt, dto);
        this.flushPartial(record);
        if (record.stepId !== null) {
          this.runSteps.close(record.stepId, 'failed', endedAt);
        }
      });
    } catch {
      persistenceUnconfirmed = true;
      this.logger.log('error', 'terminal compensation failed; store left unconfirmed', {
        runId: record.runId,
      });
    }
    record.finalized = true;
    if (!persistenceUnconfirmed) {
      this.emitRunState(record.runId, record.threadId, 'failed', endedAt);
    }
    this.bus.emit('run.failed', {
      runId: record.runId,
      threadId: record.threadId,
      error: dto,
      ...(persistenceUnconfirmed ? { persistenceUnconfirmed: true } : {}),
    });
    this.releaseRecord(record);
  }

  /** Releases every resource tied to a finalized run (no-leaks parity). */
  private releaseRecord(record: ActiveRunRecord): void {
    this.activeRuns.delete(record.runId);
    record.detachShutdown?.();
    record.detachShutdown = null;
    record.text = '';
    record.reasoning = '';
  }

  /**
   * Cancels an in-flight run synchronously (ROADMAP R1: cancellation
   * observable in < 500 ms). Idempotent: repeated or post-terminal calls
   * return the current run status without side effects. The thread and its
   * history stay usable (R1-D5).
   */
  cancelRun(runId: string): RunDTO {
    const record = this.activeRuns.get(runId);
    if (record !== undefined && !record.finalized) {
      record.cancelRequested = true;
      record.controller.abort();
      this.finalizeCancelled(record);
    }
    const run = this.runs.get(runId);
    if (run === null) {
      throw new DomainError('VALIDATION', `run "${runId}" not found`);
    }
    if (record === undefined && (run.status === 'queued' || run.status === 'streaming')) {
      const endedAt = this.clock.now();
      const error = new DomainError('INTERNAL', TERMINAL_PERSISTENCE_FAILURE_MESSAGE).toJSON();
      this.uow.transaction(() => {
        this.runs.markFailed(runId, endedAt, error);
        for (const step of this.runSteps.listByRun(runId)) {
          if (step.status === 'running') {
            this.runSteps.close(step.id, 'failed', endedAt);
          }
        }
      });
      this.emitRunState(runId, run.threadId, 'failed', endedAt);
      this.bus.emit('run.failed', { runId, threadId: run.threadId, error });
      return this.runs.get(runId) ?? run;
    }
    return run;
  }

  /**
   * Re-executes an interrupted run (startup recovery, MODELO-DATOS §5). The
   * triggering user message is already persisted, so no duplication occurs;
   * only `interrupted` runs can resume and the thread gate still applies.
   */
  async resumeRun(runId: string): Promise<RunDTO> {
    this.assertUsable();
    const run = this.runs.get(runId);
    if (run === null) {
      throw new DomainError('VALIDATION', `run "${runId}" not found`);
    }
    if (run.status !== 'interrupted') {
      throw new DomainError(
        'INVALID_REQUEST',
        `run "${runId}" cannot be resumed from status "${run.status}"`,
      );
    }
    const thread = this.threads.get(run.threadId);
    if (thread === null) {
      throw new DomainError('VALIDATION', `thread "${run.threadId}" not found`);
    }
    const active = this.runs.findActiveByThread(run.threadId);
    if (active !== null) {
      throw new DomainError(
        'INVALID_REQUEST',
        `thread "${run.threadId}" already has an active run "${active.id}"`,
      );
    }
    const resolved = await this.providers.resolve(run.modelRef);
    const history = this.messages.list(run.threadId);
    const modelMessages: ModelMessage[] = contextMessages(history);
    const estimatedInputTokens = estimateMessagesTokens(modelMessages);
    const reservation = planOutputReservation({
      estimatedInputTokens,
      contextWindow: resolved.modelInfo?.contextWindow ?? null,
      modelMaxOutputTokens: resolved.modelInfo?.maxOutputTokens,
      providerMaxOutputTokens: resolved.settings?.maxOutputTokens,
      modelId: run.modelRef.modelId,
    });
    const settings = resolved.settings;
    const request: ModelRequest = {
      model: run.modelRef.modelId,
      messages: modelMessages,
      ...(reservation !== undefined ? { maxOutputTokens: reservation } : {}),
      ...(settings?.temperature !== undefined ? { temperature: settings.temperature } : {}),
      ...(settings?.reasoningBudgetTokens !== undefined
        ? { reasoning: { budgetTokens: settings.reasoningBudgetTokens } }
        : {}),
    };
    const startedAt = this.clock.now();
    const record: ActiveRunRecord = {
      runId,
      threadId: run.threadId,
      modelRef: run.modelRef,
      request,
      resolved,
      estimatedInputTokens,
      controller: new AbortController(),
      startedAt,
      cancelRequested: false,
      finalized: false,
      stepId: null,
      text: '',
      reasoning: '',
      usage: null,
      stopReason: null,
      lastFlushAt: startedAt,
      detachShutdown: null,
    };
    // P2 (audit R1): the status/thread/active checks above ran before the
    // async provider resolve; meanwhile the run may have been resumed by
    // another call, discarded, or the thread deleted. Re-verify inside the
    // transaction and claim the run there: the interrupted → streaming
    // transition is conditional on the status still being interrupted while
    // the write lock is held, so overlapping resumes can never both stream.
    this.uow.transaction(() => {
      resolved.assertCurrent?.();
      const threadStill = this.threads.get(run.threadId);
      if (threadStill === null) {
        throw new DomainError('VALIDATION', `thread "${run.threadId}" not found`);
      }
      const current = this.runs.get(runId);
      if (current === null) {
        throw new DomainError('VALIDATION', `run "${runId}" not found`);
      }
      if (current.status !== 'interrupted') {
        throw new DomainError(
          'INVALID_REQUEST',
          `run "${runId}" cannot be resumed from status "${current.status}"`,
        );
      }
      const concurrent = this.runs.findActiveByThread(run.threadId);
      if (concurrent !== null) {
        throw new DomainError(
          'INVALID_REQUEST',
          `thread "${run.threadId}" already has an active run "${concurrent.id}"`,
        );
      }
      this.runs.markStreaming(runId, startedAt);
    });
    this.attachShutdown(record);
    this.activeRuns.set(runId, record);
    this.emitRunState(runId, run.threadId, 'streaming', startedAt, run.modelRef);
    void this.executeRun(record).catch(() => {
      this.logger.log('error', 'run execution failed unexpectedly', {
        runId,
      });
    });
    return this.runs.get(runId) ?? run;
  }

  /**
   * Marks an interrupted run as discarded (UI action). Runs in any other
   * status are left untouched: terminal history is immutable.
   */
  discardRun(runId: string): void {
    const run = this.runs.get(runId);
    if (run === null) {
      throw new DomainError('VALIDATION', `run "${runId}" not found`);
    }
    if (run.status !== 'interrupted') {
      return;
    }
    this.runs.markDiscarded(runId, this.clock.now());
  }

  /** Cancels every in-flight run and refuses further use (app shutdown). */
  dispose(): void {
    this.disposed = true;
    for (const record of [...this.activeRuns.values()]) {
      if (!record.finalized) {
        record.cancelRequested = true;
        record.controller.abort();
        this.finalizeCancelled(record);
      }
    }
    this.activeRuns.clear();
  }
}