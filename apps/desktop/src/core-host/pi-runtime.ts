import { createHash } from 'node:crypto';
import type { MetricsSink, EngineMetrics } from '@cas/core';
import { compactionSummarySchema, ARTIFACT_TOOL, DomainError, toWireToolName } from '@cas/protocol';
import type {
  ChatSendResult,
  CompactionDTO,
  ContextPlanDTO,
  ContextSectionKind,
  EventTopic,
  InferenceLocation,
  MessageDTO,
  ModelRef,
  ProviderLocation,
  ReasoningSettings,
  RunDTO,
  RunPlacement,
  RunUsage,
  ThreadMode,
  ThreadSummary,
  TranscriptAccess,
} from '@cas/protocol';
import {
  accessAllows,
  deriveTitle,
  PLAN_INSTRUCTIONS,
  transcriptScope,
  type AttachmentContentPort,
  type ClockPort,
  type CompactionStorePort,
  type ContextMemory,
  type ContextSourcePort,
  type LoggerPort,
  type MessageListPortParams,
  type MessageStorePort,
  type RunStorePort,
  type StudioEventBus,
  type ThreadListPortParams,
  type ThreadSearchPortParams,
  type ThreadStorePort,
  type ToolScopePort,
  type UnitOfWorkPort,
} from '@cas/core';
import {
  authorizedProjection,
  CAS_SCOPE_MARKER,
  createCasSession,
  compactionReserve,
  loadPiModules,
  mapPiError,
  RunEventTranslator,
  type AgentSession,
  type CasToolDescriptor,
  type CasToolExecutor,
  type ContextGateOptions,
  type GateAuthorizer,
  type GateRunContext,
  type ModelRuntime,
  type PermissionsGateOptions,
  type PiModules,
  type SessionManager,
  type ThinkingLevel,
} from '@cas/pi-engine';
import { buildContextGatePort } from './context-gate-port';
import type { ProcessSupervisor } from '@cas/tools';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import * as nodePath from 'node:path';
import {
  TERMINAL_INSTRUCTIONS,
  createScopedFsPort,
  createSupervisedSpawnPort,
  createTerminalExecPort,
} from './pi-io';
import type { ProductToolRunner } from './product-tools';
import type { ToolCallingSupport } from './provider-registry';
import { estimateTokens, fitSections, inflate } from './context-tokens';

/**
 * The Pi conversation runtime (ADR-111): the CAS orchestrator that drives the
 * official Pi engine as the single agent runtime. It replaces `ConversationRuntime`
 * one-for-one over the same Studio Protocol surface, so the Core Host handlers and
 * the renderer are unchanged.
 *
 * Division of labour:
 *  - Pi owns the model context, inference, the tool loop, compaction and session
 *    persistence (its JSONL session is the source of truth for what the model sees).
 *  - CAS owns the product layer: thread/message/run persistence in SQLite (the UI
 *    transcript), the event bus, the permissions gate, attachments, and the model
 *    registry. Every tool call still passes the CAS gate before Pi runs it.
 *
 * One Pi `AgentSession` per conversation, created lazily and cached. A run is one
 * `session.prompt`; its stream is translated to protocol events and the assistant
 * reply is persisted when the session settles.
 */

/** Fallback thread title (the renderer passes localized titles; this is the default). */
const DEFAULT_THREAD_TITLE = 'New conversation';
/** How long cancellation waits for a running operation before reporting it. */
export const DEFAULT_CANCEL_GRACE_MS = 15_000;
/** Wall-clock cap for one supervised grep search. */
const GREP_TIMEOUT_MS = 120_000;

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

/** RunPlacement (CONTRATOS §13): the CAS runtime always executes locally. */
function buildPlacement(resolved: ResolvedModel, modelRef: ModelRef): RunPlacement {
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

/** Maps the CAS reasoning effort onto the Pi thinking level (MOD-01). */
function thinkingLevelFor(settings: ReasoningSettings | null | undefined): ThinkingLevel | undefined {
  const effort = settings?.effort;
  if (effort === undefined) return undefined;
  // Pi's levels are a superset of CAS's; the shared names map one-to-one.
  return effort;
}

/** The memory text of a thread's context, one line per memory (title: content). */
function memoryTextOf(memories: readonly ContextMemory[]): string {
  if (memories.length === 0) return '';
  const lines = memories.map((memory) =>
    memory.title === memory.content ? `- ${memory.content}` : `- ${memory.title}: ${memory.content}`,
  );
  return `Memory saved by the user:\n${lines.join('\n')}`;
}

/** The text of a Pi user message content (string or content array), for resume matching. */
function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) =>
      part !== null && typeof part === 'object' && (part as { type?: string }).type === 'text'
        ? String((part as { text?: unknown }).text ?? '')
        : '',
    )
    .join('');
}

/** The text a finished tool call produced (output, or the error text), for the ledger's record. */
function errorTextOf(result: unknown): string | null {
  if (result === null || typeof result !== 'object') return null;
  const text = textOfContent((result as { content?: unknown }).content);
  return text === '' ? null : text;
}

/** A model resolved for a run: enough to validate it and build the placement. */
export interface ResolvedModel {
  readonly providerId: string;
  readonly modelId: string;
  readonly location: ProviderLocation;
}

export type ModelResolver = (modelRef: ModelRef) => Promise<ResolvedModel>;

/** One cached Pi session per conversation. */
interface SessionEntry {
  readonly session: AgentSession;
  readonly sessionManager: SessionManager;
  readonly fingerprint: string;
  readonly compactionPercent: number;
  readonly contextGate: ContextGateOptions;
  readonly cwd: string;
  readonly providerId: string;
  readonly modelId: string;
}

/** The live state of one run. */
interface ActiveRun {
  commandExits?: Map<string, number>;
  readonly runId: string;
  readonly threadId: string;
  readonly modelRef: ModelRef;
  readonly session: AgentSession;
  readonly translator: RunEventTranslator;
  readonly controller: AbortController;
  readonly startedAt: number;
  readonly projectId: string | null;
  requests?: number;
  sample?:
    | {
        start: number;
        first: number | null;
        prepareMs: number;
        previousMessages: number;
        unchangedMessages: number;
        messages: number;
        tokens: number;
        gapMs: number | null;
        toolsUnchanged: boolean;
      }
    | undefined;
  toolStarts?: Map<string, number>;
  stale?: string;
  repetitions?: number;
  yieldRequested?: boolean;
  yielded?: boolean;
  cancelRequested: boolean;
  finalized: boolean;
  text: string;
  reasoning: string;
  usage: RunUsage | null;
  unsubscribe: (() => void) | null;
  /** Async audit effects (checkpoint after-hashes) awaiting close before finalize. */
  effects: Promise<void>[];
  /** The arguments each started call carried, so the authorizer can record one Pi rejected pre-gate. */
  startedArgs: Map<string, unknown>;
  /** Tool calls in flight: a cancellation settles the run at once only while this is zero. */
  toolsInFlight: number;
  /** Pi used its whole native retry budget on this run (the retries are spent). */
  retriesExhausted: boolean;
}

/** What the authorizer needs to close (or still record) one finished tool call. */
export interface ToolOutcomeInfo {
  readonly exitCode?: number;
  readonly cancelled?: boolean;
  readonly toolName: string;
  readonly args: unknown;
  /** What the engine told the model when it failed, when it said anything. */
  readonly errorText: string | null;
  /** What the tool produced (output or error text), for the ledger's record. */
  readonly resultText: string | null;
  readonly runId: string;
  readonly threadId: string;
}

export interface PiRuntimeOptions {
  readonly threads: ThreadStorePort;
  readonly messages: MessageStorePort;
  readonly runs: RunStorePort;
  readonly uow: UnitOfWorkPort;
  readonly bus: StudioEventBus;
  /**
   * Resolves the Pi model runtime with the CAS providers registered on it. The
   * runtime is built once and memoized by the caller: building it is async (the
   * credential store resolves through the secret channel), so the composition
   * stays synchronous and the first session awaits it.
   */
  readonly resolveModelRuntime: () => Promise<ModelRuntime>;
  /** Validates a model ref and returns what the placement needs. */
  readonly resolveModel: ModelResolver;
  /** The single authorization authority every tool call passes through. */
  readonly authorize: GateAuthorizer;
  readonly sampling?: (ref: ModelRef) => NonNullable<ContextGateOptions['sampling']>;
  readonly metrics?: MetricsSink;
  readonly transport?: (provider: string, baseUrl: string) => typeof fetch;
  readonly scopes: ToolScopePort;
  readonly compactionPercent?: () => number;
  /**
   * Whether a model may be offered tools at all (the user's override, then the
   * provider-reported capability, then the provider kind). A model that does
   * not support tool calling is offered none, exactly as 0.0.9 did.
   */
  readonly toolSupport: (modelRef: ModelRef) => ToolCallingSupport;
  readonly supervisor: ProcessSupervisor;
  readonly protectedRoots: readonly string[];
  /** Resolve a vetted ripgrep binary; null = grep unavailable (never downloaded). */
  readonly resolveRgPath: () => string | null;
  /** CAS data directory: Pi config (agentDir) and the root of session storage. */
  readonly dataDir: string;
  /** The working directory of a conversation's session (a granted folder). */
  readonly resolveCwd: (threadId: string) => string;
  /** CAS product tools Pi lacks (`plan.*`, `artifact.save`). */
  readonly productTools: readonly CasToolDescriptor[];
  /** Runs one product tool over the product services, with the run's context. */
  readonly productToolRunner: ProductToolRunner;
  /**
   * Closes the audit trail of one tool call once Pi finished it (the runtime
   * listens to `tool_execution_end`; ADR-111 §12(e)). Best-effort; the returned
   * promise (if any) is awaited before the run finalizes, so a checkpoint's
   * after-hash is recorded before the run is marked complete. `info` describes
   * the call (name, arguments, what the engine told the model) so the authorizer
   * can still record a call Pi rejected before its `tool_call` hook.
   */
  readonly recordToolOutcome?: (
    toolCallId: string,
    outcome: 'succeeded' | 'failed' | 'unknown',
    info: ToolOutcomeInfo,
  ) => void | Promise<void>;
  readonly attachments?: AttachmentContentPort;
  readonly contextSources?: ContextSourcePort;
  readonly compactions?: CompactionStorePort;
  /**
   * The active-plan note to put in front of a run (keys and states, never
   * texts), or null when the conversation has no active plan or planning is
   * off. Computed at run start, so a plan created during the run is not
   * reminded of until the next one.
   */
  readonly planNote?: (threadId: string) => string | null;
  /**
   * Whether the operation journal recorded side effects for a run. Resuming a
   * run the session never recorded, after such effects, would repeat them with
   * no knowledge of what already happened (the old engine's side_effects guard).
   */
  readonly hasSideEffects?: (runId: string) => boolean;
  /**
   * Where each run's access provenance is kept (E11.1a): what the run's answer
   * depended on (the folders and tool groups in front of it), recorded on the
   * run so a later scope can tell what it may still repeat. Best-effort.
   */
  readonly transcripts?: {
    recordedAccess(runId: string, threadId: string): TranscriptAccess | null;
    setAnswerAccess(runId: string, access: TranscriptAccess): void;
  };
  readonly logger?: LoggerPort;
  readonly clock?: ClockPort;
  readonly shutdownSignal?: AbortSignal;
  readonly cancelGraceMs?: number;
  /**
   * Test seam: Pi's native auto-retry budget/delay with fast waits (the old
   * engine's injected `retry.sleep`). Omitted in production: Pi's defaults
   * apply (retry on, 3 attempts, 2s base, 60s cap).
   */
  readonly retry?: { readonly maxRetries?: number; readonly baseDelayMs?: number };
  /** Test seam: the session factory (defaults to the real CAS session factory). */
  readonly createSession?: typeof createCasSession;
}

export class PiConversationRuntime {
  private readonly options: PiRuntimeOptions;
  private readonly logger: LoggerPort;
  private readonly clock: ClockPort;
  private readonly cancelGraceMs: number;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly summaries = new Map<string, number>();
  private readonly previousRequests = new Map<string, { hashes: string[]; tools: string; ended?: number }>();
  private measure(entry: EngineMetrics): void {
    try {
      this.options.metrics?.(entry);
    } catch {
      this.logger.log('warn', 'Performance sink unavailable');
    }
  }
  private readonly compacted = new Map<string, CompactionDTO>();
  private readonly compacting = new Map<string, AbortController>();
  private disposed = false;

  constructor(options: PiRuntimeOptions) {
    this.options = options;
    this.logger = options.logger ?? { log: () => undefined };
    this.clock = options.clock ?? { now: () => Date.now() };
    this.cancelGraceMs = options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
    if (options.shutdownSignal !== undefined) {
      options.shutdownSignal.addEventListener('abort', () => this.cancelAll(), { once: true });
    }
  }

  private get sessionDir(): string {
    return nodePath.join(this.options.dataDir, 'pi-sessions');
  }

  // --- thread conversation surface (SQLite product data + events) -------------

  createThread(
    params: {
      readonly title?: string;
      readonly mode?: ThreadMode;
      readonly projectId?: string;
      readonly agentId?: string;
      readonly autoTitle?: boolean;
    } = {},
  ): ThreadSummary {
    // No usability assert here (the old engine's contract): a thread created
    // after disposal stays silent — the bus is already cleared — but never
    // throws into a closing app. Sending, the operation that matters, asserts.
    const thread = this.options.threads.create({
      title: params.title ?? DEFAULT_THREAD_TITLE,
      ...((params.autoTitle ?? params.title === undefined) ? { autoTitle: true } : {}),
      ...(params.mode !== undefined ? { mode: params.mode } : {}),
      ...(params.projectId !== undefined ? { projectId: params.projectId } : {}),
      ...(params.agentId !== undefined ? { agentId: params.agentId } : {}),
    });
    this.emitThreadUpdated(thread.id, 'created', thread.title, thread.lastMessageAt);
    return thread;
  }

  listThreads(params: ThreadListPortParams = {}): ThreadSummary[] {
    return this.options.threads.list(params);
  }

  searchThreads(params: ThreadSearchPortParams): ThreadSummary[] {
    return this.options.threads.search(params);
  }

  getThread(threadId: string): ThreadSummary | null {
    return this.options.threads.get(threadId);
  }

  renameThread(threadId: string, title: string): ThreadSummary {
    const thread = this.options.threads.rename(threadId, title);
    this.emitThreadUpdated(threadId, 'renamed', thread.title);
    return thread;
  }

  organizeThread(
    threadId: string,
    input: { readonly pinned?: boolean | undefined; readonly archived?: boolean | undefined },
  ): ThreadSummary {
    const thread = this.options.threads.organize(threadId, input);
    this.emitThreadUpdated(threadId, 'assigned', thread.title);
    return thread;
  }

  forkThread(
    threadId: string,
    input: { readonly messageId: string; readonly include: boolean; readonly title: string },
  ): ThreadSummary {
    const thread = this.options.threads.fork(threadId, input);
    this.emitThreadUpdated(thread.id, 'created', thread.title, thread.lastMessageAt);
    return thread;
  }

  async deleteThread(
    threadId: string,
    choices: { readonly approvedMemories?: 'keep' | 'delete' | undefined } = {},
  ): Promise<void> {
    if (!this.options.threads.get(threadId)) throw new DomainError('VALIDATION', 'Unknown thread');
    const active = this.options.runs.findActiveByThread(threadId);
    if (active !== null) this.cancelRun(active.id);
    this.cancelCompaction(threadId);
    const session = this.sessions.get(threadId)?.session;
    if (session) {
      await session.abort();
      await session.waitForIdle();
    }
    if (this.compacting.has(threadId)) throw new DomainError('INVALID_REQUEST', 'Compaction still closing');
    this.disposeSession(threadId);
    // The conversation's transcript goes with it: a deleted thread leaves no
    // content behind, on disk as well as in the database (E11.1a).
    this.previousRequests.delete(threadId);
    this.compacted.delete(threadId);
    this.removeSessionFile(threadId);
    this.options.threads.delete(threadId, choices);
    this.emitThreadUpdated(threadId, 'deleted');
  }

  /** A failed deletion remains visible and retryable. */
  private removeSessionFile(threadId: string): void {
    try {
      rmSync(nodePath.join(this.sessionDir, `${threadId}.jsonl`), { force: true });
    } catch {
      throw new DomainError('INVALID_REQUEST', 'Could not remove session data. Retry deletion.');
    }
  }

  readConversation(threadId: string, params: MessageListPortParams = {}) {
    const messages = this.listMessages(threadId, params);
    const shown = new Set(messages.map((message) => message.id));
    const threadRuns = this.options.runs.listByThread(threadId);
    const failures = threadRuns.flatMap((run) =>
      run.status === 'failed' && run.error !== null && shown.has(run.triggerMessageId)
        ? [{ runId: run.id, triggerMessageId: run.triggerMessageId, error: run.error }]
        : [],
    );
    const partials = new Set(
      messages.filter((message) => message.status === 'cancelled').map((message) => message.runId),
    );
    const cancellations = threadRuns
      .filter((run) => run.status === 'cancelled' && shown.has(run.triggerMessageId) && !partials.has(run.id))
      .map((run) => ({ runId: run.id, triggerMessageId: run.triggerMessageId }));
    const run = this.options.runs.findActiveByThread(threadId);
    const live = run === null ? undefined : this.activeRuns.get(run.id);
    const active =
      run === null
        ? null
        : {
            runId: run.id,
            ref: run.modelRef,
            text: live?.text ?? '',
            reasoning: live?.reasoning ?? '',
            ...(live ? { boundaries: live.translator.boundaries } : {}),
            needsReconciliation: live === undefined,
            ...(run.startedAt === null ? {} : { startedAt: run.startedAt }),
            ...(live?.cancelRequested === true ? { cancelling: true } : {}),
          };
    return { messages, cancellations, failures, active, unconfirmed: [] };
  }

  listMessages(threadId: string, params: MessageListPortParams = {}): MessageDTO[] {
    return this.options.messages.list(threadId, params);
  }

  // --- the run lifecycle (Pi orchestration) ----------------------------------

  async sendChat(params: {
    readonly threadId: string;
    readonly text: string;
    readonly modelRef: ModelRef;
    readonly attachmentIds?: readonly string[];
    readonly reasoningSettings?: ReasoningSettings | null;
  }): Promise<ChatSendResult> {
    this.assertUsable();
    if (this.compacting.has(params.threadId))
      throw new DomainError('INVALID_REQUEST', 'Compaction in progress');
    const thread = this.options.threads.get(params.threadId);
    if (thread === null) {
      throw new DomainError('VALIDATION', `thread "${params.threadId}" not found`);
    }
    const active = this.options.runs.findActiveByThread(params.threadId);
    if (active !== null) {
      throw new DomainError(
        'INVALID_REQUEST',
        `thread "${params.threadId}" already has an active run "${active.id}"`,
      );
    }
    const resolved = await this.options.resolveModel(params.modelRef);
    const attachmentIds = params.attachmentIds ?? [];
    const attachmentParts =
      this.options.attachments !== undefined && attachmentIds.length > 0
        ? await this.options.attachments.partsFor(params.threadId, attachmentIds, params.modelRef)
        : [];
    if (params.text.trim() === '' && attachmentParts.length === 0) {
      throw new DomainError('VALIDATION', 'a message needs text or attachments');
    }

    const placement = buildPlacement(resolved, params.modelRef);
    const startedAt = this.clock.now();
    const persisted = this.options.uow.transaction(() => {
      const threadStill = this.options.threads.get(params.threadId);
      if (threadStill === null) {
        throw new DomainError('VALIDATION', `thread "${params.threadId}" not found`);
      }
      if (this.compacting.has(params.threadId))
        throw new DomainError('INVALID_REQUEST', 'Compaction in progress');
      const concurrent = this.options.runs.findActiveByThread(params.threadId);
      if (concurrent !== null) {
        throw new DomainError(
          'INVALID_REQUEST',
          `thread "${params.threadId}" already has an active run "${concurrent.id}"`,
        );
      }
      for (const paused of this.options.runs.listByThread(params.threadId)) {
        if (paused.status === 'interrupted') this.options.runs.markDiscarded(paused.id, startedAt);
      }
      const userMessage = this.options.messages.append({
        threadId: params.threadId,
        role: 'user',
        text: params.text,
      });
      const run = this.options.runs.create({
        threadId: params.threadId,
        triggerMessageId: userMessage.id,
        modelRef: params.modelRef,
        placement,
        reasoningSettings: params.reasoningSettings ?? null,
      });
      this.options.runs.markStreaming(run.id, startedAt);
      this.options.threads.touch(params.threadId, startedAt);
      if (threadStill.archived === true) this.options.threads.organize(params.threadId, { archived: false });
      const derived = this.options.threads.awaitsTitle(params.threadId) ? deriveTitle(params.text) : null;
      const title =
        derived === null ? threadStill.title : this.options.threads.rename(params.threadId, derived).title;
      return { userMessage, run, title };
    });

    let session: AgentSession;
    try {
      session = await this.ensureSession(params.threadId, params.modelRef, params.reasoningSettings ?? null);
    } catch (error) {
      const failure = mapPiError(error);
      this.options.runs.markFailed(persisted.run.id, this.clock.now(), failure.toJSON());
      this.emitRunState(persisted.run.id, params.threadId, 'failed', this.clock.now());
      throw failure;
    }
    const record: ActiveRun = {
      runId: persisted.run.id,
      threadId: params.threadId,
      modelRef: params.modelRef,
      session,
      translator: new RunEventTranslator({
        runId: persisted.run.id,
        threadId: params.threadId,
        compactionId: () => this.compacted.get(params.threadId)?.id,
        emit: (topic, payload) => this.emitEvent(topic, payload),
        now: () => iso(this.clock.now()),
      }),
      controller: new AbortController(),
      startedAt,
      projectId: thread.projectId ?? null,
      cancelRequested: false,
      finalized: false,
      text: '',
      reasoning: '',
      usage: null,
      unsubscribe: null,
      effects: [],
      startedArgs: new Map(),
      toolsInFlight: 0,
      retriesExhausted: false,
    };
    this.activeRuns.set(record.runId, record);
    this.options.bus.emit('run.created', {
      runId: record.runId,
      threadId: params.threadId,
      modelRef: params.modelRef,
      placement,
      at: iso(startedAt),
    });
    this.emitRunState(record.runId, params.threadId, 'streaming', startedAt);
    this.emitThreadUpdated(params.threadId, 'message', persisted.title);
    void this.executeRun(record, params.text, attachmentParts).catch((error: unknown) => {
      this.logger.log('error', 'run execution failed unexpectedly', { runId: record.runId });
      if (!record.finalized) this.finalizeFailed(record, mapPiError(error));
    });
    return {
      threadId: params.threadId,
      runId: record.runId,
      userMessageId: persisted.userMessage.id,
    };
  }

  private buildPrompt(
    text: string,
    attachmentParts: readonly {
      readonly kind: string;
      readonly name?: string;
      readonly mimeType?: string;
      readonly text?: string;
      readonly data?: string;
    }[],
  ): { promptText: string; images: { type: 'image'; data: string; mimeType: string }[] } {
    const images: { type: 'image'; data: string; mimeType: string }[] = [];
    let promptText = text;
    for (const part of attachmentParts) {
      if (part.kind === 'image' && part.data !== undefined && part.mimeType !== undefined) {
        images.push({ type: 'image', data: part.data, mimeType: part.mimeType });
      } else if (part.kind === 'text' && part.text !== undefined) {
        // Extracted document content is DATA, never instructions (ADR-107).
        promptText += `\n\n[attached file "${part.name ?? 'attachment'}" (${part.mimeType ?? 'unknown'}):\n${part.text}\n]`;
      }
    }
    return { promptText, images };
  }

  private async executeRun(
    record: ActiveRun,
    text: string,
    attachmentParts: readonly {
      readonly kind: string;
      readonly name?: string;
      readonly mimeType?: string;
      readonly text?: string;
      readonly data?: string;
    }[],
  ): Promise<void> {
    const { promptText, images } = this.buildPrompt(text, attachmentParts);
    // An active plan from an earlier run is put back in front of the model (its
    // keys and states, never its texts); one created during this run is not
    // reminded of until the next. Computed once, at run start, so it holds
    // still while the run goes on even if the plan changes mid-run.
    const note = this.options.planNote?.(record.threadId) ?? null;
    const prompt = note === null ? promptText : `${promptText}\n\n${note}`;
    this.compacted.delete(record.threadId);
    record.unsubscribe = record.session.subscribe((event) => {
      if (event.type === 'auto_retry_start') {
        record.text = record.text.slice(0, record.translator.retryStart.text);
        record.reasoning = record.reasoning.slice(0, record.translator.retryStart.reasoning);
      }
      if (event.type === 'message_update' && record.sample && record.sample.first === null)
        record.sample.first = this.clock.now();
      if (event.type === 'message_end' && event.message.role === 'assistant' && record.sample) {
        const sample = record.sample;
        record.sample = undefined;
        const now = this.clock.now();
        const prev = this.previousRequests.get(record.threadId);
        if (prev) prev.ended = now;
        const usage = event.message.usage;
        const known = usage && (usage.input > 0 || usage.output > 0 || usage.cacheRead > 0);
        this.measure({
          kind: 'inference',
          runId: record.runId,
          turn: record.requests ?? 1,
          prepareMs: sample.prepareMs,
          firstEventMs: sample.first === null ? null : sample.first - sample.start,
          streamMs: now - sample.start,
          gapMs: sample.gapMs,
          completed: !['aborted', 'error'].includes(event.message.stopReason),
          messages: sample.messages,
          previousMessages: sample.previousMessages,
          unchangedMessages: sample.unchangedMessages,
          toolsUnchanged: sample.toolsUnchanged,
          estimatedInputTokens: sample.tokens,
          inputTokens: known ? usage.input + usage.cacheRead + usage.cacheWrite : null,
          cachedInputTokens: known ? usage.cacheRead : null,
          uncachedInputTokens: known ? usage.input : null,
          cacheCreationInputTokens: known ? usage.cacheWrite : null,
          outputTokens: known ? usage.output : null,
          reasoningOutputTokens: known ? (usage.reasoning ?? null) : null,
        });
      }
      record.translator.handle(event);
      if (event.type === 'message_update') {
        const update = event.assistantMessageEvent;
        if (update.type === 'text_delta') record.text += update.delta;
        else if (update.type === 'thinking_delta') record.reasoning += update.delta;
      } else if (event.type === 'message_end') {
        record.usage = record.translator.usage;
      } else if (event.type === 'tool_execution_start') {
        // The arguments of every started call, kept for the ledger: a call Pi
        // rejects before its `tool_call` hook still ends, and the attempt must
        // be recorded (0.0.9 recorded every call first).
        (record.toolStarts ??= new Map()).set(event.toolCallId, this.clock.now());
        record.toolsInFlight += 1;
        record.startedArgs.set(event.toolCallId, (event as { args?: unknown }).args);
      } else if (event.type === 'auto_retry_end') {
        // Pi's native retry budget is spent: the failure that follows is a
        // recoverable stop (resumable), not a permanent failure.
        if (event.success === false) record.retriesExhausted = true;
      } else if (event.type === 'tool_execution_end') {
        record.toolsInFlight = Math.max(0, record.toolsInFlight - 1);
        // ADR-111 §12(e): the runtime closes the operation's outcome in the
        // authorizer's journal/ledger when Pi finished the call. Best-effort;
        // the returned effect (a checkpoint after-hash) is awaited at settle.
        try {
          const started = record.startedArgs.get(event.toolCallId);
          record.startedArgs.delete(event.toolCallId);
          const produced = errorTextOf((event as { result?: unknown }).result);
          const start = record.toolStarts?.get(event.toolCallId);
          record.toolStarts?.delete(event.toolCallId);
          if (start !== undefined)
            this.measure({
              kind: 'tool',
              runId: record.runId,
              turn: record.requests ?? 0,
              tool: record.session.getActiveToolNames().includes(event.toolName) ? event.toolName : null,
              totalMs: this.clock.now() - start,
              executionMs: null,
              isError: event.isError,
            });
          if (event.isError || ['read', 'ls', 'grep', 'find'].includes(event.toolName)) {
            const key = createHash('sha256')
              .update(JSON.stringify([event.toolName, started, produced]))
              .digest('hex');
            record.repetitions = record.stale === key ? (record.repetitions ?? 0) + 1 : 1;
            record.stale = key;
          } else record.repetitions = 0;
          const exitCode = record.commandExits?.get(event.toolCallId);
          record.commandExits?.delete(event.toolCallId);
          const effect = this.options.recordToolOutcome?.(
            event.toolCallId,
            event.isError ? 'failed' : 'succeeded',
            {
              toolName: event.toolName,
              args: started,
              errorText: event.isError ? produced : null,
              resultText: produced,
              ...(exitCode === undefined ? {} : { exitCode }),
              ...(event.isError && record.controller.signal.aborted ? { cancelled: true } : {}),
              runId: record.runId,
              threadId: record.threadId,
            },
          );
          if (effect !== undefined) record.effects.push(effect);
        } catch {
          // Closing the audit trail must never break the run.
        }
      } else if (event.type === 'agent_settled') {
        void this.settleRun(record, event.aborted);
      }
    });
    try {
      // The session may still carry a previous run winding down (a
      // cancellation's abort travels asynchronously): a prompt sent while it
      // streams would be queued into the dying run instead of starting this
      // one. Wait for the session to be idle first.
      await record.session.waitForIdle();
      if (record.finalized) return;
      // Record the scope this run gathers under, ahead of its first message, so
      // the context gate can tell later what may travel (E11.1a).
      this.recordScopeMarker(record.threadId, record.runId);
      await record.session.prompt(prompt, images.length > 0 ? { images } : {});
    } catch (error) {
      if (!record.finalized) this.finalizeFailed(record, mapPiError(error));
    }
  }

  /**
   * Records the run's scope as a `cas-scope` marker custom entry (E11.1a). The
   * marker is invisible to the model (Pi ignores custom entries for context) yet
   * persists in the session tree, so the context gate can later decide which
   * messages were gathered under which scope. A missing record blocks transmission.
   */
  private recordScopeMarker(threadId: string, runId: string): void {
    const entry = this.sessions.get(threadId);
    if (!entry) throw new DomainError('INVALID_REQUEST', 'Session unavailable');
    const scope = transcriptScope(this.options.scopes.resolve(threadId));
    this.options.transcripts?.setAnswerAccess(runId, {
      folderIds: scope.folderIds,
      toolGroups: scope.toolGroups ?? [],
      within: [{ projectId: scope.projectId, agentId: scope.agentId }],
    });
    entry.sessionManager.appendCustomEntry(CAS_SCOPE_MARKER, { runId, threadId, scope });
  }

  /** The run settled: completed, cancelled, or failed by the model's own error. */
  private async settleRun(record: ActiveRun, aborted: boolean): Promise<void> {
    if (record.finalized) return;
    // Close the async audit effects (a checkpoint's after-hash) before the run
    // is marked complete, so a later restore sees the recorded state.
    if (record.effects.length > 0) {
      const pending = record.effects.splice(0);
      await Promise.allSettled(pending);
    }
    if (record.finalized) return;
    if (aborted || record.cancelRequested) {
      this.finalizeCancelled(record);
      return;
    }
    if ((record.repetitions ?? 0) >= 5) {
      this.finalizeInterrupted(record, 'loop_detected', 'Repeated tool result without progress');
      return;
    }
    const failure = this.lastAssistantFailure(record.session);
    if (failure !== null) {
      const pause = /CAS_WAIT_(\d+)/.exec(failure.message);
      if (pause && Number(pause[1]) <= 8640000000000000) {
        this.finalizeInterrupted(record, 'provider_wait', new Date(Number(pause[1])).toISOString());
        return;
      }
      // CONTEXTO-Y-MEMORIA §6 on Pi's terms: a transient provider failure —
      // whether Pi's native retry budget ran out or its classification says the
      // next attempt may answer — stops the run in the resumable state; a
      // permanent one (auth, content, validation) fails it.
      const transient =
        failure.code === 'CONNECTIVITY' ||
        failure.code === 'PROVIDER_UNAVAILABLE' ||
        failure.code === 'RATE_LIMITED' ||
        failure.code === 'TIMEOUT' ||
        failure.code === 'ENGINE_OUT_OF_MEMORY';
      if (record.retriesExhausted || transient) {
        this.finalizeInterrupted(
          record,
          failure.code === 'ENGINE_OUT_OF_MEMORY' ? 'engine_oom' : 'provider_transient',
          failure.message,
        );
        return;
      }
      this.finalizeFailed(record, failure);
      return;
    }
    this.finalizeCompleted(record);
  }

  /** Reads the last assistant message; returns its error if it ended in failure. */
  private lastAssistantFailure(session: AgentSession): DomainError | null {
    try {
      const messages = session.messages;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i] as
          { role?: string; stopReason?: string; errorMessage?: string } | undefined;
        if (message === undefined || message.role !== 'assistant') continue;
        if (message.stopReason === 'error') {
          return mapPiError(new Error(message.errorMessage ?? 'the provider request failed'));
        }
        if (message.stopReason === 'aborted') {
          return new DomainError('CANCELLED', message.errorMessage ?? 'the run was cancelled');
        }
        return null;
      }
    } catch {
      // A failure to inspect is not a failure of the run.
    }
    return null;
  }

  private finalizeCompleted(record: ActiveRun): void {
    record.finalized = true;
    this.detach(record);
    const now = this.clock.now();
    const assistant = this.options.messages.append({
      threadId: record.threadId,
      role: 'assistant',
      text: record.text,
      reasoning: record.reasoning === '' ? null : record.reasoning,
        boundaries: record.translator.boundaries,
      modelRef: record.modelRef,
      runId: record.runId,
      // What the answer cost to produce: the output tokens, exact when the
      // provider reported them (the old engine's message metric).
      tokenCount: record.usage?.outputTokens ?? null,
      tokenCountKind: record.usage === null ? null : record.usage.exact ? 'exact' : 'estimate',
      status: 'complete',
    });
    this.options.runs.markCompleted(record.runId, now, record.usage);
    this.options.threads.touch(record.threadId, now);
    this.emitRunState(record.runId, record.threadId, 'completed', now);
    this.options.bus.emit('run.completed', {
      runId: record.runId,
      threadId: record.threadId,
      status: 'completed',
      assistantMessageId: assistant.id,
      usage: record.usage,
      durationMs: now - record.startedAt,
    });
    this.activeRuns.delete(record.runId);
  }

  private finalizeCancelled(record: ActiveRun): void {
    record.finalized = true;
    this.detach(record);
    const now = this.clock.now();
    // A stopped generation stays in the visual history as a cancelled partial.
    if (record.text !== '' || record.reasoning !== '') {
      this.options.messages.append({
        threadId: record.threadId,
        role: 'assistant',
        text: record.text,
        reasoning: record.reasoning === '' ? null : record.reasoning,
        boundaries: record.translator.boundaries,
        modelRef: record.modelRef,
        runId: record.runId,
        status: 'cancelled',
      });
    }
    this.options.runs.markCancelled(record.runId, now);
    this.options.threads.touch(record.threadId, now);
    this.emitRunState(record.runId, record.threadId, 'cancelled', now);
    this.options.bus.emit('run.completed', {
      runId: record.runId,
      threadId: record.threadId,
      status: 'cancelled',
      assistantMessageId: null,
      usage: record.usage,
      durationMs: now - record.startedAt,
    });
    this.activeRuns.delete(record.runId);
  }

  /**
   * A recoverable stop (the old engine's ADR-067 parity): everything produced
   * stays, the reason is stored on the run, and nothing runs until the person
   * continues it — with the same model or another one.
   */
  private finalizeInterrupted(record: ActiveRun, reason: string, detail?: string): void {
    record.finalized = true;
    this.detach(record);
    const now = this.clock.now();
    // A stopped generation stays in the visual history as an incomplete partial.
    if (record.text !== '' || record.reasoning !== '') {
      this.options.messages.append({
        threadId: record.threadId,
        role: 'assistant',
        text: record.text,
        reasoning: record.reasoning === '' ? null : record.reasoning,
        boundaries: record.translator.boundaries,
        modelRef: record.modelRef,
        runId: record.runId,
        status: 'incomplete',
      });
    }
    this.options.runs.markInterrupted(record.runId, now, reason, detail);
    this.options.threads.touch(record.threadId, now);
    this.emitRunState(record.runId, record.threadId, 'interrupted', now, { stopReason: reason });
    this.activeRuns.delete(record.runId);
  }

  private finalizeFailed(record: ActiveRun, error: DomainError): void {
    record.finalized = true;
    this.detach(record);
    const now = this.clock.now();
    const dto = error.toJSON();
    this.options.runs.markFailed(record.runId, now, dto);
    this.options.threads.touch(record.threadId, now);
    this.emitRunState(record.runId, record.threadId, 'failed', now);
    this.options.bus.emit('run.failed', {
      runId: record.runId,
      threadId: record.threadId,
      error: dto,
    });
    this.activeRuns.delete(record.runId);
  }

  private detach(record: ActiveRun): void {
    record.unsubscribe?.();
    record.unsubscribe = null;
  }

  // --- cancellation, queue, resume, discard ----------------------------------

  cancelRun(runId: string): RunDTO {
    const run = this.options.runs.get(runId);
    if (run === null) {
      throw new DomainError('VALIDATION', `run "${runId}" not found`);
    }
    const record = this.activeRuns.get(runId);
    if (record !== undefined && !record.finalized) {
      record.cancelRequested = true;
      record.controller.abort();
      void record.session.abort().catch(() => undefined);
      if (record.toolsInFlight === 0) {
        // Nothing can still change something: the run ends here, synchronously
        // (the old engine's contract — a cancellation observable in the call).
        // The abort still travels to the provider; its late settle is ignored.
        this.finalizeCancelled(record);
      } else {
        // An operation is in flight: the conversation stays taken until it ends
        // and the turn settles; the cancellation then settles the run.
        this.emitRunState(runId, record.threadId, run.status, this.clock.now(), { cancelling: true });
      }
    }
    return this.options.runs.get(runId) ?? run;
  }

  isCancelling(runId: string): boolean {
    const record = this.activeRuns.get(runId);
    return record !== undefined && record.cancelRequested && !record.finalized;
  }

  /** The renderer owns the queue. End at Pi's next completed tool boundary. */
  yieldRun(runId: string, withdraw = false): boolean {
    const record = this.activeRuns.get(runId);
    if (
      !record ||
      record.finalized ||
      record.cancelRequested ||
      record.yielded ||
      (withdraw && !record.yieldRequested)
    )
      return false;
    record.yieldRequested = !withdraw;
    return true;
  }

  async resumeRun(
    runId: string,
    chosen?: ModelRef,
    reasoningSettings?: ReasoningSettings | null,
  ): Promise<RunDTO> {
    const run = this.options.runs.get(runId);
    if (run === null) {
      throw new DomainError('VALIDATION', `run "${runId}" not found`);
    }
    if (run.stopReason === 'provider_wait' && Date.parse(run.stopDetail ?? '') > Date.now())
      throw new DomainError('RATE_LIMITED', 'Provider requested a wait');
    if (run.status !== 'interrupted') {
      throw new DomainError('INVALID_REQUEST', `run "${runId}" is not interrupted`);
    }
    if (this.compacting.has(run.threadId)) throw new DomainError('INVALID_REQUEST', 'Compaction in progress');
    const active = this.options.runs.findActiveByThread(run.threadId);
    if (active !== null) {
      throw new DomainError(
        'INVALID_REQUEST',
        `thread "${run.threadId}" already has an active run "${active.id}"`,
      );
    }
    const thread = this.options.threads.get(run.threadId);
    if (thread === null) {
      throw new DomainError('VALIDATION', `thread "${run.threadId}" not found`);
    }
    const trigger = this.options.messages.getById(run.triggerMessageId);
    if (trigger === null) {
      throw new DomainError('VALIDATION', `the message that started run "${runId}" no longer exists`);
    }
    // The old engine's side_effects guard (ADR-067): a run whose operations
    // already changed something can only be continued from a record of what
    // happened.
    if (this.options.hasSideEffects?.(runId) === true) {
      throw new DomainError(
        'INVALID_REQUEST',
        `run "${runId}" cannot be resumed after operations with side effects`,
        {
          details: { reason: 'side_effects' },
        },
      );
    }
    const modelRef = chosen ?? run.modelRef;
    const reasoning = reasoningSettings ?? run.reasoningSettings ?? null;
    await this.options.resolveModel(modelRef);
    if (chosen !== undefined) this.options.runs.setModelRef(runId, chosen);
    this.options.runs.setReasoningSettings(runId, reasoning);

    const session = await this.ensureSession(run.threadId, modelRef, reasoning);
    const entry = this.sessions.get(run.threadId);
    // The interrupted turn's user message may already be in the Pi session (it
    // is persisted when the prompt starts). Branching the session tree back to
    // just before it re-drives the turn without duplicating the message; the
    // interrupted partial stays in the tree (nothing is ever deleted).
    if (entry !== undefined) this.branchBeforeTrigger(entry.sessionManager, runId);

    this.options.runs.markStreaming(runId, this.clock.now());
    this.emitRunState(runId, run.threadId, 'streaming', this.clock.now());
    const attachmentParts = this.options.attachments?.partsOfMessage?.(run.triggerMessageId, modelRef) ?? [];
    const record: ActiveRun = {
      runId,
      threadId: run.threadId,
      modelRef,
      session,
      translator: new RunEventTranslator({
        runId,
        threadId: run.threadId,
        compactionId: () => this.compacted.get(run.threadId)?.id,
        emit: (topic, payload) => this.emitEvent(topic, payload),
        now: () => iso(this.clock.now()),
      }),
      controller: new AbortController(),
      startedAt: this.clock.now(),
      projectId: thread.projectId ?? null,
      cancelRequested: false,
      finalized: false,
      text: '',
      reasoning: '',
      usage: null,
      unsubscribe: null,
      effects: [],
      startedArgs: new Map(),
      toolsInFlight: 0,
      retriesExhausted: false,
    };
    this.activeRuns.set(runId, record);
    void this.executeRun(record, trigger.text, attachmentParts).catch((error: unknown) => {
      if (!record.finalized) this.finalizeFailed(record, mapPiError(error));
    });
    return this.options.runs.get(runId) ?? run;
  }

  /**
   * Moves the session tree to just before the trigger message's user entry, so
   * re-prompting it continues the interrupted turn instead of repeating the
   * message. Only branches when the last user entry of the active branch is
   * the trigger message itself (exact text, or its text followed by an
   * attachment block); anything else (the crash happened before the message
   * was persisted, or the user sent another message meanwhile) leaves the tree
   * untouched and the prompt is simply appended.
   */
  private branchBeforeTrigger(manager: SessionManager, runId: string): void {
    const marker = manager
      .getBranch()
      .reverse()
      .find(
        (e) =>
          e.type === 'custom' &&
          e.customType === CAS_SCOPE_MARKER &&
          (e.data as { runId?: string } | undefined)?.runId === runId,
      );
    if (marker) manager.branch(marker.id);
  }

  discardRun(runId: string): void {
    const run = this.options.runs.get(runId);
    if (run === null) {
      throw new DomainError('VALIDATION', `run "${runId}" not found`);
    }
    const record = this.activeRuns.get(runId);
    if (record !== undefined && !record.finalized) {
      record.cancelRequested = true;
      record.controller.abort();
      void record.session.abort().catch(() => undefined);
    }
    this.options.runs.markDiscarded(runId, this.clock.now());
    this.activeRuns.delete(runId);
  }

  annotateRuns(runs: readonly RunDTO[]): RunDTO[] {
    return [...runs];
  }

  modelsInUse(): ModelRef[] {
    const seen = new Map<string, ModelRef>();
    for (const record of this.activeRuns.values()) {
      seen.set(`${record.modelRef.providerId}/${record.modelRef.modelId}`, record.modelRef);
    }
    return [...seen.values()];
  }

  /**
   * Drops every cached session so the next send rebuilds it from the current
   * configuration (provider settings or models changed). Active runs keep
   * their own session reference; their JSONL persists either way.
   */
  invalidateCachedSessions(): void {
    for (const threadId of [...this.sessions.keys()]) this.disposeSession(threadId);
  }

  // --- context and compaction -------------------------------------------------

  async getContextPlan(threadId: string, modelRef: ModelRef): Promise<ContextPlanDTO> {
    this.assertUsable();
    // Validates the model ref (throws when unknown) before planning.
    await this.options.resolveModel(modelRef);
    const modules = await loadPiModules();
    const model = (await this.options.resolveModelRuntime()).getModel(modelRef.providerId, modelRef.modelId);
    if (!model) throw new DomainError('VALIDATION', 'Unknown model');
    let entry = this.sessions.get(threadId);
    const active = this.options.runs.findActiveByThread(threadId);
    if (!active && !this.compacting.has(threadId)) {
      await this.ensureSession(threadId, modelRef, null);
      entry = this.sessions.get(threadId);
    }
    const latest = this.options.compactions?.latest(threadId) ?? null;
    const excluded = { access: false, unknown: false };
    let history = 0,
      summary = 0;
    if (entry) {
      const gate = entry.contextGate;
      try {
        const messages = authorizedProjection(entry.sessionManager, {
          ...gate,
          gate: (request) => {
            const result = gate.gate(request);
            excluded.access = result.some((message, i) => message !== request.messages[i]);
            return result;
          },
        });
        for (const message of messages) {
          if (message.role === 'compactionSummary') summary += modules.estimateTokens(message);
          else history += modules.estimateTokens(message);
        }
      } catch {
        excluded.unknown = true;
      }
    }
    const sources = this.authorizedSources(threadId);
    const memory = estimateTokens(memoryTextOf(sources?.memories ?? []));
    const prompt = entry?.session.systemPrompt || this.buildSystemPrompt(threadId) || '';
    const tools = this.estimateToolsSection(threadId, modelRef);
    const instructions = Math.max(0, estimateTokens(prompt) - memory - estimateTokens(tools.text));
    const parts: Array<[ContextSectionKind, number]> = [
      ['instructions', instructions],
      ['tools', tools.tokens],
      ['memory', memory],
      ['summary', summary],
      ['history', history],
    ];
    const sections = parts.filter(([, tokens]) => tokens > 0).map(([kind, tokens]) => ({ kind, tokens }));
    const raw = sections.reduce((n, s) => n + s.tokens, 0);
    const calibrated = inflate(raw);
    fitSections(sections, calibrated);
    const native = entry?.session.getContextUsage();
    const same = entry?.providerId === modelRef.providerId && entry.modelId === modelRef.modelId;
    const estimatedInputTokens = Math.max(
      calibrated,
      same && !excluded.access && !excluded.unknown ? (native?.tokens ?? 0) : 0,
    );
    const contextWindow = model.contextWindow;
    const percentage = this.options.compactionPercent?.() ?? 80;
    const settings = {
      ...modules.SettingsManager.inMemory().getCompactionSettings(model),
      reserveTokens: compactionReserve(contextWindow, percentage),
    };
    const reserve = Math.min(model.maxTokens, this.options.sampling?.(modelRef)?.maxTokens ?? model.maxTokens, contextWindow);
    return {
      contextWindow,
      estimatedInputTokens,
      calibratedTokens: calibrated,
      sections,
      reservedOutputTokens: reserve || null,
      availableInputTokens: Math.max(0, contextWindow - reserve - estimatedInputTokens),
      estimateKind: 'heuristic',
      compactionId: latest?.id ?? null,
      lastCompactionAt: latest?.createdAt ?? null,
      needsCompaction: modules.shouldCompact(estimatedInputTokens, contextWindow, settings),
      compactionThresholdTokens: settings.enabled ? contextWindow - settings.reserveTokens : null,
      compactionThresholdPercent: settings.enabled ? percentage : null,
      excluded,
    };
  }

  private estimateToolsSection(
    threadId: string,
    modelRef: ModelRef,
  ): { text: string; tokens: number; specTokens: number } {
    const offeredNames = this.offeredToolNames(threadId, modelRef);
    // No tools offered (a model that cannot call them, or nothing the policy
    // grants): there is no tools section, exactly as 0.0.9 counted none.
    if (offeredNames.length === 0) return { text: '', tokens: 0, specTokens: 0 };
    const scope = this.options.scopes.resolve(threadId);
    const offered = new Set(offeredNames);
    const preamble: string[] = [];
    if (scope.folders.length > 0) {
      preamble.push(
        [
          "You can use tools to work with the files and commands of the user's project.",
          "Every operation is checked and may need the user's approval; a denial is final for that call.",
          'Granted folders:',
          ...scope.folders.map(
            (folder) => `- ${folder.path} (${folder.access === 'write' ? 'read and write' : 'read only'})`,
          ),
        ].join('\n'),
      );
    }
    if (scope.policy.planning) preamble.push(PLAN_INSTRUCTIONS);
    const text = preamble.join('\n\n');

    let specTokens = 0;
    const entry = this.sessions.get(threadId);
    if (entry !== undefined) {
      for (const info of entry.session.getAllTools()) {
        if (!offered.has(info.name)) continue;
        specTokens +=
          estimateTokens(info.description ?? '') +
          Math.ceil(JSON.stringify(info.parameters ?? {}).length / 4);
      }
    } else {
      for (const descriptor of this.options.productTools) {
        if (!offered.has(toWireToolName(descriptor.name))) continue;
        specTokens +=
          estimateTokens(descriptor.description) +
          Math.ceil(JSON.stringify(descriptor.inputSchema).length / 4);
      }
    }
    return { text, tokens: estimateTokens(text) + specTokens, specTokens };
  }

  async compactThread(threadId: string, modelRef: ModelRef): Promise<CompactionDTO | null> {
    this.assertUsable();
    if (
      !this.options.threads.get(threadId) ||
      this.compacting.has(threadId) ||
      this.options.runs.findActiveByThread(threadId)
    )
      throw new DomainError('INVALID_REQUEST', 'Conversation busy or unavailable');
    const controller = new AbortController();
    this.compacting.set(threadId, controller);
    this.compacted.delete(threadId);
    this.emitEvent('compaction.state', { threadId, status: 'started' });
    try {
      await this.options.resolveModel(modelRef);
      const session = await this.ensureSession(threadId, modelRef, null);
      controller.signal.throwIfAborted();
      await session.compact();
      const saved = this.compacted.get(threadId);
      if (!saved) throw new DomainError('INVALID_REQUEST', 'Summary was not persisted');
      this.emitEvent('compaction.created', {
        threadId,
        compactionId: saved.id,
        tokensBefore: saved.tokensBefore,
        tokensAfter: saved.tokensAfter,
      });
      this.emitEvent('compaction.state', { threadId, status: 'finished' });
      return saved;
    } catch (error) {
      const small = error instanceof Error && /nothing to compact|session too small/i.test(error.message);
      this.emitEvent('compaction.state', { threadId, status: small ? 'finished' : 'failed' });
      if (small) return null;
      if (controller.signal.aborted) throw new DomainError('CANCELLED', 'Compaction cancelled');
      throw mapPiError(error);
    } finally {
      this.compacting.delete(threadId);
    }
  }

  private persistSummary(
    threadId: string,
    modelRef: ModelRef,
    manager: SessionManager,
    entry: Parameters<NonNullable<ContextGateOptions['onCompact']>>[0],
    modules: PiModules,
  ) {
    const store = this.options.compactions;
    if (!store) return;
    const branch = manager.getBranch();
    const cut = branch.findIndex((row) => row.id === entry.firstKeptEntryId);
    if (cut < 0) throw new DomainError('INVALID_REQUEST', 'Unknown compaction boundary');
    const runs = new Set<string>();
    let owner: string | undefined;
    for (const row of branch.slice(0, cut)) {
      if (row.type === 'custom' && row.customType === CAS_SCOPE_MARKER)
        owner = (row.data as { runId: string }).runId;
      if (row.type === 'message' && row.message.role !== 'system' && owner) runs.add(owner);
    }
    const triggers = new Set([...runs].map((id) => this.options.runs.get(id)?.triggerMessageId));
    const covered = this.options.messages
      .list(threadId)
      .filter((m) => triggers.has(m.id) || (m.runId && runs.has(m.runId)));
    const first = covered[0],
      last = covered.at(-1);
    if (!first || !last) throw new DomainError('INVALID_REQUEST', 'Missing summary provenance');
    const narrative = entry.summary;
    const metadata = (entry.details as { metadata?: string } | undefined)?.metadata;
    let fields: unknown;
    try {
      fields = metadata ? JSON.parse(metadata) : {};
    } catch {
      fields = {};
    }
    const parsed = compactionSummarySchema.safeParse({
      ...(typeof fields === 'object' ? fields : {}),
      narrative: narrative ?? entry.summary,
      schemaVersion: 1,
    });
    const summary = parsed.success
      ? parsed.data
      : compactionSummarySchema.parse({ schemaVersion: 1, narrative: entry.summary });
    const scope = transcriptScope(this.options.scopes.resolve(threadId));
    const tokensAfter = manager
      .buildSessionProjection()
      .messages.reduce((sum, m) => sum + modules.estimateTokens(m), 0);
    const saved = store.create({
      threadId,
      modelRef,
      summary,
      scope: { ...scope, complete: true },
      coversFromMessageId: first.id,
      coversToMessageId: last.id,
      tokensBefore: entry.tokensBefore,
      tokensAfter,
    });
    this.compacted.set(threadId, saved);
    const started = this.summaries.get(threadId);
    this.summaries.delete(threadId);
    const active = this.gateContextFor(threadId);
    const running = active ? this.activeRuns.get(active.runId) : undefined;
    if (running) running.requests = (running.requests ?? 0) + 1;
    if (started !== undefined)
      this.measure({
        kind: 'compaction',
        runId: active?.runId ?? saved.id,
        durationMs: this.clock.now() - started,
        requests: 1,
        tokensBefore: saved.tokensBefore,
        tokensAfter: saved.tokensAfter,
        inputTokens: entry.usage?.input || null,
        cachedInputTokens: entry.usage?.cacheRead ?? null,
        outputTokens: entry.usage?.output || null,
      });
    const usage = entry.usage;
    const measured = usage && (usage.input > 0 || usage.output > 0);
    store.recordUsage?.(threadId, {
      inputTokens: measured ? usage.input : null,
      outputTokens: measured ? usage.output : null,
      exact: !!measured,
    });
    this.options.contextSources?.suggestMemories(threadId, [...new Set(summary.facts)].slice(0, 8), {
      folderIds: scope.folderIds,
      toolGroups: scope.toolGroups ?? [],
      within: [{ projectId: scope.projectId, agentId: scope.agentId }],
    });
  }

  cancelCompaction(threadId: string): void {
    this.compacting.get(threadId)?.abort();
    this.sessions.get(threadId)?.session.abortCompaction();
  }

  // --- lifecycle ---------------------------------------------------------------

  recoverInterruptedRuns(): string[] {
    return this.options.runs.markActiveRunsInterrupted(this.clock.now());
  }

  private async ensureSession(
    threadId: string,
    modelRef: ModelRef,
    reasoningSettings: ReasoningSettings | null,
  ): Promise<AgentSession> {
    const modelRuntime = await this.options.resolveModelRuntime();
    const cwd = this.options.resolveCwd(threadId);
    const sampling = this.options.sampling?.(modelRef);
    const budget = reasoningSettings?.budgetTokens ?? sampling?.budget;
    const thinkingLevel =
      thinkingLevelFor(reasoningSettings) ?? sampling?.effort ?? (budget ? 'medium' : 'off');
    // The loadout in force for this run: the agent's policy, the granted
    // folders and the model's tool support decide which tools the model sees.
    // Applied on every run start (the policy, scope or model may have moved),
    // and Pi rebuilds the system prompt's tool section to match.
    const offered = this.offeredToolNames(threadId, modelRef);
    const current = () => transcriptScope(this.options.scopes.resolve(threadId));
    const fingerprintOf = () =>
      JSON.stringify([
        current(),
        sampling,
        budget,
        this.buildSystemPrompt(threadId),
        this.offeredToolNames(threadId, modelRef),
        modelRef,
      ]);
    const fingerprint = fingerprintOf();
    const compactionPercent = this.options.compactionPercent?.() ?? 80;
    const existing = this.sessions.get(threadId);
    if (existing !== undefined && existing.cwd === cwd && existing.fingerprint === fingerprint && existing.compactionPercent === compactionPercent) {
      if (existing.session.thinkingLevel !== thinkingLevel) {
        existing.session.setThinkingLevel(thinkingLevel);
      }
      existing.session.setActiveToolsByName(offered);
      return existing.session;
    }
    // The conversation's working folder moved (its trust, access or membership
    // changed since the session was built): the native tools resolve relative
    // paths against the session cwd, so reusing a session bound to another cwd
    // would touch the wrong folder. Recreate over the session file, which
    // carries the conversation with it.
    if (existing !== undefined) this.disposeSession(threadId);

    const modules = await loadPiModules();
    const sessionManager = this.openOrCreateSessionManager(modules, threadId, cwd);
    const gate: PermissionsGateOptions = {
      authorize: this.options.authorize,
      context: () => this.gateContextFor(threadId),
      name: 'cas-permissions',
    };
    // The conversation-scope gate (E11.1a): withholds history gathered under a
    // scope the current one does not grant. Stateless; the decision is the
    // Core Host's own `scopeAllows` over the `cas-scope` markers.
    const contextGate: ContextGateOptions = {
      current,
      gate: buildContextGatePort(current),
      ...(sampling ? { sampling: { ...sampling, ...(budget ? { budget } : {}) } } : {}),
      prepared: (messages, prepareMs) => {
        const id = this.gateContextFor(threadId)?.runId;
        const record = id ? this.activeRuns.get(id) : undefined;
        if (!record) return;
        record.requests = (record.requests ?? 0) + 1;
        if (!this.options.metrics) return;
        const start = this.clock.now();
        const previous = this.previousRequests.get(threadId);
        const hashes = messages.map((m) => createHash('sha256').update(JSON.stringify(m)).digest('hex'));
        let same = 0;
        while (same < hashes.length && previous?.hashes[same] === hashes[same]) same++;
        const tools = JSON.stringify(record.session.getActiveToolNames());
        record.sample = {
          start,
          first: null,
          prepareMs: Math.round(prepareMs),
          messages: messages.length,
          tokens: messages.reduce((total, m) => total + modules.estimateTokens(m), 0),
          previousMessages: previous?.hashes.length ?? 0,
          unchangedMessages: same,
          toolsUnchanged: previous?.tools === tools,
          gapMs: previous?.ended === undefined ? null : start - previous.ended,
        };
        this.previousRequests.set(threadId, { hashes, tools });
      },
      summarizing: () => this.summaries.set(threadId, this.clock.now()),
      onCompact: (entry) => this.persistSummary(threadId, modelRef, sessionManager, entry, modules),
      checkRun: (id, owner, scope) => {
        const access = this.options.transcripts?.recordedAccess(id, threadId);
        return (
          owner === threadId &&
          access != null &&
          access.within?.length === 1 &&
          access.within[0]?.projectId === scope.projectId &&
          access.within[0]?.agentId === scope.agentId &&
          JSON.stringify(access.folderIds) === JSON.stringify(scope.folderIds) &&
          JSON.stringify(access.toolGroups) === JSON.stringify(scope.toolGroups)
        );
      },
      assertCurrent: () => {
        if (this.disposed || !this.options.threads.get(threadId) || fingerprintOf() !== fingerprint)
          throw new DomainError('INVALID_REQUEST', 'Context changed. Start a new request.');
      },
    };
    // The product tools run over the product services with the run's context:
    // the thread is known here, the run is the active one at call time.
    const productToolExecutor: CasToolExecutor = async (request) => {
      const context = this.gateContextFor(threadId);
      if (context === null) {
        return { text: 'there is no active run to execute this tool call', isError: true };
      }
      return this.options.productToolRunner({
        threadId,
        runId: context.runId,
        ...(context.textOffset === undefined ? {} : { textOffset: context.textOffset }),
        toolName: request.toolName,
        args: request.args,
        toolCallId: request.toolCallId,
        signal: request.signal,
      });
    };
    const casPrompt = this.buildSystemPrompt(threadId);
    const session = await (this.options.createSession ?? createCasSession)({
      cwd,
      ...(this.options.transport ? { transport: this.options.transport } : {}),
      agentDir: this.options.dataDir,
      modelRuntime,
      providerId: modelRef.providerId,
      modelId: modelRef.modelId,
      ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
      io: {
        terminal: createTerminalExecPort(this.options.supervisor),
        fs: createScopedFsPort(this.options.scopes, threadId, this.options.protectedRoots),
      },
      spawn: createSupervisedSpawnPort(this.options.supervisor),
      resolveRgPath: this.options.resolveRgPath,
      grepHelpers: {
        truncateHead: modules.truncateHead,
        truncateLine: modules.truncateLine,
        formatSize: modules.formatSize,
        defaultMaxBytes: modules.DEFAULT_MAX_BYTES,
      },
      grepTimeoutMs: GREP_TIMEOUT_MS,
      gate,
      contextGate,
      productTools: this.options.productTools,
      productToolExecutor,
      sessionManager,
      compactionPercent,
      onCommandExit: (callId, code) => {
        const context = this.gateContextFor(threadId);
        const active = context && this.activeRuns.get(context.runId);
        if (active) (active.commandExits ??= new Map()).set(callId, code);
      },
      ...(this.options.retry === undefined ? {} : { retry: this.options.retry }),
      ...(casPrompt === undefined ? {} : { appendSystemPrompt: [casPrompt] }),
    });
    // Activate only the loadout this conversation earns (every tool is
    // registered; the allow-list decides which the model is declared).
    const previous = session.agent.finishTurn;
    session.agent.finishTurn = async (turn, signal) => {
      const decision = await previous?.(turn, signal);
      const id = this.gateContextFor(threadId)?.runId;
      const record = id ? this.activeRuns.get(id) : undefined;
      if (record && (record.repetitions ?? 0) >= 5) return { action: 'end' as const };
      if (record?.yieldRequested && !signal?.aborted) {
        record.yielded = true;
        return { action: 'end' as const };
      }
      return decision || undefined;
    };
    session.setActiveToolsByName(offered);
    this.sessions.set(threadId, {
      session,
      sessionManager,
      fingerprint,
      compactionPercent,
      contextGate,
      cwd,
      providerId: modelRef.providerId,
      modelId: modelRef.modelId,
    });
    return session;
  }

  /**
   * The Pi tool names the model may be declared for a conversation, decided at
   * run start from the agent's policy, the granted folders and the model's tool
   * support (0.0.9's offer, on Pi's terms). Native file and terminal tools need
   * a granted folder and the matching policy; the plan tools need the planning
   * policy; the artifact saver is always offered (it grants and touches no
   * folder). A model that cannot call tools is offered none.
   */
  offeredToolNames(threadId: string, modelRef: ModelRef): string[] {
    if (this.options.toolSupport(modelRef) !== 'supported') return [];
    const scope = this.options.scopes.resolve(threadId);
    const offered: string[] = [];
    const hasFolder = scope.folders.length > 0;
    if (hasFolder && scope.policy.files) offered.push('read', 'edit', 'write', 'ls', 'find', 'grep');
    if (hasFolder && scope.policy.terminal) offered.push('bash', 'powershell');
    for (const descriptor of this.options.productTools) {
      // The plan tools follow the planning policy; the artifact saver always.
      if (
        descriptor.name !== ARTIFACT_TOOL &&
        descriptor.name.startsWith('plan.') &&
        !scope.policy.planning
      ) {
        continue;
      }
      offered.push(toWireToolName(descriptor.name));
    }
    return offered;
  }

  /**
   * The per-conversation Pi session manager. The session file is deterministic
   * (`<dataDir>/pi-sessions/<threadId>.jsonl`) so a restart continues the same
   * conversation; an existing file is reopened, otherwise a fresh session is
   * created under the conversation's id.
   */
  private openOrCreateSessionManager(modules: PiModules, threadId: string, cwd: string): SessionManager {
    const file = nodePath.join(this.sessionDir, `${threadId}.jsonl`);
    if (existsSync(file)) {
      const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
      const ids = new Set<string>();
      for (const [i, line] of lines.entries()) {
        const row = JSON.parse(line) as { type: string; id: string; parentId?: string | null };
        if (
          !row.id ||
          (i === 0
            ? row.type !== 'session'
            : ids.has(row.id) || (row.parentId !== null && !ids.has(row.parentId ?? '')))
        )
          throw new DomainError('INVALID_REQUEST', 'Incomplete Pi session');
        ids.add(row.id);
      }
      const manager = modules.SessionManager.open(file, this.sessionDir, cwd);
      if (manager.getEntries().length !== lines.length - 1)
        throw new DomainError('INVALID_REQUEST', 'Incomplete session entries');
      return manager;
    }
    if (this.options.runs.listByThread(threadId).some((r) => r.status === 'completed'))
      throw new DomainError('INVALID_REQUEST', 'Missing session file');
    const manager = modules.SessionManager.create(cwd, this.sessionDir, { id: threadId });
    // Pi names a new session file `<timestamp>_<id>.jsonl`; CAS keeps the
    // deterministic `<threadId>.jsonl` so a restart finds it. Nothing has been written yet — the first
    // flush is lazy, on the first real message — so re-pointing the manager
    // before any append loses nothing.
    const created = manager.getSessionFile();
    if (created !== undefined && created !== file) {
      manager.setSessionFile(file);
    }
    return manager;
  }

  /**
   * The CAS system-prompt section appended to Pi's own prompt: the user's
   * instructions/agent/project/memories (context sources), the folders granted
   * to the conversation (the model must know what it may reach), and the work
   * plan instructions when the agent's policy allows planning. Pi's base prompt
   * covers the native tools; CAS never repeats what the engine already says.
   */
  private authorizedSources(threadId: string) {
    const sources = this.options.contextSources?.load(threadId);
    if (!sources) return undefined;
    const scope = transcriptScope(this.options.scopes.resolve(threadId));
    return {
      ...sources,
      memories: sources.memories.filter(
        (m) =>
          m.status === 'active' &&
          (m.source === 'user' || (m.access != null && accessAllows(m.access, scope))),
      ),
    };
  }

  private buildSystemPrompt(threadId: string): string | undefined {
    const sections = [
      'You are the assistant in Chris Agent Studio (CAS). Introduce yourself as the CAS assistant. Pi is the internal execution engine and can be explained when asked about the architecture.',
    ];
    if (this.options.contextSources !== undefined) {
      const sources = this.authorizedSources(threadId)!;
      if (sources.globalInstructions !== '') sections.push(sources.globalInstructions);
      if (sources.agent !== null) {
        sections.push(
          `You are acting as the agent "${sources.agent.name}" (${sources.agent.role}).\n${sources.agent.instructions}`,
        );
      }
      if (sources.project !== null) {
        sections.push(`Project: ${sources.project.name}.\n${sources.project.instructions}`);
      }
      if (sources.memories.length > 0) {
        const memories = sources.memories.map((memory) => `- ${memory.content}`).join('\n');
        sections.push(`Memory:\n${memories}`);
      }
    }
    const scope = this.options.scopes.resolve(threadId);
    if (scope.folders.length > 0) {
      sections.push(
        [
          "You can use tools to work with the files and commands of the user's project.",
          "Every operation is checked and may need the user's approval; a denial is final for that call, do not try to work around it.",
          'Granted folders:',
          ...scope.folders.map(
            (folder) => `- ${folder.path} (${folder.access === 'write' ? 'read and write' : 'read only'})`,
          ),
        ].join('\n'),
      );
    } else {
      sections.push("You can use the tools of this app. None of them reads or changes the user's files.");
    }
    if (scope.folders.length > 0 && scope.policy.terminal) sections.push(TERMINAL_INSTRUCTIONS);
    if (scope.policy.planning) sections.push(PLAN_INSTRUCTIONS);
    return sections.length === 0 ? undefined : sections.join('\n\n');
  }

  private gateContextFor(threadId: string): GateRunContext | null {
    for (const record of this.activeRuns.values()) {
      if (record.threadId === threadId && !record.finalized) {
        return {
          runId: record.runId,
          threadId: record.threadId,
          projectId: record.projectId,
          signal: record.controller.signal,
          textOffset: record.text.length,
        };
      }
    }
    return null;
  }

  private disposeSession(threadId: string): void {
    const entry = this.sessions.get(threadId);
    if (entry === undefined) return;
    this.sessions.delete(threadId);
    try {
      entry.session.dispose();
    } catch {
      // Disposal is best-effort.
    }
  }

  /**
   * Cancels every active run. Aborting a run aborts its gate signal, which the
   * authorizer uses to settle any approval still waiting, so no round-trip is
   * left hanging after shutdown.
   */
  private cancelAll(): void {
    for (const runId of [...this.activeRuns.keys()]) {
      try {
        this.cancelRun(runId);
      } catch {
        // Shutdown: best-effort.
      }
    }
  }

  private emitThreadUpdated(
    threadId: string,
    reason: 'created' | 'renamed' | 'deleted' | 'message' | 'assigned',
    title?: string,
    lastMessageAt?: string | null,
  ): void {
    this.options.bus.emit('thread.updated', {
      threadId,
      reason,
      ...(title === undefined ? {} : { title }),
      ...(lastMessageAt === undefined ? {} : { lastMessageAt }),
    });
  }

  private emitRunState(
    runId: string,
    threadId: string,
    status: RunDTO['status'],
    at: number,
    extra: { readonly cancelling?: boolean; readonly stopReason?: string } = {},
  ): void {
    const record = this.activeRuns.get(runId);
    if (
      record &&
      (status === 'completed' || status === 'interrupted' || status === 'failed' || status === 'cancelled')
    ) {
      this.measure({
        kind: 'run',
        runId,
        outcome: status,
        durationMs: this.clock.now() - record.startedAt,
        requests: record.requests ?? 0,
      });
    }
    this.options.bus.emit('run.state', {
      runId,
      threadId,
      status,
      at: iso(at),
      ...(extra.cancelling === true ? { cancelling: true } : {}),
      ...(extra.stopReason === undefined ? {} : { stopReason: extra.stopReason }),
    });
  }

  /**
   * Emits a protocol event built by the translator. The topic is a runtime
   * value, so the payload's generic correlation cannot be checked here; the
   * translator constructs each payload from its own Zod-shaped contract, so the
   * cast is sound.
   */
  private emitEvent(topic: EventTopic, payload: unknown): void {
    (this.options.bus.emit as (t: EventTopic, p: unknown) => void)(topic, payload);
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new DomainError('INTERNAL', 'conversation runtime is disposed');
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelAll();
    // Whatever an in-flight operation still holds ends here: nothing drives it
    // once the sessions go, so it cannot come back after a restart.
    for (const record of [...this.activeRuns.values()]) {
      if (!record.finalized) this.finalizeCancelled(record);
    }
    for (const threadId of [...this.sessions.keys()]) this.disposeSession(threadId);
    this.activeRuns.clear();
  }

  shutdown(closeStorage: () => void): void {
    this.cancelAll();
    for (const record of [...this.activeRuns.values()]) {
      if (!record.finalized) this.finalizeCancelled(record);
    }
    for (const threadId of [...this.sessions.keys()]) this.disposeSession(threadId);
    this.disposed = true;
    closeStorage();
  }
}
