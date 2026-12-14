import type { Route } from './routes';

/**
 * In-app navigation history (NAVEGACION.md §7: Alt+←/Alt+→; prototype
 * `pushHist`/`go`/`restore`, claude-v2.4.html). An entry captures the screen
 * state the back/forward controls move between: the route plus the open
 * conversation identity (null on screens without one). Mode-only changes do
 * not create entries, mirroring the prototype where `go`/`openConv` push and
 * the mode selector does not.
 *
 * Pure module: the App owns the state, the buttons and the shortcuts only
 * read `canGoBack`/`canGoForward` and apply `currentEntry`.
 */
export interface HistoryEntry {
  readonly route: Route;
  readonly threadId: string | null;
  /** Project open in the catalog (null on the list); part of the screen state. */
  readonly projectId?: string | null;
}

export interface NavHistory {
  readonly entries: readonly HistoryEntry[];
  /** Index of the entry the user currently sees. */
  readonly index: number;
}

export function initHistory(entry: HistoryEntry): NavHistory {
  return { entries: [entry], index: 0 };
}

export function sameEntry(a: HistoryEntry, b: HistoryEntry): boolean {
  return (
    a.route === b.route &&
    a.threadId === b.threadId &&
    (a.projectId ?? null) === (b.projectId ?? null)
  );
}

/**
 * Appends an entry after the current index, truncating the forward branch.
 * Navigating to the entry already shown is a no-op: repeated clicks on the
 * current screen must not flood the history (documented deviation from the
 * prototype, which pushes unconditionally).
 */
export function pushHistory(history: NavHistory, entry: HistoryEntry): NavHistory {
  const current = history.entries[history.index];
  if (current !== undefined && sameEntry(current, entry)) {
    return history;
  }
  const entries = [...history.entries.slice(0, history.index + 1), entry];
  return { entries, index: entries.length - 1 };
}

export function clearHistoryThread(history: NavHistory, threadId: string): NavHistory {
  return {
    ...history,
    entries: history.entries.map((entry) => entry.threadId === threadId ? { ...entry, threadId: null } : entry),
  };
}

export function canGoBack(history: NavHistory): boolean {
  return history.index > 0;
}

export function canGoForward(history: NavHistory): boolean {
  return history.index < history.entries.length - 1;
}

export function backHistory(history: NavHistory): NavHistory {
  return canGoBack(history) ? { ...history, index: history.index - 1 } : history;
}

export function forwardHistory(history: NavHistory): NavHistory {
  return canGoForward(history) ? { ...history, index: history.index + 1 } : history;
}

export function currentEntry(history: NavHistory): HistoryEntry {
  const entry = history.entries[history.index];
  // The invariant (index within bounds) is maintained by every transition.
  return entry ?? { route: 'inicio', threadId: null };
}
