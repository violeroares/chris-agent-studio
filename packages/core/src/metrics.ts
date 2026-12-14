/**
 * Measurements of a run, one record per model request and one per compaction. Numbers and
 * identifiers only: never text, arguments, paths or credentials. Nothing is measured unless a sink
 * is given (`CAS_PERF_LOG` opt-in file in the Core Host).
 *
 * The types outlive the engine that produced them: they describe what the app may measure, and the
 * perf-log sink consumes them without knowing which engine reported.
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
