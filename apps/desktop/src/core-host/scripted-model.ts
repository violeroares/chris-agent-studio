/**
 * Test-only helper (ADR-111): a REAL Pi `ModelRuntime` whose inference is
 * scripted. The integration harness scripts the model the way the old
 * engine's `providerFactory` did — each model request consumes one `Step` —
 * but the step's events are replayed as a real Pi
 * `AssistantMessageEventStream`, so the Pi agent loop (tool execution,
 * permissions gate, session persistence, settlement) runs exactly as it does
 * with a real provider. Only the HTTP inference is fake.
 *
 * The recorded `ModelRequest`s are the protocol shapes the tests assert on:
 * the Pi transcript is translated back into CAS's message/tool vocabulary.
 */
import { loadPiAi, loadPiModules, type CredentialStoreLike, type ModelRuntime } from '@cas/pi-engine';
import type { ModelEvent, ModelMessage, ModelRequest, ModelToolSpec } from '@cas/protocol';

/** A scripted model turn: the events one request answers with (or an Error). */
export type ScriptStep = (request: ModelRequest) => (ModelEvent | Error)[];

/** The old harness vocabulary, kept for the test files' assertions. */
export const say = (text: string): ModelEvent[] => [
  { type: 'text_delta', text },
  { type: 'stop', reason: 'end_turn' },
];

export const useTool = (id: string, name: string, args: unknown): ModelEvent[] => [
  { type: 'tool_call', id, name, arguments: JSON.stringify(args) },
  { type: 'stop', reason: 'tool_use' },
];

// --- Pi <-> protocol translations ------------------------------------------

type PiBlock = { type: string; [key: string]: unknown };

/** The text of a Pi content value (string or block array). */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block): block is { type: 'text'; text: string } => (block as PiBlock).type === 'text')
    .map((block) => block.text)
    .join('');
}

/** One Pi transcript message as a CAS `ModelMessage`, or null when it carries nothing CAS sends. */
function toModelMessage(message: unknown): ModelMessage | null {
  const m = message as { role?: string };
  if (m.role === 'system') {
    // Pi's system message carries its prompt in structured `sections` (with an
    // empty `content`); CAS's appendSystemPrompt lands in the `addendum` one.
    const sections = (m as { sections?: unknown }).sections;
    const text =
      sections !== null && typeof sections === 'object'
        ? Object.values(sections as Record<string, unknown>)
            .filter((value): value is string => typeof value === 'string' && value !== '')
            .join('\n\n')
        : contentText((m as { content?: unknown }).content);
    return text === '' ? null : { role: 'system', parts: [{ type: 'text', text }] };
  }
  if (m.role === 'user') {
    const content = (m as { content?: unknown }).content;
    const parts: ModelMessage['parts'] = [];
    if (typeof content === 'string') {
      if (content !== '') parts.push({ type: 'text', text: content });
    } else if (Array.isArray(content)) {
      for (const block of content as PiBlock[]) {
        // An empty text block carries nothing (Pi emits one next to images of
        // an attachments-only message); it does not travel back into a request.
        if (block.type === 'text' && typeof block['text'] === 'string' && block['text'] !== '') parts.push({ type: 'text', text: block['text'] });
        else if (block.type === 'image') {
          parts.push({ type: 'image', mimeType: String(block['mimeType'] ?? ''), data: String(block['data'] ?? '') });
        }
      }
    }
    return parts.length === 0 ? null : { role: 'user', parts };
  }
  if (m.role === 'assistant') {
    const parts: ModelMessage['parts'] = [];
    for (const block of ((m as { content?: PiBlock[] }).content ?? [])) {
      if (block.type === 'text' && typeof block['text'] === 'string') parts.push({ type: 'text', text: block['text'] });
      else if (block.type === 'toolCall') {
        parts.push({
          type: 'tool_call',
          id: String(block['id'] ?? ''),
          name: String(block['name'] ?? ''),
          arguments: JSON.stringify(block['arguments'] ?? {}),
        });
      }
      // Thinking blocks never travel back into a CAS request.
    }
    return parts.length === 0 ? null : { role: 'assistant', parts };
  }
  if (m.role === 'toolResult') {
    const result = m as { toolCallId?: string; toolName?: string; content?: unknown; isError?: boolean };
    return {
      role: 'tool',
      parts: [
        {
          type: 'tool_result',
          callId: String(result.toolCallId ?? ''),
          name: String(result.toolName ?? ''),
          text: contentText(result.content),
          isError: result.isError === true,
        },
      ],
    };
  }
  return null;
}

/**
 * The tools offered to the model: Pi keeps them in the transcript's system
 * messages (`toolsAdded`/`toolsRemoved` deltas); this resolves them in order.
 */
function offeredTools(messages: readonly unknown[]): ModelToolSpec[] {
  const byName = new Map<string, ModelToolSpec>();
  for (const message of messages) {
    const m = message as { role?: string; toolsAdded?: unknown[]; toolsRemoved?: unknown[] };
    if (m.role !== 'system') continue;
    for (const added of m.toolsAdded ?? []) {
      const tool = added as { name?: string; description?: string; parameters?: unknown };
      if (typeof tool.name === 'string') {
        byName.set(tool.name, {
          name: tool.name,
          description: tool.description ?? '',
          inputSchema: (tool.parameters ?? {}) as Record<string, unknown>,
        });
      }
    }
    for (const removed of m.toolsRemoved ?? []) {
      const ref = removed as { name?: string };
      if (typeof ref.name === 'string') byName.delete(ref.name);
    }
  }
  return [...byName.values()];
}

/** The Pi stream call as a CAS `ModelRequest` (what the tests assert on). */
function toModelRequest(model: { id: string }, context: { messages?: readonly unknown[] }, options: unknown): ModelRequest {
  const messages = (context.messages ?? []).map(toModelMessage).filter((m): m is ModelMessage => m !== null);
  const tools = offeredTools(context.messages ?? []);
  const opts = (options ?? {}) as { maxTokens?: number; temperature?: number };
  return {
    model: model.id,
    messages: messages.length > 0 ? messages : [{ role: 'user', parts: [{ type: 'text', text: '' }] }],
    ...(opts.maxTokens !== undefined ? { maxOutputTokens: opts.maxTokens } : {}),
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(tools.length > 0 ? { tools } : {}),
  };
}

// --- the scripted stream ----------------------------------------------------

/** Pi stop reasons the CAS vocabulary maps onto. */
const STOP_MAP: Record<string, 'stop' | 'length' | 'toolUse'> = {
  end_turn: 'stop',
  tool_use: 'toolUse',
  max_tokens: 'length',
};

interface ScriptedDeps {
  readonly script: ScriptStep[];
  readonly requests: ModelRequest[];
  /** The summary answer for requests that carry no tools (compaction). */
  readonly summary?: string;
}

/** A minimal scripted Pi event stream (the real one from pi-ai, typed loosely). */
interface ScriptedStream {
  push(event: unknown): void;
  end(result?: unknown): void;
}

/** Builds the final assistant message and its events from one step's output (errors already filtered out). */
function translateStep(
  model: { id: string; api: string; provider: string },
  events: readonly ModelEvent[],
): { final: Record<string, unknown>; pushes: Record<string, unknown>[] } {
  const blocks: PiBlock[] = [];
  const pushes: Record<string, unknown>[] = [];
  let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,exact:false,reasoning:0 };
  let stopReason = 'stop';
  let textIndex = -1;
  let thinkingIndex = -1;
  const partial = (extra: Record<string, unknown>): Record<string, unknown> => ({
    role: 'assistant',
    content: blocks.map((block) => ({ ...block })),
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage,
    stopReason: 'pending',
    timestamp: Date.now(),
    ...extra,
  });
  pushes.push({ type: 'start', partial: partial({}) });
  for (const event of events) {
    if (event.type === 'text_delta') {
      if (textIndex === -1) {
        textIndex = blocks.length;
        blocks.push({ type: 'text', text: '' });
        pushes.push({ type: 'text_start', contentIndex: textIndex, partial: partial({}) });
      }
      const text = String(blocks[textIndex]!['text'] ?? '') + event.text;
      blocks[textIndex] = { type: 'text', text };
      pushes.push({ type: 'text_delta', contentIndex: textIndex, delta: event.text, partial: partial({}) });
    } else if (event.type === 'reasoning_delta') {
      if (thinkingIndex === -1) {
        thinkingIndex = blocks.length;
        blocks.push({ type: 'thinking', thinking: '' });
        pushes.push({ type: 'thinking_start', contentIndex: thinkingIndex, partial: partial({}) });
      }
      const thinking = String(blocks[thinkingIndex]!['thinking'] ?? '') + event.text;
      blocks[thinkingIndex] = { type: 'thinking', thinking };
      pushes.push({ type: 'thinking_delta', contentIndex: thinkingIndex, delta: event.text, partial: partial({}) });
    } else if (event.type === 'tool_call') {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(event.arguments) as Record<string, unknown>;
      } catch {
        // arguments that are not valid JSON: the empty default stands
      }
      const contentIndex = blocks.length;
      blocks.push({ type: 'toolCall', id: event.id, name: event.name, arguments: args });
      pushes.push({ type: 'toolcall_start', contentIndex, partial: partial({}) });
      pushes.push({
        type: 'toolcall_end',
        contentIndex,
        toolCall: { type: 'toolCall', id: event.id, name: event.name, arguments: args },
        partial: partial({}),
      });
    } else if (event.type === 'usage') {
      usage = {
        input: Math.max(0,event.inputTokens-(event.cachedInputTokens??0)-(event.cacheCreationInputTokens??0)),exact:event.exact,reasoning:event.reasoningOutputTokens??0,
        output: event.outputTokens,
        cacheRead: event.cachedInputTokens ?? 0,
        cacheWrite: event.cacheCreationInputTokens ?? 0,
      };
    } else if (event.type === 'stop') {
      stopReason = STOP_MAP[event.reason] ?? 'stop';
    }
  }
  const hasToolCalls = blocks.some((block) => block.type === 'toolCall');
  if (hasToolCalls && stopReason === 'stop') stopReason = 'toolUse';
  const final = {
    role: 'assistant',
    content: blocks.map((block) => ({ ...block })),
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { ...usage, totalTokens: usage.input + usage.output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason,
    timestamp: Date.now(),
  };
  return { final, pushes };
}

/**
 * The scripted `streamSimple`: consumes one step per request and replays it
 * as a real Pi event stream. Synchronous pushes; the loop consumes them as a
 * provider stream. `newStream` is pi-ai's `AssistantMessageEventStream`.
 */
function scriptedStreamFn(
  newStream: new () => ScriptedStream,
  deps: ScriptedDeps,
): (model: unknown, context: unknown, options?: unknown) => ScriptedStream {
  return (model, context, options) => {
    const request = toModelRequest(model as { id: string }, context as { messages?: readonly unknown[] }, options);
    deps.requests.push(request);
    const m = model as { id: string; api: string; provider: string };
    const signal = (options as { signal?: AbortSignal } | undefined)?.signal;
    let events: (ModelEvent | Error)[];
    if (request.tools === undefined && deps.summary !== undefined) {
      // Summaries are the only requests without tools (old harness parity).
      events = say(deps.summary);
    } else {
      const step = deps.script.shift();
      if (step === undefined) events = [new Error('script exhausted')];
      else events = step(request);
    }
    const stream = new newStream();
    const failure = events.find((event): event is Error => event instanceof Error);
    if (failure !== undefined || signal?.aborted === true) {
      const error = failure ?? new Error('the run was cancelled');
      const failed = {
        role: 'assistant',
        content: [],
        api: m.api,
        provider: m.provider,
        model: m.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'error',
        errorMessage: error.message,
        timestamp: Date.now(),
      };
      stream.push({ type: 'error', reason: 'error', error: failed });
      stream.end(failed);
      return stream;
    }
    const { final, pushes } = translateStep(
      m,
      events.filter((event): event is ModelEvent => !(event instanceof Error)),
    );
    for (const push of pushes) stream.push(push);
    const doneReason =
      final['stopReason'] === 'stop' || final['stopReason'] === 'length' || final['stopReason'] === 'toolUse'
        ? (final['stopReason'] as 'stop' | 'length' | 'toolUse')
        : 'stop';
    stream.push({ type: 'done', reason: doneReason, message: final });
    stream.end(final);
    return stream;
  };
}

export interface ScriptedRuntimeOptions {
  readonly script: ScriptStep[];
  readonly requests: ModelRequest[];
  readonly summary?: string;
}

/** The credential store a scripted runtime is created with (no real secret ever). */
const scriptedCredentials = (): CredentialStoreLike => ({
  read: async () => ({ type: 'api_key', key: 'scripted-test-key' }),
  list: async () => [],
  modify: async (_providerId, fn) => fn({ type: 'api_key', key: 'scripted-test-key' }),
  delete: async () => undefined,
});

/**
 * Builds the real Pi runtime with the scripted stream installed. The runtime
 * is a genuine `ModelRuntime` (provider registry, model composition, auth via
 * the injected credential store); only `streamSimple` is replaced. Providers
 * are registered by the composition itself (`invalidatePiProvider` refreshes
 * the runtime from SQLite on every provider/model change), so it starts empty.
 */
export async function buildScriptedRuntime(options: ScriptedRuntimeOptions): Promise<ModelRuntime> {
  const modules = await loadPiModules();
  const piAi = await loadPiAi();
  const runtime = await modules.ModelRuntime.create({
    credentials: scriptedCredentials(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const streamFn = scriptedStreamFn(piAi.AssistantMessageEventStream as unknown as new () => ScriptedStream, {
    script: options.script,
    requests: options.requests,
    ...(options.summary === undefined ? {} : { summary: options.summary }),
  });
  // The one scripted seam: inference is fake, everything around it is real.
  (runtime as unknown as { streamSimple: unknown }).streamSimple = streamFn;
  return runtime;
}

/** The inference port `buildProviderRuntime` drives; `FakeProvider` satisfies it. */
export interface ScriptableProvider {
  stream(request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent>;
}

/**
 * Feeds a provider's async event stream into a real Pi event stream, pushing
 * each event as it arrives so latency, chunking, failures, usage and reasoning
 * behave exactly as the provider defines them. Mirrors `translateStep`'s event
 * shapes, but incrementally: a provider that delays keeps the run in flight
 * (and cancellable) for as long as it delays.
 */
async function driveProviderStream(
  provider: ScriptableProvider,
  request: ModelRequest,
  signal: AbortSignal | undefined,
  stream: ScriptedStream,
  m: { id: string; api: string; provider: string },
): Promise<void> {
  const blocks: PiBlock[] = [];
  let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,exact:false,reasoning:0 };
  let stopReason = 'stop';
  let textIndex = -1;
  let thinkingIndex = -1;
  const partial = (extra: Record<string, unknown>): Record<string, unknown> => ({
    role: 'assistant',
    content: blocks.map((block) => ({ ...block })),
    api: m.api,
    provider: m.provider,
    model: m.id,
    usage,
    stopReason: 'pending',
    timestamp: Date.now(),
    ...extra,
  });
  stream.push({ type: 'start', partial: partial({}) });
  try {
    for await (const event of provider.stream(request, signal ?? new AbortController().signal)) {
      if (event.type === 'reasoning_delta') {
        if (thinkingIndex === -1) {
          thinkingIndex = blocks.length;
          blocks.push({ type: 'thinking', thinking: '' });
          stream.push({ type: 'thinking_start', contentIndex: thinkingIndex, partial: partial({}) });
        }
        const text = String(blocks[thinkingIndex]!['thinking'] ?? '') + event.text;
        blocks[thinkingIndex] = { type: 'thinking', thinking: text };
        stream.push({ type: 'thinking_delta', contentIndex: thinkingIndex, delta: event.text, partial: partial({}) });
      } else if (event.type === 'text_delta') {
        if (textIndex === -1) {
          textIndex = blocks.length;
          blocks.push({ type: 'text', text: '' });
          stream.push({ type: 'text_start', contentIndex: textIndex, partial: partial({}) });
        }
        const text = String(blocks[textIndex]!['text'] ?? '') + event.text;
        blocks[textIndex] = { type: 'text', text };
        stream.push({ type: 'text_delta', contentIndex: textIndex, delta: event.text, partial: partial({}) });
      } else if (event.type === 'tool_call') {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(event.arguments) as Record<string, unknown>;
        } catch {
          args = {};
        }
        const contentIndex = blocks.length;
        blocks.push({ type: 'toolCall', id: event.id, name: event.name, arguments: args });
        stream.push({ type: 'toolcall_start', contentIndex, partial: partial({}) });
        stream.push({
          type: 'toolcall_end',
          contentIndex,
          toolCall: { type: 'toolCall', id: event.id, name: event.name, arguments: args },
          partial: partial({}),
        });
      } else if (event.type === 'usage') {
        usage = {
          input: Math.max(0,event.inputTokens-(event.cachedInputTokens??0)-(event.cacheCreationInputTokens??0)),exact:event.exact,reasoning:event.reasoningOutputTokens??0,
          output: event.outputTokens,
          cacheRead: event.cachedInputTokens ?? 0,
          cacheWrite: event.cacheCreationInputTokens ?? 0,
        };
      } else if (event.type === 'stop') {
        stopReason = STOP_MAP[event.reason] ?? 'stop';
      }
    }
    const hasToolCalls = blocks.some((block) => block.type === 'toolCall');
    if (hasToolCalls && stopReason === 'stop') stopReason = 'toolUse';
    const final = {
      role: 'assistant',
      content: blocks.map((block) => ({ ...block })),
      api: m.api,
      provider: m.provider,
      model: m.id,
      usage: { ...usage, totalTokens: usage.input + usage.output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason,
      timestamp: Date.now(),
    };
    const doneReason =
      stopReason === 'stop' || stopReason === 'length' || stopReason === 'toolUse' ? stopReason : 'stop';
    stream.push({ type: 'done', reason: doneReason, message: final });
    stream.end(final);
  } catch (error) {
    // A provider failure or a cancellation: the run ends as an error message,
    // exactly as the scripted step path does for a thrown Error.
    const failed = {
      role: 'assistant',
      content: [],
      api: m.api,
      provider: m.provider,
      model: m.id,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'error',
      errorMessage: error instanceof Error ? error.message : String(error),
      timestamp: Date.now(),
    };
    stream.push({ type: 'error', reason: 'error', error: failed });
    stream.end(failed);
  }
}

/**
 * Builds the real Pi runtime with inference driven by a `ModelProvider` (the
 * test `FakeProvider`) instead of a step array. `streamSimple` feeds the
 * provider's async stream into a real Pi event stream, so the suites that
 * script through a provider — latency, chunked deltas, injected failures,
 * usage and reasoning — keep working over the Pi engine.
 */
export async function buildProviderRuntime(provider: ScriptableProvider): Promise<ModelRuntime> {
  const modules = await loadPiModules();
  const piAi = await loadPiAi();
  const runtime = await modules.ModelRuntime.create({
    credentials: scriptedCredentials(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const streamFn = (model: unknown, context: unknown, options?: unknown): ScriptedStream => {
    const request = toModelRequest(model as { id: string }, context as { messages?: readonly unknown[] }, options);
    const m = model as { id: string; api: string; provider: string };
    const signal = (options as { signal?: AbortSignal } | undefined)?.signal;
    const stream = new (piAi.AssistantMessageEventStream as unknown as new () => ScriptedStream)();
    void driveProviderStream(provider, request, signal, stream, m);
    return stream;
  };
  (runtime as unknown as { streamSimple: unknown }).streamSimple = streamFn;
  return runtime;
}