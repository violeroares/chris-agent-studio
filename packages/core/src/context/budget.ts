/**
 * Token budget (CONTEXTO-Y-MEMORIA §2–§4), adapted from E5 `budget.ts` with
 * the adaptive output reservation it lacked (audit A-03).
 */
export const MIN_USEFUL_OUTPUT_RESERVATION = 1024;
/** Reservation requested when neither the user nor the model sets one. */
export const DEFAULT_OUTPUT_RESERVATION = 8192;
/** Preventive compaction threshold over the whole window (R2-D1). */
export const COMPACTION_THRESHOLD_RATIO = 0.8;
/** Extra applied to heuristic input estimates (R2-D2). */
export const HEURISTIC_INFLATION = 1.1;
/** Share of the window an output reservation may claim by default. */
const MAX_DEFAULT_RESERVATION_RATIO = 0.25;

export function safetyMargin(contextWindow: number): number {
  return Math.max(256, Math.ceil(contextWindow * 0.03));
}

export interface ReservationInput {
  readonly inputTokens: number;
  /** null = unknown window → no local check (R2-D4). */
  readonly contextWindow: number | null;
  /** Output limit configured by the user for the provider. */
  readonly userLimit?: number | undefined;
  /** Output limit declared by the model. */
  readonly modelMaxOutput?: number | null | undefined;
}

export interface Reservation {
  /** `max_tokens` to send; undefined lets the provider decide. */
  readonly reservation: number | undefined;
  readonly reduced: boolean;
  readonly fits: boolean;
}

function positive(value: number | null | undefined): number | undefined {
  return value !== null && value !== undefined && Number.isInteger(value) && value > 0 ? value : undefined;
}

export function planReservation(input: ReservationInput): Reservation {
  const userLimit = positive(input.userLimit);
  const modelMax = positive(input.modelMaxOutput);
  const window = input.contextWindow;
  if (window === null) {
    const limits = [userLimit, modelMax].filter((value) => value !== undefined);
    return { reservation: limits.length === 0 ? undefined : Math.min(...limits), reduced: false, fits: true };
  }
  // R2-D3: an explicit user limit is honoured; the default is bounded so a
  // model that declares its whole window as output cannot starve the input.
  const ceiling =
    userLimit !== undefined
      ? Math.min(userLimit, modelMax ?? userLimit)
      : Math.min(modelMax ?? DEFAULT_OUTPUT_RESERVATION, Math.floor(window * MAX_DEFAULT_RESERVATION_RATIO));
  const margin = safetyMargin(window);
  if (input.inputTokens + ceiling + margin <= window) {
    return { reservation: ceiling, reduced: false, fits: true };
  }
  const remaining = window - input.inputTokens - margin;
  if (remaining >= Math.min(MIN_USEFUL_OUTPUT_RESERVATION, ceiling) && remaining > 0) {
    return { reservation: Math.min(ceiling, remaining), reduced: true, fits: true };
  }
  return { reservation: undefined, reduced: false, fits: false };
}

/**
 * The input, in tokens, above which the next request calls for a compaction: the preventive share
 * of the window less the output reservation, which counts for a quarter of the window at most.
 * The one source for the engine and for what the panel shows (B-07).
 */
export function compactionInputThreshold(contextWindow: number, reservation: number, percent?: number): number {
  const reserved = Math.min(reservation, contextWindow * MAX_DEFAULT_RESERVATION_RATIO);
  return (contextWindow * clampThresholdPercent(percent)) / 100 - reserved;
}

/** The lowest share a person can choose; below it every request would be compacting. */
export const MIN_THRESHOLD_PERCENT = 50;

/** A chosen threshold only brings compaction forward: above the policy value it would risk requests. */
export function clampThresholdPercent(percent: number | undefined): number {
  const policy = Math.round(COMPACTION_THRESHOLD_RATIO * 100);
  if (percent === undefined || !Number.isFinite(percent)) return policy;
  return Math.min(policy, Math.max(MIN_THRESHOLD_PERCENT, Math.round(percent)));
}

export function exceedsCompactionThreshold(input: {
  readonly inputTokens: number;
  readonly reservation: number;
  readonly contextWindow: number | null;
  readonly percent?: number | undefined;
}): boolean {
  const window = input.contextWindow;
  if (window === null) {
    return false;
  }
  return input.inputTokens > compactionInputThreshold(window, input.reservation, input.percent);
}
