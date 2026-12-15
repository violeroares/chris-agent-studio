import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DelegationActivity, PlanDTO, PlanTaskDTO } from '@cas/protocol';
import { delegationStatusLabel } from '../tools/DelegationBlock';
import { Icon } from '../icons';
import { openTasks, planMood, planProgress, taskMood, type PlanMood, type RunFacts, type TaskMood } from './status';

export const planElementId = (planId: string) => `plan-${planId}`;

/** What the user chose to fold or open, remembered; ids only. */
const storageKey = (planId: string) => `cas.plan.open.${planId}`;
function remembered(planId: string): boolean | null {
  try {
    const value = globalThis.localStorage?.getItem(storageKey(planId));
    return value === '1' ? true : value === '0' ? false : null;
  } catch {
    return null;
  }
}
function remember(planId: string, open: boolean): void {
  try {
    globalThis.localStorage?.setItem(storageKey(planId), open ? '1' : '0');
  } catch {
    // Only a preference: the card still works without it.
  }
}

/** A plan where the agent started it. It changes in place and is never drawn twice. */
export const PlanCard = memo(function PlanCard({ plan, facts, delegations = [], keepOpenDuringRun = false, consultingHistory = false }: {
  readonly plan: PlanDTO; readonly facts: RunFacts; readonly delegations?: readonly DelegationActivity[];
  readonly keepOpenDuringRun?: boolean;
  readonly consultingHistory?: boolean;
}) {
  const { t } = useTranslation();
  const mood = planMood(plan, facts);
  const progress = planProgress(plan.tasks);
  const [choice, setChoice] = useState<boolean | null>(() => remembered(plan.id));
  const [historyOpen, setHistoryOpen] = useState(false);
  // Opening an active plan does not open its archived summary.
  const complete = plan.tasks.length > 0 && plan.tasks.every((task) => task.status === 'completed');
  const settled = !keepOpenDuringRun && complete && mood !== 'running' && mood !== 'awaiting';
  const history = consultingHistory || settled;
  const open = history ? historyOpen : choice ?? (keepOpenDuringRun || plan.state === 'active');
  const titles = new Map(plan.tasks.map((task) => [task.key, task.title]));
  const counts = [
    t('e11p_count', { done: progress.done, total: progress.total }),
    ...(progress.failed > 0 ? [t('e11p_failedCount', { count: progress.failed })] : []),
    ...(progress.skipped > 0 ? [t('e11p_skippedCount', { count: progress.skipped })] : []),
    ...(progress.failed + progress.skipped === 0 ? [t('e11p_percent', { percent: progress.percent })] : []),
  ];
  const title = plan.title === '' ? t('e11p_default') : plan.title;
  const toggle = () => {
    if (history) {
      setHistoryOpen(!open);
      return;
    }
    remember(plan.id, !open);
    setChoice(!open);
  };
  const resumable = plan.state === 'active' && (mood === 'paused' || mood === 'stopped' || mood === 'failed' || mood === 'unfinished');
  const pending = openTasks(plan);
  return (
    <section className="plan-card" id={planElementId(plan.id)} data-testid={`plan-card-${String(plan.number)}`} data-mood={mood} data-history={history || undefined} aria-label={title}>
      <button type="button" className="plan-head" aria-expanded={open} onClick={toggle}>
        <b>{title}</b>
        <span className="plan-count">{counts.join(' · ')}</span>
        {/* Said aloud always; shown only when it is something other than going well. */}
        <span className={mood === 'running' || mood === 'completed' ? 'sr' : 'plan-chip'}>{t(`e11p_mood_${mood satisfies PlanMood}`)}</span>
        <Icon name={open ? 'chevD' : 'chevR'} size="xs" />
      </button>
      <div
        className="plan-bar"
        role="progressbar"
        aria-label={t('e11p_progress')}
        aria-valuemin={0}
        aria-valuenow={progress.percent}
        aria-valuemax={100}
      >
        <i style={{ width: `${String(progress.percent)}%` }} />
      </div>
      {open && (
        <>
          {mood === 'awaiting' && <p className="plan-act">{t('e11p_waiting')}</p>}
          <ul>
            {plan.tasks.map((task) => (
              <TaskRow key={task.key} plan={plan} task={task} mood={taskMood(plan, task, mood)} titles={titles}
                attempts={delegations.filter(({ planTask }) => planTask?.planId === plan.id && planTask.taskKey === task.key)} />
            ))}
          </ul>
          {resumable && pending > 0 && <p className="plan-foot">{t('e11p_resume', { count: pending })}</p>}
        </>
      )}
    </section>
  );
}, (previous, next) => {
  if (previous.plan !== next.plan || previous.keepOpenDuringRun !== next.keepOpenDuringRun ||
      previous.consultingHistory !== next.consultingHistory ||
      planMood(previous.plan, previous.facts) !== planMood(next.plan, next.facts)) return false;
  if (previous.delegations === next.delegations) return true;
  const linked = (rows: readonly DelegationActivity[] = []) =>
    rows.filter((row) => row.planTask?.planId === next.plan.id);
  const before = linked(previous.delegations);
  const after = linked(next.delegations);
  return before.length === after.length && before.every((row, index) =>
    row.id === after[index]?.id && row.status === after[index]?.status && row.planTask?.taskKey === after[index]?.planTask?.taskKey);
});

function TaskRow({
  plan,
  task,
  mood,
  titles,
  attempts,
}: {
  readonly plan: PlanDTO;
  readonly task: PlanTaskDTO;
  readonly mood: TaskMood;
  readonly titles: ReadonlyMap<string, string>;
  readonly attempts: readonly DelegationActivity[];
}) {
  const { t } = useTranslation();
  const children = plan.tasks.filter((child) => child.parent === task.key);
  const waitsFor = task.status === 'pending' ? task.after.filter((key) => plan.tasks.find((other) => other.key === key)?.status !== 'completed') : [];
  const operations = task.observed.reduce((total, entry) => total + entry.ok + entry.failed, 0);
  const declared = task.declared.at(-1);
  const details = [
    ...(task.reason !== null ? [t('e11p_reason', { text: task.reason })] : []),
    ...(mood === 'interrupted' ? [t('e11p_halted')] : []),
    ...(children.length > 0 ? [t('e11p_subtasks', { done: children.filter((child) => child.status === 'completed').length, total: children.length })] : []),
    ...(waitsFor.length > 0 ? [t('e11p_after', { list: waitsFor.map((key) => titles.get(key) ?? key).join(', ') })] : []),
    ...(operations > 0 ? [t('e11p_observed', { count: operations })] : []),
    ...(declared !== undefined ? [t('e11p_declared', { text: declared })] : []),
  ];
  const head = (
    <>
      <span className="task-mark" aria-hidden="true" />
      <span className="plan-text">{task.title}</span>
      {task.origin === 'added' && <span className="plan-task-origin">{t('planTaskAddedLater')}</span>}
      <span className="sr">{t(`e11p_task_${mood}`)}</span>
    </>
  );
  return (
    <li className={task.parent === null ? 'plan-task' : 'plan-task sub'} data-status={mood}>
      {details.length === 0 ? (
        <div className="task-row">{head}</div>
      ) : (
        <details>
          <summary className="task-row">
            {head}
            <Icon name="chevR" size="xs" />
          </summary>
          {details.map((line) => (
            <small key={line}>{line}</small>
          ))}
        </details>
      )}
      {attempts.length > 0 && <div className="plan-delegations">
        {attempts.map((attempt) => (
          <a key={attempt.id} href={`#delegation-${attempt.id}`}>{t('delegationAgent', { id: attempt.id.slice(0, 8) })} · {t(delegationStatusLabel[attempt.status])}</a>
        ))}
      </div>}
    </li>
  );
}
