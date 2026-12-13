import { describe, expect, it } from 'vitest';
import { compactionErrorText } from './compaction-error';

describe('what a failed compaction says', () => {
  const t = (key: string) => key;
  it('tells a cancellation, a cut summary and an oversized history apart', () => {
    expect(compactionErrorText({ code: 'E_ABORTED', message: 'x' }, t)).toBe('compactionCancelled');
    expect(compactionErrorText({ code: 'E_INTERNAL', message: 'x', details: { cause: 'summary_truncated' } }, t)).toBe('compactionTruncated');
    expect(compactionErrorText({ code: 'E_INTERNAL', message: 'x', details: { cause: 'summary_too_long' } }, t)).toBe('compactionTooLong');
    expect(compactionErrorText(new Error('boom'), t)).toBe('compactionFailed boom');
  });
});
