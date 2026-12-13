import type { ModelMessage, ModelRequest } from '@cas/protocol';

/**
 * A model of a local server's prefix cache, for measuring how a sequence of requests would be read.
 * It follows what Basalt documents for one slot: a request that only appends to the previous prompt
 * continues it; one that changes anything earlier resumes from the newest checkpoint before the
 * change (end of the system part, or the end of one of the last two prompts). Sizes are characters
 * of a plain rendering, divided by three: figures to compare, never token counts of a real model.
 */
export interface CacheReading {
  readonly inputTokens: number;
  readonly cachedTokens: number;
}

const CHARS_PER_TOKEN = 3;

function renderMessage(message: ModelMessage): string {
  const body = message.parts
    .map((part) =>
      part.type === 'text' ? part.text
      : part.type === 'tool_call' ? `<call ${part.name}>${part.arguments}`
      : part.type === 'tool_result' ? part.text
      : '<image>',
    )
    .join('');
  return `<${message.role}>${body}</>`;
}

/** Tool definitions and the system message come first, as local chat templates render them. */
function render(request: ModelRequest): { head: string; prompt: string } {
  const system = request.messages.filter((message) => message.role === 'system');
  const head = JSON.stringify(request.tools ?? []) + system.map(renderMessage).join('');
  const rest = request.messages.filter((message) => message.role !== 'system');
  return { head, prompt: head + rest.map(renderMessage).join('') };
}

function commonLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let at = 0;
  while (at < max && a.charCodeAt(at) === b.charCodeAt(at)) at += 1;
  return at;
}

export function readThroughCache(requests: readonly ModelRequest[]): CacheReading[] {
  let previous: { head: string; prompt: string } | null = null;
  let older = 0;
  const readings: CacheReading[] = [];
  // Summaries are another prompt: a server with room keeps the conversation aside and resumes it.
  for (const request of requests) {
    const current = render(request);
    let reused = 0;
    if (request.tools !== undefined && previous !== null) {
      const common = commonLength(previous.prompt, current.prompt);
      const checkpoints = [Math.min(previous.head.length, current.head.length), older, previous.prompt.length];
      reused = Math.max(0, ...checkpoints.filter((at) => at <= common));
    }
    if (request.tools !== undefined) {
      older = previous !== null && current.prompt.startsWith(previous.prompt) ? previous.prompt.length : 0;
      previous = current;
    }
    readings.push({
      inputTokens: Math.ceil(current.prompt.length / CHARS_PER_TOKEN),
      cachedTokens: Math.floor(reused / CHARS_PER_TOKEN),
    });
  }
  return readings;
}

export interface CacheSummary {
  readonly requests: number;
  readonly summaryRequests: number;
  readonly inputTokens: number;
  readonly uncachedTokens: number;
  readonly reuseRatio: number;
  /** Conversation requests that had to read more than half of their prompt again. */
  readonly rereads: number;
}

export function summarizeCache(requests: readonly ModelRequest[]): CacheSummary {
  const readings = readThroughCache(requests);
  const inputTokens = readings.reduce((total, r) => total + r.inputTokens, 0);
  const cached = readings.reduce((total, r) => total + r.cachedTokens, 0);
  return {
    requests: requests.length,
    summaryRequests: requests.filter((request) => request.tools === undefined).length,
    inputTokens,
    uncachedTokens: inputTokens - cached,
    reuseRatio: inputTokens === 0 ? 0 : Math.round((cached / inputTokens) * 1000) / 1000,
    rereads: readings.filter((r, i) => i > 0 && requests[i]!.tools !== undefined && r.cachedTokens < r.inputTokens / 2).length,
  };
}
