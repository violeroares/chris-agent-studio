import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PermissionLayer } from '@cas/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** 0.0.6: ordinary development work in full access completes without the user stepping in. */
afterEach(runCleanups);

const sha = (content: string): string => createHash('sha256').update(content).digest('hex');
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
  const run = (command: string): Step => () => useTool(id(), 'terminal__run', { command });
  const edit = (from: string, to: string): Step => () =>
    useTool(id(), 'fs__edit', { path: 'v.js', oldText: from, newText: to, expectedSha256: sha(readFileSync(join(folder, 'v.js'), 'utf8')) });
  const send = async (threadId: string, text: string, ...steps: Step[]) => {
    script.push(...steps, () => say('done'));
    return ctx.runUntilSettled(threadId, text);
  };
  return { ctx, folder, folderId, project, thread, approvals, run, edit, send, asked: () => approvals.map((a) => a.view.target) };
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

describe.skipIf(process.platform !== 'win32')('full access: a development cycle runs on its own', () => {
  it('edits, reverts, tests, fixes and retests without one approval', async () => {
    const made = await workspace({ mode: 'full' });
    expect((await made.send(made.thread.id, 'fix it', ...cycle(made))).status).toBe('completed');
    expect(made.asked()).toEqual([]);
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 2;\n');
    const calls = await made.ctx.toolCalls(made.thread.id);
    expect(calls.filter((call) => call.status === 'denied')).toEqual([]);
  }, 120_000);

  it('keeps running after the app restarts and in another conversation and agent', async () => {
    const made = await workspace({ mode: 'full' });
    await made.send(made.thread.id, 'fix it', ...cycle(made));
    await made.ctx.restart();
    const approvals = made.ctx.answerApprovals('deny');
    const { agent } = await made.ctx.call<{ agent: { id: string } }>('agents.create', { name: 'other', instructions: '' });
    const { thread } = await made.ctx.call<{ thread: { id: string } }>('threads.create', { projectId: made.project.id, agentId: agent.id });
    writeFileSync(join(made.folder, 'v.js'), 'module.exports = 1;\n');
    await made.send(made.thread.id, 'once more', ...cycle(made));
    writeFileSync(join(made.folder, 'v.js'), 'module.exports = 1;\n');
    await made.send(thread.id, 'fix it', ...cycle(made));
    expect([...made.asked(), ...approvals.map((a) => a.view.target)]).toEqual([]);
  }, 180_000);

  it('asks before a command of unknown effects runs a second time, so nothing is doubled', async () => {
    const made = await workspace({ mode: 'full' });
    writeFileSync(join(made.folder, 'append.js'), "require('node:fs').appendFileSync('log.txt', 'x');\n");
    await made.send(made.thread.id, 'log', made.run('node append.js'), made.run('node append.js'));
    expect(made.asked()).toEqual(['node append.js']);
    expect(readFileSync(join(made.folder, 'log.txt'), 'utf8')).toBe('x');
  }, 60_000);

  it('asks before repeating a command that was stopped by its time limit', async () => {
    const made = await workspace({ mode: 'full' });
    writeFileSync(join(made.folder, 'slow.js'), "require('node:fs').appendFileSync('log.txt', 'x');\nsetTimeout(() => {}, 60000);\n");
    const slow: Step = () => useTool(`slow-${String(Math.random())}`, 'terminal__run', { command: 'node slow.js', timeoutSeconds: 3 });
    await made.send(made.thread.id, 'slow', slow, slow);
    expect(made.asked()).toEqual(['node slow.js']);
    expect(readFileSync(join(made.folder, 'log.txt'), 'utf8')).toBe('x');
  }, 90_000);

  it('does not apply an edit twice, and says so', async () => {
    const made = await workspace({ mode: 'full' });
    const insert = made.edit('module.exports = 1;\n', 'module.exports = 1;\n// added\n');
    await made.send(made.thread.id, 'add', insert, insert);
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 1;\n// added\n');
    const last = (await made.ctx.toolCalls(made.thread.id)).at(-1)!;
    expect(last.status).toBe('succeeded');
    expect(made.asked()).toEqual([]);
  }, 60_000);

  it('changes branch without asking and asks before discarding a file', async () => {
    const made = await workspace({ mode: 'full' });
    await made.send(made.thread.id, 'branch', made.run('git switch -c feat/x'), made.run('git checkout main'), made.run('git checkout v.js'));
    expect(made.asked()).toEqual(['git checkout v.js']);
  }, 60_000);

  it('still asks for what deletes or publishes', async () => {
    const made = await workspace({ mode: 'full' });
    await made.send(made.thread.id, 'clean', made.run('cmd /c "del check.js"'), made.run('npm publish'));
    expect(made.asked()).toEqual(['cmd /c "del check.js"', 'npm publish']);
  }, 60_000);
});

describe.skipIf(process.platform !== 'win32')('workspace trust', () => {
  it('survives a restart, and revoking it puts the folder out of reach at once', async () => {
    const made = await workspace({ mode: 'full' });
    await made.ctx.restart();
    await made.send(made.thread.id, 'go', made.run('node check.js'));
    expect((await made.ctx.toolCalls(made.thread.id)).at(-1)!.errorCode).not.toBe('ACCESS_NOT_GRANTED');

    await made.ctx.call('projects.setFolderTrust', { projectId: made.project.id, folderId: made.folderId, trusted: false });
    await made.ctx.restart();
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'), made.run('node check.js'));
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 1;\n');
    const after = (await made.ctx.toolCalls(made.thread.id)).slice(-2);
    expect(after.map((call) => call.status)).not.toContain('succeeded');

    await made.ctx.call('projects.setFolderTrust', { projectId: made.project.id, folderId: made.folderId, trusted: true });
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'));
    expect(readFileSync(join(made.folder, 'v.js'), 'utf8')).toBe('module.exports = 2;\n');
  }, 60_000);

  it('takes no restore point of a folder without trust', async () => {
    const made = await workspace({ mode: 'full' });
    await made.ctx.call('projects.setFolderTrust', { projectId: made.project.id, folderId: made.folderId, trusted: false });
    await expect(made.ctx.call('checkpoints.create', { projectId: made.project.id, folderId: made.folderId })).rejects.toThrow(/trust/i);
  }, 60_000);

  it('adds nothing when the user does not trust the folder', async () => {
    const ctx = await setup({ confirmTrust: false });
    const { project } = await ctx.call<{ project: { id: string } }>('projects.create', { name: 'p' });
    const after = await ctx.addFolder(project.id, tempDir());
    expect(after.folders).toEqual([]);
  });
});

describe.skipIf(process.platform !== 'win32')('explicit restrictions still hold', () => {
  it('asks for edits and commands in ask mode', async () => {
    const made = await workspace({ mode: 'ask' });
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'), made.run('node check.js'));
    expect(made.asked()).toHaveLength(2);
  }, 60_000);

  it('asks for commands in develop mode', async () => {
    const made = await workspace({ mode: 'develop' });
    await made.send(made.thread.id, 'go', made.edit('= 1', '= 2'), made.run('node check.js'));
    expect(made.asked()).toEqual(['node check.js']);
  }, 60_000);

  it('denies what a restriction denies, in full mode too', async () => {
    const made = await workspace({ mode: 'full', overrides: { command: 'deny' } });
    await made.send(made.thread.id, 'go', made.run('node check.js'));
    expect((await made.ctx.toolCalls(made.thread.id))[0]).toMatchObject({ status: 'denied', errorCode: 'POLICY_DENIED' });
    expect(made.asked()).toEqual([]);
  }, 60_000);
});
