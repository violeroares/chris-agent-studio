import { describe, expect, it } from 'vitest';
import type { RunDTO, RunStatus, RunUsage } from '@cas/protocol';
import { threadUsage } from './workspace-handlers';

const usage = (inputTokens: number | null, outputTokens: number | null, extra: Partial<RunUsage> = {}): RunUsage => ({
  inputTokens,
  outputTokens,
  cachedInputTokens: null,
  exact: true,
  estimatedInputTokens: null,
  ...extra,
});
const run = (status: RunStatus, value: RunUsage | null): RunDTO => ({ status, usage: value }) as RunDTO;

describe('cumulative usage of a conversation', () => {
  it('counts what was spent by every run, however it ended, once per run', () => {
    const statuses: RunStatus[] = ['completed', 'streaming', 'interrupted', 'cancelled', 'failed'];
    expect(threadUsage(statuses.map((status) => run(status, usage(100, 10))))).toEqual({
      runs: 5,
      inputTokens: 500,
      outputTokens: 50,
      exact: true,
      complete: true,
    });
  });

  it('keeps unknown apart from zero', () => {
    expect(threadUsage([])).toEqual({ runs: 0, inputTokens: null, outputTokens: null, exact: true, complete: true });
    // Nothing reported by a run that ended: not zero, and the total falls short.
    expect(threadUsage([run('completed', null)])).toEqual({ runs: 0, inputTokens: null, outputTokens: null, exact: true, complete: false });
    expect(threadUsage([run('cancelled', usage(0, 0))])).toEqual({ runs: 1, inputTokens: 0, outputTokens: 0, exact: true, complete: true });
    // A run still going has not had its chance to report yet.
    expect(threadUsage([run('streaming', null)]).complete).toBe(true);
  });

  it('says when the sums fall short, apart from whether they are exact', () => {
    const short = threadUsage([run('completed', usage(100, 10, { complete: false }))]);
    expect(short).toMatchObject({ exact: true, complete: false });
    expect(threadUsage([run('completed', usage(100, null))]).complete).toBe(false);
    expect(threadUsage([run('completed', usage(null, 10, { exact: false, estimatedInputTokens: 90 }))])).toMatchObject({
      inputTokens: 90,
      exact: false,
      complete: true,
    });
  });

  it('adds what the summarizer spent, and says when one of its requests reported nothing', () => {
    const runs = [run('completed', usage(100, 10))];
    expect(threadUsage(runs, [{ inputTokens: 40, outputTokens: 4, exact: true }])).toEqual({
      runs: 1,
      inputTokens: 140,
      outputTokens: 14,
      exact: true,
      complete: true,
    });
    expect(threadUsage(runs, [{ inputTokens: null, outputTokens: null, exact: false }])).toMatchObject({
      inputTokens: 100,
      complete: false,
    });
  });

  it('marks a total with a part missing or estimated as not exact', () => {
    expect(threadUsage([run('completed', usage(100, 10)), run('interrupted', usage(100, null))]).exact).toBe(false);
    expect(threadUsage([run('cancelled', usage(null, 10, { exact: false, estimatedInputTokens: 90 }))])).toMatchObject({
      inputTokens: 90,
      exact: false,
    });
  });
});
