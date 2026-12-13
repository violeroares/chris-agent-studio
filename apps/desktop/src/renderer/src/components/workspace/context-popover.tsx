import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ContextPlanDTO, ThreadUsageDTO } from '@cas/protocol';
import { formatTokens, tokensToThreshold } from './budget';
import { contextShare, ContextRing } from './composer';

const NA = '—';

/** The context ring of the composer and what it opens (UX-16): only figures the engine reports. */
export function ContextPopover({
  plan,
  usage,
  compactionCount,
  modelLabel,
  onOpenPanel,
}: {
  plan: ContextPlanDTO;
  usage: ThreadUsageDTO | undefined;
  compactionCount: number | undefined;
  modelLabel: string;
  onOpenPanel?: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event: Event): void => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
    };
  }, [open]);
  if (contextShare(plan) === null) return null;

  // UX-03 (0.0.9): no ≈ marks; the estimate stays in the tooltip and in the
  // discrete note under the rows.
  const estimated = plan.estimateKind === 'heuristic';
  const tokens = (value: number | null | undefined): string => (value == null ? NA : formatTokens(value, i18n.language));
  const window = plan.contextWindow;
  const reserve = plan.reservedOutputTokens;
  const remaining = tokensToThreshold(plan);
  // What was not reported is not shown as zero, and a partial sum is shown as a lower bound.
  const spent = (value: number | null | undefined): string =>
    value == null ? NA : `${usage?.complete === false ? '≥ ' : ''}${tokens(value)}`;
  const rows: readonly (readonly [string, string])[] = [
    ['ctxp_model', modelLabel],
    ['ctxp_used', tokens(plan.estimatedInputTokens)],
    ['ctxp_window', tokens(window)],
    ['ctxp_reserve', tokens(reserve)],
    ['ctxp_free', window === null ? NA : tokens(Math.max(0, window - plan.estimatedInputTokens - (reserve ?? 0)))],
    [
      'ctxp_threshold',
      remaining === null ? NA : remaining > 0 ? t('r2_toThreshold', { n: formatTokens(remaining, i18n.language) }) : t('r2_thresholdPassed'),
    ],
    ['ctxp_compactions', compactionCount === undefined ? NA : String(compactionCount)],
    ['v24_inputTokens', spent(usage?.inputTokens)],
    ['v24_outputTokens', spent(usage?.outputTokens)],
  ];
  return (
    <span className="ctx-pop-root" ref={root}>
      <button type="button" className="ctx-ring-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <ContextRing plan={plan} />
      </button>
      {open && (
        <div className="ctx-pop" role="dialog" aria-label={t('ctxp_title')} data-testid="context-popover">
          <b>{t('ctxp_title')}</b>
          <dl>
            {rows.map(([key, value]) => (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {estimated && <p className="ctx-meta">{t('r2_estimated')}</p>}
          {usage?.complete === false && <p className="ctx-meta">{t('r2_usagePartial')}</p>}
          {onOpenPanel !== undefined && (
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => {
                setOpen(false);
                onOpenPanel();
              }}
            >
              {t('ctxp_openPanel')}
            </button>
          )}
        </div>
      )}
    </span>
  );
}
