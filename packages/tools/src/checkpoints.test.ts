import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newEntityId } from '@cas/protocol';
import { CheckpointService } from './checkpoints';
import { sha256Hex } from './util';
import { makeSandbox, tryLink, type Sandbox } from './test-helpers';

let sb: Sandbox;
let store: string;
let service: CheckpointService;
const signal = new AbortController().signal;
beforeEach(() => {
  sb = makeSandbox();
  store = mkdtempSync(join(tmpdir(), 'cas-chk-'));
  service = new CheckpointService(store);
});
afterEach(() => {
  sb.cleanup();
  rmSync(store, { recursive: true, force: true });
});

const capture = (id: string, mode: Parameters<CheckpointService['capture']>[0]['mode'], access: 'read' | 'write' = 'write') =>
  service.capture({ id, folder: sb.folder(access), mode, protectedRoots: [store], signal });
const restore = (id: string, force = false, access: 'read' | 'write' = 'write') =>
  service.restore(id, sb.folder(access), { force, protectedRoots: [store], signal });

describe('checkpoints: files mode', () => {
  it('restores an overwritten file and removes a file that did not exist', async () => {
    const existing = sb.write('a.txt', 'before');
    const id = newEntityId('chk');
    const created = join(sb.root, 'created.txt');
    const result = await capture(id, { kind: 'files', files: [existing, created] });
    expect(result).toMatchObject({ fileCount: 1, complete: true });
    writeFileSync(existing, 'after');
    writeFileSync(created, 'new');
    await service.recordAfter(id, existing, sha256Hex('after'));
    await service.recordAfter(id, created, sha256Hex('new'));
    const report = await restore(id);
    expect(report.restored).toEqual(['a.txt']);
    expect(report.removed).toEqual(['created.txt']);
    expect(readFileSync(existing, 'utf8')).toBe('before');
    expect(existsSync(created)).toBe(false);
  });

  it('does not overwrite what changed afterwards unless forced', async () => {
    const file = sb.write('a.txt', 'before');
    const id = newEntityId('chk');
    await capture(id, { kind: 'files', files: [file] });
    writeFileSync(file, 'agent');
    await service.recordAfter(id, file, sha256Hex('agent'));
    writeFileSync(file, 'user edited later');
    const skipped = await restore(id);
    expect(skipped.skipped).toEqual([{ path: 'a.txt', reason: 'changed_since' }]);
    expect(readFileSync(file, 'utf8')).toBe('user edited later');
    const forced = await restore(id, true);
    expect(forced.restored).toEqual(['a.txt']);
    expect(readFileSync(file, 'utf8')).toBe('before');
  });

  it('restoring twice is harmless', async () => {
    const file = sb.write('a.txt', 'before');
    const id = newEntityId('chk');
    await capture(id, { kind: 'files', files: [file] });
    writeFileSync(file, 'x');
    await restore(id, true);
    const again = await restore(id, true);
    expect(again.restored).toEqual([]);
  });
});

describe('checkpoints: files created in folders that do not exist yet (H3)', () => {
  it('records the absence, completes, and the restore removes the created file but nothing else', async () => {
    const stranger = sb.write('keep/ajeno.txt', 'mine');
    const id = newEntityId('chk');
    const created = join(sb.root, 'nuevo', 'a', 'b', 'created.txt');
    const result = await capture(id, { kind: 'files', files: [created] });
    expect(result).toMatchObject({ fileCount: 0, complete: true });
    // What the write operation does: create the folders and the file.
    mkdirSync(join(sb.root, 'nuevo', 'a', 'b'), { recursive: true });
    writeFileSync(created, 'new');
    await service.recordAfter(id, created, sha256Hex('new'));
    // Something else created later, in the same new folder, is not ours.
    const later = join(sb.root, 'nuevo', 'a', 'later.txt');
    writeFileSync(later, 'later');
    const report = await restore(id);
    expect(report.removed).toEqual(['nuevo/a/b/created.txt']);
    expect(existsSync(created)).toBe(false);
    expect(readFileSync(later, 'utf8')).toBe('later');
    expect(readFileSync(stranger, 'utf8')).toBe('mine');
  });

  it('does not remove a file that was changed after the operation', async () => {
    const id = newEntityId('chk');
    const created = join(sb.root, 'x', 'y', 'f.txt');
    await capture(id, { kind: 'files', files: [created] });
    mkdirSync(join(sb.root, 'x', 'y'), { recursive: true });
    writeFileSync(created, 'new');
    await service.recordAfter(id, created, sha256Hex('new'));
    writeFileSync(created, 'edited by someone else');
    const report = await restore(id);
    expect(report.skipped).toEqual([{ path: 'x/y/f.txt', reason: 'changed_since' }]);
    expect(readFileSync(created, 'utf8')).toBe('edited by someone else');
  });

  it('never reports a snapshot as complete when a file it must record cannot be recorded', async () => {
    const id = newEntityId('chk');
    const outside = join(sb.outside, 'q', 'f.txt');
    const result = await capture(id, { kind: 'files', files: [outside] });
    expect(result.complete).toBe(false);
  });
});

describe('checkpoints: no evidence of the operation result (H3.2)', () => {
  it('an interrupted created file (no result hash) is not removed if someone else wrote there; force still can', async () => {
    const id = newEntityId('chk');
    const target = join(sb.root, 'n', 'm', 'f.txt');
    await capture(id, { kind: 'files', files: [target] });
    // The operation (or someone else) leaves a file there; the result hash was never stored.
    mkdirSync(join(sb.root, 'n', 'm'), { recursive: true });
    writeFileSync(target, 'a stranger wrote this');
    const report = await restore(id);
    expect(report.removed).toEqual([]);
    expect(report.skipped).toEqual([{ path: 'n/m/f.txt', reason: 'unverified' }]);
    expect(readFileSync(target, 'utf8')).toBe('a stranger wrote this');
    // Explicit force (ADR-058) keeps working.
    expect((await restore(id, true)).removed).toEqual(['n/m/f.txt']);
    expect(existsSync(target)).toBe(false);
  });

  it('an interrupted modification of an existing file is not overwritten without evidence', async () => {
    const file = sb.write('keep.txt', 'original');
    const id = newEntityId('chk');
    await capture(id, { kind: 'files', files: [file] });
    // Interrupted before anything changed: the file is still the original, nothing to do or report.
    expect(await restore(id)).toMatchObject({ restored: [], removed: [], skipped: [] });
    // The operation wrote, the result hash was lost, and then the user edited the file.
    writeFileSync(file, 'theirs, edited later');
    const report = await restore(id);
    expect(report.restored).toEqual([]);
    expect(report.skipped).toEqual([{ path: 'keep.txt', reason: 'unverified' }]);
    expect(readFileSync(file, 'utf8')).toBe('theirs, edited later');
    expect((await restore(id, true)).restored).toEqual(['keep.txt']);
    expect(readFileSync(file, 'utf8')).toBe('original');
  });

  it('with the recorded result the normal restore works, and a later change is still protected', async () => {
    const file = sb.write('ok.txt', 'before');
    const id = newEntityId('chk');
    await capture(id, { kind: 'files', files: [file] });
    writeFileSync(file, 'after');
    await service.recordAfter(id, file, sha256Hex('after'));
    expect((await restore(id)).restored).toEqual(['ok.txt']);
    expect(readFileSync(file, 'utf8')).toBe('before');
  });
});

describe('checkpoints: folder mode', () => {
  it('captures the tree, skips .git, node_modules, sensitive files and links, and reports extras', async () => {
    sb.write('src/a.ts', 'A');
    sb.write('src/deep/b.ts', 'B');
    sb.write('.git/HEAD', 'ref');
    sb.write('node_modules/p/i.js', 'x');
    sb.write('.env', 'SECRET=1');
    writeFileSync(join(sb.outside, 'o.txt'), 'outside');
    tryLink(sb.outside, join(sb.root, 'jump'), 'junction');
    const id = newEntityId('chk');
    const result = await capture(id, { kind: 'folder' });
    expect(result).toMatchObject({ fileCount: 2, complete: true });
    // The snapshot never contains the sensitive file's content.
    const manifest = readFileSync(join(store, id, 'manifest.json'), 'utf8');
    expect(manifest).not.toContain('SECRET');
    writeFileSync(join(sb.root, 'src', 'a.ts'), 'CHANGED');
    rmSync(join(sb.root, 'src', 'deep', 'b.ts'));
    writeFileSync(join(sb.root, 'extra.txt'), 'created by a command');
    const report = await restore(id);
    expect(report.restored.sort()).toEqual(['src/a.ts', 'src/deep/b.ts']);
    expect(report.extras).toEqual(['extra.txt']);
    expect(existsSync(join(sb.root, 'extra.txt'))).toBe(true);
    expect(readFileSync(join(sb.root, 'src', 'deep', 'b.ts'), 'utf8')).toBe('B');
    expect(readFileSync(join(sb.root, '.env'), 'utf8')).toBe('SECRET=1');
  });

  it('is cancellable', async () => {
    for (let i = 0; i < 20; i += 1) sb.write(`d/f${i}.txt`, 'x');
    const controller = new AbortController();
    controller.abort();
    await expect(
      service.capture({ id: newEntityId('chk'), folder: sb.folder(), mode: { kind: 'folder' }, protectedRoots: [], signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('checkpoints: restore safety', () => {
  it('needs write access, the same folder, and never writes where PathGuard denies', async () => {
    const file = sb.write('a.txt', 'before');
    const id = newEntityId('chk');
    await capture(id, { kind: 'files', files: [file] });
    await expect(restore(id, true, 'read')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(
      service.restore(id, { id: 'fld_00000000000000000000000001', path: sb.outside, access: 'write' }, { force: true, protectedRoots: [], signal }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('a tampered manifest cannot make a restore escape the folder', async () => {
    const file = sb.write('a.txt', 'before');
    const id = newEntityId('chk');
    await capture(id, { kind: 'files', files: [file] });
    const manifestPath = join(store, id, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { entries: { rel: string }[] };
    manifest.entries[0] = { ...manifest.entries[0], rel: '../outside/pwned.txt' } as { rel: string };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const report = await restore(id, true);
    expect(report.skipped[0]?.reason).toBe('path_denied');
    expect(existsSync(join(sb.outside, 'pwned.txt'))).toBe(false);
  });

  it('rejects malformed ids and missing checkpoints', async () => {
    await expect(restore('chk_../../x')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(restore(newEntityId('chk'))).rejects.toMatchObject({ code: 'VALIDATION' });
    mkdirSync(join(store, 'x'), { recursive: true });
  });
});
