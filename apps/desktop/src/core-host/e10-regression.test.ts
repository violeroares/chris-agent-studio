import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest, RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/**
 * A synthetic replay of the E10 run: a model that has to read many files for one report, and asks
 * again for any whose content it can no longer see. With the earlier policy CAS omitted all but the
 * last two rounds once history grew, so the model read the same files until the run was stopped.
 */

afterEach(runCleanups);

const tag = (index: number): string => `FILE-${String(index)}-END`;
/** About 9 000 characters of distinct lines. */
const source = (index: number): string =>
  Array.from({ length: 225 }, (_, row) => `${tag(index)} row ${String(row).padStart(4, '0')} ${'x'.repeat(18)}`).join('\n');

const textOf = (request: ModelRequest): string =>
  request.messages
    .flatMap((message) => message.parts.map((part) => (part.type === 'text' || part.type === 'tool_result' ? part.text : part.type === 'tool_call' ? part.arguments : '')))
    .join('\n');

/** What the model knows: whole results, and what its own summary says it already read. */
const known = (text: string): Set<string> => {
  const whole = text.match(/FILE-\d+-END(?= row 0001 )/g) ?? [];
  const summarized = (text.match(/seen:[^"\n]*/g) ?? []).flatMap((line) => line.match(/FILE-\d+-END/g) ?? []);
  return new Set([...whole, ...summarized]);
};

async function investigate(files: number, contextWindow: number, options: { reportUsage?: boolean } = {}) {
  const folder = tempDir();
  for (let i = 0; i < files; i += 1) writeFileSync(join(folder, `f${String(i)}.txt`), source(i));
  let calls = 0;
  const reads: number[] = [];
  const agent: Step = (request) => {
    if (request.tools === undefined) {
      const seen = [...new Set(textOf(request).match(/FILE-\d+-END/g) ?? [])];
      return say(JSON.stringify({ narrative: `seen: ${seen.join(' ')}`, decisions: [], constraints: [] }));
    }
    // A provider that counts fewer tokens than the heuristic, as Basalt did in E10.
    const usage: ModelEvent[] = options.reportUsage
      ? [{ type: 'usage', inputTokens: Math.round(textOf(request).length / 3.6), outputTokens: 10, exact: true }]
      : [];
    const have = known(textOf(request));
    const next = Array.from({ length: files }, (_, i) => i).find((i) => !have.has(tag(i)));
    if (next === undefined) return [...usage, ...say('report')];
    calls += 1;
    reads.push(next);
    return [...usage, ...useTool(`r${String(calls)}`, 'fs__read_file', { path: `f${String(next)}.txt` })];
  };
  const ctx = await setup({ script: Array.from({ length: 400 }, () => agent), contextWindow, maxOutputTokens: 32_000 });
  const made = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  const run: RunDTO = await ctx.runUntilSettled(made.thread.id, 'write the report');
  const summaries = ctx.requests.filter((request) => request.tools === undefined).length;
  return { ctx, run, reads, summaries };
}

describe.each([
  { window: 262_144, files: 70 },
  { window: 131_072, files: 30 },
])('E10 replay with a window of $window', ({ window, files }) => {
  it('finishes the report reading each file once, even when the request has to be summarized', async () => {
    const { ctx, run, reads, summaries } = await investigate(files, window);
    expect(run.status).toBe('completed');
    expect(reads).toHaveLength(files);
    expect(summaries).toBeGreaterThan(0);
    expect(ctx.requests.every((request) => !textOf(request).includes('omitted by the application'))).toBe(true);
    // The history recorded is whole, whatever was sent.
    expect(ctx.driver.all("SELECT 1 AS n FROM run_entries WHERE kind = 'tool_result'")).toHaveLength(files);
  }, 120_000);
});

describe('E10 replay with a provider that reports its usage', () => {
  it('uses the counted tokens, and so does not summarize what fits', async () => {
    const { run, reads, summaries } = await investigate(52, 262_144, { reportUsage: true });
    expect(run.status).toBe('completed');
    expect(reads).toHaveLength(52);
    expect(summaries).toBe(0);

    const without = await investigate(52, 262_144);
    expect(without.run.status).toBe('completed');
    expect(without.summaries).toBeGreaterThan(0);
  }, 120_000);
});

describe('a run continued after the loop guard paused it', () => {
  it('sends the same history it had, with nothing more left out', async () => {
    const folder = tempDir();
    for (let i = 0; i < 12; i += 1) writeFileSync(join(folder, `f${String(i)}.txt`), source(i));
    const read = (index: number, id: string): Step => () => useTool(id, 'fs__read_file', { path: `f${String(index)}.txt` });
    const script: Step[] = [
      ...Array.from({ length: 12 }, (_, i) => read(i, `r${String(i)}`)),
      ...Array.from({ length: 5 }, (_, i) => read(11, `again${String(i)}`)),
      () => say('report'),
    ];
    const ctx = await setup({ script, contextWindow: 262_144, maxOutputTokens: 32_000 });
    const { thread } = await ctx.project(folder, 'write');
    ctx.answerApprovals('allow_once');
    const paused = await ctx.runUntilSettled(thread.id, 'go');
    expect(paused.status).toBe('interrupted');
    const before = ctx.requests.at(-1)!;

    await ctx.call('run.resume', { runId: paused.id });
    for (let i = 0; i < 500 && script.length > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    const after = ctx.requests.at(-1)!;
    expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages);
    for (let i = 0; i < 12; i += 1) expect(textOf(after)).toContain(`${tag(i)} row 0001`);
  }, 60_000);
});
