import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PlanDTO, PlanTaskDTO } from '@cas/protocol';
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
export function PlanCard({ plan, facts }: { readonly plan: PlanDTO; readonly facts: RunFacts }) {
  const { t } = useTranslation();
  const mood = planMood(plan, facts);
  const progress = planProgress(plan.tasks);
  const [choice, setChoice] = useState<boolean | null>(() => remembered(plan.id));
  // UX-05 (0.0.9): a card whose every task is done folds itself once the view
  // knows the run that worked on it has ended. The fold of the running card
  // does not carry over; a decision taken after the settling is the person's
  // and survives (and is remembered). The fold is derived while rendering:
  // no state, no effect, no cascading renders.
  const complete = plan.tasks.length > 0 && plan.tasks.every((task) => task.status === 'completed');
  const settled = complete && mood !== 'running' && mood !== 'awaiting';
  const open = settled ? choice ?? false : choice ?? plan.state === 'active';
  const titles = new Map(plan.tasks.map((task) => [task.key, task.title]));
  const counts = [
    t('e11p_count', { done: progress.done, total: progress.total }),
    ...(progress.failed > 0 ? [t('e11p_failedCount', { count: progress.failed })] : []),
    ...(progress.skipped > 0 ? [t('e11p_skippedCount', { count: progress.skipped })] : []),
    ...(progress.failed + progress.skipped === 0 ? [t('e11p_percent', { percent: progress.percent })] : []),
  ];
  const title = plan.title === '' ? t('e11p_default') : plan.title;
  const toggle = () => {
    remember(plan.id, !open);
    setChoice(!open);
  };
  const resumable = plan.state === 'active' && (mood === 'paused' || mood === 'stopped' || mood === 'failed' || mood === 'unfinished');
  const pending = openTasks(plan);
  return (
    <section className="plan-card" id={planElementId(plan.id)} data-testid={`plan-card-${String(plan.number)}`} data-mood={mood} aria-label={title}>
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
              <TaskRow key={task.key} plan={plan} task={task} mood={taskMood(plan, task, mood)} titles={titles} />
            ))}
          </ul>
          {resumable && pending > 0 && <p className="plan-foot">{t('e11p_resume', { count: pending })}</p>}
        </>
      )}
    </section>
  );
}

function TaskRow({
  plan,
  task,
  mood,
  titles,
}: {
  readonly plan: PlanDTO;
  readonly task: PlanTaskDTO;
  readonly mood: TaskMood;
  readonly titles: ReadonlyMap<string, string>;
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
    </li>
  );
}
