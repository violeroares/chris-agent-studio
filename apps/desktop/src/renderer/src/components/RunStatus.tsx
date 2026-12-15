import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { RunStatusLine } from '../run-activity';

function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes === 0 ? `${String(seconds)}s` : `${String(minutes)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

/** The four moving dots that mean "working"; still when motion is reduced. */
export function WorkDots(): ReactElement {
  return (
    <span className="work-dots" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/** What the live run is doing, how much it has done and for how long. No budgets: there is none to show.
 * `waitingLabel` replaces the phase line while the provider has not answered yet: the clock and the
 * counters go on in the same single indicator (E1 presentation fix). */
export function RunStatus({ line, operations, startedAt, tokens = 0, exactTokens = false, waitingLabel }: {
  readonly line: RunStatusLine;
  readonly operations: number;
  readonly startedAt: number;
  readonly exactTokens?: boolean;
  readonly tokens?: number;
  readonly waitingLabel?: string | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const cause = line.causeKey === undefined ? '' : t(line.causeKey);
  const wait = line.until === undefined ? 0 : Math.round((line.until - now) / 1000);
  return (
    <div className="gen-live" role="status" data-testid="run-status">
      <WorkDots />
      <span>{waitingLabel ?? t(line.key, { ...line.values, cause })}</span>
      {/* Counting down would be announced every second. */}
      {wait > 0 && <span className="muted" aria-hidden="true">· {t('retryIn', { seconds: wait })}</span>}
      {operations > 0 && <span className="muted">· {t('runOperations', { count: operations })}</span>}
      <span className="muted" aria-hidden="true">{elapsed(now - startedAt)}</span>
      {tokens > 0 && <span className="muted" aria-hidden="true">· {exactTokens ? '' : '≈'}{tokens.toLocaleString()} tokens</span>}
    </div>
  );
}
