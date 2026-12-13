import type { JsonValue } from '@cas/protocol';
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
  readonly callError?: string | null;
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

/** What the current operation is, as far as repeating it matters. */
export interface RepeatTraits {
  /** A verification, or anything else whose second run duplicates nothing. */
  readonly repeatable?: boolean;
  /** Destructive, published outside this machine or about secrets: it asks on its own too. */
  readonly guarded?: boolean;
}

function judge(prior: PriorOperation, traits: RepeatTraits): RepeatVerdict {
  if (traits.repeatable === true) return 'none';
  const userSaysDone = prior.resolution === 'marked_done';
  // A command that ran to its end and failed is a known result. Uncertain is what was cut short.
  const uncertain =
    prior.outcome === null ||
    prior.outcome === 'unknown' ||
    prior.callStatus === 'cancelled' ||
    prior.callError === 'TIMEOUT' ||
    (prior.outcome === 'failed' && prior.trustLevel === 'N2' && traits.guarded === true);
  if (uncertain && !userSaysDone) return 'uncertain';
  if (!userSaysDone && prior.outcome !== 'succeeded') return 'none';
  // It is not known that a second run duplicates nothing, so even within the same run it is asked.
  if (prior.sameRun) return 'done';
  return prior.sameRequest || prior.runStatus !== 'completed' ? 'done' : 'none';
}

/** The key of a stored operation; null for one that cannot be read, which matches nothing. */
function keyOf(stored: string | null): string | null {
  if (stored === null) return null;
  try {
    return repeatKey(JSON.parse(stored) as { [name: string]: JsonValue });
  } catch {
    return null;
  }
}

/**
 * `priors` in the order they ran. Only the last run of this same operation says anything: once it
 * ran again and ended well, what happened before is settled.
 */
export function classifyRepeat(priors: readonly PriorOperation[], key: string, traits: RepeatTraits = {}): RepeatVerdict {
  const last = priors.filter((prior) => keyOf(prior.canonicalJson) === key).at(-1);
  return last === undefined ? 'none' : judge(last, traits);
}
