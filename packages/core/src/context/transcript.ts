import type { RunUsage, ToolCallStatus, TranscriptEntry, TranscriptEntryKind, TranscriptPart } from '@cas/protocol';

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
  append(input: TranscriptAppend): void;
  load(threadId: string, triggerMessageIds: readonly string[]): readonly RunTranscript[];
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
  readonly entries: (TranscriptEntry & { readonly toolCallId: string | null })[];
}

export class InMemoryTranscript implements TranscriptPort {
  private readonly runs = new Map<string, MemoryRun>();

  start(run: Parameters<TranscriptPort['start']>[0]): void {
    this.runs.set(run.runId, { ...run, stopReason: null, entries: this.runs.get(run.runId)?.entries ?? [] });
  }

  append(input: TranscriptAppend): void {
    const run = this.runs.get(input.runId);
    const toolCallId = input.toolCallId ?? null;
    if (run === undefined || (toolCallId !== null && run.entries.some((entry) => entry.toolCallId === toolCallId))) {
      return;
    }
    run.entries.push({ runId: input.runId, seq: run.entries.length, kind: input.kind, turn: input.turn, parts: [...input.parts], toolCallId });
  }

  load(threadId: string, triggerMessageIds: readonly string[]): RunTranscript[] {
    const wanted = new Set(triggerMessageIds);
    return [...this.runs.entries()]
      .filter(([, run]) => run.threadId === threadId && wanted.has(run.triggerMessageId) && run.entries.length > 0)
      .map(([runId, run]) => ({ runId, ...run }));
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
