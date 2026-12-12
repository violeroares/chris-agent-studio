import type { ContextPlanDTO, ContextSectionKind } from '@cas/protocol';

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

/**
 * The gaps between the sections and the total, in the invariant
 * `0 ≤ S ≤ C ≤ T` (`S` the sum of the sections, `C` the calibrated global
 * estimate `plan.calibratedTokens`, `T` the total `plan.estimatedInputTokens`):
 * `C − S` is framing, rounding and the calibration of the estimate — the
 * estimate-correction row (the internal-format row when the plan predates the
 * calibrated field); `T − C` is what the provider counted beyond the estimate,
 * attributed to it. Both are always estimated figures, never measurements.
 */
function correctionRows(plan: ContextPlanDTO, sections: readonly Row[]): Row[] {
  const sum = sections.reduce((total, row) => total + row.tokens, 0);
  const calibrated = plan.calibratedTokens;
  const rows: Row[] = [];
  if (calibrated === undefined) {
    // A DTO from before the field: the whole gap is what it always was.
    const gap = plan.estimatedInputTokens - sum;
    if (gap > 0) rows.push({ id: 'format', label: 'r2_partFormat', key: 'k6', tokens: gap, estimated: true });
    return rows;
  }
  const estimateGap = calibrated - sum;
  if (estimateGap > 0) {
    rows.push({ id: 'correction', label: 'r2_partCorrection', key: 'k6', tokens: estimateGap, estimated: true });
  }
  const countedGap = plan.estimatedInputTokens - calibrated;
  if (countedGap > 0) {
    rows.push({ id: 'counted', label: 'r2_partCounted', key: 'k6', tokens: countedGap, estimated: true });
  }
  return rows;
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
  rows.push(...correctionRows(plan, rows));
  if (plan.reservedOutputTokens !== null) {
    rows.push({ id: 'reserve', label: 'v24_partResponse', key: 'k5', tokens: plan.reservedOutputTokens, estimated: false });
  }
  if (plan.contextWindow !== null) {
    const free = Math.max(0, plan.contextWindow - plan.estimatedInputTokens - (plan.reservedOutputTokens ?? 0));
    rows.push({ id: 'free', label: 'r2_partFree', key: 'free', tokens: free, estimated });
  }
  return rows;
}
