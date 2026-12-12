/**
 * Which old results give way to a notice when a request passes its budget (R3.1-DISENO §6). Pure.
 *
 * Nothing is left out while the request, as it would be sent, stays within the preventive
 * threshold. Past it, only what is needed to get down to a target goes, oldest first: results that
 * appear again later word for word, then reads of requests older than the previous one. The current and the previous
 * request stay whole, and a summary is what makes room for them; their oldest reads go only where no
 * summary can be made. What was left out stays out, so the start of the history does not change
 * from one inference to the next.
 */
import { COMPACTION_THRESHOLD_RATIO } from './budget';
import type { HistoryBlock, ReducibleResult } from './history';
import { estimateTokens } from './tokens';

/** Room freed below the threshold by one round of omissions, so the next one is not right after. */
const BATCH_MIN_TOKENS = 20_000;
const BATCH_RATIO = 0.15;
const BATCH_MAX_SHARE = 0.25;
/** Newest results of the current work that stay even where nothing can be summarized. */
const PROTECTED_RECENT_TOKENS = 40_000;
const PROTECTED_RECENT_SHARE = 0.25;
/** Share of the window an output reservation counts for, as in the compaction threshold. */
const MAX_RESERVED_SHARE = 0.25;

export interface RetentionBudget {
  /** Input tokens above which something has to give way. */
  readonly threshold: number;
  /** Where a round of omissions stops. */
  readonly target: number;
  readonly protectedRecent: number;
}

export function retentionBudget(contextWindow: number, reservation: number): RetentionBudget {
  const reserved = Math.min(reservation, contextWindow * MAX_RESERVED_SHARE);
  const threshold = Math.max(0, Math.floor(contextWindow * COMPACTION_THRESHOLD_RATIO - reserved));
  const batch = Math.min(
    Math.floor(threshold * BATCH_MAX_SHARE),
    Math.max(BATCH_MIN_TOKENS, Math.floor(threshold * BATCH_RATIO)),
  );
  return {
    threshold,
    target: threshold - batch,
    protectedRecent: Math.min(PROTECTED_RECENT_TOKENS, Math.floor(threshold * PROTECTED_RECENT_SHARE)),
  };
}

export interface Omission {
  /** The persisted result: its run and reference. */
  readonly key: string;
  readonly name: string;
  readonly arguments: string;
  /** The same call returned the same content later: nothing is lost by leaving this copy out. */
  readonly superseded: boolean;
}

const MAX_TARGET_CHARS = 300;

/** What the call was about, from its own arguments, which travel with the request anyway. */
function describeCall(raw: string): string {
  let args: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return '';
    args = parsed as Record<string, unknown>;
  } catch {
    return '';
  }
  const found: string[] = [];
  for (const key of ['path', 'query', 'pattern']) {
    const value = args[key];
    if (typeof value === 'string') found.push(`${key} ${JSON.stringify(value.slice(0, MAX_TARGET_CHARS))}`);
  }
  const start = typeof args['startLine'] === 'number' ? args['startLine'] : undefined;
  const max = typeof args['maxLines'] === 'number' ? args['maxLines'] : undefined;
  if (max !== undefined) found.push(`lines ${String(start ?? 1)}-${String((start ?? 1) + max - 1)}`);
  else if (start !== undefined) found.push(`from line ${String(start)}`);
  return found.join(', ');
}

export function omissionNotice(omission: Omission, chars: number): string {
  const what = [omission.name, describeCall(omission.arguments)].filter((part) => part !== '').join(' ');
  return omission.superseded
    ? `[Older result omitted by the application to save context: ${what}. The same result appears again later in this conversation.]`
    : `[Older result omitted by the application to save context: ${what} (${String(chars)} characters). The call succeeded; this result is left out. Run it again only if your next step needs that content.]`;
}

function withOmissions(block: HistoryBlock, chosen: ReadonlyMap<string, Omission>): HistoryBlock {
  const hits = (block.reducible ?? []).filter((result) => chosen.has(result.key));
  if (hits.length === 0) return block;
  const byIndex = new Map(hits.map((result) => [result.index, result]));
  return {
    ...block,
    messages: block.messages.map((message) =>
      message.role !== 'tool'
        ? message
        : {
            ...message,
            parts: message.parts.map((part, index) => {
              const result = byIndex.get(index);
              return result === undefined || part.type !== 'tool_result'
                ? part
                : { ...part, text: omissionNotice(chosen.get(result.key)!, result.chars) };
            }),
          },
    ),
  };
}

export interface RetentionInput {
  readonly blocks: readonly HistoryBlock[];
  /** Index of the block where the previous request starts: from there on reads are protected. */
  readonly protectedFrom: number;
  /** What earlier inferences left out, and whether each notice said a later copy stands for it. */
  readonly committed: ReadonlyMap<string, boolean>;
  readonly budget: RetentionBudget | null;
  /** The size of the whole request with these blocks, as the provider is expected to count it. */
  readonly measure: (blocks: readonly HistoryBlock[]) => number;
  /** Factor that turns estimated tokens of a result into the provider's. */
  readonly factor: number;
  /** No summary can make room: recent work may give way too. */
  readonly lastResort: boolean;
}

export interface RetentionResult {
  readonly blocks: readonly HistoryBlock[];
  readonly omissions: readonly Omission[];
}

interface Candidate {
  readonly result: ReducibleResult;
  readonly block: number;
  readonly superseded: boolean;
}

export function applyRetention(input: RetentionInput): RetentionResult {
  const { blocks, budget } = input;
  // A window that is not known sets no budget; and what fits whole is sent whole. Once something was
  // left out it comes back only when everything fits with room to spare, or a small change in the
  // estimate would rewrite the history back and forth.
  if (budget === null) return { blocks, omissions: [] };
  const whole = input.measure(blocks);
  if (whole <= budget.target || (input.committed.size === 0 && whole <= budget.threshold)) {
    return { blocks, omissions: [] };
  }

  const all = blocks.flatMap((block, index) => (block.reducible ?? []).map((result) => ({ result, block: index })));
  // A copy is the same call, from the same place, that returned the same content: a read after a
  // change to the file is other information, however alike the two calls look.
  const identity = ({ name, arguments: args, source, text }: ReducibleResult): string =>
    JSON.stringify([name, args, source, text]);
  const last = new Map<string, string>();
  for (const { result } of all) last.set(identity(result), result.key);
  const candidates: Candidate[] = all.map((entry) => ({
    ...entry,
    superseded: last.get(identity(entry.result)) !== entry.result.key,
  }));

  const chosen = new Map<string, Omission>();
  const choose = ({ result, superseded }: Candidate): void => {
    chosen.set(result.key, { key: result.key, name: result.name, arguments: result.arguments, superseded });
  };
  for (const candidate of candidates) {
    // The notice already sent stays, so the start of the history does not change; unless it points
    // at a later copy that is no longer here.
    const sent = input.committed.get(candidate.result.key);
    if (sent !== undefined) choose({ ...candidate, superseded: sent && candidate.superseded });
  }
  const apply = () => blocks.map((block) => withOmissions(block, chosen));
  let size = input.measure(apply());

  if (size > budget.threshold) {
    /** `size` is a running estimate since the last real measure. */
    let estimated = false;
    const reached = (): boolean => {
      if (size > budget.target) return false;
      if (estimated) {
        size = input.measure(apply());
        estimated = false;
      }
      return size <= budget.target;
    };
    const omit = (candidate: Candidate): void => {
      // What the model has just asked for is never taken from it: it would only ask again.
      if (candidate.block === candidates.at(-1)!.block) return;
      if (chosen.has(candidate.result.key) || reached()) return;
      choose(candidate);
      const omission = chosen.get(candidate.result.key)!;
      const saved = estimateTokens(candidate.result.text) - estimateTokens(omissionNotice(omission, candidate.result.chars));
      size -= Math.max(0, Math.floor(saved * input.factor));
      estimated = true;
    };
    for (const candidate of candidates) if (candidate.superseded) omit(candidate);
    // Leaving out repeated copies loses nothing: if that is enough, nothing else goes.
    if (input.measure(apply()) > budget.threshold) {
      for (const candidate of candidates) if (candidate.block < input.protectedFrom) omit(candidate);
    }
    size = input.measure(apply());
    estimated = false;
    if (input.lastResort && size > budget.threshold) {
      let recent = 0;
      let kept = candidates.length;
      for (let index = candidates.length - 1; index >= 0; index -= 1) {
        recent += estimateTokens(candidates[index]!.result.text) * input.factor;
        if (recent > budget.protectedRecent) break;
        kept = index;
      }
      for (const candidate of candidates.slice(0, kept)) omit(candidate);
    }
  }
  return { blocks: apply(), omissions: [...chosen.values()] };
}
