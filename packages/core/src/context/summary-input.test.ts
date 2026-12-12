import { describe, expect, it } from 'vitest';
import type { ModelMessage } from '@cas/protocol';
import { filesTouched, summaryChunks } from './summary-input';

const call = (name: string, args: unknown, result: string, isError = false): ModelMessage[] => [
  { role: 'assistant', parts: [{ type: 'tool_call', id: 'c', name, arguments: JSON.stringify(args) }] },
  { role: 'tool', parts: [{ type: 'tool_result', callId: 'c', name, text: result, isError }] },
];

const filler = (chars: number): string => 'line of code\n'.repeat(Math.ceil(chars / 13)).slice(0, chars);

describe('what the summarizer reads (A-03)', () => {
  it('sends what sits past 4 000 characters when there is room for it', () => {
    const result = `${filler(9_000)}DECISIVE: the port is 4711\n${filler(9_000)}`;
    const chunks = summaryChunks(call('fs__read_file', { path: 'a.ts' }, result), { chunkChars: 100_000, maxChunks: 4 });
    expect(chunks.join('')).toContain('DECISIVE: the port is 4711');
    expect(chunks.join('')).not.toContain('not shown');
  });

  it('keeps the start and the end of what does not fit, and says how much is missing', () => {
    const result = `HEAD-MARK\n${filler(80_000)}\nTAIL-MARK`;
    const text = summaryChunks(call('terminal__run', { command: 'x' }, result), { chunkChars: 5_000, maxChunks: 2 }).join('');
    expect(text).toContain('HEAD-MARK');
    expect(text).toContain('TAIL-MARK');
    expect(text).toMatch(/\[… \d+ characters of this result are not shown to you …\]/);
    expect(text.length).toBeLessThan(11_000);
  });

  it('shares the room: short parts go whole and only the long ones give way', () => {
    const messages = [
      ...call('fs__read_file', { path: 'small.ts' }, `${filler(6_000)}SMALL-END`),
      ...call('fs__read_file', { path: 'big.ts' }, filler(200_000)),
    ];
    const text = summaryChunks(messages, { chunkChars: 10_000, maxChunks: 3 }).join('');
    expect(text).toContain('SMALL-END');
    expect(text.match(/are not shown to you/g)).toHaveLength(1);
  });

  it('never makes a request larger than a chunk', () => {
    const chunks = summaryChunks(call('fs__read_file', { path: 'a' }, filler(50_000)), { chunkChars: 4_000, maxChunks: 20 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 4_000)).toBe(true);
  });

  it('lists the files the calls touched, marking those that were changed', () => {
    const messages = [
      ...call('fs__read_file', { path: 'a.ts' }, 'x'),
      ...call('fs__edit', { path: 'b.ts' }, 'ok'),
      ...call('fs__write_file', { path: 'c.ts' }, 'denied', true),
      ...call('fs__read_file', { path: 'b.ts' }, 'x'),
    ];
    expect(filesTouched(messages)).toEqual(['a.ts', 'b.ts (modified)', 'c.ts']);
  });
});
