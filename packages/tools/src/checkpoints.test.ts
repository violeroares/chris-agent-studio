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
