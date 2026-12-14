import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PermissionLayer } from '@cas/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** 0.0.8 (ADR-108): in bypass, hours of ordinary development work never wait for the user. */
afterEach(runCleanups);

const FAILING = "require('node:test')('v', () => require('node:assert').equal(require('./v.js'), 2));\n";

async function workspace(layer: PermissionLayer) {
  const folder = tempDir();
  writeFileSync(join(folder, 'v.js'), 'module.exports = 1;\n');
  writeFileSync(join(folder, 'v.test.js'), FAILING);
  writeFileSync(join(folder, 'check.js'), 'process.exit(require("./v.js") === 2 ? 0 : 1);\n');
  const script: Step[] = [];
  const ctx = await setup({ confirmPermissions: true, script });
  const { project, thread, folderId } = await ctx.project(folder, 'write');
  await ctx.call('permissions.setSettings', { scope: 'project', targetId: project.id, layer });
  const approvals = ctx.answerApprovals('deny');
  let next = 0;
  const id = (): string => `c${String((next += 1))}`;
  const run =
    (command: string): Step =>
    () =>
      useTool(id(), 'bash', { command });
  const edit =
    (from: string, to: string): Step =>
    () =>
      useTool(id(), 'edit', { path: 'v.js', edits: [{ oldText: from, newText: to }] });
  const send = async (threadId: string, text: string, ...steps: Step[]) => {
    script.push(...steps, () => say('done'));
    return ctx.runUntilSettled(threadId, text);
  };
  return {
    ctx,
    folder,
    folderId,
    project,
    thread,
    approvals,
    run,
    edit,
    send,
    asked: () => approvals.map((a) => a.view.target),
  };
}

/** A development cycle with everything that made 0.0.5 ask: toggled edits and repeated commands. */
type Made = Awaited<ReturnType<typeof workspace>>;
const cycle = ({ edit, run }: Made): Step[] => [
  run('node --test'),
  run('node check.js'),
  run('cmd /c "set CAS_PROBE=1&& node --test" 2>&1 | Select-Object -Last 20'),
  edit('= 1', '= 3'),
  run('node --test'),
  edit('= 3', '= 2'),
  run('node --test'),
  edit('= 2', '= 3'),
  edit('= 3', '= 2'),
  run('node --test'),
  run('node --test'),
  run('cmd /c "set CAS_PROBE=1&& node --test" 2>&1 | Select-Object -Last 20'),
];

describe.skipIf(process.platform !== 'win32')('bypass: a development cycle runs on its own', () => {
  it('edits, reverts, tests, fixes and retests without one approval', async () => {
    const made = await workspace({ mode: 'bypass' });
    expect((await made.send(made.thread.id, 'fix it', ...cycle(made))).status).toBe('completed');
    expect(made.asked()).toEqual([]);
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 2;\n');
    const calls = await made.ctx.toolCalls(made.thread.id);
    expect(calls.filter((call) => call.status === 'denied')).toEqual([]);
  }, 120_000);

  it('keeps running after the app restarts and in another conversation and agent', async () => {
    const made = await workspace({ mode: 'bypass' });
    await made.send(made.thread.id, 'fix it', ...cycle(made));
    await made.ctx.restart();
    const approvals = made.ctx.answerApprovals('deny');
    const { agent } = await made.ctx.call<{ agent: { id: string } }>('agents.create', {
      name: 'other',
      instructions: '',
    });
    const { thread } = await made.ctx.call<{ thread: { id: string } }>('threads.create', {
      projectId: made.project.id,
      agentId: agent.id,
    });
    writeFileSync(join(made.folder, 'v.js'), 'module.exports = 1;\n');
    await made.send(made.thread.id, 'once more', ...cycle(made));
    writeFileSync(join(made.folder, 'v.js'), 'module.exports = 1;\n');
    await made.send(thread.id, 'fix it', ...cycle(made));
    expect([...made.asked(), ...approvals.map((a) => a.view.target)]).toEqual([]);
  }, 180_000);

  it('runs a repeated command again, as many times as asked for', async () => {
    const made = await workspace({ mode: 'bypass' });
    writeFileSync(join(made.folder, 'append.js'), "require('node:fs').appendFileSync('log.txt', 'x');\n");
    await made.send(
      made.thread.id,
      'log',
      made.run('node append.js'),
      made.run('node append.js'),
      made.run('node append.js'),
    );
    expect(made.asked()).toEqual([]);
    expect(readFileSync(join(made.folder, 'log.txt'), 'utf8')).toBe('xxx');
  }, 60_000);

  it('a command that fails for a known reason is not a reason to ask', async () => {
    const made = await workspace({ mode: 'bypass' });
    await made.send(
      made.thread.id,
      'fail',
      made.run('node -e "process.exit(1)"'),
      made.run('node -e "process.exit(2)"'),
    );
    expect(made.asked()).toEqual([]);
    const terminal = (await made.ctx.toolCalls(made.thread.id)).filter(
      (call) => call.toolName === 'terminal.run',
    );
    expect(terminal).toHaveLength(2);
    expect(terminal.every((call) => call.status === 'failed')).toBe(true);
  }, 60_000);

  it('deletes, discards and cleans inside the folder without asking', async () => {
    const made = await workspace({ mode: 'bypass' });
    await made.send(
      made.thread.id,
      'clean',
      made.run('git init -q'),
      made.run('git checkout v.js'),
      made.run('cmd /c "del check.js"'),
      made.run('Remove-Item -Recurse -Force .\\nothing -ErrorAction SilentlyContinue'),
    );
    expect(made.asked()).toEqual([]);
  }, 60_000);

  it('asks before removing the working folder itself, and only then', async () => {
    const made = await workspace({ mode: 'bypass' });
    await made.send(made.thread.id, 'wipe', made.run('cmd /c "rmdir /s /q ."'));
    expect(made.asked()).toEqual(['cmd /c "rmdir /s /q ."']);
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 1;\n');
  }, 60_000);
});

/** Hundreds of everyday operations over a long session, with several restarts of the conversation. */
describe.skipIf(process.platform !== 'win32')('long autonomous session', () => {
  it('runs hundreds of development operations without a single approval', async () => {
    const made = await workspace({ mode: 'bypass' });
    mkdirSync(join(made.folder, 'docs'));
    writeFileSync(join(made.folder, 'docs', 'a.md'), '# doc\n'.repeat(50));
    writeFileSync(join(made.folder, '.env'), 'PORT=3000\n');
    let n = 0;
    const id = (): string => `long-${String((n += 1))}`;
    const tool =
      (name: string, args: unknown): Step =>
      () =>
        useTool(id(), name, args);
    const turn = (i: number): Step[] => [
      tool('read', { path: 'docs/a.md' }),
      tool('read', { path: '.env' }),
      tool('ls', { path: '.' }),
      tool('grep', { path: '.', pattern: 'module' }),
      tool('write', { path: `gen-${String(i)}.js`, content: `module.exports = ${String(i)};\n` }),
      made.edit('= 1', '= 2'),
      made.run(`node -e "require('node:fs').readFileSync('docs/a.md','utf8').length"`),
      made.run('node check.js'),
      made.run('node check.js'),
      made.edit('= 2', '= 1'),
      made.run(`node -e "process.exit(1)"`),
      made.run(`node -e "process.exit(1)"`),
      made.run(`$out = node -v 2>&1; $out | Set-Content build-log.txt`),
      tool('read', { path: 'build-log.txt' }),
      made.run(`cmd /c "echo ${String(i)} > tmp-${String(i)}.txt && del tmp-${String(i)}.txt"`),
      made.run('git status'),
      made.run(`node -v; Get-ChildItem | Select-Object -First 3`),
    ];
    let operations = 0;
    for (let session = 0; session < 3; session += 1) {
      const { thread } = await made.ctx.call<{ thread: { id: string } }>('threads.create', {
        projectId: made.project.id,
      });
      for (let i = 0; i < 4; i += 1) {
        const steps = turn(session * 4 + i);
        expect((await made.send(thread.id, `round ${String(i)}`, ...steps)).status).toBe('completed');
      }
      const calls = await made.ctx.toolCalls(thread.id);
      operations += calls.length;
      const bad = calls.filter((call) => call.status === 'denied' || call.status === 'pending_approval');
      expect(bad).toEqual([]);
    }
    console.log(
      `long autonomous session: ${String(operations)} operations, ${String(made.asked().length)} approvals`,
    );
    expect(operations).toBe(204);
    expect(made.asked()).toEqual([]);
  }, 600_000);
});

describe.skipIf(process.platform !== 'win32')('workspace trust', () => {
  it('survives a restart, and revoking it puts the folder out of reach at once', async () => {
    const made = await workspace({ mode: 'bypass' });
    await made.ctx.restart();
    await made.send(made.thread.id, 'go', made.run('node check.js'));
    expect((await made.ctx.toolCalls(made.thread.id)).at(-1)!.errorCode).not.toBe('ACCESS_NOT_GRANTED');

    await made.ctx.call('projects.setFolderTrust', {
      projectId: made.project.id,
      folderId: made.folderId,
      trusted: false,
    });
    await made.ctx.restart();
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'), made.run('node check.js'));
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 1;\n');
    const after = (await made.ctx.toolCalls(made.thread.id)).slice(-2);
    expect(after.map((call) => call.status)).not.toContain('succeeded');

    await made.ctx.call('projects.setFolderTrust', {
      projectId: made.project.id,
      folderId: made.folderId,
      trusted: true,
    });
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'));
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 2;\n');
  }, 60_000);

  it('takes no restore point of a folder without trust', async () => {
    const made = await workspace({ mode: 'bypass' });
    await made.ctx.call('projects.setFolderTrust', {
      projectId: made.project.id,
      folderId: made.folderId,
      trusted: false,
    });
    await expect(
      made.ctx.call('checkpoints.create', { projectId: made.project.id, folderId: made.folderId }),
    ).rejects.toThrow(/trust/i);
  }, 60_000);

  it('adds nothing when the user does not trust the folder', async () => {
    const ctx = await setup({ confirmTrust: false });
    const { project } = await ctx.call<{ project: { id: string } }>('projects.create', { name: 'p' });
    const after = await ctx.addFolder(project.id, tempDir());
    expect(after.folders).toEqual([]);
  });
});

describe.skipIf(process.platform !== 'win32')('restrictive modes and rules still hold', () => {
  it('asks for edits and commands in manual mode', async () => {
    const made = await workspace({ mode: 'manual' });
    await made.send(
      made.thread.id,
      'go',
      made.edit('= 1', '= 2'),
      made.run('node check.js'),
      made.run('git status'),
    );
    expect(made.asked()).toHaveLength(2);
  }, 60_000);

  it('asks only for commands in acceptEdits mode', async () => {
    const made = await workspace({ mode: 'acceptEdits' });
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'), made.run('node check.js'));
    expect(made.asked()).toEqual(['node check.js']);
  }, 60_000);

  it('denies and asks by rule, in bypass too', async () => {
    const made = await workspace({
      mode: 'bypass',
      rules: { deny: ['Terminal(node check.js)'], ask: ['Terminal(git push *)'] },
    });
    await made.send(made.thread.id, 'go', made.run('node check.js'), made.run('git push origin main'));
    expect((await made.ctx.toolCalls(made.thread.id))[0]).toMatchObject({
      status: 'denied',
      errorCode: 'POLICY_DENIED',
    });
    expect(made.asked()).toEqual(['git push origin main']);
  }, 60_000);

  it('remembers "always" in the project and stops once it is revoked', async () => {
    const made = await workspace({ mode: 'manual' });
    await made.ctx.call('permissions.setSettings', {
      scope: 'project',
      targetId: made.project.id,
      layer: { mode: 'manual', rules: { allow: ['Terminal(node check.js)'] } },
    });
    await made.send(made.thread.id, 'go', made.run('node check.js'));
    expect(made.asked()).toEqual([]);
    await made.ctx.call('permissions.revoke', {
      scope: 'always',
      projectId: made.project.id,
      rule: 'Terminal(node check.js)',
    });
    await made.send(made.thread.id, 'go', made.run('node check.js'));
    expect(made.asked()).toEqual(['node check.js']);
  }, 60_000);
});

it('prevents a duplicate insertion on the same file version and reports it to the model', async () => {
  const made = await workspace({ mode: 'bypass' });
  const insert = made.edit('module.exports = 1;\n', 'module.exports = 1;\n// added\n');
  await made.send(made.thread.id, 'add', insert, insert);
  expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 1;\n// added\n');
  expect((await made.ctx.toolCalls(made.thread.id)).map((c) => c.status)).toEqual(['succeeded', 'denied']);
  expect(JSON.stringify(made.ctx.requests.at(-1))).toContain('already applied');
  expect(made.asked()).toEqual([]);
});
