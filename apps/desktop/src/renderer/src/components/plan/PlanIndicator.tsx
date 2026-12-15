import { useEffect, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { PlanDTO } from '@cas/protocol';
import { Icon } from '../icons';
import { planElementId } from './PlanCard';
import { currentTask, openTasks, planMood, planProgress, type RunFacts } from './status';

/** Whether the card is on screen. Without the means to tell, it is taken to be: nothing is doubled. */
function useCardVisible(planId: string | null, root: RefObject<HTMLElement | null>, drawn: string): boolean {
  const [seen, setSeen] = useState<{ planId: string; visible: boolean } | null>(null);
  useEffect(() => {
    const card = planId === null ? null : document.getElementById(planElementId(planId));
    if (planId === null || card === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      setSeen((current) => current?.planId === planId && current.visible === visible ? current : { planId, visible });
    }, {
      root: root.current,
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [planId, root, drawn]);
  return seen === null || seen.planId !== planId || seen.visible;
}

/** One line by the composer for the plan with work left, only while its card is out of sight. */
export function PlanIndicator({
  plans,
  facts,
  scrollRoot,
  drawn,
  compactPlanId,
  onReveal,
}: {
  readonly plans: readonly PlanDTO[];
  readonly facts: RunFacts;
  readonly scrollRoot: RefObject<HTMLElement | null>;
  /** Moves when the cards on screen may have been drawn anew. */
  readonly drawn: string;
  readonly compactPlanId?: string | undefined;
  readonly onReveal?: (planId: string) => void;
}) {
  const { t } = useTranslation();
  const plan = plans.find((candidate) => candidate.state === 'active' && openTasks(candidate) > 0) ?? null;
  const visible = useCardVisible(plan?.id ?? null, scrollRoot, drawn);
  if (plan === null || (visible && plan.id !== compactPlanId)) return null;
  const mood = planMood(plan, facts);
  const progress = planProgress(plan.tasks);
  const task = mood === 'running' ? currentTask(plan) : null;
  return (
    <button
      type="button"
      className="plan-mini"
      data-testid="plan-indicator"
      data-mood={mood}
      title={t('e11p_goto')}
      onClick={() => {
        if (plan.id === compactPlanId) onReveal?.(plan.id);
        else document.getElementById(planElementId(plan.id))?.scrollIntoView({ block: 'start' });
      }}
    >
      <Icon name="tasks" size="sm" />
      <span className="plan-mini-count">{t('e11p_indicator', { done: progress.done, total: progress.total })}</span>
      <span className="plan-mini-text">{task?.title ?? t(`e11p_mood_${mood}`)}</span>
      <Icon name="chevU" size="sm" />
    </button>
  );
}
