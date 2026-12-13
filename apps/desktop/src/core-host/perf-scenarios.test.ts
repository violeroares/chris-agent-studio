import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineMetrics } from '@cas/core';
import { summarizeCache } from './perf-harness';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

afterEach(runCleanups);

/** A file of distinct lines, about `chars` long. */
const big = (tag: string, chars: number): string =>
  Array.from({ length: Math.ceil(chars / 40) }, (_, i) => `${tag} row ${String(i).padStart(4, '0')} ${'x'.repeat(24)}`).join('\n');

const step = (id: string, name: string, args: unknown): Step => () => useTool(id, name, args);

/** Read a file, write another: what implementing a change looks like to the engine. */
function work(turn: number, pairs: number): Step[] {
  return Array.from({ length: pairs }, (_, i) => [
    step(`r${String(turn)}-${String(i)}`, 'fs__read_file', { path: `f${String(i)}.txt` }),
    step(`w${String(turn)}-${String(i)}`, 'fs__write_file', { path: `out-${String(turn)}-${String(i)}.txt`, content: 'done' }),
  ]).flat();
}

const plan: Step = step('p1', 'plan__create', {
  title: 'Implement',
  objective: 'Implement the change',
  tasks: [{ key: 'a', title: 'first' }, { key: 'b', title: 'second' }],
});

async function scenario(contextWindow: number, turns: readonly Step[][], files: number, chars: number) {
  const folder = tempDir();
  for (let i = 0; i < files; i += 1) writeFileSync(join(folder, `f${String(i)}.txt`), big(`FILE-${String(i)}`, chars));
  const ctx = await setup({ contextWindow, summary: '{"narrative":"summary of the earlier work"}', script: turns.flat() });
  const { thread } = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  for (const [index] of turns.entries()) {
    const run = await ctx.runUntilSettled(thread.id, `request number ${String(index)}`);
    expect(run.status).toBe('completed');
  }
  return summarizeCache(ctx.requests);
}

describe('engine measurements', () => {
  it('reports one record per request and per compaction, with numbers only', async () => {
    const records: EngineMetrics[] = [];
    const folder = tempDir();
    writeFileSync(join(folder, 'f0.txt'), 'SECRET-CONTENT');
    const ctx = await setup({ metrics: (entry) => records.push(entry), script: [...work(0, 1), () => say('done')] });
    const { thread } = await ctx.project(folder, 'write');
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'SECRET-REQUEST');
    const requests = records.filter((entry) => entry.kind === 'inference');
    expect(requests).toHaveLength(3);
    expect(requests[2]).toMatchObject({ completed: true, previousMessages: requests[1]!.messages, unchangedMessages: requests[1]!.messages, toolsUnchanged: true });
    expect(records.filter((entry) => entry.kind === 'tool').map((entry) => entry.kind === 'tool' && entry.tool)).toEqual(['fs.read_file', 'fs.write_file']);
    expect(records.at(-1)).toMatchObject({ kind: 'run', requests: 3, outcome: 'completed' });
    expect(JSON.stringify(records)).not.toContain('SECRET');
    expect(JSON.stringify(records)).not.toContain(folder.split(/[\\/]/).at(-1)!);
  });
});

describe('performance scenarios: prefix reuse of the requests the engine builds', () => {
  it('a long task that compacts and keeps writing', async () => {
    const result = await scenario(32_000, [[...work(0, 24), () => say('done')]], 24, 4_000);
    console.log('SCENARIO long-task', JSON.stringify(result));
  }, 120_000);

  it('several requests over one plan, without compaction', async () => {
    const turns = [
      [plan, ...work(0, 4), () => say('one')],
      [...work(1, 4), () => say('two')],
      [...work(2, 4), () => say('three')],
      [...work(3, 4), () => say('four')],
    ];
    const result = await scenario(200_000, turns, 4, 6_000);
    console.log('SCENARIO multi-request', JSON.stringify(result));
  }, 120_000);
});
