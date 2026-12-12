import type {
  RunUsage,
  ToolCallStatus,
  TranscriptAccess,
  TranscriptEntry,
  TranscriptEntryKind,
  TranscriptPart,
} from '@cas/protocol';
import type { OperationRecord } from './facts';

/**
 * Port for run transcripts (R3.1-DISENO §2, §4). `@cas/persistence` satisfies it; the in-memory
 * default keeps one code path when a host does not persist them.
 */
export interface TranscriptAppend {
  readonly runId: string;
  readonly threadId: string;
  readonly kind: TranscriptEntryKind;
  readonly turn: number;
  readonly parts: readonly TranscriptPart[];
  readonly toolCallId?: string;
}

export interface RunTranscript {
  readonly runId: string;
  readonly triggerMessageId: string;
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly stopReason: string | null;
  readonly entries: readonly TranscriptEntry[];
}

export interface RunTranscriptState {
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly transcriptVersion: number | null;
  readonly stopReason: string | null;
}

export interface UnansweredToolCall {
  readonly runId: string;
  readonly threadId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly status: ToolCallStatus;
  readonly resultText: string | null;
  readonly turn: number;
}

export interface TranscriptPort {
  start(run: {
    readonly runId: string;
    readonly threadId: string;
    readonly triggerMessageId: string;
    readonly projectId: string | null;
    readonly agentId: string | null;
  }): void;
  /** Returns the characters stored. */
  append(input: TranscriptAppend): number;
  /**
   * Every run of these requests that has a transcript; with `after`, only the entries past the given
   * sequence of each run. Entries are never changed, so what was read before stays valid.
   */
  load(
    threadId: string,
    triggerMessageIds: readonly string[],
    after?: ReadonlyMap<string, number>,
  ): readonly RunTranscript[];
  /** Characters stored for a run. */
  size(runId: string): number;
  /** What a call depends on, kept with it for the host record. */
  setAccess(toolCallId: string, access: TranscriptAccess): void;
  /** Calls of these tools in a conversation, for the host record. */
  operations(threadId: string, toolNames: readonly string[]): readonly OperationRecord[];
  /** What the final answer of a run depended on, recorded when it completes. */
  setAnswerAccess(runId: string, access: TranscriptAccess): void;
  /**
   * The same for every run of a conversation. A run without a record counts as depending on
   * nothing only when there is evidence of it; otherwise it is null.
   */
  answerAccess(threadId: string): ReadonlyMap<string, TranscriptAccess | null>;
  /** Whether there is evidence that nothing restricted could have reached the conversation by then. */
  cleanUntil(threadId: string, at: string): boolean;
  lastTurn(runId: string): number;
  unanswered(runId?: string): readonly UnansweredToolCall[];
  runInfo(runId: string): RunTranscriptState | null;
  setUsage(runId: string, usage: RunUsage): void;
  setStopReason(runId: string, reason: string | null): void;
}

interface MemoryRun {
  readonly threadId: string;
  readonly triggerMessageId: string;
  readonly projectId: string | null;
  readonly agentId: string | null;
  stopReason: string | null;
  access?: TranscriptAccess;
  readonly entries: (TranscriptEntry & { readonly toolCallId: string | null })[];
}

export class InMemoryTranscript implements TranscriptPort {
  private readonly runs = new Map<string, MemoryRun>();

  start(run: Parameters<TranscriptPort['start']>[0]): void {
    this.runs.set(run.runId, { ...run, stopReason: null, entries: this.runs.get(run.runId)?.entries ?? [] });
  }

  append(input: TranscriptAppend): number {
    const run = this.runs.get(input.runId);
    const toolCallId = input.toolCallId ?? null;
    if (run === undefined || (toolCallId !== null && run.entries.some((entry) => entry.toolCallId === toolCallId))) {
      return 0;
    }
    run.entries.push({ runId: input.runId, seq: run.entries.length, kind: input.kind, turn: input.turn, parts: [...input.parts], toolCallId });
    return JSON.stringify(input.parts).length;
  }

  load(threadId: string, triggerMessageIds: readonly string[], after?: ReadonlyMap<string, number>): RunTranscript[] {
    const wanted = new Set(triggerMessageIds);
    return [...this.runs.entries()]
      .filter(([, run]) => run.threadId === threadId && wanted.has(run.triggerMessageId) && run.entries.length > 0)
      .map(([runId, run]) => ({
        runId,
        ...run,
        entries: run.entries.filter((entry) => entry.seq > (after?.get(runId) ?? -1)),
      }));
  }

  size(runId: string): number {
    return this.runs.get(runId)?.entries.reduce((total, entry) => total + JSON.stringify(entry.parts).length, 0) ?? 0;
  }

  setAccess(): void {
    // There is no host record without a journal on disk.
  }

  operations(): OperationRecord[] {
    return [];
  }

  setAnswerAccess(runId: string, access: TranscriptAccess): void {
    const run = this.runs.get(runId);
    if (run !== undefined) run.access = access;
  }

  answerAccess(threadId: string): Map<string, TranscriptAccess | null> {
    const clean = this.cleanUntil(threadId);
    return new Map(
      [...this.runs]
        .filter(([, run]) => run.threadId === threadId)
        .map(([runId, run]) => [runId, run.access ?? (clean ? { folderIds: [], toolGroups: [] } : null)]),
    );
  }

  cleanUntil(threadId: string): boolean {
    return ![...this.runs.values()].some(
      (run) => run.threadId === threadId && run.entries.some((entry) => entry.kind === 'tool_result'),
    );
  }

  lastTurn(runId: string): number {
    return this.runs.get(runId)?.entries.reduce((last, entry) => Math.max(last, entry.turn), 0) ?? 0;
  }

  /** Nothing to reconcile: it does not outlive the process. */
  unanswered(): UnansweredToolCall[] {
    return [];
  }

  runInfo(runId: string): RunTranscriptState | null {
    const run = this.runs.get(runId);
    return run === undefined
      ? null
      : { projectId: run.projectId, agentId: run.agentId, transcriptVersion: 1, stopReason: run.stopReason };
  }

  setUsage(): void {
    // Usage of an unpersisted transcript has nowhere to go.
  }

  setStopReason(runId: string, reason: string | null): void {
    const run = this.runs.get(runId);
    if (run !== undefined) run.stopReason = reason;
  }
}
