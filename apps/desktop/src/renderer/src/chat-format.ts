/**
 * Display formatting helpers for the V2.4 conversation surface (R1-UX1-B.3).
 *
 * Pure functions over contract values; the localized texts stay in the
 * caller (i18n keys `contextMetric`/`contextUnknown`/`metricTokens*`).
 * Number formatting follows the prototype rules (`nf` claude-v2.4.html:3901,
 * `fmtCtx` claude-v2.4.html:3944).
 */

/** Locale rule of the prototype `nf`: English vs Spanish separators. */
function localeFor(language: string): string {
  return language.startsWith('en') ? 'en-US' : 'es-AR';
}

/** Locale-aware integer formatting used by metrics and context labels. */
export function formatCount(value: number, language: string): string {
  return new Intl.NumberFormat(localeFor(language), { maximumFractionDigits: 0 }).format(value);
}

/**
 * Compact context-window label: `192K` below one million tokens, `1.5M` /
 * `2M` above (one decimal when the million fraction is not exact). Returns
 * `null` when the contract carries no value; the caller renders the
 * localized "unknown" text in that case.
 */
export function formatContextWindow(tokens: number | null, language: string): string | null {
  if (tokens === null) {
    return null;
  }
  if (tokens >= 1_000_000) {
    const fractionDigits = tokens % 1_000_000 === 0 ? 0 : 1;
    const value = new Intl.NumberFormat(localeFor(language), {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(tokens / 1_000_000);
    return `${value}M`;
  }
  return `${formatCount(Math.round(tokens / 1024), language)}K`;
}