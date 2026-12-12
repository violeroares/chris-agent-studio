import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export type RunActivity = 'runStatusRunning' | 'runStatusApproval' | 'runStatusCancelling';

function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** What the live run is doing, how much it has done and for how long. No budgets: there is none to show. */
export function RunStatus({ activity, operations, startedAt }: {
  readonly activity: RunActivity;
  readonly operations: number;
  readonly startedAt: number;
}): ReactElement {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="gen-live" role="status" data-testid="run-status">
      <span className="spin" aria-hidden="true" />
      <span>{t(activity)}</span>
      {operations > 0 && <span className="muted">· {t('runOperations', { count: operations })}</span>}
      <span className="muted" aria-hidden="true">· {clock(now - startedAt)}</span>
    </div>
  );
}
