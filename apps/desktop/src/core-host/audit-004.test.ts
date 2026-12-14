import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectDTO, ThreadSummary } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/**
 * Regressions of the independent audit of CAS 0.0.4 (CAS-004-01 to 04): authority and provenance.
 *
 * Under the Pi engine (ADR-111) authority is evaluated per call against the
 * CURRENT scope and mode (Claude Code / OpenCode style), not frozen when the
 * request is sent, and a Pi session keeps its whole transcript: the 0.0.4
 * regressions about mid-request authority changes and about scoping plan
 * texts out of the transcript no longer describe the product. What still
 * holds — the gate refuses what the scope does not grant, allowed calls run
 * without asking, a plan keeps the provenance of the request that wrote it
 * and leaves with it when the scope does — is kept here.
 */
afterEach(runCleanups);

type Ctx = Awaited<ReturnType<typeof setup>>;

const create = (title: string, tasks: string[]): ReturnType<Step> =>
  useTool('c1', 'plan__create', { replaces: 0, title, tasks: tasks.map((task) => ({ title: task })) });
const list = useTool('f1', 'ls', { path: '.' });
const newThread = async (ctx: Ctx, projectId?: string) =>
  (await ctx.call<{ thread: ThreadSummary }>('threads.create', projectId === undefined ? {} : { projectId })).thread;

async function folderProject(ctx: Ctx) {
  const folder = tempDir();
  writeFileSync(join(folder, 'dentro.txt'), 'x');
  const made = await ctx.project(folder, 'read');
  await ctx.call('permissions.setSettings', { scope: 'project', targetId: made.project.id, layer: { mode: 'acceptEdits' } });
  return made;
}

describe('CAS-004-01: authority is the scope at call time', () => {
  it('refuses a folder tool when the conversation has no folder', async () => {
    const script: Step[] = [() => list, () => say('ok')];
    const ctx = await setup({ script, confirmPermissions: true });
    const thread = await newThread(ctx);
    await ctx.runUntilSettled(thread.id, 'lista');
    expect((await ctx.toolCalls(thread.id))[0]!.status).not.toBe('succeeded');
  });

  it('still runs what is allowed, without asking', async () => {
    const script: Step[] = [() => list, () => say('ok')];
    const ctx = await setup({ script, confirmPermissions: true });
    const made = await folderProject(ctx);
    const asked = ctx.answerApprovals('deny');
    await ctx.runUntilSettled(made.thread.id, 'lista');
    expect(asked).toEqual([]);
    expect((await ctx.toolCalls(made.thread.id))[0]!.status).toBe('succeeded');
  });
});

describe('CAS-004-02: a plan keeps the provenance of the request that wrote it', () => {
  it('keeps the origin after the conversation left the project, and the plan leaves with it', async () => {
    const script: Step[] = [];
    const ctx = await setup({ script });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const thread = await newThread(ctx, project.id);
    script.push(() => create('P', ['MARK_PROJECT']), () => say('ok'), () => useTool('c2', 'plan__get', {}), () => say('ok'));
    await ctx.runUntilSettled(thread.id, 'planifica');
    await ctx.call('threads.assign', { threadId: thread.id, projectId: null });
    script.push(() => say('ok'));
    await ctx.runUntilSettled(thread.id, 'enséñame el plan');
    // The plan left the scope that wrote it: it is no longer readable from the conversation.
    expect((await ctx.toolCalls(thread.id)).at(-1)!.resultText ?? '').not.toContain('MARK_PROJECT');
    // Provenance survives: every recorded event points at the project that wrote it.
    const origins = ctx.driver.all<{ origin: string }>('SELECT origin_json AS origin FROM plan_events');
    expect(origins.filter((row) => !row.origin.includes(project.id))).toEqual([]);
  });
});