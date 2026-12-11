import { useTranslation } from 'react-i18next';
import type { ContextPlanDTO, ContextSectionKind } from '@cas/protocol';
import { NA } from '../projected/ui';

/**
 * One category of the context. New sources (tools, MCP, skills, files…) join
 * by adding an entry here and a section kind in the protocol; nothing else in
 * the card depends on the list.
 */
const SECTIONS: Record<ContextSectionKind, { readonly label: string; readonly key: string }> = {
  instructions: { label: 'v24_partInstructions', key: 'k0' },
  memory: { label: 'memory', key: 'k1' },
  summary: { label: 'r2_partSummary', key: 'k2' },
  tools: { label: 'r3_partTools', key: 'k4' },
  history: { label: 'v24_partConversation', key: 'k3' },
};

interface Row {
  readonly id: string;
  readonly label: string;
  readonly key: string;
  readonly tokens: number;
  /** Heuristic figure (≈) as opposed to a configured or exact one. */
  readonly estimated: boolean;
}

/** Rows of the breakdown, in the order they are drawn in the bar. */
export function budgetRows(plan: ContextPlanDTO): Row[] {
  const estimated = plan.estimateKind === 'heuristic';
  const rows: Row[] = plan.sections.map((section) => ({
    id: section.kind,
    ...SECTIONS[section.kind],
    tokens: section.tokens,
    estimated,
  }));
  // The total also counts the message framing the provider adds around the text.
  const format = plan.estimatedInputTokens - rows.reduce((sum, row) => sum + row.tokens, 0);
  if (format > 0) {
    rows.push({ id: 'format', label: 'r2_partFormat', key: 'k6', tokens: format, estimated });
  }
  if (plan.reservedOutputTokens !== null) {
    rows.push({ id: 'reserve', label: 'v24_partResponse', key: 'k5', tokens: plan.reservedOutputTokens, estimated: false });
  }
  if (plan.contextWindow !== null) {
    const free = Math.max(0, plan.contextWindow - plan.estimatedInputTokens - (plan.reservedOutputTokens ?? 0));
    rows.push({ id: 'free', label: 'r2_partFree', key: 'free', tokens: free, estimated });
  }
  return rows;
}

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
  updatedAt,
  flat = false,
}: {
  plan?: ContextPlanDTO | undefined;
  /** When the figures were read, to show how fresh they are. */
  updatedAt?: number | undefined;
  /** Drawn straight on the panel, without its own card (side and expanded panel). */
  flat?: boolean | undefined;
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
      <div className="ctx-head">
        <div className="big">
          {window !== null && plan !== undefined ? (
            <span data-testid="context-percent">
              {approx ? '≈ ' : ''}
              {share(plan.estimatedInputTokens / window)}
            </span>
          ) : (
            <span data-testid="context-percent">{NA}</span>
          )}{' '}
          <small>{t('r2_ctxInUse')}</small>
        </div>
        <div className="ctx-tokens">
          {plan !== undefined && approx && <span>≈ </span>}
          <span data-testid="context-used" className="tok" title={plan === undefined ? undefined : t(approx ? 'r2_figureEstimated' : 'r2_figureExact', { n: new Intl.NumberFormat(i18n.language).format(plan.estimatedInputTokens) })}>
            {plan === undefined ? NA : formatTokens(plan.estimatedInputTokens, i18n.language)}
          </span>{' '}
          <small>
            {window === null
              ? t(plan === undefined ? 'v24_ofTokens' : 'r2_unknownWindow')
              : t('r2_ofWindow', { window: formatTokens(window, i18n.language) })}
          </small>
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
      {plan?.compactionThresholdPercent != null && (
        <p className="ctx-meta" data-testid="context-threshold">
          {t('r2_threshold', { n: plan.compactionThresholdPercent })}
        </p>
      )}
      {plan !== undefined && (
        <p className="ctx-meta" data-testid="context-times">
          {updatedAt !== undefined && <span>{t('r2_updated', { when: relativeTime(updatedAt, i18n.language) })}</span>}
          {updatedAt !== undefined && ' · '}
          <span>
            {plan.lastCompactionAt === null
              ? t('r2_noCompactionYet')
              : t('r2_lastCompaction', { when: relativeTime(plan.lastCompactionAt, i18n.language) })}
          </span>
        </p>
      )}
      {approx && <p className="ctx-meta">{t('r2_estimated')}</p>}
    </div>
  );
}
