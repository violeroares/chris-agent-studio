import { describe, expect, it } from 'vitest';
import {
  agentInputSchema,
  agentsCreateParamsSchema,
  agentsUpdateParamsSchema,
  compactionSummarySchema,
  contextPlanDtoSchema,
  eventPayloadSchemas,
  memoryCreateParamsSchema,
  METHOD_PARAMS_SCHEMAS,
  newEntityId,
  projectsCreateParamsSchema,
  threadsAssignParamsSchema,
  threadsCreateParamsSchema,
} from './index';

const MODEL_REF = { providerId: 'prv_local', modelId: 'qwen4' };

describe('R2 contracts: agents', () => {
  it('accepts an own agent with only a name and applies empty defaults', () => {
    expect(agentInputSchema.parse({ name: 'Revisor' })).toEqual({
      name: 'Revisor',
      role: '',
      instructions: '',
      modelRef: null,
      toolPolicy: { files: true, terminal: true, planning: true },
    });
  });

  it('keeps the model of any provider', () => {
    const parsed = agentsCreateParamsSchema.parse({ name: 'A', modelRef: MODEL_REF });
    expect(parsed.modelRef).toEqual(MODEL_REF);
  });

  it('rejects a blank name and unknown fields', () => {
    expect(agentInputSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(agentInputSchema.safeParse({ name: 'A', tools: [] }).success).toBe(false);
  });

  it('requires the agent id on update', () => {
    expect(agentsUpdateParamsSchema.safeParse({ name: 'A' }).success).toBe(false);
    expect(
      agentsUpdateParamsSchema.safeParse({ agentId: newEntityId('agt'), name: 'A' }).success,
    ).toBe(true);
  });
});

describe('R2 contracts: projects', () => {
  it('creates a project with defaults', () => {
    expect(projectsCreateParamsSchema.parse({ name: 'Blog' })).toEqual({
      name: 'Blog',
      description: '',
      instructions: '',
      defaultAgentId: null,
      defaultModelRef: null,
    });
  });

  it('lets a thread be created inside a project with an agent', () => {
    const params = { projectId: newEntityId('prj'), agentId: newEntityId('agt') };
    expect(threadsCreateParamsSchema.parse(params)).toEqual(params);
  });

  it('assigns or clears the agent and project of a thread', () => {
    const threadId = newEntityId('thr');
    expect(threadsAssignParamsSchema.safeParse({ threadId, agentId: null }).success).toBe(true);
    expect(threadsAssignParamsSchema.safeParse({ threadId }).success).toBe(false);
  });
});

describe('R2 contracts: memory', () => {
  it('requires a project id exactly for project scope', () => {
    const base = { title: 'Estilo', content: 'Respuestas cortas' };
    expect(memoryCreateParamsSchema.safeParse({ ...base, scope: 'global' }).success).toBe(true);
    expect(memoryCreateParamsSchema.safeParse({ ...base, scope: 'project' }).success).toBe(false);
    expect(
      memoryCreateParamsSchema.safeParse({ ...base, scope: 'project', projectId: newEntityId('prj') })
        .success,
    ).toBe(true);
    expect(
      memoryCreateParamsSchema.safeParse({ ...base, scope: 'global', projectId: newEntityId('prj') })
        .success,
    ).toBe(false);
  });

  it('does not offer agent memory (R12)', () => {
    expect(
      memoryCreateParamsSchema.safeParse({ scope: 'agent', title: 't', content: 'c' }).success,
    ).toBe(false);
  });
});

describe('R2 contracts: context', () => {
  it('fills missing summary sections', () => {
    const summary = compactionSummarySchema.parse({ schemaVersion: 1, narrative: 'hola' });
    expect(summary.decisions).toEqual([]);
    expect(summary.openQuestions).toEqual([]);
  });

  it('accepts a plan for a model with unknown window', () => {
    expect(
      contextPlanDtoSchema.safeParse({
        contextWindow: null,
        estimatedInputTokens: 10,
        reservedOutputTokens: null,
        availableInputTokens: null,
        estimateKind: 'heuristic',
        sections: [{ kind: 'history', tokens: 10 }],
        compactionId: null,
        needsCompaction: false,
      }).success,
    ).toBe(true);
  });

  it('tells a plan from before the calibrated field apart from a real zero', () => {
    const base = {
      contextWindow: 8_192,
      estimatedInputTokens: 10,
      reservedOutputTokens: null,
      availableInputTokens: null,
      estimateKind: 'heuristic' as const,
      sections: [],
      compactionId: null,
      needsCompaction: false,
    };
    // Absent: the figure stays undefined, the panel falls back to its old row.
    expect(contextPlanDtoSchema.parse(base).calibratedTokens).toBeUndefined();
    // A present 0 is a real figure (an empty request), never defaulted.
    expect(contextPlanDtoSchema.parse({ ...base, calibratedTokens: 0 }).calibratedTokens).toBe(0);
    expect(contextPlanDtoSchema.safeParse({ ...base, calibratedTokens: -1 }).success).toBe(false);
  });

  it('declares the compaction events', () => {
    expect(
      eventPayloadSchemas['compaction.created'].safeParse({
        compactionId: newEntityId('cmp'),
        threadId: newEntityId('thr'),
        tokensBefore: 100,
        tokensAfter: 20,
      }).success,
    ).toBe(true);
  });

  it('registers every R2 method', () => {
    for (const method of [
      'agents.list',
      'agents.create',
      'agents.update',
      'agents.delete',
      'projects.list',
      'projects.create',
      'projects.update',
      'projects.delete',
      'projects.pickFolder',
      'projects.addFolder',
      'projects.removeFolder',
      'threads.assign',
      'memory.list',
      'memory.create',
      'memory.update',
      'memory.delete',
      'context.get',
      'context.compact',
      'compactions.list',
    ]) {
      expect(METHOD_PARAMS_SCHEMAS).toHaveProperty([method]);
    }
  });
});
