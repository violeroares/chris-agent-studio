import { DomainError, fromWireToolName, type ModelEvent, type ModelRef, type ModelRequest, type ReasoningSettings, type RunActivity, type RunStepPayload, type RunUsage, type StopReason, type TranscriptAccess, type TranscriptPart } from '@cas/protocol';
import type { StudioEventBus } from '../event-bus';
import type { ClockPort, LoggerPort, ResolvedProvider, RunStepStorePort, UnitOfWorkPort } from '../ports';
import type { ContextManager, ContextPlan, ContextPlanInput } from '../context/context-manager';
import { estimateTokens } from '../context/tokens';
import { HEURISTIC_INFLATION } from '../context/budget';
import type { TranscriptPort } from '../context/transcript';
import { persisting } from '../persistence-failure';
import { mergeWithin, withinOf } from '../context/history';
import { scopeFingerprint, type InvokeResult, type OfferedTools, type ToolHost } from '../tools/tool-host';
import type { LoopGuard } from './loop-guard';
import { transportFailure } from '../transport-failure';
import { InferenceMeter, type Measurement, type MetricsSink } from './inference-meter';
import { decideRetry, MAX_RETRIES, type RetryCount } from './retry-policy';
import { during, duringSync, writing } from './run-errors';
import type { ModelMessagePart } from '@cas/protocol';

/**
 * The model ↔ tool loop of one run (R3.1-DISENO §1). It reports how the run ended; the
 * conversation runtime owns the run's lifecycle and records that outcome.
 */

/**
 * Internal safety stop, not a limit the user manages (ADR-066): model calls a run may start between
 * two decisions of the user (sending, or continuing), retries and summaries included.
 */
export const INFERENCE_FUSE = 500;

/**
 * Characters of transcript a run may keep (ADR-072): about four thousand ordinary calls. Not a
 * limit the user manages; reaching it stops the run before anything else runs.
 */
export const MAX_TRANSCRIPT_CHARS = 64 * 1024 * 1024;

/** Replies in a row that may be cut off by the output limit and still be continued. */
export const MAX_CONTINUATIONS = 2;

/** Partial output rewritten per millisecond of waiting between writes, at most. */
const PARTIAL_CHARS_PER_MS = 2_000;

/** Calls honored per model turn; the rest are recorded as not executed. */
export const MAX_TOOL_CALLS_PER_ROUND = 8;

interface PendingToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

/** Mutable state of a run currently being executed (in-memory only). */
export interface ActiveRunRecord {
  readonly runId: string;
  readonly threadId: string;
  readonly modelRef: ModelRef;
  readonly resolved: ResolvedProvider;
  /** The reasoning setting this run's requests use (MOD-01); absent = resolved settings. */
  readonly reasoningSettings?: ReasoningSettings | null;
  estimatedInputTokens: number;
  /** The plan note of this run; undefined until taken. */
  planNote?: string | null | undefined;
  /** The scope the note was taken in. */
  noteScope?: string;
  readonly controller: AbortController;
  readonly startedAt: number;
  cancelRequested: boolean;
  /** The user has something to say: stop before the next inference, nothing cut off. */
  yieldRequested?: boolean;
  finalized: boolean;
  stepId: string | null;
  text: string;
  reasoning: string;
  usage: RunUsage | null;
  stopReason: StopReason | null;
  /** What the current inference is doing, as the interface is told. */
  activity?: RunActivity;
  lastFlushAt: number;
  detachShutdown: (() => void) | null;
  /** Tools offered for this inference, null = none. */
  offered: OfferedTools | null;
  pendingCalls: PendingToolCall[];
  /** What the current inference produced, in emission order. */
  parts: TranscriptPart[];
  /** Model turn number within the run, across resumptions. */
  turn: number;
  /** Usage of the finished inferences and of the current one. */
  totals: RunUsage | null;
  turnUsage: RunUsage | null;
  inferences: number;
  /** Lower bound for the next request: what the provider counted plus what was added. */
  floorInputTokens: number | undefined;
  /** Model calls started in this stretch, for the fuse. */
  spent: number;
  readonly loops: LoopGuard;
  /** What the request being answered held from granted folders and tool groups. */
  access: TranscriptAccess;
  /** Parts of an unfinished reply in the last request; with what follows they make the answer. */
  continued: readonly string[];
  /** Parts this execution has asked to be continued. */
  chain: string[];
  /** Tokens the last request saved by leaving old results out. */
  trimmedTokens: number;
  /** Heuristic size of the last request, to compare with what the provider counts. */
  rawInputTokens: number;
  /** Characters of transcript the run has stored. */
  stored: number;
  /** A tool is running and may still change something. */
  executing: boolean;
  /** Set while cancellation waits for that tool. */
  cancelTimer: ReturnType<typeof setTimeout> | null;
  /**
   * Attachments of the trigger message as model parts (0.0.8): they join the
   * first request of the run and stay with it on retries, so the person's
   * content is never dropped silently. Absent for runs without attachments.
   */
  readonly pendingParts?: readonly ModelMessagePart[];
  /** The message those parts belong to. */
  readonly triggerMessageId?: string;
}

function sum(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : a + b;
}

function optionalSum(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined ? b : b === undefined ? a : a + b;
}

/**
 * Usage of `count` inferences: the last one (`turn`) added to the previous ones (`total`). A run
 * with one inference keeps exactly what the provider reported.
 */
function addUsage(total: RunUsage | null, turn: RunUsage | null, count: number): RunUsage | null {
  if (count === 1) return turn;
  if (turn === null) return total === null ? null : { ...total, inferenceCount: count, complete: false };
  if (total === null) return { ...turn, inferenceCount: count, lastInputTokens: turn.inputTokens, complete: false };
  const written = optionalSum(total.cacheCreationInputTokens, turn.cacheCreationInputTokens);
  const reasoned = optionalSum(total.reasoningOutputTokens, turn.reasoningOutputTokens);
  return {
    ...(written === undefined ? {} : { cacheCreationInputTokens: written }),
    ...(reasoned === undefined ? {} : { reasoningOutputTokens: reasoned }),
    inputTokens: sum(total.inputTokens, turn.inputTokens),
    outputTokens: sum(total.outputTokens, turn.outputTokens),
    cachedInputTokens: sum(total.cachedInputTokens, turn.cachedInputTokens),
    exact: total.exact && turn.exact,
    estimatedInputTokens: turn.estimatedInputTokens,
    inferenceCount: count,
    lastInputTokens: turn.inputTokens,
    complete: total.complete !== false,
  };
}

export function contextInput(
  threadId: string,
  modelRef: ModelRef,
  resolved: ResolvedProvider,
  offered: OfferedTools | null = null,
  pendingParts?: readonly ModelMessagePart[],
): ContextPlanInput {
  return {
    threadId,
    model: { modelRef, provider: resolved.provider, modelInfo: resolved.modelInfo },
    userMaxOutput: resolved.settings?.maxOutputTokens,
    ...(offered !== null ? { tools: { preamble: offered.preamble, specTokens: offered.specTokens, note: offered.note } } : {}),
    ...(pendingParts === undefined || pendingParts.length === 0 ? {} : { pendingParts }),
  };
}

function buildRequest(record: ActiveRunRecord, plan: ContextPlan): ModelRequest {
  const settings = record.resolved.settings;
  // MOD-01 (CAS 0.0.9): reasoning is sent only when the host resolved what the
  // model really admits, and only in the forms its provider accepts. Nothing
  // is invented for a model without configurable reasoning.
  const reasoning = record.resolved.reasoning;
  // The person's choice for this run (MOD-01) over the resolved defaults.
  const chosenEffort = record.reasoningSettings?.effort ?? settings?.reasoningEffort;
  const chosenBudget = record.reasoningSettings?.budgetTokens ?? settings?.reasoningBudgetTokens;
  // Only an effort the provider really admits for the model is sent; an
  // unsupported choice (or none) leaves reasoning to the provider default.
  const effort =
    reasoning?.supported === true && chosenEffort !== undefined && reasoning.efforts.includes(chosenEffort) ? chosenEffort : undefined;
  const budget = reasoning?.budget === true && chosenBudget !== undefined ? chosenBudget : undefined;
  return {
    model: record.modelRef.modelId,
    messages: plan.messages,
    ...(record.offered !== null ? { tools: record.offered.specs } : {}),
    ...(plan.maxOutputTokens !== undefined ? { maxOutputTokens: plan.maxOutputTokens } : {}),
    ...(settings?.temperature !== undefined ? { temperature: settings.temperature } : {}),
    ...(settings?.topP !== undefined ? { topP: settings.topP } : {}),
    ...(effort !== undefined || budget !== undefined ? { reasoning: { ...(effort !== undefined ? { effort } : {}), ...(budget !== undefined ? { budgetTokens: budget } : {}) } } : {}),
  };
}

function partialPayload(record: ActiveRunRecord): RunStepPayload {
  return { text: record.text, reasoning: record.reasoning };
}

export interface RunEngineOptions {
  readonly context: ContextManager;
  readonly tools: ToolHost | null;
  readonly transcripts: TranscriptPort;
  readonly uow: UnitOfWorkPort;
  readonly runSteps: RunStepStorePort;
  readonly bus: StudioEventBus;
  readonly logger: LoggerPort;
  readonly clock: ClockPort;
  readonly partialFlushMs: number;
  /** Tests replace them so that nothing really waits. */
  readonly retry?: RetryOptions | undefined;
  /** Tests lower it; production keeps the default. */
  readonly maxTranscriptChars?: number | undefined;
  /** Receives the engine's measurements (numbers only). */
  readonly metrics?: MetricsSink | undefined;
}

export interface RetryOptions {
  /** Resolves after the wait, or at once when the signal fires. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly random?: () => number;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

/** Stops a summary at the inference fuse. */
class FuseReached extends Error {}

/** Longest wait whose end is still given as a time. */
const MAX_REPORTED_WAIT_MS = 365 * 24 * 60 * 60 * 1000;

function validJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export type RunOutcome =
  | { readonly kind: 'completed' }
  | { readonly kind: 'cancelled' }
  | {
      readonly kind: 'interrupted';
      readonly reason: 'round_fuse' | 'loop_detected' | 'storage_limit' | 'provider_transient' | 'provider_wait' | 'engine_oom' | 'output_truncated' | 'content_filtered' | 'abnormal_end';
      readonly detail?: string;
    };

/** What the expandable details of a stopped run show: CAS's own words plus a local server's excerpt. */
function technicalDetail(error: unknown): string {
  if (!(error instanceof DomainError)) return '';
  const status = error.details?.['status'];
  const said = error.details?.['providerDetail'];
  const parts = [error.code, typeof status === 'number' && !error.message.startsWith('HTTP') ? `HTTP ${String(status)}` : '', error.message, typeof said === 'string' ? said : ''];
  return parts.filter((part) => part !== '').join(' · ').slice(0, 200);
}

const FUSE: RunOutcome = { kind: 'interrupted', reason: 'round_fuse' };
const TRUNCATED: RunOutcome = { kind: 'interrupted', reason: 'output_truncated' };
const FILTERED: RunOutcome = { kind: 'interrupted', reason: 'content_filtered' };

function loopNote(count: number): string {
  return `[Application note: you have received this same result ${String(count)} times. Do something different, or answer with what you have.]`;
}

/** Whether the parts asked to be continued close the request. */
function continues(sent: readonly string[], chain: readonly string[]): boolean {
  const tail = sent.slice(sent.length - chain.length);
  return chain.length <= sent.length && chain.every((part, index) => tail[index] === part);
}

export class RunEngine {
  private readonly context: ContextManager;
  private readonly tools: ToolHost | null;
  private readonly transcripts: TranscriptPort;
  private readonly uow: UnitOfWorkPort;
  private readonly runSteps: RunStepStorePort;
  private readonly bus: StudioEventBus;
  private readonly logger: LoggerPort;
  private readonly clock: ClockPort;
  private readonly partialFlushMs: number;
  private readonly maxTranscriptChars: number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly random: () => number;
  private readonly meter: InferenceMeter | null;

  constructor(options: RunEngineOptions) {
    this.context = options.context;
    this.tools = options.tools;
    this.transcripts = options.transcripts;
    this.uow = options.uow;
    this.runSteps = options.runSteps;
    this.bus = options.bus;
    this.logger = options.logger;
    this.clock = options.clock;
    this.partialFlushMs = options.partialFlushMs;
    this.maxTranscriptChars = options.maxTranscriptChars ?? MAX_TRANSCRIPT_CHARS;
    this.sleep = options.retry?.sleep ?? wait;
    this.random = options.retry?.random ?? Math.random;
    this.meter = options.metrics === undefined ? null : new InferenceMeter(options.metrics, options.clock);
  }

  settleTools(threadId: string, runId: string): void {
    this.tools?.settleRun(threadId, runId);
  }

  flushPartial(record: ActiveRunRecord): void {
    if (record.stepId !== null) {
      this.runSteps.updatePayload(record.stepId, partialPayload(record));
    }
  }

  async execute(record: ActiveRunRecord): Promise<RunOutcome> {
    if (this.meter === null) return this.drive(record);
    const startedAt = this.clock.now();
    let outcome: RunOutcome['kind'] | 'failed' = 'failed';
    try {
      const ended = await this.drive(record);
      outcome = ended.kind;
      return ended;
    } finally {
      // A run cancelled by the user can end by throwing.
      if (record.cancelRequested) outcome = 'cancelled';
      this.meter.emit({ kind: 'run', runId: record.runId, durationMs: this.clock.now() - startedAt, requests: record.spent, outcome });
    }
  }

  private async drive(record: ActiveRunRecord): Promise<RunOutcome> {
    const signal = record.controller.signal;
    const step = writing(() =>
      this.runSteps.append({ runId: record.runId, kind: 'model_call', payload: { text: '', reasoning: '' } }),
    );
    record.stepId = step.id;
    record.stored = persisting(() => this.transcripts.size(record.runId));
    const stopped = (): boolean => record.cancelRequested || signal.aborted;
    // Replies cut off one after another.
    let cuts = 0;
    while (!stopped()) {
      if (record.yieldRequested === true && record.turn > 0 && record.chain.length === 0 && cuts === 0) {
        // What the last reply said is already in its turn: nothing is repeated as an answer.
        record.parts = [];
        record.continued = [];
        break;
      }
      if (record.spent >= INFERENCE_FUSE) return FUSE;
      if (record.stored >= this.maxTranscriptChars) return { kind: 'interrupted', reason: 'storage_limit' };
      const ended = await this.infer(record);
      if (ended !== null) return ended;
      if (stopped()) break;
      const calls = this.tools === null ? 0 : record.pendingCalls.length;
      // Calls run only when the provider says the reply was finished: cut off, filtered or ended
      // for a reason it does not name, they may not be what the model meant to ask.
      const finished = record.stopReason === 'end_turn' || record.stopReason === 'tool_use';
      // A filtered reply was not cut off: asking to go on would insist on what the provider refused.
      const filtered = record.stopReason === 'content_filter';
      const truncated = record.stopReason === 'max_tokens';
      const abnormal = !finished && !filtered && !truncated;
      if (finished && calls === 0) break;
      if (!truncated) cuts = 0;
      let loop: string | null = null;
      if (calls > 0) {
        record.chain = [];
        const unfinished = filtered ? 'filtered' : abnormal ? 'abnormal' : truncated ? 'truncated' : null;
        loop = await during('tool', () => this.runToolRound(record, unfinished));
      } else if (truncated) {
        this.keepFragment(record);
      }
      if (loop !== null && !stopped()) {
        return { kind: 'interrupted', reason: 'loop_detected', detail: loop };
      }
      if (filtered && !stopped()) return FILTERED;
      if (abnormal && !stopped()) return { kind: 'interrupted', reason: 'abnormal_end' };
      if (truncated) {
        if (cuts >= MAX_CONTINUATIONS) return TRUNCATED;
        cuts += 1;
      }
    }
    if (stopped()) return { kind: 'cancelled' };
    this.recordFinalAnswer(record);
    return { kind: 'completed' };
  }

  /**
   * What the answer depended on, kept with the run. After tools, the last inference's text is the
   * answer; what came before stays with its turns.
   */
  private recordFinalAnswer(record: ActiveRunRecord): void {
    persisting(() => this.transcripts.setAnswerAccess(record.runId, record.access));
    if (record.turn === 0) return;
    const text = [...record.continued, ...record.parts.map((part) => (part.type === 'text' && 'text' in part ? String(part.text) : ''))].join('');
    persisting(() =>
      this.transcripts.append({
        runId: record.runId,
        threadId: record.threadId,
        kind: 'control',
        turn: record.turn,
        parts: [{ type: 'final', text }],
      }),
    );
  }

  /**
   * One inference, tried again while its failure is transient (ADR-069). Nothing of a failed
   * attempt is kept as part of the reply and none of its calls runs. Null: it completed.
   */
  private async infer(record: ActiveRunRecord): Promise<RunOutcome | null> {
    const signal = record.controller.signal;
    const stopped = (): boolean => record.cancelRequested || signal.aborted;
    let spent: RetryCount = { retries: 0, timeouts: 0 };
    let compacted = false;
    let overflowed = false;
    for (;;) {
      const mark = { text: record.text.length, reasoning: record.reasoning.length };
      record.pendingCalls = [];
      record.parts = [];
      record.turnUsage = null;
      record.stopReason = null;
      let requested = false;
      let measurement: Measurement | undefined;
      const preparing = this.clock.now();
      let compacting = 0;
      try {
        let plan = duringSync('context', () => this.currentPlan(record));
        if (!compacted && !plan.fixedOverflow && (plan.needsCompaction || !plan.fits)) {
          const before = this.clock.now();
          await during('context', () => this.compactBeforeRequest(record, plan));
          compacting = this.clock.now() - before;
          if (stopped()) return { kind: 'cancelled' };
          // Scope may have changed while waiting. Do not reuse the preview.
          plan = duringSync('context', () => this.currentPlan(record));
        }
        compacted = false;
        // Nothing left to summarize and still too big: recent results give way rather than stopping.
        if (!plan.fits && !plan.fixedOverflow) plan = duringSync('context', () => this.currentPlan(record, true));
        if (!plan.fits) throw this.context.overflowError(plan, record.modelRef.modelId);
        this.adopt(record, plan);
        const request = buildRequest(record, plan);
        // What is being continued has to be in front of the model, or it would start over.
        if (!continues(record.continued, record.chain)) return TRUNCATED;
        // A summary made while preparing may have used up what was left.
        if (record.spent >= INFERENCE_FUSE) return FUSE;
        requested = true;
        this.progress(record);
        measurement = this.meter?.start({
          runId: record.runId,
          threadId: record.threadId,
          turn: record.turn,
          request,
          prepareMs: this.clock.now() - preparing - compacting,
          estimatedInputTokens: record.estimatedInputTokens,
        });
        await this.streamInto(record, request, measurement);
        measurement?.end(record.turnUsage, true);
        delete record.activity;
        this.closeInference(record);
        return null;
      } catch (failure) {
        measurement?.end(record.turnUsage, false);
        if (stopped()) throw failure;
        if (failure instanceof FuseReached) return FUSE;
        let error = failure;
        if (!overflowed) {
          // CONTEXTO-Y-MEMORIA §6: one compaction and one retry on a real
          // provider overflow, only while this attempt has shown nothing.
          try {
            compacted = await during('context', () => this.recoverFromOverflow(record, failure, mark.text + mark.reasoning));
          } catch (recovery) {
            // The summary that recovers from the overflow can fail like any inference.
            if (stopped()) throw recovery;
            if (recovery instanceof FuseReached) return FUSE;
            error = recovery;
          }
          if (compacted) {
            overflowed = true;
            continue;
          }
        }
        const decision = decideRetry(error, spent, this.random);
        if (decision.kind === 'permanent') throw error;
        if (requested) this.closeInference(record);
        if (decision.kind === 'give_up') {
          return {
            kind: 'interrupted',
            reason: decision.reason,
            detail:
              decision.retryAfterMs === undefined
                ? technicalDetail(error)
                : new Date(this.clock.now() + Math.min(decision.retryAfterMs, MAX_REPORTED_WAIT_MS)).toISOString(),
          };
        }
        if (record.spent >= INFERENCE_FUSE) return FUSE;
        const code = (error as DomainError).code;
        const attempt = spent.retries + 1;
        this.dropAttempt(record, mark, { retry: attempt, code, delayMs: decision.delayMs });
        const providerAsked = ((error as DomainError).retryAfterMs ?? 0) > 0;
        record.activity = {
          kind: 'retry_wait',
          attempt,
          maxRetries: MAX_RETRIES,
          retryAt: new Date(this.clock.now() + decision.delayMs).toISOString(),
          code,
          providerAsked,
        };
        this.bus.emit('run.retrying', {
          runId: record.runId,
          threadId: record.threadId,
          providerAsked,
          attempt,
          maxRetries: MAX_RETRIES,
          delayMs: decision.delayMs,
          code,
          textOffset: mark.text,
          reasoningOffset: mark.reasoning,
          at: new Date(this.clock.now()).toISOString(),
        });
        await this.sleep(decision.delayMs, signal);
        if (stopped()) return { kind: 'cancelled' };
        spent = { retries: attempt, timeouts: spent.timeouts + (code === 'TIMEOUT' ? 1 : 0) };
      }
    }
  }

  private progress(record: ActiveRunRecord): void {
    const activity: RunActivity = { kind: record.continued.length > 0 ? 'continuing' : 'generating' };
    record.activity = activity;
    this.bus.emit('run.progress', { runId: record.runId, threadId: record.threadId, activity });
  }

  /**
   * Saves what a failed attempt had said, apart from the reply, and then takes it out of it. If it
   * cannot be saved the run stops with the text where it was: nothing is tried again.
   */
  private dropAttempt(
    record: ActiveRunRecord,
    mark: { readonly text: number; readonly reasoning: number },
    detail: Record<string, unknown>,
  ): void {
    persisting(() =>
      this.uow.transaction(() => {
        this.runSteps.append({
          runId: record.runId,
          kind: 'error',
          payload: { text: record.text.slice(mark.text), reasoning: record.reasoning.slice(mark.reasoning), detail },
          status: 'failed',
        });
        if (record.usage !== null) this.transcripts.setUsage(record.runId, record.usage);
      }),
    );
    record.text = record.text.slice(0, mark.text);
    record.reasoning = record.reasoning.slice(0, mark.reasoning);
    record.parts = [];
    record.pendingCalls = [];
    writing(() => this.flushPartial(record));
  }

  /** Keeps a cut off reply so that the next request can ask to go on from it. */
  private keepFragment(record: ActiveRunRecord): void {
    const text = record.parts.map((part) => (part.type === 'text' && 'text' in part ? String(part.text) : '')).join('');
    // Nothing visible to go on from (a reply spent on reasoning): the same request is made again.
    if (text === '') return;
    record.turn += 1;
    persisting(() =>
      this.uow.transaction(() => {
        record.stored += this.transcripts.append({
          runId: record.runId,
          threadId: record.threadId,
          kind: 'assistant',
          turn: record.turn,
          parts: [{ type: 'access', ...record.access }, ...record.parts, { type: 'truncated' }],
        });
        if (record.usage !== null) this.transcripts.setUsage(record.runId, record.usage);
      }),
    );
    record.chain.push(text);
    record.floorInputTokens = undefined;
  }

  private async streamInto(record: ActiveRunRecord, request: ModelRequest, measurement?: Measurement): Promise<void> {
    const signal = record.controller.signal;
    if (record.cancelRequested || signal.aborted) {
      return;
    }
    record.spent += 1;
    await during('provider', async () => {
      try {
        for await (const event of record.resolved.provider.stream(request, signal)) {
          if (record.cancelRequested || signal.aborted) {
            break;
          }
          measurement?.event();
          this.applyEvent(record, event);
        }
      } catch (error) {
        // A broken stream tail cannot turn an explicit refusal into an automatic retry.
        if (record.stopReason === 'content_filter' || record.stopReason === 'other') return;
        throw transportFailure(error);
      }
      // A reply that does not say why it ended may be missing its end.
      if (record.stopReason === null && !record.cancelRequested && !signal.aborted) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'Stream ended before completion');
      }
    });
  }

  /** Tools for a thread: only for models that support them, within the project's grants. */
  offerFor(threadId: string, resolved: ResolvedProvider): OfferedTools | null {
    if (this.tools === null || resolved.supportsTools !== true) {
      return null;
    }
    const offered = this.tools.offer(this.tools.scopeFor(threadId));
    return offered === null ? null : { ...offered, note: this.tools.planNote(threadId) };
  }

  private currentInput(record: ActiveRunRecord): ContextPlanInput {
    const offered = this.offerFor(record.threadId, record.resolved);
    // Taken when the run starts and after a summary, so that the beginning of each request holds still.
    // It never outlives what made it readable: a change of scope, or the plan leaving it, takes a new one.
    const noteScope = offered === null ? '' : scopeFingerprint(offered.grant.scope);
    if (record.planNote === undefined || record.noteScope !== noteScope || (offered?.note ?? null) === null) {
      record.planNote = offered?.note ?? null;
      record.noteScope = noteScope;
    }
    record.offered = offered === null ? null : { ...offered, note: record.planNote };
    // 0.0.8: the attachments of the trigger message take its place on every
    // request of the run (E6: never dropped silently, and the prefix holds).
    return {
      ...contextInput(record.threadId, record.modelRef, record.resolved, record.offered, record.pendingParts),
      ...(record.triggerMessageId === undefined ? {} : { pendingMessageId: record.triggerMessageId }),
    };
  }

  private currentPlan(record: ActiveRunRecord, lastResort = false): ContextPlan {
    return this.context.plan({
      ...this.currentInput(record),
      lastResort,
      floorInputTokens: record.floorInputTokens,
      trimmedTokensBefore: record.trimmedTokens,
    });
  }

  /** A compaction, measured. */
  private async compact(record: ActiveRunRecord, force: boolean): ReturnType<ContextManager['compact']> {
    const startedAt = this.clock.now();
    const spent = record.spent;
    let inputTokens: number | null = null;
    let cachedInputTokens: number | null = null;
    let outputTokens: number | null = null;
    // Measured also when it fails: what it spent was spent.
    let compaction: Awaited<ReturnType<ContextManager['compact']>> = null;
    try {
      compaction = await this.context.compact({
        ...this.currentInput(record),
        ...this.compactionCall(record),
        force,
        ...(this.meter === null
          ? {}
          : {
              onUsage: (usage) => {
                inputTokens = sum(inputTokens, usage.inputTokens);
                cachedInputTokens = sum(cachedInputTokens, usage.cachedInputTokens);
                outputTokens = sum(outputTokens, usage.outputTokens);
              },
            }),
      });
      return compaction;
    } finally {
      this.meter?.emit({
        kind: 'compaction',
        runId: record.runId,
        durationMs: this.clock.now() - startedAt,
        requests: record.spent - spent,
        tokensBefore: compaction?.tokensBefore ?? null,
        tokensAfter: compaction?.tokensAfter ?? null,
        inputTokens,
        cachedInputTokens,
        outputTokens,
      });
    }
  }

  private async compactBeforeRequest(record: ActiveRunRecord, plan: ContextPlan): Promise<void> {
    try {
      const compacted = await this.compact(record, !plan.fits);
      if (compacted !== null) {
        record.planNote = undefined;
        record.loops.forget();
        record.floorInputTokens = undefined;
      }
    } catch (error) {
      if (record.controller.signal.aborted || !plan.fits) throw error;
      this.logger.log('warn', 'preventive compaction failed', { runId: record.runId });
    }
  }

  private async recoverFromOverflow(
    record: ActiveRunRecord,
    error: unknown,
    shownBefore: number,
  ): Promise<boolean> {
    if (
      !(error instanceof DomainError) ||
      error.code !== 'CONTEXT_OVERFLOW' ||
      // The summary that did not fit is not recovered by asking for it again.
      error.details?.['cause'] === 'summary_truncated' ||
      record.text.length + record.reasoning.length !== shownBefore ||
      record.pendingCalls.length > 0 ||
      record.controller.signal.aborted
    ) {
      return false;
    }
    const compaction = await this.compact(record, true);
    if (compaction !== null) {
      record.loops.forget();
      record.planNote = undefined;
    }
    if (compaction === null) {
      return false;
    }
    record.floorInputTokens = undefined;
    return true;
  }

  /** What the request about to be sent holds. */
  private adopt(record: ActiveRunRecord, plan: ContextPlan): void {
    record.estimatedInputTokens = plan.dto.estimatedInputTokens;
    record.access = plan.access;
    record.continued = plan.continued;
    // What was just left out may be read once more without counting as going round.
    for (const omission of this.context.commit(record.threadId, plan)) {
      if (this.tools !== null) record.loops.release(this.tools.callKeyFor(omission.name, omission.arguments));
    }
    record.rawInputTokens = plan.rawInputTokens;
    record.trimmedTokens = plan.trimmedTokens;
  }

  private compactionCall(record: ActiveRunRecord): { signal: AbortSignal; onInference: () => void } {
    return {
      signal: record.controller.signal,
      onInference: () => {
        // A summary takes several requests: none is made past the fuse.
        if (record.spent >= INFERENCE_FUSE) throw new FuseReached();
        record.spent += 1;
      },
    };
  }

  private closeInference(record: ActiveRunRecord): void {
    if (record.finalized) {
      return;
    }
    record.inferences += 1;
    record.totals = addUsage(record.totals, record.turnUsage, record.inferences);
    record.usage = record.totals;
  }

  /**
   * Executes the calls the model asked for, in order, and appends the
   * assistant request plus the host's results to the run's exchange.
   */
  private async runToolRound(record: ActiveRunRecord, unfinished: 'truncated' | 'filtered' | 'abnormal' | null): Promise<string | null> {
    const host = this.tools;
    if (host === null) {
      return null;
    }
    let loop: string | null = null;
    // Arguments cut off half way are not kept: some servers reject them when sent back.
    const calls = record.pendingCalls.map((call) =>
      unfinished !== null && !validJson(call.arguments) ? { ...call, arguments: '{}' } : call,
    );
    if (unfinished !== null) {
      let next = 0;
      record.parts = record.parts.map((part) =>
        part.type === 'tool_call' ? { ...part, arguments: calls[next++]!.arguments } : part,
      );
    }
    record.pendingCalls = [];
    record.turn += 1;
    const turn = record.turn;
    const identity = { runId: record.runId, threadId: record.threadId };
    // T2: the turn and its calls are on disk before anything runs.
    const planned = persisting(() =>
      this.uow.transaction(() => {
        const rows = calls.map((call) => host.plan({ ...identity, call, turn, textOffset: record.text.length }));
        let next = 0;
        const parts = record.parts.map((part) => (part.type === 'tool_call' ? { ...part, ref: rows[next++]!.id } : part));
        record.stored += this.transcripts.append({
          ...identity,
          kind: 'assistant',
          turn,
          parts: [{ type: 'access', ...record.access }, ...parts],
        });
        if (record.usage !== null) this.transcripts.setUsage(record.runId, record.usage);
        return rows;
      }),
    );
    for (const row of planned) row.publish();
    let added = record.parts.reduce(
      (total, part) =>
        total + estimateTokens('text' in part && typeof part.text === 'string' ? part.text : 'arguments' in part ? String(part.arguments) : ''),
      0,
    );
    // What the request being answered was offered: a later change of scope adds nothing to it.
    const grant = record.offered?.grant;
    for (const [index, call] of calls.entries()) {
      const toolCallId = planned[index]!.id;
      let used = record.access;
      const attribute = (more: TranscriptAccess): void => {
        used = {
          ...used,
          folderIds: [...new Set([...used.folderIds, ...more.folderIds])],
          toolGroups: [...new Set([...used.toolGroups, ...more.toolGroups])],
          ...withinOf(mergeWithin(used.within, more.within)),
        };
        this.transcripts.setAccess(toolCallId, used);
      };
      const onRecord = (result: InvokeResult): void => {
        attribute({
          folderIds: [...(result.folderId === undefined ? [] : [result.folderId]), ...(result.folderIds ?? [])],
          toolGroups: [...(result.toolGroup === undefined ? [] : [result.toolGroup]), ...(result.toolGroups ?? [])],
          ...withinOf(result.within),
        });
        record.stored += this.transcripts.append({
          ...identity,
          kind: 'tool_result',
          turn,
          toolCallId,
          parts: [
            {
              type: 'tool_result',
              ref: toolCallId,
              name: call.name,
              text: result.text,
              isError: result.isError,
              ...(result.folderId === undefined ? {} : { folderId: result.folderId }),
              ...(result.toolGroup === undefined ? {} : { toolGroup: result.toolGroup }),
              ...(result.folderIds === undefined ? {} : { folderIds: [...result.folderIds] }),
              ...(result.toolGroups === undefined ? {} : { toolGroups: [...result.toolGroups] }),
              ...(result.replayable === undefined ? {} : { replayable: result.replayable }),
              ...withinOf(result.within),
            },
          ],
        });
      };
      let result: InvokeResult;
      if (record.cancelRequested || record.controller.signal.aborted) {
        result = host.skip(toolCallId, call.name, 'cancelled', onRecord);
      } else if (loop !== null) {
        result = host.skip(toolCallId, call.name, 'paused', onRecord);
      } else if (record.stored >= this.maxTranscriptChars) {
        result = host.skip(toolCallId, call.name, 'storage', onRecord);
      } else if (unfinished !== null) {
        result = host.skip(toolCallId, call.name, unfinished, onRecord);
      } else if (index >= MAX_TOOL_CALLS_PER_ROUND) {
        result = host.skip(toolCallId, call.name, 'too_many', onRecord);
      } else {
        const calledAt = this.meter === null ? 0 : this.clock.now();
        let ranAt: number | null = null;
        try {
          result = await host.invoke({
            ...identity,
            call,
            toolCallId,
            onRecord,
            access: record.access,
            ...(grant === undefined ? {} : { offered: grant }),
            signal: record.controller.signal,
            onExecute: (access) => {
              persisting(() => attribute(access));
              record.executing = true;
              if (this.meter !== null) ranAt = this.clock.now();
            },
            annotate: (outcome) => {
              const verdict = record.loops.observe(outcome);
              if (verdict.stop) loop = fromWireToolName(call.name);
              return verdict.notice ? loopNote(verdict.count) : null;
            },
          });
        } finally {
          record.executing = false;
        }
        if (this.meter !== null) {
          const endedAt = this.clock.now();
          const name = fromWireToolName(call.name);
          this.meter.emit({
            kind: 'tool',
            runId: record.runId,
            turn,
            tool: record.offered?.grant.names.includes(name) === true ? name : null,
            totalMs: endedAt - calledAt,
            executionMs: ranAt === null ? null : endedAt - ranAt,
            isError: result.isError,
          });
        }
      }
      added += estimateTokens(result.text);
    }
    this.logger.log('debug', 'tool round finished', { runId: record.runId, turn, calls: calls.length });
    // Cancellation gave up waiting: the run is already closed.
    if (record.finalized) return null;
    const counted = record.turnUsage as RunUsage | null;
    record.floorInputTokens =
      counted !== null && counted.exact && counted.inputTokens !== null
        ? counted.inputTokens + Math.ceil(added * HEURISTIC_INFLATION)
        : undefined;
    if (unfinished !== 'filtered' && unfinished !== 'abnormal' && record.text !== '' && !record.text.endsWith('\n')) {
      this.applyEvent(record, { type: 'text_delta', text: '\n\n' });
    }
    return loop;
  }

  private applyEvent(record: ActiveRunRecord, event: ModelEvent): void {
    switch (event.type) {
      case 'text_delta':
        record.text += event.text;
        this.appendPart(record, 'text', event.text);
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
        this.appendPart(record, 'reasoning', event.text);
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
          ...(event.cacheCreationInputTokens === undefined ? {} : { cacheCreationInputTokens: event.cacheCreationInputTokens }),
          ...(event.reasoningOutputTokens === undefined ? {} : { reasoningOutputTokens: event.reasoningOutputTokens }),
        };
        record.turnUsage = usage;
        if (usage.exact && usage.inputTokens !== null) {
          const { provider, modelInfo } = record.resolved;
          // The input is all of it, cached or not (ModelEvent contract).
          this.context.calibrate({ modelRef: record.modelRef, provider, modelInfo }, record.rawInputTokens, usage.inputTokens);
        }
        record.usage = addUsage(record.totals, usage, record.inferences + 1);
        this.bus.emit('run.usage', { runId: record.runId, usage: record.usage ?? usage });
        break;
      }
      case 'stop':
        if (event.reason === 'content_filter' || (record.stopReason !== 'content_filter' && record.stopReason !== 'other' && record.stopReason !== 'max_tokens')) {
          record.stopReason = event.reason;
        }
        break;
      case 'tool_call':
        // Only collected when tools were offered; a call from a model that was
        // not offered any is ignored, never executed.
        if (record.offered !== null) {
          // Bounded like the request contract, so the call can always be stored and sent back.
          const call = {
            id: event.id.slice(0, 200) || `call_${String(record.pendingCalls.length)}`,
            name: event.name.slice(0, 64) || 'unknown',
            arguments: event.arguments,
          };
          record.pendingCalls.push(call);
          record.parts.push({ type: 'tool_call', ref: call.id, ...call });
        }
        break;
    }
  }

  private appendPart(record: ActiveRunRecord, type: 'text' | 'reasoning', text: string): void {
    const last = record.parts.at(-1);
    if (last !== undefined && last.type === type && 'text' in last) {
      record.parts[record.parts.length - 1] = { type, text: `${String(last.text)}${text}` };
    } else if (text !== '') {
      record.parts.push({ type, text });
    }
  }

  /** Throttled partial-output write (R1-D6): at most one per partialFlushMs. */
  private maybeFlushPartial(record: ActiveRunRecord): void {
    const now = this.clock.now();
    // The whole output is rewritten each time: the longer it gets, the less often.
    const interval = Math.max(this.partialFlushMs, Math.floor((record.text.length + record.reasoning.length) / PARTIAL_CHARS_PER_MS));
    if (now - record.lastFlushAt < interval) {
      return;
    }
    record.lastFlushAt = now;
    writing(() => this.flushPartial(record));
  }
}
