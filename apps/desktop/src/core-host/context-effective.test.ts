import { PermissionSettingsRepository } from '@cas/persistence';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContextPlanDTO, ModelEvent, RunDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/** A-05: the panel shows the plan the run is working with. B-07: one source for the threshold. */
afterEach(runCleanups);

const counted = (inputTokens: number, step: ModelEvent[]): ModelEvent[] => [
  { type: 'usage', inputTokens, outputTokens: 10, exact: true },
  ...step,
];

/** A run stopped at its second approval: the floor of the first round is in force. */
async function waitingRun() {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'x');
  const ctx = await setup({
    contextWindow: 200_000,
    script: [
      () => counted(30_000, useTool('c1', 'fs__read_file', { path: 'a.txt' })),
      () => counted(31_000, useTool('c2', 'fs__write_file', { path: 'b.txt', content: 'y' })),
      () => say('done'),
    ],
  });
  const { thread } = await ctx.project(folder, 'write');
  const pending: string[] = [];
  // Reading asks here, so that the run stops at its second read.
  new PermissionSettingsRepository(ctx.driver).set('global', '', { rules: { ask: ['Read'] } });
  let approvals = 0;
  ctx.services.bus.on('approval.requested', (event) => {
    approvals += 1;
    if (approvals === 1) queueMicrotask(() => void ctx.call('approvals.decide', { approvalId: event.payload.id, decision: 'allow_once' }));
    else pending.push(event.payload.id);
  });
  await ctx.call('chat.send', { threadId: thread.id, text: 'go', modelRef: ctx.modelRef });
  for (let i = 0; pending.length === 0 && i < 500; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(pending).toHaveLength(1);
  const plan = async (modelRef = ctx.modelRef): Promise<ContextPlanDTO> =>
    (await ctx.call<{ plan: ContextPlanDTO }>('context.get', { threadId: thread.id, modelRef })).plan;
  return { ctx, thread, plan };
}

describe('context.get during a run', () => {
  it('applies what the provider counted for the run, without changing anything in it', async () => {
    const { ctx, thread, plan } = await waitingRun();
    const first = await plan();
    expect(first.estimatedInputTokens).toBeGreaterThan(30_000);
    expect(first.estimatedInputTokens).toBeGreaterThan(first.calibratedTokens!);
    // Reading is all it does: asking again gives the same figures and the run is still waiting.
    expect(await plan()).toEqual(first);
    const { runs } = await ctx.call<{ runs: RunDTO[] }>('runs.list', { threadId: thread.id });
    expect(runs[0]?.endedAt).toBeNull();
  });

  it('does not carry one model\'s count over to another', async () => {
    const { ctx, plan } = await waitingRun();
    const other = await plan({ providerId: ctx.modelRef.providerId, modelId: 'another-model' });
    expect(other.estimatedInputTokens).toBe(other.calibratedTokens);
  });

  it('states the threshold the engine compacts at, apart from the reserve and the margin', async () => {
    const { plan } = await waitingRun();
    const dto = await plan();
    // 80 % of 200 000, less the reserve the engine counts (the model's 1 024 output limit).
    expect(dto.compactionThresholdTokens).toBe(160_000 - 1_024);
    expect(dto.safetyMarginTokens).toBe(6_000);
  });
});
