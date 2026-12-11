import { describe, expect, it } from 'vitest';
import {
  backHistory,
  canGoBack,
  canGoForward,
  clearHistoryThread,
  currentEntry,
  forwardHistory,
  initHistory,
  pushHistory,
  sameEntry,
  type HistoryEntry,
} from './history';

const A: HistoryEntry = { route: 'inicio', threadId: 'thr_a' };
const B: HistoryEntry = { route: 'projects', threadId: null };
const C: HistoryEntry = { route: 'inicio', threadId: 'thr_b' };

describe('navigation history', () => {
  it('starts with a single entry and no movement available', () => {
    const history = initHistory(A);
    expect(history.entries).toHaveLength(1);
    expect(canGoBack(history)).toBe(false);
    expect(canGoForward(history)).toBe(false);
    expect(currentEntry(history)).toEqual(A);
  });

  it('pushes new entries after the current index', () => {
    const history = pushHistory(pushHistory(initHistory(A), B), C);
    expect(history.entries).toEqual([A, B, C]);
    expect(history.index).toBe(2);
    expect(canGoBack(history)).toBe(true);
    expect(canGoForward(history)).toBe(false);
  });

  it('ignores a push that repeats the current entry', () => {
    const history = pushHistory(initHistory(A), { ...A });
    expect(history.entries).toHaveLength(1);
    expect(sameEntry(A, { route: 'inicio', threadId: 'thr_a' })).toBe(true);
  });

  it('truncates the forward branch when pushing after going back', () => {
    const start = pushHistory(pushHistory(initHistory(A), B), C);
    const back = backHistory(backHistory(start));
    expect(back.index).toBe(0);
    const diverged = pushHistory(back, { route: 'agents', threadId: null });
    expect(diverged.entries).toEqual([A, { route: 'agents', threadId: null }]);
    expect(diverged.index).toBe(1);
    expect(canGoForward(diverged)).toBe(false);
  });

  it('moves back and forward within bounds', () => {
    const history = pushHistory(pushHistory(initHistory(A), B), C);
    const oneBack = backHistory(history);
    expect(canGoBack(oneBack)).toBe(true);
    expect(canGoForward(oneBack)).toBe(true);
    expect(currentEntry(oneBack)).toEqual(B);
    const zero = backHistory(backHistory(oneBack));
    expect(currentEntry(zero)).toEqual(A);
    expect(canGoBack(zero)).toBe(false);
    // Going back past the start is a no-op.
    expect(backHistory(zero)).toBe(zero);
    const all = forwardHistory(forwardHistory(forwardHistory(zero)));
    expect(currentEntry(all)).toEqual(C);
    expect(canGoForward(all)).toBe(false);
    // Going forward past the end is a no-op.
    expect(forwardHistory(all)).toBe(all);
  });

  it('clears a deleted conversation from both directions and preserves other entries', () => {
    const history = pushHistory(pushHistory(initHistory(A), C), { ...B, threadId: A.threadId });
    const cleared = clearHistoryThread(backHistory(history), 'thr_a');
    expect(currentEntry(backHistory(cleared))).toEqual({ ...A, threadId: null });
    expect(currentEntry(cleared)).toEqual(C);
    expect(currentEntry(forwardHistory(cleared))).toEqual(B);
  });

  it('keeps the conversation identity per entry (thread screens)', () => {
    const history = pushHistory(initHistory(A), B);
    const withThread = pushHistory(history, C);
    expect(currentEntry(backHistory(withThread))).toEqual(B);
    expect(currentEntry(withThread)).toEqual(C);
  });
});
