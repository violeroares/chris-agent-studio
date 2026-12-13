import type { PlanChange, PlanEvent, PlanState, TaskStatus, TranscriptScope } from '@cas/protocol';

/**
 * A plan is what its events say it is. `applyEvent` is the only thing that changes one, so the
 * stored state, the history and a fork at a point can never tell different stories.
 *
 * Every text carries the scope it was written under (`origin`); null when never recorded.
 */
export interface PlanText {
  readonly text: string;
  readonly origin: TranscriptScope | null;
}

export interface PlanTaskState {
  readonly key: string;
  readonly parent: string | null;
  readonly title: PlanText;
  readonly status: TaskStatus;
  readonly reason: PlanText | null;
  readonly after: readonly string[];
  readonly evidence: readonly PlanText[];
  readonly removed: boolean;
}

export interface PlanData {
  readonly title: PlanText;
  readonly state: PlanState;
  /** In display order; removed tasks stay. */
  readonly tasks: readonly PlanTaskState[];
}

export const EMPTY_PLAN: PlanData = { title: { text: '', origin: null }, state: 'active', tasks: [] };

/** Puts a task before another one of the same parent; its subtasks travel with it in display order. */
function place(tasks: readonly PlanTaskState[], task: PlanTaskState, before: string | null): PlanTaskState[] {
  const rest = tasks.filter((other) => other.key !== task.key);
  const at = before === null ? -1 : rest.findIndex((other) => other.key === before);
  return at < 0 ? [...rest, task] : [...rest.slice(0, at), task, ...rest.slice(at)];
}

export function applyEvent(plan: PlanData, event: PlanEvent): PlanData {
  const { change, origin } = event;
  const written = (text: string): PlanText => ({ text, origin });
  const edit = (key: string, update: (task: PlanTaskState) => Partial<PlanTaskState>): PlanData => ({
    ...plan,
    tasks: plan.tasks.map((task) => (task.key === key ? { ...task, ...update(task) } : task)),
  });
  switch (change.kind) {
    case 'created':
      return { ...plan, title: written(change.title) };
    case 'task_added':
      return {
        ...plan,
        tasks: place(
          plan.tasks,
          { key: change.task, parent: change.parent, title: written(change.title), status: 'pending', reason: null, after: [], evidence: [], removed: false },
          change.before,
        ),
      };
    case 'status':
      // A reason belongs to the status that needed it: it does not outlive it.
      return edit(change.task, () => ({ status: change.to, reason: change.reason === undefined ? null : written(change.reason) }));
    case 'renamed':
      return edit(change.task, () => ({ title: written(change.title) }));
    case 'reason':
      return edit(change.task, () => ({ reason: written(change.reason) }));
    case 'moved': {
      const task = plan.tasks.find((candidate) => candidate.key === change.task);
      return task === undefined ? plan : { ...plan, tasks: place(plan.tasks, task, change.before) };
    }
    case 'deps':
      return edit(change.task, () => ({ after: change.after }));
    case 'evidence':
      return edit(change.task, (task) => ({ evidence: [...task.evidence, written(change.text)] }));
    case 'removed':
      return edit(change.task, () => ({ removed: true }));
    case 'state':
      return { ...plan, state: change.state };
  }
}

export function replay(events: readonly PlanEvent[]): PlanData {
  return events.reduce(applyEvent, EMPTY_PLAN);
}

/** The tasks that count, each parent followed by its subtasks. */
export function orderedTasks(plan: PlanData): PlanTaskState[] {
  const live = plan.tasks.filter((task) => !task.removed);
  return live.filter((task) => task.parent === null).flatMap((main) => [main, ...live.filter((task) => task.parent === main.key)]);
}

function carriesText(change: PlanChange): boolean {
  switch (change.kind) {
    case 'created':
    case 'task_added':
    case 'renamed':
    case 'reason':
    case 'evidence':
      return true;
    case 'status':
    case 'deps':
      return change.reason !== undefined;
    default:
      return false;
  }
}

/** The scope of every text a plan holds or held, past titles and reasons included: what reading it can reveal. */
export function planOrigins(events: readonly PlanEvent[]): (TranscriptScope | null)[] {
  return events.filter((event) => carriesText(event.change)).map((event) => event.origin);
}
