import { canonicalJson } from './canonical';

/**
 * Whether an operation with effects may already have happened (R3.1-DISENO §5). It reads only what
 * was persisted, never the conversation or a summary, and it can only make an operation ask: it
 * turns no refusal into anything else. It promises nothing about exactly-once execution.
 */

/** Parts of a canonical operation that differ between two attempts at the same thing. */
const VOLATILE_KEYS = new Set(['existingSha256', 'bytes', 'replacements', 'createsDirectories', 'timeoutSeconds', 'envAdded']);

export type RepeatVerdict = 'none' | 'done' | 'uncertain';

export interface PriorOperation {
  readonly canonicalJson: string | null;
  readonly outcome: 'succeeded' | 'failed' | 'unknown' | null;
  readonly resolution: string | null;
  readonly callStatus: string | null;
  readonly trustLevel: string;
  readonly sameRun: boolean;
  readonly runStatus: string;
  /** Its run answered a request with the same text as the current one (resent or regenerated). */
  readonly sameRequest: boolean;
}

type Json = Parameters<typeof canonicalJson>[0];

export function repeatKey(canonical: Json): string {
  if (canonical === null || typeof canonical !== 'object' || Array.isArray(canonical)) return canonicalJson(canonical);
  return canonicalJson(Object.fromEntries(Object.entries(canonical).filter(([key]) => !VOLATILE_KEYS.has(key))) as Json);
}

function keyOf(stored: string | null): string | null {
  if (stored === null) return null;
  try {
    return repeatKey(JSON.parse(stored) as Json);
  } catch {
    return null;
  }
}

function judge(prior: PriorOperation, repeatable: boolean): RepeatVerdict {
  const userSaysDone = prior.resolution === 'marked_done';
  const uncertain =
    prior.outcome === null ||
    prior.outcome === 'unknown' ||
    prior.callStatus === 'cancelled' ||
    // A command that failed, timed out or was stopped may have done part of its work.
    (prior.outcome === 'failed' && prior.trustLevel === 'N2' && !repeatable);
  if (uncertain && !userSaysDone) return 'uncertain';
  // A test run or a write that changes nothing has nothing to duplicate once its outcome is known.
  if (repeatable) return 'none';
  if (!userSaysDone && prior.outcome !== 'succeeded') return 'none';
  return prior.sameRun || prior.sameRequest || prior.runStatus !== 'completed' ? 'done' : 'none';
}

export function classifyRepeat(priors: readonly PriorOperation[], key: string, repeatable = false): RepeatVerdict {
  let verdict: RepeatVerdict = 'none';
  for (const prior of priors) {
    if (keyOf(prior.canonicalJson) !== key) continue;
    const judged = judge(prior, repeatable);
    if (judged === 'uncertain') return judged;
    if (judged === 'done') verdict = judged;
  }
  return verdict;
}
