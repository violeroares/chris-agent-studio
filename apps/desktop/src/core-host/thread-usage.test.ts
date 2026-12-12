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
    });
  });

  it('keeps unknown apart from zero', () => {
    expect(threadUsage([run('completed', null)])).toEqual({ runs: 0, inputTokens: null, outputTokens: null, exact: true });
    expect(threadUsage([run('cancelled', usage(0, 0))])).toEqual({ runs: 1, inputTokens: 0, outputTokens: 0, exact: true });
  });

  it('marks a total with a part missing or estimated as not exact', () => {
    expect(threadUsage([run('completed', usage(100, 10)), run('interrupted', usage(100, null))]).exact).toBe(false);
    expect(threadUsage([run('cancelled', usage(null, 10, { exact: false, estimatedInputTokens: 90 }))])).toMatchObject({
      inputTokens: 90,
      exact: false,
    });
  });
});
