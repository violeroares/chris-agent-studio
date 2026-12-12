import { describe, expect, it } from 'vitest';
import type { HistoryBlock } from './history';
import { applyRetention, omissionNotice, type RetentionInput } from './retention';
import { estimateMessagesTokens, estimateTokens } from './tokens';

/** Audit findings A-01, A-02 and A-06: what makes a read a copy, what it costs, and how its notice stays put. */

interface Read {
  readonly path: string;
  readonly text: string;
  readonly source?: string;
  readonly name?: string;
}

const prose = (word: string, chars = 3_000): string => `${word} `.repeat(chars).slice(0, chars);
/** One token per character. */
const cjk = (chars = 3_000): string => '漢'.repeat(chars);

/** One tool turn per read, in order: the key of the n-th is `r<n>`. */
function turns(reads: readonly Read[]): HistoryBlock[] {
  return reads.map((read, n) => {
    const name = read.name ?? 'fs__read_file';
    const args = JSON.stringify({ path: read.path });
    return {
      kind: 'turn',
      messages: [
        { role: 'assistant', parts: [{ type: 'tool_call', id: `c${String(n)}`, name, arguments: args }] },
        { role: 'tool', parts: [{ type: 'tool_result', callId: `c${String(n)}`, name, text: read.text, isError: false }] },
      ],
      messageId: 'msg',
      runId: 'run',
      seq: n,
      pinned: false,
      folderIds: [],
      toolGroups: [],
      reducible: [
        { key: `r${String(n)}`, index: 0, name, arguments: args, chars: read.text.length, text: read.text, source: read.source ?? 'folder' },
      ],
    };
  });
}

const measure = (blocks: readonly HistoryBlock[]): number =>
  estimateMessagesTokens(blocks.flatMap((block) => block.messages));

function retain(
  blocks: readonly HistoryBlock[],
  budget: { threshold: number; target: number },
  extra: Partial<RetentionInput> = {},
) {
  return applyRetention({
    blocks,
    protectedFrom: blocks.length,
    committed: new Map(),
    budget: { ...budget, protectedRecent: 0 },
    measure,
    factor: 1,
    lastResort: false,
    ...extra,
  });
}

const textOf = (block: HistoryBlock): string => {
  const part = block.messages[1]!.parts[0]!;
  return part.type === 'tool_result' ? part.text : '';
};

describe('what counts as a copy of a read (A-01)', () => {
  /** Everything protected: only true copies may give way. */
  const squeeze = (reads: readonly Read[]) => retain(turns(reads), { threshold: 10, target: 5 }, { protectedFrom: 0 });

  it('keeps an earlier read whose content changed afterwards, written by the agent or from outside', () => {
    const before = { path: 'a.ts', text: prose('before') };
    const after = { path: 'a.ts', text: prose('after') };
    const write = { path: 'a.ts', text: 'written', name: 'fs__write_file' };
    for (const reads of [[before, write, after], [before, after, write]]) {
      expect(squeeze(reads).omissions).toEqual([]);
    }
  });

  it('keeps two identical texts that came from different places', () => {
    const text = prose('same');
    expect(
      squeeze([
        { path: 'a.ts', text, source: 'one' },
        { path: 'a.ts', text, source: 'two' },
        { path: 'b.ts', text },
      ]).omissions,
    ).toEqual([]);
  });

  it('drops the earlier of two effectively identical results, even inside the protected requests', () => {
    const text = prose('same');
    const { omissions, blocks } = squeeze([{ path: 'a.ts', text }, { path: 'a.ts', text }, { path: 'b.ts', text }]);
    expect(omissions).toEqual([expect.objectContaining({ key: 'r0', superseded: true })]);
    expect(textOf(blocks[1]!)).toBe(text);
  });
});

describe('what leaving a result out saves (A-02)', () => {
  const dense = turns([0, 1, 2, 3, 4].map((n) => ({ path: `${String(n)}.ts`, text: cjk() })));

  it('counts the real content, so dense text is not omitted beyond need', () => {
    const whole = measure(dense);
    const { omissions, blocks } = retain(dense, { threshold: whole - 1, target: whole - 2_000 });
    expect(omissions.map((omission) => omission.key)).toEqual(['r0']);
    expect(measure(blocks)).toBeLessThanOrEqual(whole - 2_000);
  });

  it('checks the real size on reaching the target, and goes on while it is still over', () => {
    // The provider's count shrinks much less than the estimate of each result says.
    const halved = (blocks: readonly HistoryBlock[]): number =>
      5_000 + blocks.filter((block) => textOf(block).startsWith('漢')).length * 500;
    const { blocks } = retain(dense, { threshold: 7_000, target: 6_000 }, { measure: halved });
    expect(halved(blocks)).toBeLessThanOrEqual(6_000);
  });
});

describe('notices that stay as they were sent (A-06)', () => {
  const text = prose('content');
  const budget = { threshold: 10, target: 5 };

  it('keeps the notice of a result already left out when the same content is read again', () => {
    const blocks = turns([{ path: 'a.ts', text }, { path: 'a.ts', text }, { path: 'b.ts', text }]);
    const { blocks: sent } = retain(blocks, budget, { committed: new Map([['r0', false]]), protectedFrom: 0 });
    expect(textOf(sent[0]!)).toBe(omissionNotice({ key: 'r0', name: 'fs__read_file', arguments: '{"path":"a.ts"}', superseded: false }, text.length));
  });

  it('stops pointing at a later copy that is no longer in the request', () => {
    const blocks = turns([{ path: 'a.ts', text }, { path: 'b.ts', text }]);
    const { omissions } = retain(blocks, budget, { committed: new Map([['r0', true]]), protectedFrom: 0 });
    expect(omissions).toEqual([expect.objectContaining({ key: 'r0', superseded: false })]);
  });

  it('never says of a result left out that its content is nowhere in the request', () => {
    const notice = omissionNotice({ key: 'r0', name: 'fs__read_file', arguments: '{}', superseded: false }, 10);
    expect(notice).not.toContain('is not in this request');
    expect(estimateTokens(notice)).toBeLessThan(100);
  });
});
