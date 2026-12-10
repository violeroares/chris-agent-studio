import { describe, expect, it } from 'vitest';
import { newEntityId } from './ids';
import {
  RUN_STEP_KINDS,
  RUN_STEP_STATUSES,
  runStepDtoSchema,
  runStepKindSchema,
  runStepPayloadSchema,
  runStepStatusSchema,
} from './run-steps';

describe('run-step contracts', () => {
  it('round-trips a valid RunStepDTO', () => {
    const runId = newEntityId('run');
    const dto = runStepDtoSchema.parse({
      id: newEntityId('stp'),
      runId,
      seq: 0,
      kind: 'model_call',
      payload: { text: 'Hello', reasoning: 'thinking' },
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
    });
    expect(dto.kind).toBe('model_call');
    expect(dto.seq).toBe(0);
    expect(dto.payload.text).toBe('Hello');
    expect(dto.endedAt).toBeNull();
  });

  it('accepts an empty payload and the detail bag', () => {
    expect(runStepPayloadSchema.parse({}).text).toBeUndefined();
    const withDetail = runStepPayloadSchema.parse({ detail: { code: 'CONNECTIVITY' } });
    expect(withDetail.detail).toEqual({ code: 'CONNECTIVITY' });
  });

  it('rejects unknown kinds and statuses', () => {
    expect(runStepKindSchema.safeParse('web_search').success).toBe(false);
    expect(runStepStatusSchema.safeParse('paused').success).toBe(false);
    expect(RUN_STEP_KINDS).toContain('model_call');
    expect(RUN_STEP_STATUSES).toContain('cancelled');
  });

  it('rejects a negative seq and a malformed entity id', () => {
    const base = {
      id: newEntityId('stp'),
      runId: newEntityId('run'),
      kind: 'model_call',
      payload: {},
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
    };
    expect(runStepDtoSchema.safeParse({ ...base, seq: -1 }).success).toBe(false);
    expect(runStepDtoSchema.safeParse({ ...base, seq: 0, runId: 'not-an-id' }).success).toBe(false);
  });
});