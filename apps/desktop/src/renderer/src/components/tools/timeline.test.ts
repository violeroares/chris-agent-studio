import { describe, expect, it } from 'vitest';
import type { ToolCallDTO } from '@cas/protocol';
import { timeline } from './timeline';

const call = (seq: number, textOffset: number | null) => ({ id: `c${seq}`, seq, textOffset }) as ToolCallDTO;
const shape = (text: string, calls: ToolCallDTO[]) =>
  timeline(text, calls).map((segment) => (segment.kind === 'text' ? segment.text : segment.kind === 'calls' ? segment.calls.map((c) => c.seq) : segment.id));

describe('tool activity in the order it happened', () => {
  it('puts each group between the text around it', () => {
    expect(shape('Miro.\nAhora edito.\nListo.', [call(0, 6), call(1, 6), call(2, 19)])).toEqual([
      'Miro.\n', [0, 1], 'Ahora edito.\n', [2], 'Listo.',
    ]);
  });

  it('groups consecutive calls with no text between them', () => {
    expect(shape('Hecho.', [call(0, 0), call(1, 0)])).toEqual([[0, 1], 'Hecho.']);
  });

  it('keeps calls without a position first, as before', () => {
    expect(shape('Hecho.', [call(1, null), call(0, null)])).toEqual([[0, 1], 'Hecho.']);
  });

  it('never loses text or calls when a position is past the end', () => {
    expect(shape('abc', [call(0, 99)])).toEqual(['abc', [0]]);
  });
});

describe('where a plan was created', () => {
  it('sits between the text around it, before the operations made from that point', () => {
    const segments = timeline('Planifico.\nListo.', [call(3, 11)], [{ id: 'pln', offset: 11 }]);
    expect(segments.map((segment) => segment.kind)).toEqual(['text', 'mark', 'calls', 'text']);
  });
});

it('orders blocks around operations at the same text offset by Pi call identity', () => {
  const read = { ...call(1, 0), providerCallId: 'read' };
  const write = { ...call(2, 0), providerCallId: 'write' };
  const items = timeline('Done', [read, write], [
    { id: 'before', offset: 0 },
    { id: 'between', offset: 0, afterCallId: 'read' },
    { id: 'after', offset: 0, afterCallId: 'write' },
  ]);
  expect(items.map((item) => item.kind === 'mark' ? item.id : item.kind)).toEqual(['before', 'calls', 'between', 'calls', 'after','text']);
});
