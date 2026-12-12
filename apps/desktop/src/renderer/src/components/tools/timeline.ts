import type { ToolCallDTO } from '@cas/protocol';

export type Segment =
  | { readonly kind: 'text'; readonly from: number; readonly text: string }
  | { readonly kind: 'calls'; readonly calls: readonly ToolCallDTO[] };

/**
 * Splits an answer at the points where its calls happened. Calls with no text between them make one
 * group. Calls of older conversations carry no position and go first, as they did before.
 */
export function timeline(text: string, calls: readonly ToolCallDTO[]): Segment[] {
  const ordered = [...calls].sort((a, b) => (a.textOffset ?? 0) - (b.textOffset ?? 0) || a.seq - b.seq);
  const segments: Segment[] = [];
  let shown = 0;
  let group: ToolCallDTO[] = [];
  const closeGroup = (): void => {
    if (group.length > 0) segments.push({ kind: 'calls', calls: group });
    group = [];
  };
  for (const call of ordered) {
    const offset = Math.min(call.textOffset ?? 0, text.length);
    const between = text.slice(shown, offset);
    if (between.trim() !== '') {
      closeGroup();
      segments.push({ kind: 'text', from: shown, text: between });
    }
    shown = Math.max(shown, offset);
    group.push(call);
  }
  closeGroup();
  const rest = text.slice(shown);
  if (rest.trim() !== '') segments.push({ kind: 'text', from: shown, text: rest });
  return segments;
}
