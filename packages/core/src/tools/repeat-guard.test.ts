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
  it('counts a success only where asking for it again is not evident', () => {
    expect(verdict({})).toBe('none');
    expect(verdict({ sameRun: true })).toBe('done');
    expect(verdict({ sameRequest: true })).toBe('done');
    expect(verdict({ runStatus: 'failed' })).toBe('done');
    expect(verdict({ runStatus: 'discarded' })).toBe('done');
  });

  it('always flags what may or may not have happened', () => {
    expect(verdict({ outcome: null })).toBe('uncertain');
    expect(verdict({ outcome: 'unknown' })).toBe('uncertain');
    expect(verdict({ outcome: 'failed', callStatus: 'cancelled' })).toBe('uncertain');
    expect(verdict({ outcome: 'failed', trustLevel: 'N2' })).toBe('uncertain');
    expect(verdict({ outcome: 'unknown', resolution: 'dismissed' })).toBe('uncertain');
  });

  it('takes the user’s word for a resolved one, and ignores a write that did not apply', () => {
    expect(verdict({ outcome: 'unknown', resolution: 'marked_done' })).toBe('none');
    expect(verdict({ outcome: 'unknown', resolution: 'marked_done', sameRun: true })).toBe('done');
    expect(verdict({ outcome: 'failed', callStatus: 'failed', sameRun: true })).toBe('none');
  });

  it('ignores other operations', () => {
    expect(classifyRepeat([prior({ canonicalJson: '{"path":"b"}', sameRun: true })], key)).toBe('none');
  });
});

describe('repeatable operations', () => {
  const again = (over: Partial<PriorOperation>) => classifyRepeat([prior({ sameRun: true, trustLevel: 'N2', ...over })], key, true);

  it('asks nothing after a known outcome, successful or not', () => {
    expect(again({})).toBe('none');
    expect(again({ outcome: 'failed', callStatus: 'failed' })).toBe('none');
  });

  it('still asks when the earlier result is uncertain', () => {
    expect(again({ outcome: null })).toBe('uncertain');
    expect(again({ outcome: 'unknown' })).toBe('uncertain');
    expect(again({ outcome: 'failed', callStatus: 'cancelled' })).toBe('uncertain');
  });
});
