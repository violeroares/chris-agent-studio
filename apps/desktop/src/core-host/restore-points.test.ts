import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckpointDTO } from '@cas/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;

const list = async (ctx: Ctx) => (await ctx.call<{ checkpoints: CheckpointDTO[] }>('checkpoints.list')).checkpoints;

/** A conversation that changed one file, leaving the point taken before it. */
async function written(choices: { restorePoints?: 'keep' | 'delete' } | null) {
  const ctx = await setup({ script: [() => useTool('c1', 'fs__write_file', { path: 'a.txt', content: 'NEW', expectedSha256: createHash('sha256').update('OLD').digest('hex') }), () => say('ok')] });
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'OLD');
  const { project, thread } = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  await ctx.runUntilSettled(thread.id, 'cambia');
  if (choices !== null) await ctx.call('threads.delete', { threadId: thread.id, ...choices });
  return { ctx, folder, project, thread };
}

const stored = (ctx: Ctx, id: string) => join(ctx.dataDir, 'checkpoints', id);

describe('restore points (E11.1a)', () => {
  it('are kept when a conversation is deleted, say so, and still restore', async () => {
    const { ctx, folder } = await written({});
    const [point] = await list(ctx);
    expect(point).toMatchObject({ conversationDeleted: true, missingFiles: 0 });
    await ctx.call('checkpoints.restore', { checkpointId: point!.id });
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('OLD');
  });

  it('go with the conversation only when asked, leaving the real file alone', async () => {
    const { ctx, folder } = await written({ restorePoints: 'delete' });
    expect(await list(ctx)).toEqual([]);
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('NEW');
  });

  it('can be looked into and deleted one by one, files included', async () => {
    const { ctx } = await written(null);
    const [point] = await list(ctx);
    const { files } = await ctx.call<{ files: unknown[] }>('checkpoints.files', { checkpointId: point!.id });
    expect(files).toEqual([{ path: 'a.txt', existed: true, size: 3, missing: false }]);
    expect(await ctx.call('checkpoints.delete', { checkpointId: point!.id })).toEqual({ filesPending: false });
    expect(await list(ctx)).toEqual([]);
    expect(existsSync(stored(ctx, point!.id))).toBe(false);
  });

  it('say when the copy they need is no longer there', async () => {
    const { ctx } = await written(null);
    const [point] = await list(ctx);
    rmSync(join(stored(ctx, point!.id), 'blobs'), { recursive: true, force: true });
    expect((await list(ctx))[0]).toMatchObject({ missingFiles: 1 });
  });

  it('can still be found and deleted after their project is gone', async () => {
    const { ctx, project } = await written(null);
    await ctx.call('projects.delete', { projectId: project.id });
    const [point] = await list(ctx);
    expect(point).toBeDefined();
    await ctx.call('checkpoints.delete', { checkpointId: point!.id });
    expect(await list(ctx)).toEqual([]);
  });
});
