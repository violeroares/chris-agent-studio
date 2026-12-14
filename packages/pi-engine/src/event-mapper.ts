import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent' with { 'resolution-mode': 'import' };
import type { Usage } from '@earendil-works/pi-ai' with { 'resolution-mode': 'import' };
import type { EventTopic, ReplyBoundary, RunUsage } from '@cas/protocol';

/**
 * Studio Protocol event mapping (ADR-111 §7). The protocol the UI consumes is
 * unchanged; this translator turns the Pi `AgentSessionEvent` stream into the
 * existing event topics. It is stateful per run (streamed-text offsets for
 * retries, cumulative usage) and emits through an injected sink, so the Core
 * Host owns persistence and run-state while the engine owns the Pi→protocol
 * shape mapping.
 *
 * Tool-call and approval events are NOT mapped here: the CAS authorization
 * gate and the Core Host own those (they carry the operation ledger), which
 * keeps a single source of truth for tool activity.
 */

export interface RunTranslatorContext {
  readonly runId: string;
  readonly compactionId?: () => string | undefined;
  readonly threadId: string;
  /** Emits one Studio Protocol event; the Core Host forwards it to the bus. */
  readonly emit: (topic: EventTopic, payload: unknown) => void;
  /** ISO timestamp provider; defaults to the current time. */
  readonly now?: () => string;
}

interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  count: number;
  complete: boolean;
}

/** An assistant message that may carry provider usage (structural guard). */
function usageOf(message: unknown): Usage | null {
  if (message === null || typeof message !== 'object') return null;
  const usage = (message as { usage?: unknown }).usage;
  if (usage === null || typeof usage !== 'object') return null;
  const u = usage as Partial<Usage>;
  if (typeof u.input !== 'number' || typeof u.output !== 'number') return null;
  return usage as Usage;
}

export class RunEventTranslator {
  private readonly ctx: RunTranslatorContext;
  private textLength = 0;
  private reasoningLength = 0;
  private messageTextStart = 0;
  private messageReasoningStart = 0;
  private contentKey = '';
  private lastToolCallId: string | undefined;
  get retryStart() { return { text: this.messageTextStart, reasoning: this.messageReasoningStart }; }
  readonly boundaries: ReplyBoundary[] = [];

  private delta(part: ReplyBoundary['part'], index: number, text: string): void {
    if (!text) return;
    const offset = part === 'text' ? this.textLength : this.reasoningLength;
    const key = part + index;
    const boundary = key === this.contentKey ? undefined : { part, offset, textOffset: this.textLength, at: this.timestamp(), ...(this.lastToolCallId === undefined ? {} : { afterCallId: this.lastToolCallId }) };
    this.contentKey = key;
    if (boundary) this.boundaries.push(boundary);
    if (part === 'text') this.textLength += text.length;
    else this.reasoningLength += text.length;
    this.ctx.emit('run.delta', {
      runId: this.ctx.runId, threadId: this.ctx.threadId, part, text, offset,
      ...(boundary ? { boundary } : {}),
    });
  }

  private readonly totals: UsageTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    count: 0,
    complete: true,
  };
  private usageEmitted = false;

  constructor(ctx: RunTranslatorContext) {
    this.ctx = ctx;
  }

  private timestamp(): string {
    return (this.ctx.now ?? (() => new Date().toISOString()))();
  }

  /** Feeds one Pi session event; emits zero or more protocol events. */
  handle(event: AgentSessionEvent): void {
    switch (event.type) {
      case 'message_start': {
        if (event.message.role === 'assistant') {
          this.contentKey = '';
          this.messageTextStart = this.textLength;
          this.messageReasoningStart = this.reasoningLength;
        }
        return;
      }
      case 'message_update': {
        const update = event.assistantMessageEvent;
        if (update.type === 'text_delta') this.delta('text', update.contentIndex, update.delta);
        if (update.type === 'thinking_delta') this.delta('reasoning', update.contentIndex, update.delta);
        if (update.type === 'thinking_end') {
          this.ctx.emit('run.delta', { runId: this.ctx.runId, threadId: this.ctx.threadId, part: 'reasoning', text: '', settled: true });
        }
        return;
      }
      case 'tool_execution_end':
        this.lastToolCallId = event.toolCallId;
        return;
      case 'message_end': {
        const usage = usageOf(event.message);
        if (
          event.message.role === 'assistant' &&
          (!usage || !(usage.input > 0 || usage.output > 0 || usage.cacheRead > 0 || usage.cacheWrite > 0))
        ) {
          this.totals.complete = false;
          return;
        }
        if (usage !== null) {
          this.accumulate(usage);
          this.ctx.emit('run.usage', { runId: this.ctx.runId, usage: this.snapshotUsage() });
        }
        return;
      }
      case 'compaction_start': {
        this.ctx.emit('compaction.state', { threadId: this.ctx.threadId, status: 'started' });
        return;
      }
      case 'compaction_end': {
        const failed = event.aborted || event.errorMessage !== undefined;
        this.ctx.emit('compaction.state', {
          threadId: this.ctx.threadId,
          status: failed ? 'failed' : 'finished',
        });
        const id = this.ctx.compactionId?.();
        if (event.result !== undefined && id && !failed) {
          this.ctx.emit('compaction.created', {
            compactionId: id,
            threadId: this.ctx.threadId,
            tokensBefore: event.result.tokensBefore,
            tokensAfter: event.result.estimatedTokensAfter ?? event.result.tokensBefore,
          });
        }
        return;
      }
      case 'auto_retry_start': {
        // The streamed text of the failed attempt is dropped: report where the
        // live text goes back to, then reset the segment counters.
        this.ctx.emit('run.retrying', {
          runId: this.ctx.runId,
          threadId: this.ctx.threadId,
          providerAsked: event.errorMessage.includes('CAS_DELAY_'),
          attempt: event.attempt,
          maxRetries: event.maxAttempts,
          delayMs: Math.max(event.delayMs, Number(/CAS_DELAY_(\d+)/.exec(event.errorMessage)?.[1] ?? 0)),
          code: 'AUTO_RETRY',
          textOffset: this.messageTextStart,
          reasoningOffset: this.messageReasoningStart,
          at: this.timestamp(),
        });
        this.textLength = this.messageTextStart;
        this.reasoningLength = this.messageReasoningStart;
        while (this.boundaries.length) {
          const last = this.boundaries.at(-1)!;
          if (last.offset < (last.part === 'text' ? this.textLength : this.reasoningLength)) break;
          this.boundaries.pop();
        }
        this.contentKey = '';

        return;
      }
      default:
        return;
    }
  }

  private accumulate(usage: Usage): void {
    this.totals.input += usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    if ((usage as { exact?: boolean }).exact === false) this.totals.complete = false;
    this.totals.output += usage.output;
    this.totals.cacheRead += usage.cacheRead ?? 0;
    this.totals.cacheWrite += usage.cacheWrite ?? 0;
    this.totals.reasoning += usage.reasoning ?? 0;
    this.totals.count += 1;
    this.usageEmitted = true;
  }

  get usage(): RunUsage | null {
    return this.totals.count ? this.snapshotUsage() : null;
  }

  private snapshotUsage(): RunUsage {
    const usage: RunUsage = {
      inputTokens: this.totals.input,
      outputTokens: this.totals.output,
      cachedInputTokens: this.totals.cacheRead,
      // Pi carries provider-reported counts; never mix in an estimate.
      exact: this.totals.complete,
      estimatedInputTokens: null,
      complete: this.totals.complete,
    };
    if (this.totals.cacheWrite !== 0) usage.cacheCreationInputTokens = this.totals.cacheWrite;
    if (this.totals.reasoning !== 0) usage.reasoningOutputTokens = this.totals.reasoning;
    if (this.totals.count > 1) usage.inferenceCount = this.totals.count;
    void this.usageEmitted;
    return usage;
  }
}
