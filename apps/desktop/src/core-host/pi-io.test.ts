import { mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it } from 'vitest';
import { PathDeniedError, type ProcessSupervisor, type SupervisedResult, type SupervisedRun } from '@cas/tools';
import type { ToolScope, ToolScopePort } from '@cas/core';
import type { GrantedFolder } from '@cas/protocol';
import {
  DEFAULT_EXEC_TIMEOUT_MS,
  casGlob,
  createRipgrepResolver,
  createScopedFsPort,
  createSupervisedSpawnPort,
  createTerminalExecPort,
  globToPathRegExp,
  shellInvocation,
} from './pi-io';

// ------------------------------------------------------------------ helpers

const cleanups: Array<() => void> = [];
function tempDir(prefix = 'cas-pi-io-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function folder(path: string): GrantedFolder {
  return { id: 'fld_1', path, access: 'write' };
}

function scopesFor(folders: readonly GrantedFolder[]): ToolScopePort {
  const scope: ToolScope = { projectId: null, agentId: null, folders, policy: { files: true, terminal: true, planning: true } };
  return { resolve: () => scope };
}

interface FakeSupervisor {
  readonly calls: SupervisedRun[];
  result: SupervisedResult;
}

function fakeSupervisor(result: Partial<SupervisedResult> = {}): FakeSupervisor {
  const state: FakeSupervisor = {
    calls: [],
    result: { exitCode: 0, timedOut: false, cancelled: false, output: '', discardedBytes: 0, durationMs: 0 },
  };
  return new Proxy(state, {
    get(target, prop, receiver) {
      if (prop === 'run') {
        return async (request: SupervisedRun): Promise<SupervisedResult> => {
          target.calls.push(request);
          return { ...target.result, ...result };
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as FakeSupervisor & { run: ProcessSupervisor['run'] };
}

/** Runs `body` with `process.platform` temporarily replaced (pure-function tests). */
function withPlatform(platform: string, body: () => void): void {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    body();
  } finally {
    Object.defineProperty(process, 'platform', { value: original, configurable: true });
  }
}

// ------------------------------------------------------------------ globToPathRegExp

describe('globToPathRegExp', () => {
  it('lets ** span directories and * / ? stay within one segment', () => {
    expect(globToPathRegExp('**/*.txt').test('a.txt')).toBe(true);
    expect(globToPathRegExp('**/*.txt').test('sub/a.txt')).toBe(true);
    expect(globToPathRegExp('**/*.txt').test('sub/deep/a.txt')).toBe(true);
    expect(globToPathRegExp('*.txt').test('a.txt')).toBe(true);
    expect(globToPathRegExp('*.txt').test('sub/a.txt')).toBe(false);
    expect(globToPathRegExp('a?c.txt').test('abc.txt')).toBe(true);
    expect(globToPathRegExp('a?c.txt').test('ac.txt')).toBe(false);
    expect(globToPathRegExp('a?c.txt').test('abbc.txt')).toBe(false);
  });

  it('is case-insensitive and escapes regex metacharacters', () => {
    expect(globToPathRegExp('*.TXT').test('a.txt')).toBe(true);
    expect(globToPathRegExp('a+b.txt').test('a+b.txt')).toBe(true);
    expect(globToPathRegExp('a+b.txt').test('aab.txt')).toBe(false);
    expect(globToPathRegExp('(x).txt').test('(x).txt')).toBe(true);
  });
});

// ------------------------------------------------------------------ shellInvocation

describe('shellInvocation', () => {
  it('runs through PowerShell with an encoded UTF-16 command on Windows', () => {
    withPlatform('win32', () => {
      const invocation = shellInvocation('Get-Content a.txt');
      expect(invocation.file).toBe('powershell.exe');
      expect(invocation.verbatim).toBe(false);
      expect(invocation.args).toContain('-EncodedCommand');
      const encoded = invocation.args[invocation.args.indexOf('-EncodedCommand') + 1] ?? '';
      const script = Buffer.from(encoded, 'base64').toString('utf16le');
      expect(script).toContain('Get-Content a.txt');
    });
  });

  it('runs through /bin/sh elsewhere', () => {
    withPlatform('linux', () => {
      const invocation = shellInvocation('echo hi');
      expect(invocation.file).toBe('/bin/sh');
      expect(invocation.args).toEqual(['-c', 'echo hi']);
    });
  });
});

// ------------------------------------------------------------------ casGlob

describe('casGlob', () => {
  it('walks a folder, skips build/VCS directories and honours ignore + limit', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'a.txt'), 'a');
    await mkdir(join(root, 'sub', 'deep'), { recursive: true });
    writeFileSync(join(root, 'sub', 'b.txt'), 'b');
    writeFileSync(join(root, 'sub', 'deep', 'c.txt'), 'c');
    await mkdir(join(root, 'node_modules'), { recursive: true });
    writeFileSync(join(root, 'node_modules', 'x.txt'), 'x');

    // Single segment only.
    expect(await casGlob('*.txt', root, { ignore: [], limit: 50 })).toEqual(['a.txt']);
    // Recursive: node_modules is never descended into.
    expect(await casGlob('**/*.txt', root, { ignore: [], limit: 50 })).toEqual(['a.txt', 'sub/b.txt', 'sub/deep/c.txt']);
    // Ignore patterns apply to the walk.
    expect(await casGlob('**/*.txt', root, { ignore: ['sub/**'], limit: 50 })).toEqual(['a.txt']);
    // The limit caps the results.
    expect(await casGlob('**/*.txt', root, { ignore: [], limit: 2 })).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ createScopedFsPort

describe('createScopedFsPort', () => {
  it('reads, writes, stats and lists inside the granted folder', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'a.txt'), 'hello');
    const fs = createScopedFsPort(scopesFor([folder(root)]), 'thr_1', []);

    expect((await fs.readFile(join(root, 'a.txt'))).toString()).toBe('hello');
    await fs.writeFile(join(root, 'nested.txt'), 'new');
    expect((await fs.readFile(join(root, 'nested.txt'))).toString()).toBe('new');
    expect(await fs.exists(join(root, 'nested.txt'))).toBe(true);
    expect(await fs.exists(join(root, 'missing.txt'))).toBe(false);
    expect((await fs.stat(root)).isDirectory()).toBe(true);
    expect((await fs.stat(join(root, 'a.txt'))).isDirectory()).toBe(false);
    expect(await fs.readdir(root)).toEqual(expect.arrayContaining(['a.txt', 'nested.txt']));
    await fs.mkdir(join(root, 'deep', 'deeper'));
    expect(existsSync(join(root, 'deep', 'deeper'))).toBe(true);
  });

  it('denies every path outside the granted folders, including traversal', async () => {
    const root = tempDir();
    const outside = tempDir();
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    const fs = createScopedFsPort(scopesFor([folder(root)]), 'thr_1', []);

    await expect(fs.readFile(join(outside, 'secret.txt'))).rejects.toBeInstanceOf(PathDeniedError);
    await expect(fs.writeFile(join(outside, 'x.txt'), 'x')).rejects.toBeInstanceOf(PathDeniedError);
    // `..` traversal is resolved lexically first: it lands outside and is denied.
    await expect(fs.readFile(join(root, '..', 'anything.txt'))).rejects.toBeInstanceOf(PathDeniedError);
  });

  it('denies paths inside a protected root', async () => {
    const root = tempDir();
    const protectedDir = join(root, 'protected');
    await mkdir(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'keep.txt'), 'keep');
    writeFileSync(join(root, 'free.txt'), 'free');
    const fs = createScopedFsPort(scopesFor([folder(root)]), 'thr_1', [protectedDir]);

    await expect(fs.readFile(join(protectedDir, 'keep.txt'))).rejects.toBeInstanceOf(PathDeniedError);
    await expect(fs.writeFile(join(protectedDir, 'new.txt'), 'x')).rejects.toBeInstanceOf(PathDeniedError);
    // Outside the protected root, the same folder still works.
    expect((await fs.readFile(join(root, 'free.txt'))).toString()).toBe('free');
  });

  it('delegates glob to the CAS walker with the port options', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'a.md'), 'a');
    const fs = createScopedFsPort(scopesFor([folder(root)]), 'thr_1', []);
    expect(await fs.glob('**/*.md', root, { ignore: [], limit: 10 })).toEqual(['a.md']);
  });
});

// ------------------------------------------------------------------ createTerminalExecPort

describe('createTerminalExecPort', () => {
  it('launches through the supervisor with the CAS shell, bucket and default timeout', async () => {
    const supervisor = fakeSupervisor();
    const port = createTerminalExecPort(supervisor as unknown as ProcessSupervisor);
    const result = await port.exec('echo hi', 'C:\\work', {});

    expect(result).toEqual({ exitCode: 0 });
    const call = supervisor.calls[0]!;
    expect(call.cwd).toBe('C:\\work');
    expect(call.bucket).toBe('C:\\work');
    expect(call.timeoutMs).toBe(DEFAULT_EXEC_TIMEOUT_MS);
    expect(call.env['NoDefaultCurrentDirectoryInExePath']).toBe('1');
    expect(call.verbatimArguments).toBe(false);
    withPlatform('win32', () => {
      // The invocation was built for the test platform: PowerShell on Windows.
      expect(call.file).toBe('powershell.exe');
    });
  });

  it('honours a custom timeout, streams output and returns the real exit code', async () => {
    const supervisor = fakeSupervisor({ exitCode: 3 });
    const port = createTerminalExecPort(supervisor as unknown as ProcessSupervisor);
    const chunks: Buffer[] = [];
    const result = await port.exec('exit 3', 'C:\\work', {
      timeoutMs: 5_000,
      onData: (data) => chunks.push(data),
    });

    expect(result).toEqual({ exitCode: 3 });
    expect(supervisor.calls[0]!.timeoutMs).toBe(5_000);
    expect(supervisor.calls[0]!.onData).toBeTypeOf('function');
  });

  it('merges the environment option and the per-call env', async () => {
    const supervisor = fakeSupervisor();
    const port = createTerminalExecPort(supervisor as unknown as ProcessSupervisor, {
      environment: () => ({ MY_VAR: 'x' }),
    });
    await port.exec('cmd', 'C:\\work', { env: { FOO: 'bar' } });

    const env = supervisor.calls[0]!.env;
    expect(env['MY_VAR']).toBe('x');
    expect(env['FOO']).toBe('bar');
    expect(env['NoDefaultCurrentDirectoryInExePath']).toBe('1');
  });
});

// ------------------------------------------------------------------ createSupervisedSpawnPort

describe('createSupervisedSpawnPort', () => {
  it('launches a resolved binary with argv under supervision', async () => {
    const supervisor = fakeSupervisor({ output: 'match' });
    const port = createSupervisedSpawnPort(supervisor as unknown as ProcessSupervisor);
    const controller = new AbortController();
    const result = await port.spawn('rg', ['-n', 'pattern'], {
      cwd: 'C:\\work',
      timeoutMs: 2_000,
      signal: controller.signal,
      env: { EXTRA: '1' },
    });

    // The port returns the supervisor's result as-is; the port contract is a subset.
    expect(result).toMatchObject({ exitCode: 0, timedOut: false, cancelled: false, output: 'match' });
    const call = supervisor.calls[0]!;
    expect(call.file).toBe('rg');
    expect(call.args).toEqual(['-n', 'pattern']);
    expect(call.cwd).toBe('C:\\work');
    expect(call.bucket).toBe('C:\\work');
    expect(call.timeoutMs).toBe(2_000);
    expect(call.signal).toBe(controller.signal);
    expect(call.env['EXTRA']).toBe('1');
    expect(call.env['NoDefaultCurrentDirectoryInExePath']).toBe('1');
  });
});

// ------------------------------------------------------------------ createRipgrepResolver

describe('createRipgrepResolver', () => {
  it('prefers the explicit override', () => {
    const resolve = createRipgrepResolver({ env: { CAS_RIPGREP_PATH: 'C:\\tools\\rg.exe' } });
    expect(resolve()).toBe('C:\\tools\\rg.exe');
  });

  it('finds rg on PATH as an absolute path', () => {
    const bin = tempDir('cas-pi-io-bin-');
    const name = process.platform === 'win32' ? 'rg.exe' : 'rg';
    writeFileSync(join(bin, name), '#!/bin/sh\n');
    const resolve = createRipgrepResolver({ env: { PATH: bin } });
    expect(resolve()).toBe(join(bin, name));
  });

  it('returns null when ripgrep cannot be found (CAS never downloads it)', () => {
    const empty = tempDir('cas-pi-io-empty-');
    const resolve = createRipgrepResolver({ env: { PATH: empty } });
    expect(resolve()).toBeNull();
  });
});
