import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** After the audit corrections: each mode asks for exactly what it asked before, sensitive commands apart. */
afterEach(runCleanups);

const OPERATIONS: Record<string, [string, unknown]> = {
  'plan.create': ['plan__create', { replaces: 0, title: 'P', tasks: [{ title: 'uno' }] }],
  'artifact.save': ['artifact__save', { title: 't', kind: 'document', content: 'c' }],
  'fs.read': ['fs__read_file', { path: 'a.txt' }],
  'fs.write': ['fs__write_file', { path: 'nuevo.txt', content: 'x' }],
  'confined command': ['terminal__run', { command: 'type a.txt' }],
  'writing command': ['terminal__run', { command: 'echo hola' + ' > salida.txt' }],
  'sensitive read': ['fs__read_file', { path: '.env' }],
  'sensitive command': ['terminal__run', { command: 'type .env' }],
};

const ASKS: Record<string, string[]> = {
  ask: ['fs.read', 'fs.write', 'confined command', 'writing command', 'sensitive read', 'sensitive command'],
  develop: ['writing command', 'sensitive read', 'sensitive command'],
  full: ['sensitive read', 'sensitive command'],
};

describe('permission matrix through the whole app', () => {
  for (const [mode, expected] of Object.entries(ASKS)) {
    it(`${mode}: asks only for what that mode asks`, async () => {
      const script: Step[] = [];
      for (const [index, [name, args]] of Object.values(OPERATIONS).entries()) script.push(() => useTool(`t${String(index)}`, name, args));
      script.push(() => say('ok'));
      const ctx = await setup({ script, confirmPermissions: true });
      const folder = tempDir();
      writeFileSync(join(folder, 'a.txt'), 'x');
      writeFileSync(join(folder, '.env'), 'SYNTHETIC=1');
      const made = await ctx.project(folder, 'write');
      await ctx.call('permissions.setSettings', { scope: 'project', targetId: made.project.id, layer: { mode } });
      const asked = ctx.answerApprovals('deny');
      await ctx.runUntilSettled(made.thread.id, 'haz todo');
      const calls = await ctx.toolCalls(made.thread.id);
      const askedFor = new Set(asked.map((approval) => approval.toolCallId));
      const names = Object.keys(OPERATIONS);
      expect(calls.flatMap((call, index) => (askedFor.has(call.id) ? [names[index]] : []))).toEqual(expected);
      // What was not asked about ran.
      expect(calls.flatMap((call, index) => (!askedFor.has(call.id) && call.status !== 'succeeded' ? [names[index]] : []))).toEqual([]);
    }, 30_000);
  }
});
