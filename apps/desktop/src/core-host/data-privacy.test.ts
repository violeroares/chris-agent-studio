import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrivacyStatus } from '@cas/protocol';
import { createSqlDriver } from '@cas/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createPrivacyService } from './privacy-service';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;

const status = (ctx: Ctx) => ctx.call<PrivacyStatus>('privacy.status');
const text = (ctx: Ctx) => JSON.stringify(ctx.driver.all('SELECT content_json FROM messages'));

/** A conversation as an earlier version left it: marked as deleted, content and all. */
async function deletedByAnEarlierVersion() {
  const ctx = await setup({
    script: [
      () => useTool('c1', 'fs__write_file', { path: 'a.txt', content: 'MARK_NEW', expectedSha256: createHash('sha256').update('MARK_OLD').digest('hex') }),
      () => say('MARK_ANSWER'),
    ],
  });
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'MARK_OLD');
  const { project, thread } = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  await ctx.runUntilSettled(thread.id, 'MARK_USER');
  ctx.driver.run(
    "INSERT INTO memories (id, scope, scope_id, title, content, source, status, pinned, source_thread_id, created_at, updated_at) VALUES ('mem_01ARZ3NDEKTSV4RRFFQ69G5FA2', 'project', ?, 'm', 'MARK_MEMORY', 'agent', 'active', 0, ?, 1, 1)",
    [project.id, thread.id],
  );
  ctx.driver.run('UPDATE threads SET deleted_at = 1 WHERE id = ?', [thread.id]);
  return { ctx, folder, thread };
}

describe('cleaning up what earlier deletions left (E11.1a)', () => {
  it('is only reported until the user asks', async () => {
    const { ctx } = await deletedByAnEarlierVersion();
    await ctx.restart();
    expect((await status(ctx)).cleanup).toEqual({ conversations: 1, restorePoints: 1, approvedMemories: 1 });
    expect(text(ctx)).toContain('MARK_ANSWER');
  });

  it('copies database and restore points first, then removes the content', async () => {
    const { ctx, folder } = await deletedByAnEarlierVersion();
    const result = await ctx.call<{ conversations: number; backupId: string }>('privacy.cleanup', {
      approvedMemories: 'delete',
      restorePoints: 'delete',
      backup: true,
    });
    expect(result).toMatchObject({ conversations: 1, filesPending: false });
    expect(text(ctx)).not.toContain('MARK_');
    expect((await status(ctx)).cleanup).toEqual({ conversations: 0, restorePoints: 0, approvedMemories: 0 });
    // The user's own file is not touched.
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('MARK_NEW');

    const [backup] = (await status(ctx)).backups;
    expect(backup).toMatchObject({ id: result.backupId, kind: 'cleanup', restorePoints: 1 });
    const copy = await createSqlDriver({ path: join(backup!.path, 'studio.db') });
    try {
      expect(JSON.stringify(copy.all('SELECT content_json FROM messages'))).toContain('MARK_ANSWER');
    } finally {
      copy.close();
    }
    const manifest = JSON.parse(readFileSync(join(backup!.path, 'manifest.json'), 'utf8')) as { files: unknown[] };
    expect(manifest.files.length).toBeGreaterThan(1);
  });

  it('removes nothing when the copy cannot be made', async () => {
    const { ctx } = await deletedByAnEarlierVersion();
    writeFileSync(join(ctx.dataDir, 'backups'), 'not a folder');
    await expect(ctx.call('privacy.cleanup', { approvedMemories: 'keep', restorePoints: 'keep', backup: true })).rejects.toThrow();
    expect(text(ctx)).toContain('MARK_ANSWER');
  });

  it('lists a copy taken before a migration and deletes copies only when asked', async () => {
    const { ctx } = await deletedByAnEarlierVersion();
    const migration = join(ctx.dataDir, 'studio.db.pre-0022');
    writeFileSync(migration, 'x');
    const [backup] = (await status(ctx)).backups;
    expect(backup).toMatchObject({ id: 'studio.db.pre-0022', kind: 'migration', bytes: 1, restorePoints: 0 });
    await expect(ctx.call('privacy.deleteBackup', { id: '../studio.db' })).rejects.toThrow();
    await ctx.call('privacy.deleteBackup', { id: backup!.id });
    expect(existsSync(migration)).toBe(false);
  });

  it('keeps rejections as keyed hashes and can empty them', async () => {
    const ctx = await setup({ script: [] });
    ctx.driver.run("INSERT INTO memory_rejections (scope, scope_id, content_key, rejected_at) VALUES ('global', '', 'mark_old rejection', 1)");
    await ctx.restart();
    const stored = () => JSON.stringify(ctx.driver.all('SELECT content_key FROM memory_rejections'));
    expect(stored()).toContain('h1:');
    expect(stored()).not.toContain('mark_old');
    expect((await status(ctx)).rejections).toBe(1);
    await ctx.call('privacy.clearRejections');
    expect((await status(ctx)).rejections).toBe(0);
  });

  it('tells what a deletion would leave behind before it happens', async () => {
    const ctx = await setup({ script: [() => say('ok')] });
    const { thread } = await ctx.project(tempDir(), 'read');
    await ctx.runUntilSettled(thread.id, 'hola');
    ctx.driver.run(
      "INSERT INTO threads (id, mode, title, status, created_by, created_at, updated_at, parent_thread_id) VALUES ('thr_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'chat', 'f', 'active', 'user', 1, 1, ?)",
      [thread.id],
    );
    expect(await ctx.call('privacy.deletePreview', { threadId: thread.id })).toEqual({ forks: 1, restorePoints: 0, approvedMemories: 0 });
  });

  it('removes what an interrupted copy left behind, which no list would show', async () => {
    const { ctx } = await deletedByAnEarlierVersion();
    const half = join(ctx.dataDir, 'backups', 'pre-purge-x.partial');
    const database = join(ctx.dataDir, 'studio.db.pre-0022.partial');
    mkdirSync(half, { recursive: true });
    writeFileSync(join(half, 'studio.db'), 'x');
    writeFileSync(database, 'x');
    await ctx.restart();
    await expect.poll(() => existsSync(half) || existsSync(database)).toBe(false);
  });

  it('removes nothing when it is cancelled', async () => {
    const { ctx } = await deletedByAnEarlierVersion();
    const stopping = new AbortController();
    stopping.abort();
    const service = createPrivacyService({
      driver: ctx.driver,
      dbPath: join(ctx.dataDir, 'studio.db'),
      checkpointsDir: join(ctx.dataDir, 'checkpoints'),
      removeCheckpoint: async () => true,
      signal: stopping.signal,
    });
    await expect(service.handlers['privacy.cleanup']({ approvedMemories: 'keep', restorePoints: 'keep', backup: true })).rejects.toThrow();
    expect(text(ctx)).toContain('MARK_ANSWER');
  });
});
