import {
  PLAN_LIMITS,
  REASON_STATUSES,
  planProgress,
  type PlanCreateInput,
  type PlanDTO,
  type PlanChange,
  type PlanEvent,
  type PlanGetInput,
  type PlanHeader,
  type PlanTaskDTO,
  type PlanUpdateInput,
  type StoredPlan,
  type TaskStatus,
  type TranscriptAccess,
  type TranscriptScope,
} from '@cas/protocol';
import { mergeWithin, scopeAllows, withinOf } from '../context/access-scope';
import { EMPTY_PLAN, applyEvent, orderedTasks, planOrigins, replay, type PlanData, type PlanTaskState } from './plan-model';

/** A stored plan and what its events add up to. */
export interface PlanRecord extends StoredPlan {
  readonly data: PlanData;
}

export interface PlanStorePort {
  /** The plans of a conversation, oldest first. */
  list(threadId: string): StoredPlan[];
  /** Writes the header and appends the events that made it so; `false` if nothing was kept. */
  save(header: PlanHeader, events: readonly PlanEvent[]): boolean;
  transaction<T>(work: () => T): T;
  /** What the app saw run while each task of a plan was in progress. */
  observed?(planId: string): ReadonlyMap<string, PlanTaskDTO['observed']>;
}

export interface PlanContext {
  readonly threadId: string;
  readonly runId: string;
  readonly toolCallId: string;
  /** Where in the run's answer the call was made. */
  readonly textOffset: number | null;
  /** What is granted now. */
  readonly scope: TranscriptScope;
  /** What the request that produced the call held: new texts may repeat any of it. */
  readonly written: TranscriptScope;
}

export interface PlanResult {
  readonly ok: boolean;
  readonly text: string;
  /** What the returned content depends on. */
  readonly access?: TranscriptAccess;
  /** Plans that changed, as the window shows them. */
  readonly changed?: readonly PlanDTO[];
}

/** A rule was broken: nothing of the call is applied. */
class Refused extends Error {}

const OPEN: readonly TaskStatus[] = ['pending', 'in_progress', 'blocked'];
const FINAL: readonly TaskStatus[] = ['completed', 'failed', 'skipped'];

function visible(record: PlanRecord, scope: TranscriptScope): boolean {
  return planOrigins(record.events).every((origin) => origin !== null && scopeAllows(origin, scope));
}

function accessOf(record: PlanRecord): TranscriptAccess {
  const origins = planOrigins(record.events);
  return union(
    origins.flatMap((origin) =>
      origin === null
        ? []
        : [{ folderIds: origin.folderIds, toolGroups: origin.toolGroups ?? [], projectIds: origin.projectIds, within: mergeWithin([{ projectId: origin.projectId, agentId: origin.agentId }], origin.within) }],
    ),
  );
}

/** What answering from a plan depends on, its project and agent included: the answer repeats it. */
function union(accesses: readonly TranscriptAccess[]): TranscriptAccess {
  const projectIds = [...new Set(accesses.flatMap((access) => access.projectIds ?? []))];
  return {
    folderIds: [...new Set(accesses.flatMap((access) => access.folderIds))],
    toolGroups: [...new Set(accesses.flatMap((access) => access.toolGroups))],
    ...(projectIds.length === 0 ? {} : { projectIds }),
    ...withinOf(mergeWithin(...accesses.map((access) => access.within))),
  };
}

/** A plan being changed: events are applied as they are made, so later ones see earlier ones. */
class Draft {
  data: PlanData;
  readonly added: PlanEvent[] = [];

  constructor(
    readonly record: PlanRecord,
    private readonly context: PlanContext,
    private readonly now: number,
  ) {
    this.data = record.data;
  }

  emit(change: PlanChange): void {
    const seq = this.record.events.length + this.added.length + 1;
    // A full history still takes the one event that ends the plan: there is always a way out (H-07).
    if (seq > PLAN_LIMITS.events + (change.kind === 'state' ? 1 : 0)) throw new Refused(`This plan reached ${String(PLAN_LIMITS.events)} recorded changes: close it and create a new one.`);
    const event: PlanEvent = {
      seq,
      change,
      origin: this.context.written,
      runId: this.context.runId,
      toolCallId: this.context.toolCallId,
      at: this.now,
    };
    this.data = applyEvent(this.data, event);
    this.added.push(event);
  }

  result(): PlanRecord {
    return {
      ...this.record,
      data: this.data,
      state: this.data.state,
      events: [...this.record.events, ...this.added],
      version: this.record.version + 1,
      lastRunId: this.context.runId,
      updatedAt: this.now,
    };
  }

  live(key: string): PlanTaskState {
    const task = this.data.tasks.find((candidate) => candidate.key === key && !candidate.removed);
    if (task === undefined) throw new Refused(`There is no task ${key} in this plan.`);
    return task;
  }
}

type NewTask = PlanCreateInput['tasks'][number] & { readonly before?: string | undefined };

/** Adds tasks with new keys; returns what each `ref` turned into. */
function addTasks(draft: Draft, tasks: readonly NewTask[]): { keys: string[]; refs: Map<string, string> } {
  const refs = new Map<string, string>();
  const keys: string[] = [];
  const resolve = (name: string): string => refs.get(name) ?? draft.live(name).key;
  let next = draft.data.tasks.reduce((max, task) => Math.max(max, Number(task.key.slice(1))), 0) + 1;
  for (const task of tasks) {
    const key = `t${String(next++)}`;
    const parent = task.parent === undefined ? null : resolve(task.parent);
    if (parent !== null && draft.live(parent).parent !== null) throw new Refused('Only two levels: a subtask cannot have subtasks.');
    const before = task.before === undefined ? null : draft.live(task.before).key;
    if (before !== null && draft.live(before).parent !== parent) throw new Refused(`${before} is not a sibling of the new task.`);
    draft.emit({ kind: 'task_added', task: key, parent, title: task.title, before });
    keys.push(key);
    if (task.ref !== undefined) {
      // A ref shaped like a key is fine when it is the key the task gets; otherwise it would mislead.
      if (refs.has(task.ref) || (task.ref !== key && /^t\d+$/.test(task.ref))) throw new Refused(`The ref "${task.ref}" is used twice or looks like a task key.`);
      refs.set(task.ref, key);
    }
  }
  // Dependencies once every task of the call exists, so they may point forward.
  tasks.forEach((task, index) => {
    if (task.after !== undefined && task.after.length > 0) {
      draft.emit({ kind: 'deps', task: keys[index]!, after: [...new Set(task.after.map(resolve))] });
    }
  });
  if (draft.data.tasks.filter((task) => !task.removed).length > PLAN_LIMITS.tasks) {
    throw new Refused(`A plan holds at most ${String(PLAN_LIMITS.tasks)} tasks.`);
  }
  return { keys, refs };
}

/** A task waits for what it depends on, and a parent for its subtasks: neither may end up waiting for itself. */
function assertNoCycle(data: PlanData): void {
  const live = data.tasks.filter((task) => !task.removed);
  const waits = new Map(live.map((task) => [task.key, [...task.after, ...live.filter((child) => child.parent === task.key).map((child) => child.key)]]));
  const done = new Set<string>();
  const walk = (key: string, path: Set<string>): void => {
    if (done.has(key)) return;
    if (path.has(key)) throw new Refused(`The dependencies of ${key} form a cycle.`);
    path.add(key);
    for (const next of waits.get(key) ?? []) walk(next, path);
    path.delete(key);
    done.add(key);
  };
  for (const task of live) walk(task.key, new Set());
}

/** Rules about the plan as the whole call leaves it. */
function validate(draft: Draft, advanced: ReadonlySet<string>): void {
  const live = draft.data.tasks.filter((task) => !task.removed);
  const byKey = new Map(live.map((task) => [task.key, task]));
  for (const task of live) {
    for (const dependency of task.after) {
      if (!byKey.has(dependency)) throw new Refused(`${task.key} depends on ${dependency}, which is not in the plan: change its "after".`);
    }
  }
  assertNoCycle(draft.data);
  for (const task of live) {
    if (advanced.has(task.key) && (task.status === 'in_progress' || task.status === 'completed')) {
      const waiting = task.after.filter((dependency) => byKey.get(dependency)!.status !== 'completed');
      if (waiting.length > 0) {
        throw new Refused(`${task.key} depends on ${waiting.join(', ')}, not completed. Complete it first, or remove the dependency with "after" and a reason.`);
      }
    }
    if (task.status === 'completed') {
      const open = live.filter((child) => child.parent === task.key && OPEN.includes(child.status));
      if (open.length > 0) throw new Refused(`${task.key} cannot be completed while ${open.map((child) => child.key).join(', ')} are open.`);
    }
  }
}

function header(record: PlanRecord): string {
  const progress = planProgress(orderedTasks(record.data));
  return `plan ${String(record.number)} · v${String(record.version)} · ${String(progress.done)}/${String(progress.total)}`;
}

function states(record: PlanRecord): string {
  return orderedTasks(record.data).map((task) => `${task.key} ${task.status}`).join(', ');
}

function taskLine(task: PlanTaskState): string {
  const after = task.after.length === 0 ? '' : ` (after ${task.after.join(', ')})`;
  const reason = task.reason === null ? '' : ` — ${task.reason.text}`;
  return `${task.parent === null ? '' : '  '}${task.key} ${task.status} ${task.title.text}${after}${reason}`;
}

function eventLine(event: PlanEvent): string {
  const change = event.change;
  const reason = 'reason' in change && change.reason !== undefined ? ` — ${change.reason}` : '';
  switch (change.kind) {
    case 'created':
      return `created "${change.title}"`;
    case 'task_added':
      return `added ${change.task} "${change.title}"`;
    case 'status':
      return `${change.task} ${change.from} → ${change.to}${reason}`;
    case 'renamed':
      return `renamed ${change.task} "${change.title}"`;
    case 'reason':
      return `${change.task}${reason}`;
    case 'moved':
      return `moved ${change.task} before ${change.before}`;
    case 'deps':
      return `${change.task} after ${change.after.join(', ') || 'nothing'}${reason}`;
    case 'evidence':
      return `${change.task} evidence: ${change.text}`;
    case 'removed':
      return `removed ${change.task}`;
    case 'state':
      return `plan ${change.state}`;
  }
}

/** The rules of the agent's work plans (E11.1 §4). Every call applies whole or not at all. */
export class PlanService {
  constructor(
    private readonly store: PlanStorePort,
    private readonly clock: { now(): number },
    private readonly newId: () => string,
  ) {}

  create(context: PlanContext, input: PlanCreateInput): PlanResult {
    return this.attempt(() => {
      const plans = this.plans(context.threadId);
      const active = plans.find((plan) => plan.data.state === 'active');
      // A plan from another scope is not there as far as this request can tell.
      const known = active !== undefined && visible(active, context.scope) ? active.number : 0;
      if (input.replaces !== known) {
        return known === 0
          ? { ok: false, text: 'There is no active plan here: send "replaces": 0.' }
          : { ok: false, text: `Plan ${String(known)} is active. Update it, or send "replaces": ${String(known)} to set it aside.` };
      }
      if (plans.length >= PLAN_LIMITS.plans) {
        throw new Refused(`This conversation already has ${String(PLAN_LIMITS.plans)} plans: continue in a new conversation.`);
      }
      const now = this.clock.now();
      const draft = new Draft(
        {
          id: this.newId(),
          threadId: context.threadId,
          number: plans.reduce((max, plan) => Math.max(max, plan.number), 0) + 1,
          anchorRunId: context.runId,
          anchorOffset: context.textOffset,
          lastRunId: context.runId,
          originPlanId: null,
          version: 0,
          createdAt: now,
          updatedAt: now,
          state: 'active',
          data: EMPTY_PLAN,
          events: [],
        },
        context,
        now,
      );
      draft.emit({ kind: 'created', title: input.title });
      const { keys, refs } = addTasks(draft, input.tasks);
      validate(draft, new Set());
      const changed: PlanRecord[] = [];
      if (active !== undefined) {
        const old = new Draft(active, context, now);
        old.emit({ kind: 'state', state: 'superseded' });
        changed.push(old.result());
        this.save(old.result(), old.added);
      }
      const record = draft.result();
      this.save(record, draft.added);
      changed.push(record);
      return {
        ok: true,
        text: `${header(record)} · added ${labelled(keys, refs)}\nPlan ID: ${record.id}`,
        access: accessOf(record),
        changed: changed.map((plan) => this.dto(plan)),
      };
    });
  }

  update(context: PlanContext, input: PlanUpdateInput): PlanResult {
    return this.attempt(() => {
      const current = this.plans(context.threadId).find((plan) => plan.number === input.plan);
      if (current === undefined || !visible(current, context.scope)) {
        return { ok: false, text: `There is no plan ${String(input.plan)} here.` };
      }
      if (current.data.state !== 'active') {
        throw new Refused(`Plan ${String(current.number)} is ${current.data.state} and no longer changes. Create a new one if there is work left.`);
      }
      if (current.version !== input.v) {
        return {
          ok: false,
          text: `Nothing changed: the plan is not at v${String(input.v)}. Now ${header(current)}: ${states(current)}. Send the change again with this version.`,
          access: accessOf(current),
        };
      }
      const size = (input.changes?.length ?? 0) + (input.add?.length ?? 0) + (input.remove?.length ?? 0);
      if (size > PLAN_LIMITS.changes) {
        throw new Refused(`One call takes at most ${String(PLAN_LIMITS.changes)} changes, additions and removals together: send it in parts.`);
      }
      const draft = new Draft(current, context, this.clock.now());
      const added = input.add === undefined ? null : addTasks(draft, input.add);
      const advanced = new Set<string>();
      const moved = new Set<string>();
      for (const change of input.changes ?? []) {
        const task = draft.live(change.task);
        const after = change.after === undefined ? undefined : [...new Set(change.after.map((name) => added?.refs.get(name) ?? draft.live(name).key))];
        const dropped = task.after.filter((dependency) => !(after ?? task.after).includes(dependency));
        const unmet = dropped.filter((dependency) => draft.data.tasks.find((other) => other.key === dependency)?.status !== 'completed');
        const status = change.status ?? task.status;
        const reopened = FINAL.includes(task.status) && !FINAL.includes(status);
        const needsReason = status !== task.status && (REASON_STATUSES.includes(status) || reopened);
        if (needsReason && change.reason === undefined) {
          throw new Refused(`${change.task}: say why with "reason" to ${reopened ? 'reopen it' : `mark it ${status}`}.`);
        }
        if (unmet.length > 0 && change.reason === undefined) {
          throw new Refused(`${change.task}: say why with "reason" to stop depending on ${unmet.join(', ')}.`);
        }
        if (change.title !== undefined && change.title !== task.title.text) draft.emit({ kind: 'renamed', task: task.key, title: change.title });
        if (after !== undefined && JSON.stringify(after) !== JSON.stringify(task.after)) {
          draft.emit({ kind: 'deps', task: task.key, after, ...(unmet.length > 0 ? { reason: change.reason! } : {}) });
          advanced.add(task.key);
        }
        if (status !== task.status) {
          const reason = needsReason ? change.reason : undefined;
          draft.emit({ kind: 'status', task: task.key, from: task.status, to: status, ...(reason === undefined ? {} : { reason }) });
          advanced.add(task.key);
          moved.add(task.key);
        } else if (change.reason !== undefined && unmet.length === 0 && REASON_STATUSES.includes(status) && change.reason !== task.reason?.text) {
          draft.emit({ kind: 'reason', task: task.key, reason: change.reason });
        }
        if (change.before !== undefined) {
          const target = draft.live(change.before);
          if (target.key === task.key || target.parent !== task.parent) throw new Refused(`${change.before} is not another task at the same level as ${task.key}.`);
          const siblings = draft.data.tasks.filter((other) => !other.removed && other.parent === task.parent);
          if (siblings[siblings.findIndex((other) => other.key === task.key) + 1]?.key !== target.key) {
            draft.emit({ kind: 'moved', task: task.key, before: target.key });
          }
        }
        const known = draft.live(task.key).evidence;
        if (change.evidence !== undefined && !known.some((entry) => entry.text === change.evidence)) {
          if (known.length >= PLAN_LIMITS.evidence) throw new Refused(`A task holds at most ${String(PLAN_LIMITS.evidence)} evidences.`);
          draft.emit({ kind: 'evidence', task: task.key, text: change.evidence });
        }
      }
      for (const key of new Set(input.remove ?? [])) {
        // Already gone with its parent in this same call.
        if (draft.data.tasks.find((task) => task.key === key)?.removed === true && draft.added.some((e) => e.change.kind === 'removed' && e.change.task === key)) continue;
        const task = draft.live(key);
        for (const child of draft.data.tasks.filter((other) => !other.removed && other.parent === task.key)) draft.emit({ kind: 'removed', task: child.key });
        draft.emit({ kind: 'removed', task: task.key });
      }
      if (draft.added.length > 0 || input.close !== undefined) validate(draft, advanced);
      if (input.close !== undefined) {
        const open = orderedTasks(draft.data).filter((task) => OPEN.includes(task.status));
        if (input.close === 'completed' && open.length > 0) {
          throw new Refused(`The plan has ${open.map((task) => task.key).join(', ')} open: finish or skip them, or close it as "abandoned".`);
        }
        draft.emit({ kind: 'state', state: input.close === 'completed' ? 'closed' : 'abandoned' });
      }
      if (draft.added.length === 0) {
        return { ok: true, text: `${header(current)} · unchanged`, access: accessOf(current) };
      }
      const record = draft.result();
      this.save(record, draft.added);
      const notes = [
        ...[...moved].map((key) => `${key} ${record.data.tasks.find((task) => task.key === key)!.status}`),
        ...(added === null ? [] : [`added ${labelled(added.keys, added.refs)}`]),
        ...(record.data.state === 'active' ? [] : [record.data.state]),
      ];
      return {
        ok: true,
        text: [header(record), ...notes].join(' · '),
        access: accessOf(record),
        changed: [this.dto(record)],
      };
    });
  }

  get(context: Pick<PlanContext, 'threadId' | 'scope'>, input: PlanGetInput): PlanResult {
    const plans = this.plans(context.threadId).filter((plan) => visible(plan, context.scope));
    const plan = input.plan === undefined ? plans.find((candidate) => candidate.data.state === 'active') : plans.find((candidate) => candidate.number === input.plan);
    if (plan === undefined) {
      if (input.plan !== undefined) return { ok: false, text: `There is no plan ${String(input.plan)} here.` };
      if (plans.length === 0) return { ok: true, text: 'There is no plan here.' };
      return {
        ok: true,
        text: `There is no active plan. Earlier plans: ${plans.map((p) => `${String(p.number)} (${p.data.state}) "${p.data.title.text}"`).join(', ')}.`,
        access: union(plans.map(accessOf)),
      };
    }
    const progress = planProgress(orderedTasks(plan.data));
    const lines = [
      `plan ${String(plan.number)} · v${String(plan.version)} · ${plan.data.state} · ${String(progress.done)}/${String(progress.total)} · "${plan.data.title.text}"`,
      ...orderedTasks(plan.data).map(taskLine),
      `Plan ID: ${plan.id}`,
      ...(input.history === true ? ['history:', ...plan.events.map(eventLine)] : []),
    ];
    return { ok: true, text: lines.join('\n'), access: accessOf(plan) };
  }

  /** Keys and states of the active plan, without a single text: safe to add after a summary. */
  summary(threadId: string, scope: TranscriptScope): string | null {
    const plan = this.plans(threadId).find((candidate) => candidate.data.state === 'active');
    return plan === undefined || !visible(plan, scope) ? null : `${header(plan)} · ${states(plan)}`;
  }

  canLinkDelegation(threadId: string, planId: string, taskKey: string, scope: TranscriptScope): boolean {
    const plan = this.plans(threadId).find((item) => item.id === planId && item.data.state === 'active');
    return plan !== undefined && visible(plan, scope) &&
      orderedTasks(plan.data).some((task) => task.key === taskKey);
  }

  /** The one task work is being done on, if it can be told apart. */
  activeTask(threadId: string): { planId: string; task: string } | null {
    const plan = this.plans(threadId).find((candidate) => candidate.data.state === 'active');
    if (plan === undefined) return null;
    const running = orderedTasks(plan.data).filter((task) => task.status === 'in_progress');
    const leaves = running.filter((task) => !running.some((other) => other.parent === task.key));
    return leaves.length === 1 ? { planId: plan.id, task: leaves[0]!.key } : null;
  }

  /** Every plan of a conversation, whole: the user owns them. */
  list(threadId: string): PlanDTO[] {
    return this.plans(threadId).map((plan) => this.dto(plan));
  }

  private plans(threadId: string): PlanRecord[] {
    return this.store.list(threadId).map((plan) => ({ ...plan, data: { ...replay(plan.events), state: plan.state } }));
  }

  private save(record: PlanRecord, added: readonly PlanEvent[]): void {
    const { data: _data, events: _events, ...header } = record;
    // The database silently drops what is written for a deleted conversation.
    if (!this.store.save(header, added)) throw new Refused('This conversation no longer exists.');
  }

  private dto(record: PlanRecord): PlanDTO {
    const observed = this.store.observed?.(record.id);
    const creation = record.events.find((event) => event.change.kind === 'created');
    const origins = new Map<string, 'initial' | 'added'>();
    if (creation?.toolCallId && creation.runId) {
      for (const event of record.events) {
        if (event.change.kind !== 'task_added' || !event.toolCallId || !event.runId) continue;
        const initial = event.toolCallId === creation.toolCallId && event.runId === creation.runId;
        origins.set(event.change.task, initial ? 'initial' : 'added');
      }
    }
    return {
      id: record.id,
      threadId: record.threadId,
      number: record.number,
      title: record.data.title.text,
      state: record.data.state,
      version: record.version,
      anchor: { runId: record.anchorRunId, textOffset: record.anchorOffset },
      lastRunId: record.lastRunId,
      createdAt: new Date(record.createdAt).toISOString(),
      updatedAt: new Date(record.updatedAt).toISOString(),
      tasks: orderedTasks(record.data).map((task) => ({
        key: task.key,
        parent: task.parent,
        title: task.title.text,
        status: task.status,
        reason: task.reason?.text ?? null,
        after: [...task.after],
        declared: task.evidence.map((entry) => entry.text),
        observed: observed?.get(task.key) ?? [],
        ...((origins.get(task.key) === undefined) ? {} : { origin: origins.get(task.key)! }),
      })),
    };
  }

  private attempt(work: () => PlanResult): PlanResult {
    try {
      return this.store.transaction(work);
    } catch (error) {
      if (error instanceof Refused) return { ok: false, text: `Nothing changed. ${error.message}` };
      throw error;
    }
  }
}

function labelled(keys: readonly string[], refs: ReadonlyMap<string, string>): string {
  const byKey = new Map([...refs].map(([ref, key]) => [key, ref]));
  return keys.map((key) => (byKey.has(key) ? `${key} (${byKey.get(key)!})` : key)).join(', ');
}
