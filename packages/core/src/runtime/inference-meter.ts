import type { ModelRequest, RunUsage } from '@cas/protocol';
import type { ClockPort } from '../ports';

/**
 * Measurements of the engine, one record per model request and one per compaction. Numbers and
 * identifiers only: never text, arguments, paths or credentials. Nothing is measured unless a sink
 * is given.
 */
export type EngineMetrics = InferenceMetrics | CompactionMetrics | ToolMetrics | RunMetrics;

export interface ToolMetrics {
  readonly kind: 'tool';
  readonly runId: string;
  readonly turn: number;
  /** A tool the model was offered; null for any other name it sent. */
  readonly tool: string | null;
  /** From the call to its result, approval included. */
  readonly totalMs: number;
  /** Running it; null when it did not run. */
  readonly executionMs: number | null;
  readonly isError: boolean;
}

/** One stretch of a run, from start or resumption to how it ended. */
export interface RunMetrics {
  readonly kind: 'run';
  readonly runId: string;
  readonly durationMs: number;
  /** Model calls, summaries and retries included. */
  readonly requests: number;
  readonly outcome: 'completed' | 'cancelled' | 'interrupted' | 'failed';
}

export interface InferenceMetrics {
  readonly kind: 'inference';
  readonly runId: string;
  readonly turn: number;
  /** Time building the request, compaction apart. */
  readonly prepareMs: number;
  /** From the request to the first thing the provider said; null if it said nothing. */
  readonly firstEventMs: number | null;
  readonly streamMs: number;
  /** Since the previous request of the conversation ended: tools, approvals and storage. */
  readonly gapMs: number | null;
  readonly completed: boolean;
  readonly messages: number;
  /** Leading messages identical to the previous request's; less than all of those breaks a prefix cache. */
  readonly unchangedMessages: number;
  readonly previousMessages: number;
  /** False when the tool definitions differ from the previous request's. */
  readonly toolsUnchanged: boolean;
  readonly estimatedInputTokens: number;
  /** As the provider reports them; null when it does not. */
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly uncachedInputTokens: number | null;
  readonly cacheCreationInputTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningOutputTokens: number | null;
}

export interface CompactionMetrics {
  readonly kind: 'compaction';
  readonly runId: string;
  readonly durationMs: number;
  readonly requests: number;
  readonly tokensBefore: number | null;
  readonly tokensAfter: number | null;
  /** What the summary requests cost, as reported; null when none reported it. */
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly outputTokens: number | null;
}

export type MetricsSink = (entry: EngineMetrics) => void;

/** Conversations whose last request is remembered for comparison. */
const COMPARED_THREADS = 4;

interface Last {
  readonly tools: string;
  readonly messages: readonly string[];
  endedAt: number;
}

export interface Measurement {
  /** The provider said something. */
  event(): void;
  end(usage: RunUsage | null, completed: boolean): void;
}

export class InferenceMeter {
  private readonly last = new Map<string, Last>();

  constructor(
    private readonly sink: MetricsSink,
    private readonly clock: ClockPort,
  ) {}

  start(input: {
    readonly runId: string;
    readonly threadId: string;
    readonly turn: number;
    readonly request: ModelRequest;
    readonly prepareMs: number;
    readonly estimatedInputTokens: number;
  }): Measurement {
    const previous = this.last.get(input.threadId);
    const messages = input.request.messages.map((message) => JSON.stringify(message));
    const tools = JSON.stringify(input.request.tools ?? []);
    let unchanged = 0;
    while (previous !== undefined && unchanged < previous.messages.length && previous.messages[unchanged] === messages[unchanged]) {
      unchanged += 1;
    }
    const startedAt = this.clock.now();
    let firstAt: number | null = null;
    return {
      event: () => {
        firstAt ??= this.clock.now();
      },
      end: (usage, completed) => {
        const endedAt = this.clock.now();
        this.last.delete(input.threadId);
        this.last.set(input.threadId, { tools, messages, endedAt });
        if (this.last.size > COMPARED_THREADS) this.last.delete(this.last.keys().next().value!);
        const inputTokens = usage?.inputTokens ?? null;
        const cached = usage?.cachedInputTokens ?? null;
        this.emit({
          kind: 'inference',
          runId: input.runId,
          turn: input.turn,
          prepareMs: input.prepareMs,
          firstEventMs: firstAt === null ? null : firstAt - startedAt,
          streamMs: endedAt - startedAt,
          gapMs: previous === undefined ? null : startedAt - previous.endedAt,
          completed,
          messages: messages.length,
          unchangedMessages: unchanged,
          previousMessages: previous?.messages.length ?? 0,
          toolsUnchanged: previous === undefined || previous.tools === tools,
          estimatedInputTokens: input.estimatedInputTokens,
          inputTokens,
          cachedInputTokens: cached,
          uncachedInputTokens: inputTokens === null || cached === null ? null : Math.max(0, inputTokens - cached),
          cacheCreationInputTokens: usage?.cacheCreationInputTokens ?? null,
          outputTokens: usage?.outputTokens ?? null,
          reasoningOutputTokens: usage?.reasoningOutputTokens ?? null,
        });
      },
    };
  }

  /** A sink that fails never affects a run. */
  emit(entry: EngineMetrics): void {
    try {
      this.sink(entry);
    } catch {
      // Measuring is optional.
    }
  }
}
