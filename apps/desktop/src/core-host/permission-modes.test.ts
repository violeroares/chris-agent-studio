import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PermissionSettingsDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/** UX-04 / UX-06 end to end: modes and matrix applied by the engine, widening confirmed in main. */
afterEach(runCleanups);

async function scenario(script: ReturnType<typeof useTool>[], confirm = true) {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'before');
  writeFileSync(join(folder, '.env'), 'KEY=1');
  const ctx = await setup({ confirmPermissions: confirm, script: [...script.map((step) => () => step), () => say('done')] });
  const { project, thread } = await ctx.project(folder, 'write');
  const approvals = ctx.answerApprovals('deny');
  return { ctx, folder, project, thread, approvals };
}

const write = useTool('c1', 'fs__write_file', { path: 'new.txt', content: 'x' });
const set = (ctx: Awaited<ReturnType<typeof scenario>>['ctx'], projectId: string, layer: unknown) =>
  ctx.call('permissions.setSettings', { scope: 'project', targetId: projectId, layer });

describe('permission modes end to end', () => {
  it('asks by default', async () => {
    const { ctx, thread, approvals } = await scenario([write]);
    await ctx.runUntilSettled(thread.id, 'go');
    expect(approvals).toHaveLength(1);
  });

  it('acceptEdits mode writes without asking, and still asks for a sensitive file', async () => {
    const { ctx, folder, project, thread, approvals } = await scenario([write, useTool('c2', 'fs__read_file', { path: '.env' })]);
    await set(ctx, project.id, { mode: 'acceptEdits' });
    await ctx.runUntilSettled(thread.id, 'go');
    expect(readFileSync(join(folder, 'new.txt'), 'utf8')).toBe('x');
    expect(approvals.map((approval) => approval.view.target)).toEqual([expect.stringContaining('.env')]);
  });

  it('stores nothing when the widening is not confirmed', async () => {
    const { ctx, project, folder, thread, approvals } = await scenario([write], false);
    await expect(set(ctx, project.id, { mode: 'bypass' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const settings = await ctx.call<PermissionSettingsDTO>('permissions.getSettings', { projectId: project.id });
    expect(settings.effective.mode).toBe('manual');
    await ctx.runUntilSettled(thread.id, 'go');
    expect(approvals).toHaveLength(1);
    expect(existsSync(join(folder, 'new.txt'))).toBe(false);
  });

  it('saves a restriction without asking anyone, and the engine denies', async () => {
    const { ctx, project, folder, thread, approvals } = await scenario([write], false);
    await set(ctx, project.id, { rules: { deny: ['Edit'] } });
    await ctx.runUntilSettled(thread.id, 'go');
    expect(approvals).toHaveLength(0);
    expect(existsSync(join(folder, 'new.txt'))).toBe(false);
    expect((await ctx.toolCalls(thread.id))[0]?.errorCode).toBe('POLICY_DENIED');
  });

  it('keeps the settings across a restart', async () => {
    const { ctx, project } = await scenario([]);
    await set(ctx, project.id, { mode: 'acceptEdits' });
    await ctx.restart();
    const settings = await ctx.call<PermissionSettingsDTO>('permissions.getSettings', { projectId: project.id });
    expect(settings.effective.mode).toBe('acceptEdits');
  });
});
