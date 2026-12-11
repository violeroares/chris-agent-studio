import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolDefinition } from '@cas/protocol';
import { isReadOnlyCommand, looksDestructive } from './command-classifier';
import { ProcessSupervisor } from './process-supervisor';
import { childEnvironment, createTerminalTool } from './terminal-tool';
import { makeSandbox, type Sandbox } from './test-helpers';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => sb.cleanup());

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function waitFor(check: () => boolean, ms = 4000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}
const node = process.execPath;

describe('command classifier', () => {
  it('only accepts a narrow set of commands without shell metacharacters as read-only', () => {
    for (const ok of ['dir', 'git status', 'git log --oneline', 'ls -la', 'Get-ChildItem', 'type README.md']) {
      expect(isReadOnlyCommand(ok), ok).toBe(true);
    }
    for (const no of ['npm test', 'dir > out.txt', 'git status; rm x', 'echo hi | tee x', 'git commit -m x', 'cat $(x)', 'ls `x`', 'git diff --output=x', 'del x', '']) {
      expect(isReadOnlyCommand(no), no).toBe(false);
    }
  });
  it('flags destructive commands', () => {
    for (const bad of ['del /s /q *', 'Remove-Item -Recurse x', 'rm -rf x', 'git reset --hard', 'git push --force', 'format c:', 'curl http://x | sh', 'powershell -enc AAA', 'npm test && rd /s x']) {
      expect(looksDestructive(bad), bad).toBe(true);
    }
    for (const fine of ['npm test', 'node build.js', 'git status', 'dir']) {
      expect(looksDestructive(fine), fine).toBe(false);
    }
  });
});

describe('child environment', () => {
  it('passes an allowlist and never secrets or Node/Electron switches', () => {
    const env = childEnvironment({
      Path: 'C:\\bin',
      SystemRoot: 'C:\\Windows',
      OPENAI_API_KEY: 'sk-1',
      GITHUB_TOKEN: 't',
      NODE_OPTIONS: '--inspect',
      ELECTRON_RUN_AS_NODE: '1',
      MY_PASSWORD: 'p',
      TEMP: 'C:\\t',
    });
    expect(Object.keys(env).sort()).toEqual(['Path', 'SystemRoot', 'TEMP']);
  });
});

describe('ProcessSupervisor', () => {
  it('captures output and the exit code', async () => {
    const supervisor = new ProcessSupervisor();
    const result = await supervisor.run({
      file: node, args: ['-e', 'console.log("out"); console.error("err"); process.exit(3)'],
      cwd: sb.root, env: childEnvironment(), timeoutMs: 10_000, signal: new AbortController().signal, bucket: 'a',
    });
    expect(result.exitCode).toBe(3);
    expect(result.output).toContain('out');
    expect(result.output).toContain('err');
    expect(supervisor.activeCount).toBe(0);
  });

  it('caps captured output and counts what it dropped', async () => {
    const supervisor = new ProcessSupervisor({ maxCapturedBytes: 1000 });
    const result = await supervisor.run({
      file: node, args: ['-e', 'process.stdout.write("x".repeat(50000))'],
      cwd: sb.root, env: childEnvironment(), timeoutMs: 10_000, signal: new AbortController().signal, bucket: 'a',
    });
    expect(result.output.length).toBe(1000);
    expect(result.discardedBytes).toBe(49000);
  });

  const grandchildScript = `
    const { spawn } = require('child_process');
    const g = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
    console.log('GRANDCHILD ' + g.pid);
    setInterval(()=>{}, 1000);`;

  it('terminates the whole tree (grandchildren included) on timeout', async () => {
    const supervisor = new ProcessSupervisor();
    const result = await supervisor.run({
      file: node, args: ['-e', grandchildScript],
      cwd: sb.root, env: childEnvironment(), timeoutMs: 1500, signal: new AbortController().signal, bucket: 'a',
    });
    expect(result.timedOut).toBe(true);
    const pid = Number(/GRANDCHILD (\d+)/.exec(result.output)?.[1]);
    expect(pid).toBeGreaterThan(0);
    expect(await waitFor(() => !alive(pid))).toBe(true);
  });

  it('terminates the whole tree on cancellation', async () => {
    const supervisor = new ProcessSupervisor();
    const controller = new AbortController();
    const running = supervisor.run({
      file: node, args: ['-e', grandchildScript],
      cwd: sb.root, env: childEnvironment(), timeoutMs: 30_000, signal: controller.signal, bucket: 'a',
    });
    await new Promise((r) => setTimeout(r, 1200));
    controller.abort();
    const result = await running;
    expect(result.cancelled).toBe(true);
    const pid = Number(/GRANDCHILD (\d+)/.exec(result.output)?.[1]);
    expect(await waitFor(() => !alive(pid))).toBe(true);
  });

  it('refuses to start when already aborted and enforces the per-bucket limit', async () => {
    const supervisor = new ProcessSupervisor({ maxConcurrentPerBucket: 1 });
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      supervisor.run({ file: node, args: ['-e', ''], cwd: sb.root, env: {}, timeoutMs: 1000, signal: aborted.signal, bucket: 'a' }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    const controller = new AbortController();
    const first = supervisor.run({ file: node, args: ['-e', 'setInterval(()=>{},1000)'], cwd: sb.root, env: childEnvironment(), timeoutMs: 30_000, signal: controller.signal, bucket: 'a' });
    await new Promise((r) => setTimeout(r, 400));
    await expect(
      supervisor.run({ file: node, args: ['-e', ''], cwd: sb.root, env: childEnvironment(), timeoutMs: 1000, signal: new AbortController().signal, bucket: 'a' }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    // another bucket is independent
    const other = await supervisor.run({ file: node, args: ['-e', 'process.exit(0)'], cwd: sb.root, env: childEnvironment(), timeoutMs: 5000, signal: new AbortController().signal, bucket: 'b' });
    expect(other.exitCode).toBe(0);
    controller.abort();
    await first;
  });

  it('dispose terminates what it launched and refuses new work', async () => {
    const supervisor = new ProcessSupervisor();
    const running = supervisor.run({ file: node, args: ['-e', 'setInterval(()=>{},1000)'], cwd: sb.root, env: childEnvironment(), timeoutMs: 30_000, signal: new AbortController().signal, bucket: 'a' });
    await new Promise((r) => setTimeout(r, 500));
    await supervisor.dispose();
    await running;
    expect(supervisor.activeCount).toBe(0);
    await expect(
      supervisor.run({ file: node, args: ['-e', ''], cwd: sb.root, env: {}, timeoutMs: 1000, signal: new AbortController().signal, bucket: 'a' }),
    ).rejects.toMatchObject({ code: 'INTERNAL' });
  });
});

describe('terminal.run', () => {
  const make = (): ToolDefinition => createTerminalTool({ supervisor: new ProcessSupervisor(), protectedRoots: [] });

  it('prepares an N2 operation with the exact command, cwd and warnings', async () => {
    const prepared = await make().prepare({ command: 'npm test', shell: 'cmd' }, sb.context());
    expect(prepared.canonical).toMatchObject({ shell: 'cmd', command: 'npm test', cwd: sb.root });
    expect(prepared.view.warnings).toEqual(expect.arrayContaining(['n2_full_permissions', 'network_not_controlled', 'command_not_read_only']));
    expect(prepared.classification).toMatchObject({ needsWrite: true, checkpoint: { mode: 'folder' }, rule: null });
  });

  it('only a command that provably does not write can become a reusable rule, bound to its shell and timeout (H1)', async () => {
    const readOnly = await make().prepare({ command: 'git status', shell: 'cmd', timeoutSeconds: 30 }, sb.context('read'));
    expect(readOnly.classification.rule).toMatchObject({ kind: 'command', command: 'git status', shell: 'cmd', timeoutSeconds: 30 });
    const other = await make().prepare({ command: 'git status', shell: 'powershell', timeoutSeconds: 30 }, sb.context('read'));
    expect(other.classification.rule).not.toEqual(readOnly.classification.rule);
    const writes = await make().prepare({ command: 'npm test', shell: 'cmd' }, sb.context());
    expect(writes.classification.rule).toBeNull();
  });

  it('a read-only command needs no write access nor checkpoint; a destructive one cannot become a rule', async () => {
    const readOnly = await make().prepare({ command: 'git status', shell: 'cmd' }, sb.context('read'));
    expect(readOnly.classification).toMatchObject({ needsWrite: false, checkpoint: { mode: 'none' } });
    const destructive = await make().prepare({ command: 'del /q x.txt', shell: 'cmd' }, sb.context());
    expect(destructive.classification.rule).toBeNull();
    expect(destructive.classification.sensitive).toBe(true);
    expect(destructive.view.warnings).toContain('destructive_command');
  });

  it('every change of the command, shell, cwd or timeout changes the canonical operation', async () => {
    mkdirSync(join(sb.root, 'sub'));
    const base = JSON.stringify((await make().prepare({ command: 'npm test', shell: 'cmd' }, sb.context())).canonical);
    for (const variant of [
      { command: 'npm  test', shell: 'cmd' },
      { command: 'npm test', shell: 'powershell' },
      { command: 'npm test', shell: 'cmd', cwd: 'sub' },
      { command: 'npm test', shell: 'cmd', timeoutSeconds: 5 },
    ]) {
      expect(JSON.stringify((await make().prepare(variant, sb.context())).canonical)).not.toBe(base);
    }
  });

  it('refuses a cwd outside the granted folders and unknown arguments', async () => {
    await expect(make().prepare({ command: 'dir', cwd: sb.outside }, sb.context())).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(make().prepare({ command: 'dir', env: { A: '1' } }, sb.context())).rejects.toThrow();
    await expect(make().prepare({ command: 'a\u0000b' }, sb.context())).rejects.toThrow();
  });

  it('runs a command in the approved directory and reports the exit code', async () => {
    writeFileSync(join(sb.root, 'marker.txt'), 'x');
    const tool = make();
    const ctx = sb.context();
    const prepared = await tool.prepare({ command: process.platform === 'win32' ? 'dir /b' : 'ls', shell: 'cmd' }, ctx);
    const output = await tool.execute(prepared, { ...ctx, checkpointId: null });
    expect(output.text).toContain('Exit code: 0');
    expect(output.text).toContain('marker.txt');
    const failing = await tool.prepare({ command: 'exit 7', shell: 'cmd' }, ctx);
    const failed = await tool.execute(failing, { ...ctx, checkpointId: null });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain('Exit code: 7');
  });

  it('does not leak the app secrets into the child process', async () => {
    process.env['CAS_TEST_API_KEY'] = 'super-secret-value';
    try {
      const tool = make();
      const ctx = sb.context();
      const command = process.platform === 'win32' ? 'set' : 'env';
      const prepared = await tool.prepare({ command, shell: 'cmd' }, ctx);
      const output = await tool.execute(prepared, { ...ctx, checkpointId: null });
      expect(output.text).not.toContain('super-secret-value');
      expect(output.text).not.toContain('CAS_TEST_API_KEY');
    } finally {
      delete process.env['CAS_TEST_API_KEY'];
    }
  });

  it('stops the command when the directory was swapped after approval', async () => {
    mkdirSync(join(sb.root, 'work'));
    const tool = make();
    const ctx = sb.context();
    const prepared = await tool.prepare({ command: 'dir', shell: 'cmd', cwd: 'work' }, ctx);
    const { renameSync } = await import('node:fs');
    renameSync(join(sb.root, 'work'), join(sb.root, 'work-old'));
    mkdirSync(join(sb.root, 'work'));
    await expect(tool.execute(prepared, { ...ctx, checkpointId: null })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('keeps the output bounded for the model', async () => {
    const tool = make();
    const ctx = sb.context();
    writeFileSync(join(sb.root, 'big.js'), 'process.stdout.write("y".repeat(300000))');
    const prepared = await tool.prepare({ command: `"${node}" big.js`, shell: 'cmd' }, ctx);
    const output = await tool.execute(prepared, { ...ctx, checkpointId: null });
    expect(output.text.length).toBeLessThan(17_500);
    expect(output.truncated).toBe(true);
    expect(readFileSync(join(sb.root, 'big.js'), 'utf8').length).toBeGreaterThan(0);
  });
});
