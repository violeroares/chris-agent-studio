/**
 * Heuristic token estimation for the context panel (CONTEXTO-Y-MEMORIA §5).
 *
 * The figures here are always estimates, never provider counts: the context
 * card draws a breakdown of what a request holds so the user can see where the
 * window goes. Ported from the 0.0.9 estimator with the same content-aware
 * ratio (~3 characters per token for prose, ~2.5 inside fenced code, one token
 * per CJK character) so the numbers stay comparable.
 */

/** Prose ratio: characters per estimated token. */
const CHARS_PER_ESTIMATED_TOKEN = 3;
/** Fenced-code ratio: denser, so fewer characters per token. */
const CHARS_PER_ESTIMATED_CODE_TOKEN = 2.5;
/** Role and formatting overhead of every chat message. */
export const MESSAGE_OVERHEAD_TOKENS = 4;
/**
 * The estimate is a floor: the real request adds framing Pi/ the provider put
 * around the content, so the calibrated total inflates the raw figure by this
 * factor. `0 ≤ S ≤ C ≤ T` holds by construction (see the context plan).
 */
export const HEURISTIC_INFLATION = 1.1;

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g;
const CODE_FENCE = /```[\s\S]*?(?:```|$)/g;

/** Estimate the tokens of one block of text (prose, code and CJK aware). */
export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  const cjk = text.match(CJK)?.length ?? 0;
  let code = 0;
  for (const block of text.match(CODE_FENCE) ?? []) {
    code += block.length;
  }
  const prose = Math.max(0, text.length - code - cjk);
  return Math.ceil(prose / CHARS_PER_ESTIMATED_TOKEN + code / CHARS_PER_ESTIMATED_CODE_TOKEN + cjk);
}

/** The estimate of a whole chat message: its text plus the per-message framing. */
export function estimateMessageTokens(text: string): number {
  return estimateTokens(text) + MESSAGE_OVERHEAD_TOKENS;
}

/** Scale an estimate to the calibrated figure the total carries. */
export function inflate(tokens: number): number {
  return Math.ceil(tokens * HEURISTIC_INFLATION);
}

/**
 * Give the excess of a section breakdown back to the calibrated total so the
 * invariant `sum(sections) ≤ limit` holds. Trims the largest rows first, never
 * below zero; mutates and returns the given rows.
 */
export function fitSections<T extends { tokens: number }>(sections: T[], limit: number): T[] {
  let excess = sections.reduce((total, section) => total + section.tokens, 0) - limit;
  for (const section of [...sections].sort((a, b) => b.tokens - a.tokens)) {
    if (excess <= 0) break;
    const given = Math.min(section.tokens, excess);
    section.tokens -= given;
    excess -= given;
  }
  return sections;
}
