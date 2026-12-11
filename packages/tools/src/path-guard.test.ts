import { linkSync, mkdirSync, writeFileSync, rmSync, renameSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PathDeniedError, PathGuard, assertSafeSyntax } from './path-guard';
import { makeSandbox, tryLink, type Sandbox } from './test-helpers';

const win = process.platform === 'win32';
let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  sb.write('src/a.ts', 'export {};\n');
});
afterEach(() => sb.cleanup());

async function guard(protectedRoots: string[] = []): Promise<PathGuard> {
  return PathGuard.create([sb.folder()], { protectedRoots });
}
async function reasonOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PathDeniedError) return error.reason;
    throw error;
  }
  return 'allowed';
}

describe('PathGuard: syntax (SEGURIDAD §5.1)', () => {
  const bad: [string, string][] = [
    ['\\\\server\\share\\x', 'UNC'],
    ['//server/share/x', 'UNC with slashes'],
    ['\\\\?\\C:\\Windows', 'extended-length'],
    ['\\\\.\\PhysicalDrive0', 'device namespace'],
    ['a.txt:stream', 'alternate data stream'],
    ['a.txt::$DATA', 'default data stream'],
    ['C:\\x\\a.txt:hidden', 'ADS after drive'],
    ['con', 'reserved CON'],
    ['src/NUL.txt', 'reserved NUL with extension'],
    ['lpt1', 'reserved LPT1'],
    ['a\u0000b', 'NUL character'],
    ['a\nb', 'control character'],
    ['..\\outside\\x', 'parent segment'],
    ['src/../../x', 'embedded parent segment'],
    ['trailing.', 'trailing dot'],
    ['trailing ', 'trailing space'],
    ['a<b', 'illegal char'],
    ['a?b', 'wildcard'],
    ['', 'empty'],
    ['x'.repeat(500), 'too long'],
  ];
  for (const [input, label] of bad) {
    it(`rejects ${label}`, async () => {
      expect(await reasonOf((await guard()).resolve(input, { mustExist: false }))).toBe('syntax');
    });
  }
  it('rejects non-strings', () => {
    expect(() => assertSafeSyntax(42)).toThrow(PathDeniedError);
    expect(() => assertSafeSyntax(null)).toThrow(PathDeniedError);
  });
});

describe('PathGuard: scope', () => {
  it('resolves relative and absolute paths inside the folder', async () => {
    const g = await guard();
    const rel = await g.resolve('src/a.ts');
    expect(rel.relative).toBe('src/a.ts');
    expect(rel.kind).toBe('file');
    const abs = await g.resolve(join(sb.root, 'src', 'a.ts'));
    expect(abs.absolute).toBe(rel.absolute);
  });

  it('is case-insensitive on Windows', async () => {
    if (!win) return;
    const g = await guard();
    const upper = await g.resolve(join(sb.root, 'SRC', 'A.TS'));
    expect(upper.absolute).toBe(join(sb.root, 'src', 'a.ts'));
  });

  it('denies a path outside every granted folder', async () => {
    const g = await guard();
    expect(await reasonOf(g.resolve(join(sb.outside, 'x.txt'), { mustExist: false }))).toBe('outside');
    expect(await reasonOf(g.resolve(sb.base, { mustExist: false }))).toBe('outside');
  });

  it('does not confuse a sibling that shares the root as a prefix', async () => {
    const sibling = sb.root + '-evil';
    mkdirSync(sibling);
    writeFileSync(join(sibling, 'x.txt'), 'x');
    const g = await guard();
    expect(await reasonOf(g.resolve(join(sibling, 'x.txt')))).toBe('outside');
  });

  it('has no folder → denies by default', async () => {
    const g = await PathGuard.create([]);
    expect(await reasonOf(g.resolve('a.txt', { mustExist: false }))).toBe('no_folder');
  });

  it('a grant whose folder vanished is unusable, not silently kept', async () => {
    const folder = sb.folder();
    rmSync(sb.root, { recursive: true, force: true });
    const g = await PathGuard.create([folder]);
    expect(g.grants).toHaveLength(0);
    expect(g.unusable[0]?.reason).toBe('not_found');
  });

  it('reports missing files and wrong kinds', async () => {
    const g = await guard();
    expect(await reasonOf(g.resolve('nope.txt'))).toBe('not_found');
    expect(await reasonOf(g.resolve('src', { expect: 'file' }))).toBe('not_a_file');
    expect(await reasonOf(g.resolve('src/a.ts', { expect: 'dir' }))).toBe('not_a_directory');
    expect(await reasonOf(g.resolve('src/a.ts/deeper', { mustExist: false }))).toBe('not_a_directory');
  });

  it('allows creating a file but not under missing parents unless asked', async () => {
    const g = await guard();
    const created = await g.resolve('src/new.ts', { mustExist: false });
    expect(created.exists).toBe(false);
    expect(await reasonOf(g.resolve('deep/er/new.ts', { mustExist: false }))).toBe('not_found');
    const deep = await g.resolve('deep/er/new.ts', { mustExist: false, allowMissingParents: true });
    expect(deep.missingDirs).toHaveLength(2);
  });
});

describe('PathGuard: links, junctions and aliases (SEGURIDAD §5.4)', () => {
  it('does not follow a junction that points outside the root', async () => {
    writeFileSync(join(sb.outside, 'secret.txt'), 'secret');
    if (!tryLink(sb.outside, join(sb.root, 'jump'), 'junction')) return;
    const g = await guard();
    expect(await reasonOf(g.resolve('jump/secret.txt'))).toBe('reparse_point');
    expect(await reasonOf(g.resolve('jump'))).toBe('reparse_point');
  });

  it('does not follow a junction that points to another place inside the root', async () => {
    if (!tryLink(join(sb.root, 'src'), join(sb.root, 'alias'), 'junction')) return;
    const g = await guard();
    expect(await reasonOf(g.resolve('alias/a.ts'))).toBe('reparse_point');
  });

  it('does not follow a file symlink', async () => {
    writeFileSync(join(sb.outside, 'secret.txt'), 'secret');
    if (!tryLink(join(sb.outside, 'secret.txt'), join(sb.root, 'link.txt'), 'file')) return;
    const g = await guard();
    expect(await reasonOf(g.resolve('link.txt'))).toBe('reparse_point');
  });

  it('refuses a granted root that is now a junction (identity of the grant)', async () => {
    const folder = { ...sb.folder(), path: join(sb.base, 'link-root') };
    if (!tryLink(sb.outside, folder.path, 'junction')) return;
    const g = await PathGuard.create([folder]);
    expect(g.grants).toHaveLength(0);
    expect(g.unusable[0]?.reason).toBe('alias');
  });

  it('refuses an 8.3 short-name alias of a path', async () => {
    if (!win) return;
    sb.write('Long Directory Name/file with spaces.txt', 'x');
    const g = await guard();
    const short = join(sb.root, 'LONGDI~1', 'FILEWI~1.TXT');
    // Short names exist only when 8.3 generation is enabled on the volume.
    const reason = await reasonOf(g.resolve(short));
    expect(['alias', 'not_found']).toContain(reason);
  });
});

describe('PathGuard: exclusions (SEGURIDAD §5.7)', () => {
  it('denies credential folders of other apps even inside a grant', async () => {
    for (const name of ['.ssh', '.gnupg', '.codex', '.claude', '.aws']) {
      sb.write(`${name}/id`, 'k');
      const g = await guard();
      expect(await reasonOf(g.resolve(`${name}/id`))).toBe('excluded');
    }
  });

  it('denies the application data folders', async () => {
    const appData = join(sb.root, 'appdata');
    mkdirSync(appData);
    writeFileSync(join(appData, 'cas.db'), 'x');
    const g = await guard([appData]);
    expect(await reasonOf(g.resolve('appdata/cas.db'))).toBe('protected');
  });

  it('a grant located inside the application data is not usable', async () => {
    const g = await PathGuard.create([sb.folder()], { protectedRoots: [sb.base] });
    expect(g.grants).toHaveLength(0);
    expect(g.unusable[0]?.reason).toBe('excluded');
  });

  it('flags .env, keys and tokens as sensitive', async () => {
    sb.write('.env', 'A=1');
    sb.write('.env.local', 'A=1');
    sb.write('cert.pem', 'x');
    sb.write('.npmrc', 'x');
    const g = await guard();
    for (const name of ['.env', '.env.local', 'cert.pem', '.npmrc']) {
      expect((await g.resolve(name)).sensitive).toBe(true);
    }
    expect((await g.resolve('src/a.ts')).sensitive).toBe(false);
  });

  it('flags hardlinked files as sensitive', async () => {
    writeFileSync(join(sb.outside, 'shared.txt'), 'shared');
    try {
      linkSync(join(sb.outside, 'shared.txt'), join(sb.root, 'hard.txt'));
    } catch {
      return;
    }
    const g = await guard();
    const resolved = await g.resolve('hard.txt');
    expect(resolved.nlink).toBeGreaterThan(1);
    expect(resolved.sensitive).toBe(true);
  });

  it('marks .git internals', async () => {
    sb.write('.git/config', '[core]');
    const g = await guard();
    const resolved = await g.resolve('.git/config');
    expect(resolved.gitInternal).toBe(true);
    expect(resolved.sensitive).toBe(true);
  });
});

describe('PathGuard: identity and TOCTOU (SEGURIDAD §5.6)', () => {
  it('openChecked reads the file that was resolved', async () => {
    const g = await guard();
    const resolved = await g.resolve('src/a.ts');
    const handle = await g.openChecked(resolved, 'r');
    expect((await handle.readFile()).toString()).toBe('export {};\n');
    await handle.close();
  });

  it('detects a file replaced between resolution and open', async () => {
    const g = await guard();
    const resolved = await g.resolve('src/a.ts');
    const target = join(sb.root, 'src', 'a.ts');
    rmSync(target);
    writeFileSync(target, 'replaced');
    expect(await reasonOf(g.openChecked(resolved, 'r'))).toBe('changed');
  });

  it('detects the destination directory swapped for a junction after resolution', async () => {
    const g = await guard();
    const resolved = await g.resolve('src/new.ts', { mustExist: false });
    const dir = join(sb.root, 'src');
    renameSync(dir, join(sb.root, 'src-moved'));
    if (!tryLink(sb.outside, dir, 'junction')) {
      renameSync(join(sb.root, 'src-moved'), dir);
      return;
    }
    expect(await reasonOf(g.assertParentUnchanged(resolved))).toBe('changed');
  });

  it('detects the destination directory replaced by another directory', async () => {
    const g = await guard();
    const resolved = await g.resolve('src/new.ts', { mustExist: false });
    const dir = join(sb.root, 'src');
    renameSync(dir, join(sb.root, 'src-moved'));
    mkdirSync(dir);
    expect(await reasonOf(g.assertParentUnchanged(resolved))).toBe('changed');
  });
});

describe('PathGuard: symlink creation helper sanity', () => {
  it('symlinkSync is available', () => {
    expect(typeof symlinkSync).toBe('function');
  });
});
