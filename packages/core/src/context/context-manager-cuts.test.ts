import { describe, expect, it } from 'vitest';
import { cutCandidates } from './context-manager';
import type { HistoryBlock } from './history';

const block = (kind: HistoryBlock['kind'], fragment?: string): HistoryBlock => ({
  kind,
  messages: [{ role: kind === 'message' ? 'user' : 'assistant', parts: [{ type: 'text', text: 'x' }] }],
  messageId: 'm',
  runId: 'run',
  seq: 0,
  pinned: false,
  folderIds: [],
  toolGroups: [],
  ...(fragment === undefined ? {} : { fragment }),
});

describe('cutCandidates', () => {
  it('does not count parts of a reply as tool rounds', () => {
    const blocks = [block('message'), block('turn'), block('turn'), block('turn', 'a'), block('turn', 'b')];
    // The last two tool rounds stay whole: nothing from the first of them on may be summarized.
    expect(cutCandidates(blocks).filter((index) => index > 1)).toEqual([]);
  });
});
