/**
 * Detects a run going round in circles (R3.1-DISENO §8): the same call giving the same result while
 * nothing changed. Thresholds are heuristics. It lives for one stretch of a run: continuing starts
 * it again.
 */

export const LOOP_NOTICE_AT = 3;
export const LOOP_STOP_AT = 5;
/** Calls in a row that brought nothing new. */
export const LOOP_STALE_CALLS = 8;
/** Times one call is counted afresh because its result was left out of the request. */
export const LOOP_RELEASES_PER_CALL = 2;

export interface LoopObservation {
  /** Tool and normalized arguments. */
  readonly callKey: string;
  /** Hash of the outcome, without anything the host adds to it. */
  readonly fingerprint: string;
  /** The operation changed something. */
  readonly mutated: boolean;
}

export interface LoopVerdict {
  readonly count: number;
  readonly notice: boolean;
  readonly stop: boolean;
}

export class LoopGuard {
  /** Times each result is in front of the model: cleared when it is summarized away. */
  private readonly inContext = new Map<string, number>();
  /** Every result obtained since the last change, summarized or not. */
  private readonly known = new Set<string>();
  /** Results already read once more after a summary; doing it again is not new. */
  private readonly refreshed = new Set<string>();
  /** How often each call was released because its result was left out. */
  private readonly released = new Map<string, number>();
  private epoch = 0;
  private stale = 0;

  /**
   * Earlier results left the context (they were summarized): reading each once more is fair. It is
   * not progress, though, so a pattern that only goes round because of the summaries still ends.
   */
  forget(): void {
    this.inContext.clear();
  }

  /**
   * The result of this call was left out of the request: reading it once more is fair. Only so many
   * times, or a result that keeps being left out would be read for ever.
   */
  release(callKey: string): void {
    const times = this.released.get(callKey) ?? 0;
    if (times >= LOOP_RELEASES_PER_CALL) return;
    this.released.set(callKey, times + 1);
    for (const key of this.inContext.keys()) {
      if (key.startsWith(`${callKey}|`)) this.inContext.delete(key);
    }
  }

  observe(observation: LoopObservation): LoopVerdict {
    const key = `${observation.callKey}|${observation.fingerprint}|${String(this.epoch)}`;
    const count = (this.inContext.get(key) ?? 0) + 1;
    this.inContext.set(key, count);
    if (!this.known.has(key)) {
      this.known.add(key);
      this.stale = 0;
    } else if (count === 1 && !this.refreshed.has(key)) {
      this.refreshed.add(key);
    } else {
      this.stale += 1;
    }
    if (observation.mutated) {
      this.epoch += 1;
      this.released.clear();
    }
    return { count, notice: count >= LOOP_NOTICE_AT, stop: count >= LOOP_STOP_AT || this.stale >= LOOP_STALE_CALLS };
  }
}
