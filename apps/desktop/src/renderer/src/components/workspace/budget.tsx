import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import type { ContextPlanDTO } from '@cas/protocol';
import { NA } from '../projected/ui';
import { budgetRows } from './budget-rows';

/**
 * Display-only abbreviation: below 1000 the whole number, then K (one decimal)
 * and M (two), in the active language. Calculations keep the full values.
 */
export function formatTokens(value: number, language: string): string {
  const fmt = (n: number, digits: number) =>
    new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(n);
  if (value < 1_000) return fmt(value, 0);
  const thousands = Math.round((value / 1_000) * 10) / 10;
  if (thousands < 1_000) return `${fmt(thousands, 1)} K`;
  return `${fmt(value / 1_000_000, 2)} M`;
}

/** Tokens of input still available before automatic compaction starts; null without a window, <= 0 once passed. */
export function tokensToThreshold(plan: ContextPlanDTO): number | null {
  // The engine's own figure; the share of the window only for a plan that does not carry it.
  if (plan.compactionThresholdTokens != null) return plan.compactionThresholdTokens - plan.estimatedInputTokens;
  if (plan.contextWindow === null || plan.compactionThresholdPercent === null) return null;
  return (
    Math.floor((plan.contextWindow * plan.compactionThresholdPercent) / 100) -
    plan.estimatedInputTokens -
    (plan.reservedOutputTokens ?? 0)
  );
}

/** An abbreviated figure with its full value (and whether it is an estimate) as tooltip. */
export function Tokens({ value, estimated = false }: { value: number; estimated?: boolean }) {
  const { t, i18n } = useTranslation();
  const full = new Intl.NumberFormat(i18n.language).format(value);
  return (
    <span className="tok" title={t(estimated ? 'r2_figureEstimated' : 'r2_figureExact', { n: full })}>
      {formatTokens(value, i18n.language)}
    </span>
  );
}

export function relativeTime(iso: string | number, language: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  const abs = Math.abs(seconds);
  if (abs < 45) return rtf.format(0, 'second');
  if (abs < 3_600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3_600), 'hour');
  return rtf.format(Math.round(seconds / 86_400), 'day');
}

/**
 * Context occupancy of the next request: share in use, segmented bar and a
 * three-column breakdown (category, tokens, share of the model window).
 * Cumulative consumption is a separate section of the panel.
 */
export function BudgetCard({
  plan,
  flat = false,
  afterBar,
  showTimes = true,
}: {
  plan?: ContextPlanDTO | undefined;
  /** Drawn straight on the panel, without its own card (side and expanded panel). */
  flat?: boolean | undefined;
  /** Drawn right after the bar, before the breakdown (e.g. the compaction selector). */
  afterBar?: ReactNode;
  /** When false the last-compaction line is drawn by the caller instead. */
  showTimes?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });
  // A positive share below 0.1 % is not zero.
  const share = (fraction: number) => (fraction > 0 && fraction < 0.001 ? `<${percent.format(0.001)}` : percent.format(fraction));
  const window = plan?.contextWindow ?? null;
  const rows = plan === undefined ? [] : budgetRows(plan);
  const approx = plan?.estimateKind === 'heuristic';
  return (
    <div className={flat ? 'budget flat' : 'budget'} data-testid="context-budget">
      {/* UX-03 (0.0.9): one line — the share in use on the left, the figures
          on the right, without marks or legends; the exact value is the tooltip. */}
      <div className="ctx-head">
        <div className="big">
          {window !== null && plan !== undefined ? (
            <span data-testid="context-percent">{share(plan.estimatedInputTokens / window)}</span>
          ) : (
            <span data-testid="context-percent">{NA}</span>
          )}
          <span className="ctx-used">{t('ctxp_usedSuffix')}</span>
        </div>
        <div className="ctx-tokens">
          <span data-testid="context-used" className="tok" title={plan === undefined ? undefined : t(approx ? 'r2_figureEstimated' : 'r2_figureExact', { n: new Intl.NumberFormat(i18n.language).format(plan.estimatedInputTokens) })}>
            {plan === undefined ? NA : formatTokens(plan.estimatedInputTokens, i18n.language)}
          </span>{' '}
          <span className="ctx-sep" aria-hidden="true">/</span>{' '}
          <span data-testid="context-window">
            {window === null ? NA : formatTokens(window, i18n.language)}
          </span>
        </div>
      </div>
      <div className="ctxbar" aria-hidden="true">
        {window !== null &&
          rows.map((row) => (
            <span key={row.id} className={`budget-seg budget-key ${row.key}`} style={{ width: `${(row.tokens / window) * 100}%` }} />
          ))}
        {plan?.compactionThresholdPercent != null && (
          <span className="ctx-threshold" style={{ left: `${plan.compactionThresholdPercent}%` }} />
        )}
      </div>
      {afterBar}
      {rows.length > 0 && (
        <table className="ctx-rows" data-testid="context-rows">
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-row={row.id}>
                <th scope="row">
                  <i className={`budget-key ${row.key}`} />
                  {t(row.label)}
                </th>
                <td>
                  <Tokens value={row.tokens} estimated={row.estimated} />
                </td>
                <td>{window === null ? NA : share(row.tokens / window)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {/* UX-03: the threshold in force is said by its own selector below; only
          the last compaction is repeated here, simply. */}
      {showTimes && plan !== undefined && (
        <p className="ctx-meta" data-testid="context-times">
          {plan.lastCompactionAt === null
            ? t('r2_noCompactionYet')
            : t('r2_compactedAgo', { when: relativeTime(plan.lastCompactionAt, i18n.language) })}
        </p>
      )}
      {/* The estimate is explained on demand, not as a standing legend. */}
      {approx && (
        <details className="ctx-estimate" data-testid="context-estimate-note">
          <summary>{t('r2_estimatedShort')}</summary>
          <p className="ctx-meta">{t('r2_estimated')}</p>
        </details>
      )}
    </div>
  );
}
