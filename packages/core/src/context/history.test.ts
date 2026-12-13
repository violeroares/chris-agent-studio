import { describe, expect, it } from 'vitest';
import type { MessageDTO, TranscriptEntry, TranscriptPart, TranscriptScope } from '@cas/protocol';
import { buildHistory, historyMessages, OMITTED_RESULT_TEXT, scopeAllows } from './history';
import type { RunTranscript } from './transcript';

const SCOPE: TranscriptScope = { projectId: 'prj_a', agentId: null, folderIds: ['fld_1'] };

function message(id: string, role: 'user' | 'assistant', text: string, runId: string | null = null): MessageDTO {
  return { id, role, text, runId, status: 'complete' } as MessageDTO;
}

function entry(seq: number, kind: TranscriptEntry['kind'], turn: number, parts: TranscriptPart[]): TranscriptEntry {
  return { runId: 'run_1', seq, kind, turn, parts };
}

const call = (ref: string, text = ''): TranscriptPart[] => [
  { type: 'access', folderIds: ['fld_1'], toolGroups: [] },
  ...(text === '' ? [] : [{ type: 'text' as const, text }]),
  { type: 'reasoning', text: 'private thoughts' },
  { type: 'tool_call', id: 'call_0', ref, name: 'fs_read_file', arguments: '{"path":"secret.txt"}' },
];
const result = (ref: string, text: string, folderId = 'fld_1'): TranscriptPart[] => [
  { type: 'tool_result', ref, name: 'fs_read_file', text, isError: false, folderId },
];

function run(entries: TranscriptEntry[], over: Partial<RunTranscript> = {}): RunTranscript {
  return { runId: 'run_1', triggerMessageId: 'm1', projectId: 'prj_a', agentId: null, stopReason: null, entries, ...over };
}

const TWO_TURNS = [
  entry(0, 'assistant', 1, call('tcl_1', 'Looking. ')),
  entry(1, 'tool_result', 1, result('tcl_1', 'ONE')),
  entry(2, 'assistant', 2, call('tcl_2')),
  entry(3, 'tool_result', 2, result('tcl_2', 'TWO')),
];

const flat = (messages: ReturnType<typeof historyMessages>): string => JSON.stringify(messages);

describe('buildHistory', () => {
  it('places the turns after their trigger, without repeating their text in the final answer', () => {
    const blocks = buildHistory({
      messages: [message('m1', 'user', 'go'), message('m2', 'assistant', 'Looking. \n\nDone', 'run_1')],
      transcripts: [run(TWO_TURNS)],
      scope: SCOPE,
    });
    const messages = historyMessages(blocks);
    expect(messages.map((item) => item.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
    expect(messages.at(-1)?.parts).toEqual([{ type: 'text', text: 'Done' }]);
    expect(flat(messages)).not.toContain('private thoughts');
  });

  it('gives repeated provider ids their own id, on the call and on its result', () => {
    const messages = historyMessages(
      buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(TWO_TURNS)], scope: SCOPE }),
    );
    expect(messages[1]?.parts.at(-1)).toMatchObject({ type: 'tool_call', id: 'call_0' });
    expect(messages[2]?.parts[0]).toMatchObject({ callId: 'call_0', text: 'ONE' });
    expect(messages[3]?.parts.at(-1)).toMatchObject({ type: 'tool_call', id: 'call_0_2' });
    expect(messages[4]?.parts[0]).toMatchObject({ callId: 'call_0_2', text: 'TWO' });
  });

  it('answers every call, even one whose result was never recorded', () => {
    const messages = historyMessages(
      buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run([TWO_TURNS[0]!])], scope: SCOPE }),
    );
    expect(messages[2]?.parts[0]).toMatchObject({ type: 'tool_result', callId: 'call_0', isError: true });
  });

  it('closes an unanswered run before the next user message', () => {
    const messages = historyMessages(
      buildHistory({
        messages: [message('m1', 'user', 'go'), message('m3', 'user', 'and now?')],
        transcripts: [run(TWO_TURNS, { stopReason: 'cancelled' })],
        scope: SCOPE,
      }),
    );
    expect(messages.slice(-2).map((item) => item.role)).toEqual(['assistant', 'user']);
    expect(flat(messages.slice(-2))).toContain('cancelled');
  });

  it.each([
    ['another project', { ...SCOPE, projectId: 'prj_b' }],
    ['another agent', { ...SCOPE, agentId: 'agt_b' }],
    ['a revoked folder', { ...SCOPE, folderIds: [] }],
  ])('omits results and arguments for %s', (_name, scope) => {
    const messages = historyMessages(
      buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(TWO_TURNS)], scope }),
    );
    const text = flat(messages);
    expect(text).not.toContain('ONE');
    expect(text).not.toContain('TWO');
    expect(text).not.toContain('secret.txt');
    expect(text).toContain(OMITTED_RESULT_TEXT);
    expect(messages.filter((item) => item.role === 'tool')).toHaveLength(2);
  });

  it('treats a turn without recorded access as not granted', () => {
    const legacy = TWO_TURNS.map((item) => ({ ...item, parts: item.parts.filter((part) => part.type !== 'access') }));
    const text = flat(historyMessages(buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(legacy)], scope: SCOPE })));
    expect(text).not.toContain('secret.txt');
    expect(text).not.toContain('Looking');
    expect(text).toContain(OMITTED_RESULT_TEXT);
  });

  it('omits a turn that was written after seeing a folder no longer granted', () => {
    const seen: TranscriptPart[] = [{ type: 'access', folderIds: ['fld_gone'], toolGroups: [] }, ...call('tcl_1', 'REPEATED').filter((part) => part.type !== 'access')];
    const entries = [entry(0, 'assistant', 1, seen), TWO_TURNS[1]!];
    const text = flat(historyMessages(buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(entries)], scope: SCOPE })));
    for (const hidden of ['REPEATED', 'secret.txt', 'ONE']) expect(text).not.toContain(hidden);
  });

  it('omits a result obtained with a tool group the agent no longer has', () => {
    const entries = [TWO_TURNS[0]!, entry(1, 'tool_result', 1, [{ ...result('tcl_1', 'ONE')[0]!, toolGroup: 'files' } as TranscriptPart])];
    const history = (toolGroups: string[]) =>
      flat(historyMessages(buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(entries)], scope: { ...SCOPE, toolGroups } })));
    expect(history(['files', 'terminal'])).toContain('ONE');
    expect(history(['terminal'])).not.toContain('ONE');
    expect(history(['terminal'])).not.toContain('secret.txt');
  });

  it('continues a run cut inside: the request literal, then only the later turns', () => {
    const blocks = buildHistory({
      messages: [],
      resume: { trigger: message('m1', 'user', 'the request'), afterSeq: 1 },
      transcripts: [run(TWO_TURNS)],
      scope: SCOPE,
    });
    const messages = historyMessages(blocks);
    expect(messages.map((item) => item.role)).toEqual(['user', 'assistant', 'tool']);
    expect(flat(messages)).toContain('the request');
    expect(flat(messages)).not.toContain('ONE');
  });
});

describe('buildHistory: a result that depends on several tool groups', () => {
  const entries = [TWO_TURNS[0]!, entry(1, 'tool_result', 1, [{ ...result('tcl_1', 'ONE')[0]!, toolGroups: ['files', 'terminal'] } as TranscriptPart])];
  const history = (toolGroups: string[]) =>
    JSON.stringify(historyMessages(buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(entries)], scope: { ...SCOPE, toolGroups } })));

  it('is sent only while all of them are still granted', () => {
    expect(history(['files', 'terminal'])).toContain('ONE');
    expect(history(['files'])).not.toContain('ONE');
  });
});

describe('scopeAllows', () => {
  it('requires the same project and agent and every folder still granted', () => {
    expect(scopeAllows(SCOPE, { projectId: 'prj_a', agentId: null, folderIds: ['fld_1'] })).toBe(true);
    expect(scopeAllows(SCOPE, { projectId: null, agentId: null, folderIds: [] })).toBe(false);
    expect(scopeAllows(SCOPE, { ...SCOPE, folderIds: [] })).toBe(false);
    const built = { ...SCOPE, toolGroups: ['files'] };
    expect(scopeAllows(built, { ...SCOPE, toolGroups: ['files', 'terminal'] })).toBe(true);
    expect(scopeAllows(built, { ...SCOPE, toolGroups: ['terminal'] })).toBe(false);
  });
});

describe('buildHistory: parts of a reply', () => {
  const parts: TranscriptPart[] = [{ type: 'access', folderIds: [], toolGroups: [] }, { type: 'text', text: 'FIRST-PART' }, { type: 'truncated' }];

  it('keeps them while the answer is not on record as a message, even with its final part saved', () => {
    const entries = [entry(0, 'assistant', 1, parts), entry(1, 'control', 1, [{ type: 'final', text: 'FIRST-PART and the rest' }])];
    const text = flat(historyMessages(buildHistory({ messages: [message('m1', 'user', 'go')], transcripts: [run(entries)], scope: SCOPE })));
    expect(text).toContain('FIRST-PART');
  });
});
