import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/** CAS-004-05: outside bypass, a recognised sensitive file name in a command is the user's call. */
afterEach(runCleanups);

async function run(mode: string, command: string, decision: 'deny' | 'allow_session', sends = 2) {
  const ctx = await setup({
    confirmPermissions: true,
    script: [
      () => useTool('t1', 'terminal__run', { command }),
      () => say('ok'),
      () => useTool('t2', 'terminal__run', { command }),
      () => say('ok'),
    ],
  });
  const folder = tempDir();
  writeFileSync(join(folder, 'notas.txt'), 'x');
  const made = await ctx.project(folder, 'write');
  await ctx.call('permissions.setSettings', { scope: 'project', targetId: made.project.id, layer: { mode } });
  const asked = ctx.answerApprovals(decision);
  await ctx.runUntilSettled(made.thread.id, 'una');
  if (sends === 2) await ctx.runUntilSettled(made.thread.id, 'otra');
  return { ctx, asked, threadId: made.thread.id };
}

// The files named here do not exist: nothing sensitive is ever read.
const SENSITIVE = [
  'type .env',
  'Get-Content .\\config\\.env.local',
  'cat "keys/server.pem"',
  'type id_ed25519',
  'cat .aws/credentials',
  'git show HEAD:secrets.json',
  'type *.pfx',
  'findstr token .npmrc',
];

describe('CAS-004-05: sensitive references in the terminal', () => {
  for (const mode of ['manual', 'acceptEdits']) {
    it(`asks every time in ${mode} mode`, async () => {
      const { asked } = await run(mode, 'type .env', 'deny');
      expect(asked).toHaveLength(2);
    });
  }

  it('asks nothing in bypass: it is not a hidden manual mode', async () => {
    const { asked } = await run('bypass', 'type .env', 'deny');
    expect(asked).toEqual([]);
  });

  it('recognises the names the file tools treat as sensitive', async () => {
    for (const command of SENSITIVE) {
      const { asked } = await run('acceptEdits', command, 'deny');
      expect(asked.length, command).toBe(2);
      runCleanups();
    }
  }, 60_000);

  it('adds no approval to ordinary queries', async () => {
    for (const command of ['type notas.txt', 'findstr secret notas.txt', 'findstr process.env notas.txt']) {
      const { asked } = await run('manual', command, 'deny', 1);
      expect(asked, command).toEqual([]);
      runCleanups();
    }
  }, 60_000);
});
