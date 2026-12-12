import { describe, expect, it } from 'vitest';
import { LoopGuard } from './loop-guard';

const seen = (guard: LoopGuard, callKey: string, fingerprint = 'same', mutated = false) =>
  guard.observe({ callKey, fingerprint, mutated });

describe('LoopGuard', () => {
  it('warns at the third identical observation and stops at the fifth', () => {
    const guard = new LoopGuard();
    const verdicts = Array.from({ length: 5 }, () => seen(guard, 'a'));
    expect(verdicts.map((v) => v.notice)).toEqual([false, false, true, true, true]);
    expect(verdicts.map((v) => v.stop)).toEqual([false, false, false, false, true]);
  });

  it('stops after eight calls in a row with nothing new', () => {
    const guard = new LoopGuard();
    for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) expect(seen(guard, key).stop).toBe(false);
    const again = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((key) => seen(guard, key).stop);
    expect(again).toEqual([false, false, false, false, false, false, false, true]);
  });

  it('starts over when something changed, and when the result differs', () => {
    const guard = new LoopGuard();
    for (let i = 0; i < 10; i += 1) {
      expect(seen(guard, 'read').notice).toBe(false);
      seen(guard, 'write', `w${String(i)}`, true);
    }
    for (let i = 0; i < 10; i += 1) expect(seen(guard, 'status', `progress ${String(i)}`).notice).toBe(false);
  });

  it('lets results be asked for again once they were summarized away', () => {
    const guard = new LoopGuard();
    seen(guard, 'a');
    seen(guard, 'a');
    guard.forget();
    expect(seen(guard, 'a').count).toBe(1);
  });
});

describe('LoopGuard across compactions', () => {
  it('stops a pattern that only goes round because each compaction hides it', () => {
    const guard = new LoopGuard();
    let stoppedAt = 0;
    for (let i = 1; i <= 40 && stoppedAt === 0; i += 1) {
      if (seen(guard, 'a').stop) stoppedAt = i;
      guard.forget();
    }
    expect(stoppedAt).toBeGreaterThan(0);
    expect(stoppedAt).toBeLessThanOrEqual(12);
  });

  it('lets everything summarized be read once more, and never stops while new things appear', () => {
    const guard = new LoopGuard();
    const files = Array.from({ length: 20 }, (_, i) => `f${String(i)}`);
    for (const file of files) seen(guard, file);
    guard.forget();
    expect(files.map((file) => seen(guard, file)).some((v) => v.stop || v.notice)).toBe(false);
    for (let i = 0; i < 30; i += 1) {
      guard.forget();
      expect(seen(guard, 'f0').stop).toBe(false);
      expect(seen(guard, `new${String(i)}`).stop).toBe(false);
    }
  });
});

describe('LoopGuard when old results are left out', () => {
  it('lets an omitted result be read again without counting it as repeated, a limited number of times', () => {
    const guard = new LoopGuard();
    expect(seen(guard, 'a').count).toBe(1);
    guard.release('a');
    expect(seen(guard, 'a').count).toBe(1);
    guard.release('a');
    expect(seen(guard, 'a')).toMatchObject({ count: 1, stop: false });
  });

  it('releases only what was left out', () => {
    const guard = new LoopGuard();
    seen(guard, 'a');
    seen(guard, 'b');
    guard.release('a');
    expect(seen(guard, 'b').count).toBe(2);
  });

  it('ends a cycle that only goes round because the same result keeps being left out', () => {
    const guard = new LoopGuard();
    let stoppedAt = 0;
    for (let i = 1; i <= 40 && stoppedAt === 0; i += 1) {
      if (seen(guard, 'a').stop) stoppedAt = i;
      // New work in between hides the cycle from the count of calls with nothing new.
      seen(guard, `new${String(i)}`);
      guard.release('a');
    }
    expect(stoppedAt).toBeGreaterThan(0);
    expect(stoppedAt).toBeLessThanOrEqual(8);
  });
});
