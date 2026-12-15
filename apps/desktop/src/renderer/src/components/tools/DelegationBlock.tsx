import type { DelegationActivity, ToolCallDTO } from '@cas/protocol';
import { useTranslation } from 'react-i18next';
import { ToolCallGroup } from './ToolCallGroup';
import { Icon } from '../icons';
import { MarkdownBody } from '../../markdown';

export const delegationStatusLabel = {
  queued: 'delegationQueued',
  running: 'delegationRunning',
  completed: 'delegationCompleted',
  cancelled: 'delegationCancelled',
  interrupted: 'delegationInterrupted',
  failed: 'delegationFailed',
  partial: 'delegationPartialResult',
} as const;

export function DelegationBlock({
  row,
  calls,
  observedAt,
}: {
  row: DelegationActivity;
  calls: readonly ToolCallDTO[];
  observedAt?: number | undefined;
}) {
  const { t } = useTranslation();
  const usage = row.usage;
  const status =
    row.status === 'running' &&
    calls.some((call) => call.status === 'pending_approval') &&
    !calls.some((call) => call.status === 'running')
      ? 'queued'
      : row.status;
  const end =
    row.endedAt ?? (row.status === 'running' || row.status === 'queued' ? (observedAt ?? null) : null);
  const duration =
    row.startedAt !== null && end !== null ? Math.max(0, Math.round((end - row.startedAt) / 1000)) : null;
  const durationLabel = duration === null ? null : duration >= 3600
    ? t('delegationTimeHours', { hours: Math.floor(duration / 3600), minutes: Math.floor(duration / 60) % 60, seconds: duration % 60 })
    : duration >= 60 ? t('delegationTimeMinutes', { minutes: Math.floor(duration / 60), seconds: duration % 60 })
    : t('delegationTime', { seconds: duration });
  return (
    <details className="delegation-card" data-status={status} id={`delegation-${row.id}`}>
      <summary className="delegation-header">
        <span className="delegation-icon">
          {status === 'running' ? <span className="spin" aria-hidden="true" /> : <Icon name="agents" size="sm" />}
        </span>
        <span className="delegation-heading">
          <strong className="delegation-task">{row.task?.trim() || t('delegationAgent', { id: row.id.slice(0, 8) })}</strong>
          {row.diagnostic && <span className="delegation-diagnostic">{row.diagnostic}</span>}
        </span>
        <span className="delegation-status">{t(delegationStatusLabel[status])}</span>
        {durationLabel !== null && <span className="delegation-duration">{durationLabel}</span>}
        <span className="delegation-chevron"><Icon name="chevR" size="xs" /></span>
      </summary>
      <div className="delegation-body">
        <div className="delegation-meta"><strong>
          {row.modelRef.modelId} · {row.providerName ?? row.modelRef.providerId}
        </strong>
        {row.task?.trim() && <span>{t('delegationAgent', { id: row.id.slice(0, 8) })}</span>}
        <span>{t('delegationReadOnly')}</span>
        <span>
          {row.tools === null ? t('delegationUnknown') : row.tools.join(', ') || t('delegationNoTools')}
        </span>
        {row.folders?.map((folder) => (
          <code key={folder}>{folder}</code>
        ))}
        <span>
          {usage?.measured
            ? t('delegationUsage', {
                input: usage.input + usage.cacheRead + usage.cacheWrite,
                output: usage.output,
              })
            : t('delegationUnknown')}
          {usage?.measured && usage.unknown > 0 ? <> · {t('delegationPartial')}</> : null}
        </span></div>
        {row.reasoning && (
          <details className="tool-row">
            <summary>{t('delegationReasoning')} <Icon name="chevR" size="xs" /></summary>
            <pre className="delegation-text">{row.reasoning}</pre>
          </details>
        )}
        <ToolCallGroup calls={calls} />
        {row.result && (
          <details className="tool-row" open>
            <summary>{t(row.status === 'partial' ? 'delegationPartialResult' : 'delegationResult')} <Icon name="chevR" size="xs" /></summary>
            <MarkdownBody text={row.result} />
          </details>
        )}
      </div>
    </details>
  );
}
