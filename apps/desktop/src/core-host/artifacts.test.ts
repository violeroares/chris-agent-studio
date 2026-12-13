import { afterEach, describe, expect, it } from 'vitest';
import type { ArtifactDetail, ArtifactSummary } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

afterEach(runCleanups);

describe('artifacts (V2.5 E12)', () => {
  it('holds what the agent saved on purpose, once per title, across a restart and past its conversation', async () => {
    const save = (id: string, content: string) => () => useTool(id, 'artifact__save', { title: 'Informe', kind: 'document', content });
    const ctx = await setup({ script: [save('c1', 'uno'), () => say('listo'), save('c2', 'dos'), () => say('listo')] });
    const { project, thread } = await ctx.project(tempDir(), 'read');
    const approvals = ctx.answerApprovals('deny');
    await ctx.runUntilSettled(thread.id, 'informe');
    await ctx.runUntilSettled(thread.id, 'corrígelo');
    expect(approvals).toHaveLength(0);
    await ctx.restart();
    const list = async () => (await ctx.call<{ artifacts: ArtifactSummary[] }>('artifacts.list')).artifacts;
    const [saved, ...others] = await list();
    expect(others).toEqual([]);
    expect(saved).toMatchObject({ title: 'Informe', threadId: thread.id, projectId: project.id, pinned: false });
    expect((await ctx.call<ArtifactDetail>('artifacts.get', { id: saved!.id })).content).toBe('dos');
    await ctx.call('artifacts.pin', { id: saved!.id, pinned: true });
    await ctx.call('threads.delete', { threadId: thread.id });
    expect((await list())[0]).toMatchObject({ id: saved!.id, pinned: true });
    await ctx.call('artifacts.remove', { id: saved!.id });
    expect(await list()).toEqual([]);
  });
});
