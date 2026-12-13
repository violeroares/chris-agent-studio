import type { ToolCallDTO } from '@cas/protocol';

export type Segment =
  | { readonly kind: 'text'; readonly from: number; readonly text: string }
  | { readonly kind: 'calls'; readonly calls: readonly ToolCallDTO[] }
  | { readonly kind: 'mark'; readonly id: string };

/** Something else that happened at a point of the answer, such as a plan being created there. */
export interface Mark {
  readonly id: string;
  readonly offset: number | null;
}

/**
 * Splits an answer at the points where its calls happened. Calls with no text between them make one
 * group. Calls of older conversations carry no position and go first, as they did before.
 */
export function timeline(text: string, calls: readonly ToolCallDTO[], marks: readonly Mark[] = []): Segment[] {
  const points = [
    ...marks.map((mark) => ({ offset: mark.offset ?? 0, seq: -1, mark, call: null })),
    ...calls.map((call) => ({ offset: call.textOffset ?? 0, seq: call.seq, mark: null, call })),
  ].sort((a, b) => a.offset - b.offset || a.seq - b.seq);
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
