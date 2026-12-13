import { describe, expect, it } from 'vitest';
import { classifyRepeat, repeatKey, type PriorOperation } from './repeat-guard';

const prior = (over: Partial<PriorOperation> = {}): PriorOperation => ({
  canonicalJson: '{"path":"a"}',
  outcome: 'succeeded',
  resolution: null,
  callStatus: 'succeeded',
  trustLevel: 'N1',
  sameRun: false,
  runStatus: 'completed',
  sameRequest: false,
  ...over,
});
const key = repeatKey({ path: 'a' });
const verdict = (over: Partial<PriorOperation>) => classifyRepeat([prior(over)], key);

describe('repeatKey', () => {
  it('ignores what changes between two attempts at the same operation', () => {
    expect(repeatKey({ command: 'x', cwd: 'c', shell: 'cmd', timeoutSeconds: 5, envAdded: {} })).toBe(
      repeatKey({ command: 'x', cwd: 'c', shell: 'cmd', timeoutSeconds: 60, envAdded: {} }),
    );
    expect(repeatKey({ path: 'a', newSha256: 'n', existingSha256: 'old', bytes: 1 })).toBe(
      repeatKey({ path: 'a', newSha256: 'n', existingSha256: null, bytes: 1 }),
    );
    expect(repeatKey({ path: 'a', newSha256: 'n' })).not.toBe(repeatKey({ path: 'a', newSha256: 'm' }));
  });
});

describe('classifyRepeat', () => {
  it('counts a success only when it may be a replay rather than a decision', () => {
    expect(verdict({})).toBe('none');
    expect(verdict({ sameRun: true })).toBe('done');
    expect(verdict({ sameRequest: true })).toBe('done');
    expect(verdict({ runStatus: 'failed' })).toBe('done');
    expect(verdict({ runStatus: 'discarded' })).toBe('done');
  });

  it('flags what was cut short, not a command that ran and failed', () => {
    expect(verdict({ outcome: null })).toBe('uncertain');
    expect(verdict({ outcome: 'unknown' })).toBe('uncertain');
    expect(verdict({ outcome: 'failed', callStatus: 'cancelled' })).toBe('uncertain');
    expect(verdict({ outcome: 'unknown', resolution: 'dismissed' })).toBe('uncertain');
    expect(verdict({ outcome: 'failed', trustLevel: 'N2', callStatus: 'failed', sameRun: true })).toBe('none');
  });

  it('takes the user’s word for a resolved one, and ignores a write that did not apply', () => {
    expect(verdict({ outcome: 'unknown', resolution: 'marked_done' })).toBe('none');
    expect(verdict({ outcome: 'unknown', resolution: 'marked_done', runStatus: 'failed' })).toBe('done');
    expect(verdict({ outcome: 'failed', callStatus: 'failed', runStatus: 'failed' })).toBe('none');
  });

  it('lets only the last run of an operation speak', () => {
    expect(classifyRepeat([prior({ outcome: null }), prior()], key)).toBe('none');
    expect(classifyRepeat([prior(), prior({ outcome: null })], key)).toBe('uncertain');
  });

  it('ignores other operations', () => {
    expect(classifyRepeat([prior({ canonicalJson: '{"path":"b"}', runStatus: 'failed' })], key)).toBe('none');
  });
});

describe('guarded and repeatable operations', () => {
  const n2 = (over: Partial<PriorOperation>, traits: { repeatable?: boolean; guarded?: boolean }) =>
    classifyRepeat([prior({ sameRun: true, trustLevel: 'N2', ...over })], key, traits);

  it('asks before doing again what deletes or publishes, or may have half done', () => {
    expect(n2({}, { guarded: true })).toBe('done');
    expect(n2({ outcome: 'failed', callStatus: 'failed' }, { guarded: true })).toBe('uncertain');
  });

  it('never asks about a verification run again', () => {
    expect(n2({}, { repeatable: true })).toBe('none');
    expect(n2({ outcome: null, sameRun: false }, { repeatable: true })).toBe('none');
    expect(n2({ outcome: 'failed', callStatus: 'cancelled' }, { repeatable: true })).toBe('none');
  });
});
