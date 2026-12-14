import { beforeAll, describe, expect, it } from 'vitest';
import { buildSupervisedGrepExecute, type CasSupervisedSpawnPort, type GrepFormatHelpers, type SupervisedGrepDeps } from './grep-bridge';
import { loadPiModules } from './pi-loader';

/**
 * The supervised grep is tested against Pi's REAL truncation helpers (loaded
 * through the engine's dynamic import) so the output format is verified to be
 * the native one; only the ripgrep launch is faked (a supervised spawn port).
 */
let helpers: GrepFormatHelpers;

beforeAll(async () => {
  const modules = await loadPiModules();
  helpers = {
    truncateHead: modules.truncateHead,
    truncateLine: modules.truncateLine,
    formatSize: modules.formatSize,
    defaultMaxBytes: modules.DEFAULT_MAX_BYTES,
  };
});

interface FakeSpawn {
  readonly port: CasSupervisedSpawnPort;
  readonly calls: Array<{ file: string; args: readonly string[]; cwd: string }>;
}

function fakeSpawn(output: string, overrides: { exitCode?: number | null; cancelled?: boolean; timedOut?: boolean } = {}): FakeSpawn {
  const calls: Array<{ file: string; args: readonly string[]; cwd: string }> = [];
  const port: CasSupervisedSpawnPort = {
    async spawn(file, args, options) {
      calls.push({ file, args, cwd: options.cwd });
      return {
        exitCode: overrides.exitCode ?? 0,
        timedOut: overrides.timedOut ?? false,
        cancelled: overrides.cancelled ?? false,
        output,
      };
    },
  };
  return { port, calls };
}

/** One ripgrep --json match event. */
function matchEvent(path: string, lineNumber: number, text: string): string {
  return JSON.stringify({ type: 'match', data: { path: { text: path }, lines: { text }, line_number: lineNumber } });
}
function contextEvent(path: string, lineNumber: number, text: string): string {
  return JSON.stringify({ type: 'context', data: { path: { text: path }, lines: { text }, line_number: lineNumber } });
}

function deps(spawn: CasSupervisedSpawnPort, overrides: Partial<SupervisedGrepDeps> = {}): SupervisedGrepDeps {
  return {
    helpers,
    resolveRgPath: () => '/vetted/rg.exe',
    supervisor: spawn,
    isDirectory: async () => false,
    ...overrides,
  };
}

const CTX = { cwd: '/work' } as never;

/** A grep result carries text only (never images); narrows its first part. */
function firstText(content: readonly { readonly type: string; readonly text?: string }[]): string | undefined {
  const first = content[0];
  return first !== undefined && first.type === 'text' ? first.text : undefined;
}

describe('buildSupervisedGrepExecute', () => {
  it('formats matches in the native path:line: text shape', async () => {
    const spawn = fakeSpawn([matchEvent('src/a.ts', 3, 'hello world'), matchEvent('src/a.ts', 7, 'second')].join('\n'));
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    const result = await execute('id', { pattern: 'hello' }, undefined, undefined, CTX);
    const text = firstText(result.content);
    // A single-file search reports the file's basename, exactly as Pi's grep does.
    expect(text).toBe('a.ts:3: hello world\na.ts:7: second');
    expect(result.details).toBeUndefined();
  });

  it('formats context lines with the dash separator', async () => {
    const spawn = fakeSpawn([contextEvent('a.ts', 2, 'before'), matchEvent('a.ts', 3, 'match'), contextEvent('a.ts', 4, 'after')].join('\n'));
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    const result = await execute('id', { pattern: 'match', context: 1 }, undefined, undefined, CTX);
    expect(firstText(result.content)).toBe('a.ts-2- before\na.ts:3: match\na.ts-4- after');
  });

  it('reports no matches when nothing matched', async () => {
    const spawn = fakeSpawn('', { exitCode: 1 });
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    const result = await execute('id', { pattern: 'zzz' }, undefined, undefined, CTX);
    expect(firstText(result.content)).toBe('No matches found');
  });

  it('caps matches at the limit and explains how to ask for more', async () => {
    const lines = [matchEvent('a.ts', 1, 'x'), matchEvent('a.ts', 2, 'x'), matchEvent('a.ts', 3, 'x')].join('\n');
    const spawn = fakeSpawn(lines);
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    const result = await execute('id', { pattern: 'x', limit: 2 }, undefined, undefined, CTX);
    const text = firstText(result.content) ?? '';
    expect(text).toContain('a.ts:1: x');
    expect(text).toContain('a.ts:2: x');
    expect(text).not.toContain('a.ts:3: x');
    expect(text).toContain('2 matches limit reached');
    expect(result.details?.matchLimitReached).toBe(2);
  });

  it('builds the ripgrep argv from the inputs (case, literal, glob, context)', async () => {
    const spawn = fakeSpawn(matchEvent('a.ts', 1, 'x'));
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    await execute('id', { pattern: 'Foo.Bar', glob: './src/*.ts', ignoreCase: true, literal: true, context: 2 }, undefined, undefined, CTX);
    const args = spawn.calls[0]?.args ?? [];
    expect(args).toContain('--ignore-case');
    expect(args).toContain('--fixed-strings');
    expect(args).toContain('--glob');
    expect(args[args.indexOf('--glob') + 1]).toBe('src/*.ts'); // leading ./ stripped
    expect(args).toContain('--context');
    expect(args[args.indexOf('--context') + 1]).toBe('2');
    expect(args).toContain('--no-config');
    expect(args).toContain('--json');
  });

  it('searches inside a directory with cwd set to the search path', async () => {
    const spawn = fakeSpawn(matchEvent('nested/b.ts', 1, 'x'));
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port, { isDirectory: async () => true }));
    const result = await execute('id', { pattern: 'x', path: 'src' }, undefined, undefined, CTX);
    expect(spawn.calls[0]?.cwd).toContain('src');
    // relative to the search dir, with forward slashes
    expect(firstText(result.content)).toBe('nested/b.ts:1: x');
  });

  it('refuses honestly when no vetted ripgrep is available (never downloads)', async () => {
    const spawn = fakeSpawn('');
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port, { resolveRgPath: () => null }));
    await expect(execute('id', { pattern: 'x' }, undefined, undefined, CTX)).rejects.toThrow(/not available/);
    expect(spawn.calls).toHaveLength(0);
  });

  it('reports a path that is not found', async () => {
    const spawn = fakeSpawn('');
    const execute = buildSupervisedGrepExecute(
      '/work',
      deps(spawn.port, { isDirectory: async () => { throw new Error('ENOENT'); } }),
    );
    await expect(execute('id', { pattern: 'x', path: 'missing' }, undefined, undefined, CTX)).rejects.toThrow(/Path not found/);
  });

  it('surfaces a real ripgrep failure (exit code 2)', async () => {
    const spawn = fakeSpawn('', { exitCode: 2 });
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    await expect(execute('id', { pattern: '[' }, undefined, undefined, CTX)).rejects.toThrow(/exited with code 2/);
  });

  it('treats cancellation as an abort', async () => {
    const spawn = fakeSpawn('', { cancelled: true });
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    await expect(execute('id', { pattern: 'x' }, undefined, undefined, CTX)).rejects.toThrow(/aborted/);
  });

  it('honours an already-aborted signal without spawning', async () => {
    const spawn = fakeSpawn('');
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    const controller = new AbortController();
    controller.abort();
    await expect(execute('id', { pattern: 'x' }, controller.signal, undefined, CTX)).rejects.toThrow(/aborted/);
    expect(spawn.calls).toHaveLength(0);
  });

  it('decodes base64 bytes for non-UTF-8 matches', async () => {
    const event = JSON.stringify({ type: 'match', data: { path: { text: 'a.ts' }, lines: { bytes: Buffer.from('caf\u00e9').toString('base64') }, line_number: 1 } });
    const spawn = fakeSpawn(event);
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port));
    const result = await execute('id', { pattern: 'x' }, undefined, undefined, CTX);
    expect(firstText(result.content)).toBe('a.ts:1: caf\u00e9');
  });

  it('times out honestly', async () => {
    const spawn = fakeSpawn('', { timedOut: true });
    const execute = buildSupervisedGrepExecute('/work', deps(spawn.port, { timeoutMs: 5_000 }));
    await expect(execute('id', { pattern: 'x' }, undefined, undefined, CTX)).rejects.toThrow(/timed out/);
  });
});
