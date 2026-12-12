import {
  CasError,
  newEntityId,
  runUsageSchema,
  type RunUsage,
  transcriptContentSchema,
  transcriptEntrySchema,
  TRANSCRIPT_VERSION,
  type TranscriptEntry,
  type TranscriptEntryKind,
  type TranscriptPart,
  type ToolCallStatus,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseJsonColumn } from './row-helpers';

export interface TranscriptAppendInput {
  readonly runId: string;
  readonly threadId: string;
  readonly kind: TranscriptEntryKind;
  readonly turn: number;
  readonly parts: readonly TranscriptPart[];
  /** The `tool_calls` row a result answers; at most one result is kept per call. */
  readonly toolCallId?: string;
}

export interface RunTranscriptInfo {
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly transcriptVersion: number | null;
  readonly stopReason: string | null;
}

export interface StoredRunTranscript {
  readonly runId: string;
  readonly triggerMessageId: string;
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly stopReason: string | null;
  readonly entries: readonly TranscriptEntry[];
}

export interface UnansweredCall {
  readonly runId: string;
  readonly threadId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly status: ToolCallStatus;
  readonly resultText: string | null;
  readonly turn: number;
}

interface EntryRow {
  readonly run_id: string;
  readonly seq: number;
  readonly kind: string;
  readonly turn: number;
  readonly content_json: string;
  readonly trigger_message_id: string;
  readonly project_id: string | null;
  readonly agent_id: string | null;
  readonly stop_reason: string | null;
}

/** SQLite's default limit of bound parameters is well above this. */
const TRIGGERS_PER_QUERY = 400;

/** Persists run transcripts (R3.1-DISENO §2, §4). Reads are limited to the runs asked for. */
export class TranscriptRepository {
  constructor(private readonly driver: SqlDriver) {}

  /** Opens the transcript of a run and records the scope it starts in. */
  start(run: { readonly runId: string; readonly projectId: string | null; readonly agentId: string | null }): void {
    this.driver.run('UPDATE runs SET project_id = ?, agent_id = ?, transcript_version = ? WHERE id = ?', [
      run.projectId,
      run.agentId,
      TRANSCRIPT_VERSION,
      run.runId,
    ]);
  }

  runInfo(runId: string): RunTranscriptInfo | null {
    const row = this.driver.get<{ project_id: string | null; agent_id: string | null; transcript_version: number | null; stop_reason: string | null }>(
      'SELECT * FROM runs WHERE id = ?',
      [runId],
    );
    return row === undefined
      ? null
      : { projectId: row.project_id, agentId: row.agent_id, transcriptVersion: row.transcript_version, stopReason: row.stop_reason };
  }

  /** Cumulative usage, saved with every model turn so it survives a shutdown. */
  setUsage(runId: string, usage: RunUsage): void {
    this.driver.run('UPDATE runs SET usage_json = ? WHERE id = ?', [JSON.stringify(runUsageSchema.parse(usage)), runId]);
  }

  setStopReason(runId: string, reason: string | null): void {
    this.driver.run('UPDATE runs SET stop_reason = ? WHERE id = ?', [reason, runId]);
  }

  /** Appends at the end of the run. Nothing is written for a conversation that was deleted. */
  append(input: TranscriptAppendInput, now: number = Date.now()): void {
    const content = JSON.stringify(transcriptContentSchema.parse({ schemaVersion: TRANSCRIPT_VERSION, parts: input.parts }));
    const toolCallId = input.toolCallId ?? null;
    this.driver.run(
      `INSERT INTO run_entries (id, run_id, thread_id, seq, kind, turn, content_json, tool_call_id, created_at)
       SELECT ?, ?, ?, (SELECT COALESCE(MAX(seq), -1) + 1 FROM run_entries WHERE run_id = ?), ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM threads WHERE id = ? AND deleted_at IS NULL)
         AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM run_entries WHERE tool_call_id = ?))`,
      [
        newEntityId('ent', now),
        input.runId,
        input.threadId,
        input.runId,
        input.kind,
        input.turn,
        content,
        toolCallId,
        now,
        input.threadId,
        toolCallId,
        toolCallId,
      ],
    );
  }

  /** Transcripts of the runs started by these messages; runs without entries are left out. */
  load(threadId: string, triggerMessageIds: readonly string[]): StoredRunTranscript[] {
    const runs = new Map<string, StoredRunTranscript & { readonly entries: TranscriptEntry[] }>();
    for (let start = 0; start < triggerMessageIds.length; start += TRIGGERS_PER_QUERY) {
      const ids = triggerMessageIds.slice(start, start + TRIGGERS_PER_QUERY);
      const rows = this.driver.all<EntryRow>(
        `SELECT e.run_id, e.seq, e.kind, e.turn, e.content_json,
                r.trigger_message_id, r.project_id, r.agent_id, r.stop_reason
         FROM run_entries e JOIN runs r ON r.id = e.run_id
         WHERE e.thread_id = ? AND r.trigger_message_id IN (${ids.map(() => '?').join(', ')})
         ORDER BY e.run_id, e.seq`,
        [threadId, ...ids],
      );
      for (const row of rows) {
        let run = runs.get(row.run_id);
        if (run === undefined) {
          run = {
            runId: row.run_id,
            triggerMessageId: row.trigger_message_id,
            projectId: row.project_id,
            agentId: row.agent_id,
            stopReason: row.stop_reason,
            entries: [],
          };
          runs.set(row.run_id, run);
        }
        run.entries.push(this.toEntry(row));
      }
    }
    return [...runs.values()];
  }

  lastTurn(runId: string): number {
    return this.driver.get<{ turn: number }>('SELECT COALESCE(MAX(turn), 0) AS turn FROM run_entries WHERE run_id = ?', [runId])?.turn ?? 0;
  }

  /** Calls of a transcript run that have no result entry (recovery, R3.1-DISENO §4). */
  unanswered(runId?: string): UnansweredCall[] {
    return this.driver
      .all<{
        run_id: string;
        thread_id: string;
        id: string;
        tool_name: string;
        status: string;
        result_text: string | null;
        turn: number | null;
      }>(
        `SELECT c.run_id, c.thread_id, c.id, c.tool_name, c.status, c.result_text, c.turn
         FROM tool_calls c
         JOIN runs r ON r.id = c.run_id
         JOIN threads t ON t.id = c.thread_id
         WHERE r.transcript_version IS NOT NULL AND t.deleted_at IS NULL
           ${runId === undefined ? '' : 'AND c.run_id = ?'}
           AND NOT EXISTS (SELECT 1 FROM run_entries e WHERE e.tool_call_id = c.id)
         ORDER BY c.run_id, c.seq`,
        runId === undefined ? [] : [runId],
      )
      .map((row) => ({
        runId: row.run_id,
        threadId: row.thread_id,
        toolCallId: row.id,
        toolName: row.tool_name,
        status: row.status as ToolCallStatus,
        resultText: row.result_text,
        turn: row.turn ?? 0,
      }));
  }

  private toEntry(row: EntryRow): TranscriptEntry {
    const content = parseJsonColumn(transcriptContentSchema, row.content_json, 'run_entries.content_json');
    const parsed = transcriptEntrySchema.safeParse({
      runId: row.run_id,
      seq: row.seq,
      kind: row.kind,
      turn: row.turn,
      parts: content.parts,
    });
    if (!parsed.success) {
      throw new CasError('E_VALIDATION', 'run entry row failed schema validation', parsed.error.issues);
    }
    return parsed.data;
  }
}
