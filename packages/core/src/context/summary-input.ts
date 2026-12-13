/**
 * What the summarizer reads of the turns it replaces (A-03). Pure. Tool arguments and results are
 * cut only when the whole does not fit the requests the summary may take; what is cut keeps its
 * start and its end, and says so.
 */
import type { ModelMessage } from '@cas/protocol';

/** No part is cut below this, however little room there is: the requests are bounded by chunking. */
const MIN_PART_CHARS = 4_000;
const HEAD_SHARE = 0.6;
const MAX_FILES = 40;

export interface SummaryRoom {
  /** Characters of conversation one request may carry. */
  readonly chunkChars: number;
  /** Requests the tool content should fit in. */
  readonly maxChunks: number;
}

/** The longest a part may be for all of them to fit in `budget`. */
function partLimit(sizes: readonly number[], budget: number): number {
  const ascending = [...sizes].sort((a, b) => a - b);
  let left = budget;
  for (const [index, size] of ascending.entries()) {
    const share = Math.floor(left / (ascending.length - index));
    if (size > share) return Math.max(MIN_PART_CHARS, share);
    left -= size;
  }
  return Number.POSITIVE_INFINITY;
}

function clip(text: string, limit: number, what: string): string {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * HEAD_SHARE);
  return `${text.slice(0, head)}\n[… ${String(text.length - limit)} characters of this ${what} are not shown to you …]\n${text.slice(text.length - (limit - head))}`;
}

export function summaryChunks(messages: readonly ModelMessage[], room: SummaryRoom): string[] {
  const sizes: number[] = [];
  let said = 0;
  for (const part of messages.flatMap((message) => message.parts)) {
    if (part.type === 'tool_call') sizes.push(part.arguments.length);
    else if (part.type === 'tool_result') sizes.push(part.text.length);
    else if (part.type === 'text') said += part.text.length;
    // image parts (0.0.8) are never summarized as text: their cost is estimated elsewhere.
  }
  const limit = partLimit(sizes, Math.max(0, room.chunkChars * room.maxChunks - said));

  const chunks: string[] = [];
  let chunk = '';
  for (const message of messages) {
    let lines = '';
    for (const part of message.parts) {
      if (part.type === 'text') {
        lines += `${message.role}: ${part.text}\n`;
      } else if (part.type === 'tool_call') {
        lines += `assistant called ${part.name}(${clip(part.arguments, limit, 'call')})\n`;
      } else if (part.type === 'tool_result') {
        lines += `result of ${part.name}${part.isError ? ' (error)' : ''}: ${clip(part.text, limit, 'result')}\n`;
      } else {
        lines += `${message.role}: [an image attachment was sent with this message]\n`;
      }
    }
    for (let start = 0; start < lines.length; start += room.chunkChars) {
      const piece = lines.slice(start, start + room.chunkChars);
      if (chunk.length + piece.length > room.chunkChars) {
        chunks.push(chunk);
        chunk = '';
      }
      chunk += piece;
    }
  }
  chunks.push(chunk);
  return chunks.filter((text) => text !== '');
}

/** The paths the calls named, oldest first; "(modified)" where a write succeeded. */
export function filesTouched(messages: readonly ModelMessage[]): string[] {
  const files = new Map<string, boolean>();
  const writes = new Map<string, string>();
  for (const part of messages.flatMap((message) => message.parts)) {
    if (part.type === 'tool_call') {
      let path: unknown;
      try {
        path = (JSON.parse(part.arguments) as { path?: unknown } | null)?.path;
      } catch {
        continue;
      }
      if (typeof path !== 'string' || path === '' || path === '.') continue;
      files.set(path, files.get(path) ?? false);
      if (/(write|edit)/.test(part.name)) writes.set(part.id, path);
      else writes.delete(part.id);
    } else if (part.type === 'tool_result' && !part.isError) {
      const path = writes.get(part.callId);
      if (path !== undefined) files.set(path, true);
    }
  }
  return [...files].slice(-MAX_FILES).map(([path, modified]) => (modified ? `${path} (modified)` : path));
}
