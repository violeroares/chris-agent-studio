import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PLAN_LIST_METHOD, planListResultSchema, type PlanTaskDTO, type TaskStatus } from '@cas/protocol';
import type { WorkspaceClient } from './workspace/data';
import { Icon, type IconName } from './icons';

const ICONS: Record<TaskStatus, IconName> = {
  pending: 'clock',
  in_progress: 'pulse',
  completed: 'check',
  blocked: 'shield',
  failed: 'shield',
  skipped: 'clock',
};

/** The agent's work plan as the host holds it: nothing here marks a task done. */
export function WorkPlan({ client, threadId, version }: { client: WorkspaceClient; threadId: string; version: number }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ threadId: string; tasks: PlanTaskDTO[] }>({ threadId, tasks: [] });
  useEffect(() => {
    let current = true;
    void client.request(PLAN_LIST_METHOD, { threadId }).then(
      (raw) => {
        const parsed = planListResultSchema.safeParse(raw);
        if (current && parsed.success) setState({ threadId, tasks: parsed.data.plans.find((plan) => plan.state === 'active')?.tasks ?? [] });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client, threadId, version]);
  const tasks = state.threadId === threadId ? state.tasks : [];
  if (tasks.length === 0) return null;
  const done = tasks.filter((task) => task.status === 'completed').length;
  return (
    <details className="work-plan" data-testid="work-plan">
      <summary>
        {t('plan_title', { done, total: tasks.length })}
        {tasks.find((task) => task.status === 'in_progress') !== undefined && (
          <span className="muted"> · {tasks.find((task) => task.status === 'in_progress')!.title}</span>
        )}
      </summary>
      <ul>
        {tasks.map((task, index) => (
          <li key={index} data-status={task.status}>
            <Icon name={ICONS[task.status]} size="sm" />
            <span>{task.title}</span>
            <span className="sr">{t(`plan_${task.status}`)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
