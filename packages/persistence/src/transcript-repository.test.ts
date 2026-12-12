import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TranscriptPart } from '@cas/protocol';
import type { SqlDriver } from './driver';
import { createSqlDriver } from './factory';
import { MessageRepository } from './message-repository';
import { migrate } from './migrator';
import { RunRepository } from './run-repository';
import { ThreadRepository } from './thread-repository';
import { ToolCallRepository } from './tool-repositories';
import { TranscriptRepository } from './transcript-repository';

const modelRef = { providerId: 'p', modelId: 'm' };
const placement = {
  runtime: { location: 'local' as const },
  inference: { kind: 'model' as const, location: 'local-engine' as const, providerId: 'p', modelId: 'm' },
};

describe('TranscriptRepository', () => {
  let driver: SqlDriver;
  let threads: ThreadRepository;
  let runs: RunRepository;
  let calls: ToolCallRepository;
  let transcript: TranscriptRepository;
  let threadId: string;
  let triggerId: string;
  let runId: string;

  beforeEach(async () => {
    driver = await createSqlDriver({ path: ':memory:' });
    migrate(driver);
    threads = new ThreadRepository(driver);
    runs = new RunRepository(driver);
    calls = new ToolCallRepository(driver);
    transcript = new TranscriptRepository(driver);
    threadId = threads.create({ title: 't' }).id;
    triggerId = new MessageRepository(driver).append({ threadId, role: 'user', text: 'go' }).id;
    runId = runs.create({ threadId, triggerMessageId: triggerId, modelRef, placement }).id;
    transcript.start({ runId, projectId: null, agentId: null });
  });

  afterEach(() => driver.close());

  function plannedCall(): string {
    return calls.create({
      runId,
      threadId,
      providerCallId: 'call_0',
      toolName: 'fs.read_file',
      toolVersion: '1',
      trustLevel: 'N1',
      effects: [],
      status: 'planned',
      inputSummary: 'a.txt',
      turn: 1,
      callKey: 'key',
    }).id;
  }

  function assistant(ref: string): TranscriptPart[] {
    return [{ type: 'tool_call', id: 'call_0', ref, name: 'fs_read_file', arguments: '{"path":"a.txt"}' }];
  }

  it('keeps entries in order per run, with the run scope', () => {
    const ref = plannedCall();
    transcript.append({ runId, threadId, kind: 'assistant', turn: 1, parts: assistant(ref) });
    transcript.append({
      runId,
      threadId,
      kind: 'tool_result',
      turn: 1,
      toolCallId: ref,
      parts: [{ type: 'tool_result', ref, name: 'fs_read_file', text: 'data', isError: false }],
    });

    const [run] = transcript.load(threadId, [triggerId]);
    expect(run).toMatchObject({ runId, triggerMessageId: triggerId, projectId: null, agentId: null });
    expect(run?.entries.map((entry) => [entry.seq, entry.kind])).toEqual([
      [0, 'assistant'],
      [1, 'tool_result'],
    ]);
    expect(transcript.lastTurn(runId)).toBe(1);
    expect(transcript.load(threadId, ['other'])).toEqual([]);
  });

  it('keeps a part it does not know exactly as stored', () => {
    const opaque = { type: 'provider_block', vendor: 'x', data: 'AAAA' } as unknown as TranscriptPart;
    transcript.append({ runId, threadId, kind: 'assistant', turn: 1, parts: [opaque] });
    expect(transcript.load(threadId, [triggerId])[0]?.entries[0]?.parts).toEqual([opaque]);
  });

  it('stores one result per call', () => {
    const ref = plannedCall();
    const entry = {
      runId,
      threadId,
      kind: 'tool_result' as const,
      turn: 1,
      toolCallId: ref,
      parts: [{ type: 'tool_result' as const, ref, name: 'fs_read_file', text: 'data', isError: false }],
    };
    transcript.append(entry);
    transcript.append(entry);
    expect(transcript.load(threadId, [triggerId])[0]?.entries).toHaveLength(1);
  });

  it('lists the calls left without a result', () => {
    const ref = plannedCall();
    transcript.append({ runId, threadId, kind: 'assistant', turn: 1, parts: assistant(ref) });
    expect(transcript.unanswered()).toEqual([
      expect.objectContaining({ runId, threadId, toolCallId: ref, toolName: 'fs.read_file', status: 'planned', turn: 1, resultText: null }),
    ]);
    expect(transcript.unanswered('another')).toEqual([]);
  });

  it('is emptied, and stays empty, once the conversation is deleted', () => {
    const ref = plannedCall();
    transcript.append({ runId, threadId, kind: 'assistant', turn: 1, parts: assistant(ref) });
    threads.delete(threadId);
    const count = () => driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM run_entries')?.n;
    expect(count()).toBe(0);
    // A tool that finishes after the deletion must not bring its content back.
    transcript.append({ runId, threadId, kind: 'assistant', turn: 2, parts: assistant(ref) });
    expect(count()).toBe(0);
    expect(transcript.unanswered()).toEqual([]);
  });

  it('records usage and the reason a run stopped', () => {
    const usage = { inputTokens: 5, outputTokens: 2, cachedInputTokens: null, exact: true, estimatedInputTokens: null };
    transcript.setUsage(runId, usage);
    runs.markInterrupted(runId, 10, 'app_restart');
    expect(runs.get(runId)?.usage).toEqual(usage);
    expect(transcript.runInfo(runId)).toEqual({ projectId: null, agentId: null, transcriptVersion: 1, stopReason: 'app_restart' });
    runs.markStreaming(runId, 11);
    expect(transcript.runInfo(runId)?.stopReason).toBeNull();
  });
});
