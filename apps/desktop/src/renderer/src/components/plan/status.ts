import { planProgress, type PlanDTO, type PlanTaskDTO } from '@cas/protocol';

/** What the window knows about the runs of a conversation; only real runs and approvals count (H-12). */
export interface RunFacts {
  /** The run answering right now, if any. */
  readonly liveRunId: string | null;
  /** Runs with an approval waiting for the user. */
  readonly awaiting: ReadonlySet<string>;
  readonly interrupted: ReadonlySet<string>;
  readonly cancelled: ReadonlySet<string>;
  readonly failed: ReadonlySet<string>;
}

export type PlanMood =
  | 'running'
  | 'awaiting'
  | 'paused'
  | 'stopped'
  | 'failed'
  | 'unfinished'
  | 'completed'
  | 'closedPending'
  | 'superseded'
  | 'abandoned';

export type TaskMood = PlanTaskDTO['status'] | 'awaiting' | 'interrupted';

const OPEN = new Set<PlanTaskDTO['status']>(['pending', 'in_progress', 'blocked']);

export const openTasks = (plan: PlanDTO): number => plan.tasks.filter((task) => OPEN.has(task.status)).length;

export function planMood(plan: PlanDTO, facts: RunFacts): PlanMood {
  const complete = plan.tasks.every((task) => task.status === 'completed');
  if (plan.state === 'superseded' || plan.state === 'abandoned') return plan.state;
  if (plan.state === 'closed') return complete ? 'completed' : 'closedPending';
  const run = plan.lastRunId;
  // A run that is answering something else does not make this plan look busy.
  if (run !== null && run === facts.liveRunId) return facts.awaiting.has(run) ? 'awaiting' : 'running';
  if (run !== null && facts.awaiting.has(run)) return 'awaiting';
  if (complete) return 'completed';
  if (openTasks(plan) > 0 && run !== null) {
    if (facts.interrupted.has(run)) return 'paused';
    if (facts.cancelled.has(run)) return 'stopped';
    if (facts.failed.has(run)) return 'failed';
  }
  return 'unfinished';
}

/** A task only looks in progress while something is really working on the plan. */
export function taskMood(plan: PlanDTO, task: PlanTaskDTO, mood: PlanMood): TaskMood {
  if (task.status !== 'in_progress') return task.status;
  if (mood === 'running') return 'in_progress';
  if (mood !== 'awaiting') return 'interrupted';
  // The wait belongs to the innermost task being worked on.
  return plan.tasks.some((child) => child.parent === task.key && child.status === 'in_progress') ? 'in_progress' : 'awaiting';
}

/** The task to name when there is room for one only. */
export function currentTask(plan: PlanDTO): PlanTaskDTO | null {
  const running = plan.tasks.filter((task) => task.status === 'in_progress');
  return running.find((task) => !running.some((other) => other.parent === task.key)) ?? null;
}

export { planProgress };
