import type { MessageDTO, ModelRef, ThreadSummary } from '@cas/protocol';

/**
 * Pure search helpers for the global search modal (B.4, HANDOFF-R1-UX.md §2).
 * The core `threads.search` method already covers title + message content
 * (R1-D8); this module shapes the results for the UI: recents ordering,
 * title/content match flags, snippet windows, highlight parts (React nodes,
 * never innerHTML) and relative-time parts for i18n.
 */

/** Sort key for «most recent» ordering: last message, falling back to update. */
export function threadSortKey(thread: ThreadSummary): number {
  return Date.parse(thread.lastMessageAt ?? thread.updatedAt);
}

/**
 * Recents first (in the order they were opened from the search), completed
 * with the remaining threads by most recent, capped at `limit` (5 in «Todo»,
 * 20 in «Conversaciones»; prototype claude-v2.4.html:4221).
 */
export function recentsOrder(
  recentIds: readonly string[],
  threads: readonly ThreadSummary[],
  limit: number,
): ThreadSummary[] {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const picked: ThreadSummary[] = [];
  for (const id of recentIds) {
    const thread = byId.get(id);
    if (thread !== undefined && !picked.includes(thread)) {
      picked.push(thread);
    }
    if (picked.length >= limit) {
      return picked;
    }
  }
  const rest = threads
    .filter((thread) => !picked.includes(thread))
    .sort((a, b) => threadSortKey(b) - threadSortKey(a));
  return picked.concat(rest).slice(0, limit);
}

/** Case-insensitive title match (drives the snippet-vs-subtitle decision). */
export function titleMatches(title: string, query: string): boolean {
  return title.toLowerCase().includes(query.toLowerCase());
}

/**
 * Parts of `text` around the first occurrence of `query` for <mark> rendering
 * (prototype `hlq`): at most one highlighted part, no HTML.
 */
export function highlightParts(text: string, query: string): { text: string; match: boolean }[] {
  if (query === '') {
    return [{ text, match: false }];
  }
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) {
    return [{ text, match: false }];
  }
  const parts: { text: string; match: boolean }[] = [];
  if (index > 0) {
    parts.push({ text: text.slice(0, index), match: false });
  }
  parts.push({ text: text.slice(index, index + query.length), match: true });
  const tail = text.slice(index + query.length);
  if (tail !== '') {
    parts.push({ text: tail, match: false });
  }
  return parts;
}

/**
 * Content fragment around the first match: 36 characters before, 60 after,
 * with an ellipsis on each truncated side (prototype `snip`, HANDOFF §2.3).
 * `null` when the query does not occur in the content.
 */
export function snippetFor(content: string, query: string): string | null {
  if (query === '') {
    return null;
  }
  const index = content.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) {
    return null;
  }
  const start = Math.max(0, index - 36);
  const end = index + query.length + 60;
  const prefix = start > 0 ? '…' : '';
  const suffix = end < content.length ? '…' : '';
  return prefix + content.slice(start, end) + suffix;
}

/** Relative-time parts for i18n (prototype `rel`: ahora / min / h / ayer / días). */
export type RelativeTime =
  | { readonly key: 'relNow' }
  | { readonly key: 'relMinutes'; readonly count: number }
  | { readonly key: 'relHours'; readonly count: number }
  | { readonly key: 'relYesterday' }
  | { readonly key: 'relDays'; readonly count: number };

export function relativeTime(iso: string, nowMs: number): RelativeTime {
  const minutes = Math.round((nowMs - Date.parse(iso)) / 60_000);
  if (minutes < 1) {
    return { key: 'relNow' };
  }
  if (minutes < 60) {
    return { key: 'relMinutes', count: minutes };
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return { key: 'relHours', count: hours };
  }
  const days = Math.round(hours / 24);
  if (days === 1) {
    return { key: 'relYesterday' };
  }
  return { key: 'relDays', count: days };
}

/** Joined searchable text of a thread: user + assistant messages (gsData shape). */
export function joinMessageText(
  messages: readonly Pick<MessageDTO, 'role' | 'text'>[],
): string {
  return messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => message.text)
    .join(' \n ');
}

/** Model ref of the last assistant message carrying one (conversation subtitle). */
export function lastAssistantModelRef(messages: readonly MessageDTO[]): ModelRef | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message !== undefined && message.role === 'assistant' && message.modelRef !== null) {
      return message.modelRef;
    }
  }
  return null;
}