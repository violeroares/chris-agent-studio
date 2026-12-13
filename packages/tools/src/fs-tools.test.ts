import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolContext, ToolDefinition } from '@cas/protocol';
import { createFileTools } from './fs-tools';
import { sha256Hex } from './util';
import { makeSandbox, tryLink, type Sandbox } from './test-helpers';

let sb: Sandbox;
let tools: Record<string, ToolDefinition>;
beforeEach(() => {
  sb = makeSandbox();
  tools = Object.fromEntries(createFileTools({ protectedRoots: [] }).map((tool) => [tool.name, tool]));
});
afterEach(() => sb.cleanup());

async function run(name: string, input: unknown, ctx: ToolContext = sb.context()) {
  const tool = tools[name] as ToolDefinition;
  const prepared = await tool.prepare(input, ctx);
  const output = await tool.execute(prepared, { ...ctx, checkpointId: null });
  return { prepared, output };
}

describe('fs.read_file', () => {
  it('returns the content with its hash and classifies as a non-sensitive read', async () => {
    const file = sb.write('src/a.ts', 'line1\nline2\nline3\n');
    const { prepared, output } = await run('fs.read_file', { path: 'src/a.ts' });
    expect(output.text).toContain(sha256Hex(readFileSync(file)));
    expect(output.text).toContain('line2');
    expect(prepared.classification).toMatchObject({ needsWrite: false, protected: false, access: 'read' });
    expect(prepared.canonical['path']).toBe(file);
  });

  it('pages by lines', async () => {
    sb.write('long.txt', Array.from({ length: 10 }, (_, i) => `l${i + 1}`).join('\n'));
    const { output } = await run('fs.read_file', { path: 'long.txt', startLine: 3, maxLines: 2 });
    expect(output.text).toContain('l3\nl4');
    expect(output.text).not.toContain('l5\n');
    expect(output.truncated).toBe(true);
  });

  it('cuts a large file at a line and says where to go on, so nothing is lost unsaid', async () => {
    sb.write('large.txt', Array.from({ length: 1000 }, (_, i) => `l${i + 1} ${'x'.repeat(60)}`).join('\n'));
    const first = (await run('fs.read_file', { path: 'large.txt' })).output;
    expect(first.text.length).toBeLessThan(23_000);
    const next = Number(/continue with startLine (\d+)/.exec(first.text)![1]);
    expect(first.text).toContain(`\nl${next - 1} `);
    const second = (await run('fs.read_file', { path: 'large.txt', startLine: next })).output;
    expect(second.text).toContain(`\nl${next} `);
  });

  it('refuses binary files and oversized files', async () => {
    writeFileSync(join(sb.root, 'b.bin'), Buffer.from([1, 2, 0, 3]));
    await expect(run('fs.read_file', { path: 'b.bin' })).rejects.toThrow(/binary/);
    writeFileSync(join(sb.root, 'big.txt'), 'x'.repeat(2 * 1024 * 1024 + 1));
    await expect(run('fs.read_file', { path: 'big.txt' })).rejects.toThrow(/limit/);
  });

  it('marks .env as sensitive: never covered by a standing rule', async () => {
    sb.write('.env', 'TOKEN=abc');
    const prepared = await (tools['fs.read_file'] as ToolDefinition).prepare({ path: '.env' }, sb.context());
    expect(prepared.classification.protected).toBe(true);
    expect(prepared.view.warnings).toContain('sensitive_file');
  });

  it('rejects unknown arguments and wrong types (strict schema)', async () => {
    sb.write('a.txt', 'x');
    await expect(run('fs.read_file', { path: 'a.txt', sneaky: true })).rejects.toThrow();
    await expect(run('fs.read_file', { path: 42 })).rejects.toThrow();
  });

  it('cannot read outside the grant, through a junction, or the excluded folders', async () => {
    writeFileSync(join(sb.outside, 's.txt'), 'secret');
    await expect(run('fs.read_file', { path: join(sb.outside, 's.txt') })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(run('fs.read_file', { path: '../outside/s.txt' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    if (tryLink(sb.outside, join(sb.root, 'j'), 'junction')) {
      await expect(run('fs.read_file', { path: 'j/s.txt' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    }
    sb.write('.ssh/id_rsa', 'KEY');
    await expect(run('fs.read_file', { path: '.ssh/id_rsa' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('fs.list', () => {
  it('lists, hides excluded entries and never follows links', async () => {
    sb.write('src/a.ts', 'x');
    sb.write('.ssh/k', 'k');
    sb.write('README.md', 'r');
    writeFileSync(join(sb.outside, 's.txt'), 'secret');
    const linked = tryLink(sb.outside, join(sb.root, 'jump'), 'junction');
    const { output } = await run('fs.list', {});
    expect(output.text).toContain('d src/');
    expect(output.text).toContain('f README.md');
    expect(output.text).not.toContain('.ssh');
    if (linked) {
      expect(output.text).toContain('jump  (link, not followed)');
      expect(output.text).not.toContain('s.txt');
    }
  });

  it('recurses and skips .git and node_modules', async () => {
    sb.write('a/b/c.txt', 'x');
    sb.write('node_modules/p/index.js', 'x');
    sb.write('.git/HEAD', 'x');
    const { output } = await run('fs.list', { recursive: true });
    expect(output.text).toContain('a/b/c.txt');
    expect(output.text).not.toContain('index.js');
    expect(output.text).not.toContain('HEAD');
  });

  it('truncates and says so', async () => {
    for (let i = 0; i < 12; i += 1) sb.write(`f${i}.txt`, 'x');
    const { output } = await run('fs.list', { maxEntries: 5 });
    expect(output.text).toContain('more than 5 entries');
  });
});

describe('fs.search', () => {
  it('finds literal text, honours glob and skips binaries, sensitive files and links', async () => {
    sb.write('src/a.ts', 'const needle = 1;\n');
    sb.write('src/b.md', 'needle in docs\n');
    sb.write('.env', 'needle=secret\n');
    writeFileSync(join(sb.root, 'bin.dat'), Buffer.from([0, 110, 101, 101, 100, 108, 101]));
    writeFileSync(join(sb.outside, 'o.txt'), 'needle outside');
    tryLink(sb.outside, join(sb.root, 'jump'), 'junction');
    const all = await run('fs.search', { query: 'needle' });
    expect(all.output.text).toContain('src/a.ts:1');
    expect(all.output.text).toContain('src/b.md:1');
    expect(all.output.text).not.toContain('.env');
    expect(all.output.text).not.toContain('bin.dat');
    expect(all.output.text).not.toContain('outside');
    const onlyTs = await run('fs.search', { query: 'needle', glob: '*.ts' });
    expect(onlyTs.output.text).toContain('a.ts');
    expect(onlyTs.output.text).not.toContain('b.md');
  });

  it('treats the query literally (no regular expressions)', async () => {
    sb.write('a.txt', 'a.*b\naxxb\n');
    const { output } = await run('fs.search', { query: 'a.*b' });
    expect(output.text).toContain('1 match');
  });

  it('is cancellable', async () => {
    for (let i = 0; i < 30; i += 1) sb.write(`d${i}/f.txt`, 'needle');
    const controller = new AbortController();
    controller.abort();
    await expect(run('fs.search', { query: 'needle' }, sb.context('write', controller.signal))).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('fs.write_file', () => {
  it('creates a file atomically and reports the hash; no temp files remain', async () => {
    const { output, prepared } = await run('fs.write_file', { path: 'new.txt', content: 'hello' });
    expect(readFileSync(join(sb.root, 'new.txt'), 'utf8')).toBe('hello');
    expect(output.effectHash).toBe(sha256Hex('hello'));
    expect(readdirSync(sb.root).filter((n) => n.includes('.tmp'))).toEqual([]);
    expect(prepared.classification).toMatchObject({ needsWrite: true, access: 'edit', checkpoint: { mode: 'files' } });
    expect(prepared.view.warnings).toContain('creates_file');
  });

  it('requires the hash of what was read to replace an existing file', async () => {
    const file = sb.write('a.txt', 'old');
    await expect(run('fs.write_file', { path: 'a.txt', content: 'new' })).rejects.toThrow(/expectedSha256/);
    await expect(run('fs.write_file', { path: 'a.txt', content: 'new', expectedSha256: sha256Hex('other') })).rejects.toThrow(/does not match/);
    expect(readFileSync(file, 'utf8')).toBe('old');
    await run('fs.write_file', { path: 'a.txt', content: 'new', expectedSha256: sha256Hex('old') });
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  it('the digest changes with any byte of the content or the path', async () => {
    const tool = tools['fs.write_file'] as ToolDefinition;
    const a = await tool.prepare({ path: 'x.txt', content: 'abc' }, sb.context());
    const b = await tool.prepare({ path: 'x.txt', content: 'abd' }, sb.context());
    const c = await tool.prepare({ path: 'y.txt', content: 'abc' }, sb.context());
    expect(JSON.stringify(a.canonical)).not.toBe(JSON.stringify(b.canonical));
    expect(JSON.stringify(a.canonical)).not.toBe(JSON.stringify(c.canonical));
  });

  it('aborts if the file changed between approval and execution', async () => {
    const file = sb.write('a.txt', 'old');
    const tool = tools['fs.write_file'] as ToolDefinition;
    const ctx = sb.context();
    const prepared = await tool.prepare({ path: 'a.txt', content: 'new', expectedSha256: sha256Hex('old') }, ctx);
    writeFileSync(file, 'changed by someone else');
    await expect(tool.execute(prepared, { ...ctx, checkpointId: null })).rejects.toThrow(/changed/);
    expect(readFileSync(file, 'utf8')).toBe('changed by someone else');
  });

  it('aborts if the file was replaced (identity) after preparation', async () => {
    const file = sb.write('a.txt', 'old');
    const tool = tools['fs.write_file'] as ToolDefinition;
    const ctx = sb.context();
    const prepared = await tool.prepare({ path: 'a.txt', content: 'new', expectedSha256: sha256Hex('old') }, ctx);
    writeFileSync(join(sb.root, 'swap.txt'), 'old');
    const { renameSync, rmSync } = await import('node:fs');
    rmSync(file);
    renameSync(join(sb.root, 'swap.txt'), file);
    await expect(tool.execute(prepared, { ...ctx, checkpointId: null })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('does not create a file that appeared meanwhile', async () => {
    const tool = tools['fs.write_file'] as ToolDefinition;
    const ctx = sb.context();
    const prepared = await tool.prepare({ path: 'race.txt', content: 'mine' }, ctx);
    writeFileSync(join(sb.root, 'race.txt'), 'theirs');
    await expect(tool.execute(prepared, { ...ctx, checkpointId: null })).rejects.toBeTruthy();
    expect(readFileSync(join(sb.root, 'race.txt'), 'utf8')).toBe('theirs');
  });

  it('leaves the original untouched when cancelled before the replacement', async () => {
    const file = sb.write('a.txt', 'old');
    const controller = new AbortController();
    const tool = tools['fs.write_file'] as ToolDefinition;
    const ctx = sb.context('write', controller.signal);
    const prepared = await tool.prepare({ path: 'a.txt', content: 'new', expectedSha256: sha256Hex('old') }, ctx);
    controller.abort();
    await expect(tool.execute(prepared, { ...ctx, checkpointId: null })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(readFileSync(file, 'utf8')).toBe('old');
    expect(readdirSync(sb.root).filter((n) => n.includes('.tmp'))).toEqual([]);
  });

  it('writing through a hardlink replaces the name, never the shared data; and asks as sensitive', async () => {
    const shared = join(sb.outside, 'shared.txt');
    writeFileSync(shared, 'shared');
    try {
      linkSync(shared, join(sb.root, 'hard.txt'));
    } catch {
      return;
    }
    const tool = tools['fs.write_file'] as ToolDefinition;
    const prepared = await tool.prepare({ path: 'hard.txt', content: 'x', expectedSha256: sha256Hex('shared') }, sb.context());
    expect(prepared.classification.protected).toBe(true);
    expect(prepared.view.warnings).toContain('hardlink');
    await tool.execute(prepared, { ...sb.context(), checkpointId: null });
    expect(readFileSync(shared, 'utf8')).toBe('shared');
  });

  it('refuses read-only intent paths: outside, .git and junctions', async () => {
    await expect(run('fs.write_file', { path: join(sb.outside, 'x.txt'), content: 'x' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    sb.write('.git/HEAD', 'ref');
    await expect(run('fs.write_file', { path: '.git/HEAD', content: 'x', expectedSha256: sha256Hex('ref') })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    if (tryLink(sb.outside, join(sb.root, 'j'), 'junction')) {
      await expect(run('fs.write_file', { path: 'j/x.txt', content: 'x' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(existsSync(join(sb.outside, 'x.txt'))).toBe(false);
    }
  });

  it('creates missing directories only when asked', async () => {
    await expect(run('fs.write_file', { path: 'a/b/c.txt', content: 'x' })).rejects.toBeTruthy();
    await run('fs.write_file', { path: 'a/b/c.txt', content: 'x', createDirectories: true });
    expect(readFileSync(join(sb.root, 'a', 'b', 'c.txt'), 'utf8')).toBe('x');
  });

  it('limits the size of the content', async () => {
    await expect(run('fs.write_file', { path: 'big.txt', content: 'x'.repeat(1024 * 1024 + 1) })).rejects.toThrow();
  });
});

describe('fs.edit', () => {
  it('replaces one exact occurrence', async () => {
    const file = sb.write('a.ts', 'let a = 1;\nlet b = 2;\n');
    await run('fs.edit', { path: 'a.ts', oldText: 'let b = 2;', newText: 'let b = 3;', expectedSha256: sha256Hex('let a = 1;\nlet b = 2;\n') });
    expect(readFileSync(file, 'utf8')).toBe('let a = 1;\nlet b = 3;\n');
  });

  it('rejects zero or several matches and a stale hash', async () => {
    const original = 'x\nx\n';
    sb.write('a.txt', original);
    const hash = sha256Hex(original);
    await expect(run('fs.edit', { path: 'a.txt', oldText: 'y', newText: 'z', expectedSha256: hash })).rejects.toThrow(/not found/);
    await expect(run('fs.edit', { path: 'a.txt', oldText: 'x', newText: 'z', expectedSha256: hash })).rejects.toThrow(/2 times/);
    await expect(run('fs.edit', { path: 'a.txt', oldText: 'x', newText: 'z', expectedSha256: sha256Hex('stale') })).rejects.toThrow(/does not match/);
    await run('fs.edit', { path: 'a.txt', oldText: 'x', newText: 'z', expectedSha256: hash, replaceAll: true });
    expect(readFileSync(join(sb.root, 'a.txt'), 'utf8')).toBe('z\nz\n');
  });

  it('applies several changes of one file in one call, in order, all or none', async () => {
    const original = 'one\ntwo\nthree\n';
    const file = sb.write('m.txt', original);
    const hash = sha256Hex(original);
    const first = { path: 'm.txt', oldText: 'one', newText: 'uno', expectedSha256: hash };
    await expect(run('fs.edit', { ...first, moreEdits: [{ oldText: 'missing', newText: 'x' }] })).rejects.toThrow(/edit 2 of 2 \(nothing was changed\)/);
    expect(readFileSync(file, 'utf8')).toBe(original);
    const { prepared } = await run('fs.edit', { ...first, moreEdits: [{ oldText: 'uno\ntwo', newText: 'uno\ndos' }, { oldText: 'three', newText: 'tres' }] });
    expect(readFileSync(file, 'utf8')).toBe('uno\ndos\ntres\n');
    expect(prepared.view.preview).toContain('+ uno');
    expect(prepared.view.preview).toContain('+ tres');
    expect(prepared.canonical['replacements']).toBe(3);
  });

  it('shows both sides of a single change whole when they fit', async () => {
    sb.write('long.txt', 'a');
    const { prepared } = await run('fs.edit', { path: 'long.txt', oldText: 'a', newText: 'n\n'.repeat(19) + 'end', expectedSha256: sha256Hex('a') });
    expect(prepared.view.preview).toContain('+ end');
    expect(prepared.view.preview).not.toContain('cut here');
  });

  it('keeps both sides in view and says what it cuts', async () => {
    const old = 'o'.repeat(20_000);
    sb.write('wide.txt', old);
    const added = `THE_NEW_TEXT\n${'n\n'.repeat(10_000)}`;
    const { prepared } = await run('fs.edit', { path: 'wide.txt', oldText: old, newText: added, expectedSha256: sha256Hex(old) });
    const preview = prepared.view.preview!;
    expect(preview).toContain('+ THE_NEW_TEXT');
    expect(preview).toMatch(/- \[cut here: \d+ more characters in 1 line not shown\]/);
    expect(preview).toMatch(/\+ \[cut here: \d+ more characters in \d+ lines not shown\]/);
    expect(preview.length).toBeLessThanOrEqual(8_000);
  });

  it('takes a batch only if the approval can show every change whole', async () => {
    const original = 'a\nb\n';
    const file = sb.write('big.txt', original);
    const hidden = `${'x'.repeat(100)}\n`.repeat(20) + 'LAST_LINE';
    const edit = { path: 'big.txt', oldText: 'a', newText: hidden, expectedSha256: sha256Hex(original) };
    const { prepared } = await run('fs.edit', { ...edit, moreEdits: [{ oldText: 'b', newText: 'B' }] });
    expect(prepared.view.preview).toContain('LAST_LINE');
    sb.write('big.txt', original);
    await expect(run('fs.edit', { ...edit, newText: 'y'.repeat(9_000), moreEdits: [{ oldText: 'b', newText: 'B' }] })).rejects.toThrow(/do not fit in one approval/);
    expect(readFileSync(file, 'utf8')).toBe(original);
  });

  it('tells apart two batches that differ only in a later change', async () => {
    const original = 'a b c';
    sb.write('i.txt', original);
    const tool = tools['fs.edit'] as ToolDefinition;
    const intent = async (last: string): Promise<unknown> =>
      (await tool.prepare({ path: 'i.txt', oldText: 'a', newText: 'A', expectedSha256: sha256Hex(original), moreEdits: [{ oldText: 'b', newText: last }] }, sb.context())).canonical['intentSha256'];
    expect(await intent('B')).not.toBe(await intent('BB'));
  });

  it('matches CRLF files when the model wrote LF', async () => {
    const original = 'a\r\nb\r\n';
    const file = sb.write('crlf.txt', original);
    await run('fs.edit', { path: 'crlf.txt', oldText: 'a\nb', newText: 'a\nc', expectedSha256: sha256Hex(original) });
    expect(readFileSync(file, 'utf8')).toBe('a\r\nc\r\n');
  });

  it('does not treat $ patterns in the replacement as special', async () => {
    const original = 'price';
    const file = sb.write('p.txt', original);
    await run('fs.edit', { path: 'p.txt', oldText: 'price', newText: '$& and $1', expectedSha256: sha256Hex(original) });
    expect(readFileSync(file, 'utf8')).toBe('$& and $1');
  });

  it('reconcile tells what happened after a crash by looking at the real file', async () => {
    const original = 'one';
    sb.write('r.txt', original);
    const tool = tools['fs.edit'] as ToolDefinition;
    const ctx = sb.context();
    const prepared = await tool.prepare({ path: 'r.txt', oldText: 'one', newText: 'two', expectedSha256: sha256Hex(original) }, ctx);
    expect(await tool.reconcile?.(prepared.canonical, ctx.folders)).toBe('failed');
    await tool.execute(prepared, { ...ctx, checkpointId: null });
    expect(await tool.reconcile?.(prepared.canonical, ctx.folders)).toBe('succeeded');
    writeFileSync(join(sb.root, 'r.txt'), 'three');
    expect(await tool.reconcile?.(prepared.canonical, ctx.folders)).toBe('unknown');
  });
});

describe('isolation', () => {
  it('a second project cannot reach the first one\'s files', async () => {
    sb.write('a.txt', 'mine');
    const other = makeSandbox();
    try {
      await expect(
        run('fs.read_file', { path: join(sb.root, 'a.txt') }, other.context()),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    } finally {
      other.cleanup();
    }
    mkdirSync(join(sb.root, 'keep'), { recursive: true });
  });
});

describe('the whole change behind a cut approval', () => {
  it('is there for an edit and a write that do not fit, and only then', async () => {
    const tool = (name: string) => tools[name] as ToolDefinition;
    const old = 'o'.repeat(20_000);
    sb.write('w.txt', old);
    const edit = await tool('fs.edit').prepare({ path: 'w.txt', oldText: old, newText: `n\nEND-OF-EDIT`, expectedSha256: sha256Hex(old) }, sb.context());
    expect(edit.view.previewTruncated).toBe(true);
    expect(edit.fullPreview).toContain(old);
    expect(edit.fullPreview).toContain('+ END-OF-EDIT');
    const content = `${'line\n'.repeat(60)}END-OF-FILE`;
    const write = await tool('fs.write_file').prepare({ path: 'n.txt', content }, sb.context());
    expect(write.view.previewTruncated).toBe(true);
    expect(write.view.preview).not.toContain('END-OF-FILE');
    expect(write.fullPreview).toBe(content);
    const small = await tool('fs.write_file').prepare({ path: 's.txt', content: 'x' }, sb.context());
    expect(small.fullPreview).toBeUndefined();
    expect(small.view.previewTruncated).toBeUndefined();
  });
});
