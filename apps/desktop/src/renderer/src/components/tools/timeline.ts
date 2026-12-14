import type { ToolCallDTO } from '@cas/protocol';

export type Segment =
  | { readonly kind: 'text'; readonly from: number; readonly text: string }
  | { readonly kind: 'calls'; readonly calls: readonly ToolCallDTO[] }
  | { readonly kind: 'mark'; readonly id: string };

/** Something else that happened at a point of the answer, such as a plan being created there. */
export interface Mark {
  readonly id: string;
  readonly offset: number | null;
  readonly at?: string;
  readonly afterCallId?: string | undefined;
}

/**
 * Splits an answer at the points where its calls happened. Calls with no text between them make one
 * group. Calls of older conversations carry no position and go first, as they did before.
 */
export function timeline(text: string, calls: readonly ToolCallDTO[], marks: readonly Mark[] = []): Segment[] {
  const callsByProviderId = new Map(calls.flatMap((call) => call.providerCallId ? [[call.providerCallId, call] as const] : []));
  const points = [
    ...marks.map((mark) => {
      const prior = mark.afterCallId === undefined ? undefined : callsByProviderId.get(mark.afterCallId);
      const seq = prior && prior.textOffset === mark.offset ? prior.seq + 0.5 : -1;
      return { offset: mark.offset ?? 0, seq, at: mark.at ?? '', mark, call: null };
    }),
    ...calls.map((call) => ({ offset: call.textOffset ?? 0, seq: call.seq, at: call.startedAt ?? '', mark: null, call })),
  ].sort((a, b) => a.offset - b.offset || a.seq - b.seq || a.at.localeCompare(b.at));
  const segments: Segment[] = [];
  let shown = 0;
  let group: ToolCallDTO[] = [];
  const closeGroup = (): void => {
    if (group.length > 0) segments.push({ kind: 'calls', calls: group });
    group = [];
  };
  for (const point of points) {
    const offset = Math.min(point.offset, text.length);
    const between = text.slice(shown, offset);
    if (between.trim() !== '') {
      closeGroup();
      segments.push({ kind: 'text', from: shown, text: between });
    }
    shown = Math.max(shown, offset);
    if (point.call === null) {
      closeGroup();
      segments.push({ kind: 'mark', id: point.mark.id });
    } else {
      group.push(point.call);
    }
  }
  closeGroup();
  const rest = text.slice(shown);
  if (rest.trim() !== '') segments.push({ kind: 'text', from: shown, text: rest });
  return segments;
}

/** What of a run is drawn with each of its pieces of answer, and what is still to be drawn after them. */
export interface Stretch {
  /** ISO time the piece was saved; its items happened before it. */
  readonly until: string;
}

/**
 * A run that was paused and continued has several answers, and the positions of its calls and plans
 * are relative to the one being written when they happened. Drawing them all over one answer cuts its
 * words apart. Each item goes with the first answer saved after it began; `last` is the run being
 * written now (nothing left over goes to a saved answer) or finished (the last answer takes the rest).
 */
export function splitStretches<T>(
  items: readonly T[],
  at: (item: T) => string,
  stretches: readonly Stretch[],
  live: boolean,
): { readonly saved: readonly T[][]; readonly rest: readonly T[] } {
  const saved: T[][] = stretches.map(() => []);
  const rest: T[] = [];
  for (const item of items) {
    let index = stretches.findIndex((stretch) => Date.parse(at(item)) <= Date.parse(stretch.until));
    if (index < 0 && !live) index = stretches.length - 1;
    if (index < 0) rest.push(item);
    else saved[index]!.push(item);
  }
  return { saved, rest };
}
