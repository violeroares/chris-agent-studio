import { DomainError, isAborted, messageText } from '@cas/protocol';
import type {
  HealthResult,
  ModelEvent,
  ModelInfo,
  ModelProvider,
  ModelRequest,
  ProviderKind,
  ProviderLocation,
  TokenCount,
} from '@cas/protocol';

/**
 * FakeProvider — adapted from the experimental core's SimulatedAdapter
 * (adapters/simulated-adapter.ts, audit §6) to the R1 ModelProvider port:
 * streaming deltas instead of a single response, typed DomainError instead
 * of InferenceError/CancellationError (R1-D1), and health/list support.
 * Preserved from the core: call records, active/peak concurrency tracking,
 * latency with cooperative cancellation, configurable failure and response
 * functions, and conditional countTokens exposure (only when tokenCountFn
 * is provided, mirroring the core's "exact counting" contract).
 */

export interface FakeCallRecord {
  readonly callIndex: number;
  readonly startedAt: number;
  finishedAt: number | null;
  readonly model: string;
  readonly prompt: string;
}

export interface FakeUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface FakeProviderOptions {
  readonly id?: string;
  readonly kind?: ProviderKind;
  readonly location?: ProviderLocation;
  readonly models?: readonly ModelInfo[];
  readonly latencyMs?: number;
  /** Characters per text_delta chunk; default 16 (fragmented streaming). */
  readonly chunkSize?: number;
  readonly responseFor?: (request: ModelRequest) => string;
  readonly reasoningFor?: (request: ModelRequest) => string | undefined;
  readonly failureFor?: (request: ModelRequest) => DomainError | undefined;
  readonly usageFor?: (request: ModelRequest) => FakeUsage | undefined;
  /** When present, countTokens is exposed with exact=true. */
  readonly tokenCountFn?: (text: string) => number;
}

function lastUserPrompt(request: ModelRequest): string {
  for (let index = request.messages.length - 1; index >= 0; index -= 1) {
    const message = request.messages[index];
    if (message !== undefined && message.role === 'user') {
      return messageText(message);
    }
  }
  return '';
}

function cancelled(message: string): DomainError {
  return new DomainError('CANCELLED', message, { retryable: false });
}

/** Core parity: delay that rejects with a cancellation error when aborted. */
function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(cancelled('Run cancelled before the wait'));
      return;
    }
    const handle: { timer?: NodeJS.Timeout } = {};
    const onAbort = (): void => {
      if (handle.timer !== undefined) {
        clearTimeout(handle.timer);
      }
      signal?.removeEventListener('abort', onAbort);
      reject(cancelled('Run cancelled during the wait'));
    };
    if (signal != null) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    handle.timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
  });
}

function chunkText(text: string, size: number): string[] {
  const pieces: string[] = [];
  for (let start = 0; start < text.length; start += size) {
    pieces.push(text.slice(start, start + size));
  }
  return pieces;
}

export class FakeProvider implements ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  readonly calls: FakeCallRecord[] = [];
  activeCalls = 0;
  peakConcurrency = 0;
  readonly countTokens?: (request: ModelRequest, signal: AbortSignal) => Promise<TokenCount>;

  private readonly models: readonly ModelInfo[];
  private readonly latencyMs: number;
  private readonly chunkSize: number;
  private readonly responseFor: ((request: ModelRequest) => string) | undefined;
  private readonly reasoningFor: ((request: ModelRequest) => string | undefined) | undefined;
  private readonly failureFor: ((request: ModelRequest) => DomainError | undefined) | undefined;
  private readonly usageFor: ((request: ModelRequest) => FakeUsage | undefined) | undefined;

  constructor(options: FakeProviderOptions = {}) {
    this.id = options.id ?? 'fake';
    this.kind = options.kind ?? 'openai-compatible';
    this.location = options.location ?? 'local';
    this.models = options.models ?? [
      {
        id: 'fake-model',
        displayName: 'Fake Model',
        contextWindow: 8192,
        maxOutputTokens: 2048,
        capabilities: ['streaming'],
        source: 'user_override',
      },
    ];
    this.latencyMs = options.latencyMs ?? 0;
    this.chunkSize = options.chunkSize ?? 16;
    this.responseFor = options.responseFor;
    this.reasoningFor = options.reasoningFor;
    this.failureFor = options.failureFor;
    this.usageFor = options.usageFor;
    if (options.tokenCountFn !== undefined) {
      const fn = options.tokenCountFn;
      this.countTokens = async (request: ModelRequest, signal: AbortSignal): Promise<TokenCount> => {
        if (isAborted(signal)) {
          throw cancelled('Token counting cancelled before start');
        }
        const text = request.messages.map(messageText).join('\n');
        return { tokens: fn(text), exact: true, method: 'fake' };
      };
    }
  }

  async listModels(signal: AbortSignal): Promise<ModelInfo[]> {
    if (isAborted(signal)) {
      throw cancelled('Model listing cancelled before start');
    }
    return [...this.models];
  }

  async *stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    if (isAborted(signal)) {
      throw cancelled('Run cancelled before start');
    }
    this.activeCalls += 1;
    this.peakConcurrency = Math.max(this.peakConcurrency, this.activeCalls);
    const record: FakeCallRecord = {
      callIndex: this.calls.length,
      startedAt: Date.now(),
      finishedAt: null,
      model: request.model,
      prompt: lastUserPrompt(request),
    };
    this.calls.push(record);
    try {
      await delayWithSignal(this.latencyMs, signal);
      if (isAborted(signal)) {
        throw cancelled('Run cancelled after the wait');
      }
      const failure = this.failureFor?.(request);
      if (failure !== undefined) {
        throw failure;
      }
      const reasoning = this.reasoningFor?.(request);
      if (reasoning !== undefined && reasoning !== '') {
        yield { type: 'reasoning_delta', text: reasoning };
      }
      const content = this.responseFor?.(request) ?? `[${this.id}] reply to: ${record.prompt}`;
      for (const piece of chunkText(content, this.chunkSize)) {
        if (isAborted(signal)) {
          throw cancelled('Run cancelled during streaming');
        }
        yield { type: 'text_delta', text: piece };
      }
      const usage = this.usageFor?.(request);
      if (usage !== undefined) {
        yield { type: 'usage', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, exact: true };
      }
      yield { type: 'stop', reason: 'end_turn' };
    } finally {
      record.finishedAt = Date.now();
      this.activeCalls -= 1;
    }
  }

  async healthCheck(signal: AbortSignal): Promise<HealthResult> {
    const startedAt = Date.now();
    if (isAborted(signal)) {
      throw cancelled('Health check cancelled before start');
    }
    await delayWithSignal(this.latencyMs, signal);
    return { ok: true, latencyMs: Date.now() - startedAt, modelsFound: this.models.length };
  }

  reset(): void {
    this.calls.length = 0;
    this.activeCalls = 0;
    this.peakConcurrency = 0;
  }
}