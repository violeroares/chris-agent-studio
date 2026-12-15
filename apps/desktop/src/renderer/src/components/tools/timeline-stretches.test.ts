import { describe, expect, it } from 'vitest';
import { splitStretches, timeline } from './timeline';

it('places a delegation at its recorded offset before the resulting answer', () => {
  expect(timeline('Inicio. Respuesta final.', [], [{ id: 'child', offset: 7 }])).toEqual([
    { kind: 'text', from: 0, text: 'Inicio.' },
    { kind: 'mark', id: 'child' },
    { kind: 'text', from: 7, text: ' Respuesta final.' },
  ]);
});

/** E2: after resuming, operations made before the pause were drawn inside the new answer, cutting words. */
describe('splitStretches', () => {
  const at = (value: string) => value;
  const stretches = [{ until: '2026-01-01T10:00:00.000Z' }, { until: '2026-01-01T11:00:00.000Z' }];
  const items = ['2026-01-01T09:59:00.000Z', '2026-01-01T10:30:00.000Z', '2026-01-01T11:00:01.000Z'];

  it('keeps each item with the answer of its stretch', () => {
    expect(splitStretches(items, at, stretches, false)).toEqual({ saved: [[items[0]], [items[1], items[2]]], rest: [] });
  });

  it('leaves what happened since the last saved answer for the one being written', () => {
    expect(splitStretches(items, at, stretches.slice(0, 1), true)).toEqual({ saved: [[items[0]]], rest: [items[1], items[2]] });
  });

  it('draws nothing on saved answers when there are none', () => {
    expect(splitStretches(items, at, [], true).rest).toEqual(items);
  });
});
