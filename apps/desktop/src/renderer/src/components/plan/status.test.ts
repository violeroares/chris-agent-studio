import type { PlanDTO, TaskStatus } from '@cas/protocol';
import { describe, expect, it } from 'vitest';
import { planMood, taskMood, type RunFacts } from './status';

const plan = (statuses: TaskStatus[], state: PlanDTO['state'] = 'active'): PlanDTO =>
  ({
    state,
    lastRunId: 'run_1',
    tasks: statuses.map((status, index) => ({ key: `t${String(index + 1)}`, parent: null, status })),
  }) as PlanDTO;

const facts = (over: Partial<RunFacts> = {}): RunFacts => ({
  liveRunId: null,
  awaiting: new Set(),
  interrupted: new Set(),
  cancelled: new Set(),
  failed: new Set(),
  ...over,
});
const run = new Set(['run_1']);

describe('planMood', () => {
  it('shows activity only for the run that is working on the plan', () => {
    const open = plan(['in_progress', 'pending']);
    expect(planMood(open, facts({ liveRunId: 'run_1' }))).toBe('running');
    expect(planMood(open, facts({ liveRunId: 'run_other' }))).toBe('unfinished');
    expect(planMood(open, facts({ liveRunId: 'run_1', awaiting: run }))).toBe('awaiting');
  });

  it('names how the run ended', () => {
    const open = plan(['in_progress', 'pending']);
    expect(planMood(open, facts({ interrupted: run }))).toBe('paused');
    expect(planMood(open, facts({ cancelled: run }))).toBe('stopped');
    expect(planMood(open, facts({ failed: run }))).toBe('failed');
    expect(planMood(open, facts())).toBe('unfinished');
  });

  it('never calls completed what has a failed or skipped task', () => {
    expect(planMood(plan(['completed', 'completed']), facts())).toBe('completed');
    expect(planMood(plan(['completed', 'skipped']), facts())).toBe('unfinished');
    expect(planMood(plan(['completed', 'failed'], 'closed'), facts())).toBe('closedPending');
    expect(planMood(plan(['pending'], 'superseded'), facts({ liveRunId: 'run_1' }))).toBe('superseded');
  });
});

describe('taskMood', () => {
  it('reads an in-progress task from what is really going on', () => {
    const open = plan(['in_progress']);
    const [task] = open.tasks;
    expect(taskMood(open, task!, 'running')).toBe('in_progress');
    expect(taskMood(open, task!, 'awaiting')).toBe('awaiting');
    for (const mood of ['paused', 'stopped', 'failed', 'unfinished'] as const) expect(taskMood(open, task!, mood)).toBe('interrupted');
  });
});
