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
  type TranscriptAccess,
  type TranscriptPart,
  type ToolCallStatus,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { cleanEvidenceSql, parseAccess, parseJsonColumn } from './row-helpers';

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
}

export interface StoredOperation {
  readonly toolName: string;
  readonly target: string;
  readonly status: ToolCallStatus;
  readonly attempted: boolean;
  readonly outcome: 'succeeded' | 'failed' | 'unknown' | null;
  readonly resolution: string | null;
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly access: TranscriptAccess | null;
}

/** SQLite's default limit of bound parameters is well above this. */
const TRIGGERS_PER_QUERY = 400;

/** Persists run transcripts (R3.1-DISENO §2, §4). Reads are limited to the runs asked for. */
export class TranscriptRepository {
  constructor(private readonly driver: SqlDriver) {}

  /** Opens the transcript of a run and records the scope it starts in. */
  start(run: {
    readonly runId: string;
    readonly projectId: string | null;
    readonly agentId: string | null;
  }): void {
    this.driver.run('UPDATE runs SET project_id = ?, agent_id = ?, transcript_version = ? WHERE id = ?', [
      run.projectId,
      run.agentId,
      TRANSCRIPT_VERSION,
      run.runId,
    ]);
  }

  runInfo(runId: string): RunTranscriptInfo | null {
    const row = this.driver.get<{
      project_id: string | null;
      agent_id: string | null;
      transcript_version: number | null;
      stop_reason: string | null;
    }>('SELECT * FROM runs WHERE id = ?', [runId]);
    return row === undefined
      ? null
      : {
          projectId: row.project_id,
          agentId: row.agent_id,
          transcriptVersion: row.transcript_version,
          stopReason: row.stop_reason,
        };
  }

  /** Cumulative usage, saved with every model turn so it survives a shutdown. */
  setUsage(runId: string, usage: RunUsage): void {
    this.driver.run('UPDATE runs SET usage_json = ? WHERE id = ?', [
      JSON.stringify(runUsageSchema.parse(usage)),
      runId,
    ]);
  }

  setStopReason(runId: string, reason: string | null): void {
    this.driver.run('UPDATE runs SET stop_reason = ? WHERE id = ?', [reason, runId]);
  }

  /** Appends at the end of the run. Nothing is written for a conversation that was deleted. */
  append(input: TranscriptAppendInput, now: number = Date.now()): number {
    const content = JSON.stringify(
      transcriptContentSchema.parse({ schemaVersion: TRANSCRIPT_VERSION, parts: input.parts }),
    );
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
    // At most one result per call is inserted; counting a refused one only makes the limit stricter.
    return content.length;
  }

  /**
   * Transcripts of the runs started by these messages; runs without entries are left out. With
   * `after`, only what each run added since.
   */
  load(
    threadId: string,
    triggerMessageIds: readonly string[],
    after?: ReadonlyMap<string, number>,
  ): StoredRunTranscript[] {
    const runs: StoredRunTranscript[] = [];
    for (let start = 0; start < triggerMessageIds.length; start += TRIGGERS_PER_QUERY) {
      const ids = triggerMessageIds.slice(start, start + TRIGGERS_PER_QUERY);
      const headers = this.driver.all<{
        id: string;
        trigger_message_id: string;
        project_id: string | null;
        agent_id: string | null;
        stop_reason: string | null;
      }>(
        `SELECT r.id, r.trigger_message_id, r.project_id, r.agent_id, r.stop_reason FROM runs r
         WHERE r.thread_id = ? AND r.trigger_message_id IN (${ids.map(() => '?').join(', ')})
           AND EXISTS (SELECT 1 FROM run_entries e WHERE e.run_id = r.id)
         ORDER BY r.id`,
        [threadId, ...ids],
      );
      for (const header of headers) {
        const entries = this.driver
          .all<EntryRow>(
            `SELECT run_id, seq, kind, turn, content_json FROM run_entries WHERE run_id = ? AND seq > ? ORDER BY seq`,
            [header.id, after?.get(header.id) ?? -1],
          )
          .map((row) => this.toEntry(row));
        runs.push({
          runId: header.id,
          triggerMessageId: header.trigger_message_id,
          projectId: header.project_id,
          agentId: header.agent_id,
          stopReason: header.stop_reason,
          entries,
        });
      }
    }
    return runs;
  }

  size(runId: string): number {
    return (
      this.driver.get<{ n: number }>(
        'SELECT COALESCE(SUM(LENGTH(content_json)), 0) AS n FROM run_entries WHERE run_id = ?',
        [runId],
      )?.n ?? 0
    );
  }

  setAccess(toolCallId: string, access: TranscriptAccess): void {
    this.driver.run('UPDATE tool_calls SET access_json = ? WHERE id = ?', [
      JSON.stringify(access),
      toolCallId,
    ]);
  }

  operations(threadId: string, toolNames: readonly string[]): StoredOperation[] {
    if (toolNames.length === 0) return [];
    return this.driver
      .all<{
        tool_name: string;
        target: string | null;
        status: string;
        attempted: number;
        outcome: 'succeeded' | 'failed' | 'unknown' | null;
        resolution: string | null;
        project_id: string | null;
        agent_id: string | null;
        access_json: string | null;
      }>(
        `SELECT c.tool_name, COALESCE(json_extract(c.view_json, '$.target'), c.input_summary) AS target, c.status,
                j.id IS NOT NULL AS attempted, j.resolution,
                (SELECT o.outcome FROM operation_journal o WHERE o.tool_call_id = c.id AND o.phase = 'outcome'
                   ORDER BY o.at DESC LIMIT 1) AS outcome,
                r.project_id, r.agent_id, c.access_json
         FROM tool_calls c
         JOIN runs r ON r.id = c.run_id
         LEFT JOIN operation_journal j ON j.tool_call_id = c.id AND j.phase = 'intent'
         WHERE c.thread_id = ? AND c.tool_name IN (${toolNames.map(() => '?').join(', ')})
         ORDER BY c.started_at, c.run_id, c.seq`,
        [threadId, ...toolNames],
      )
      .map((row) => ({
        toolName: row.tool_name,
        target: row.target ?? '',
        status: row.status as ToolCallStatus,
        attempted: row.attempted === 1,
        outcome: row.outcome,
        resolution: row.resolution,
        projectId: row.project_id,
        agentId: row.agent_id,
        access: parseAccess(row.access_json),
      }));
  }

  recordedAccess(runId: string, threadId: string): TranscriptAccess | null {
    const row = this.driver.get<{ access_json: string | null }>(
      'SELECT access_json FROM runs WHERE id=? AND thread_id=?',
      [runId, threadId],
    );
    return row ? (parseAccess(row.access_json) ?? null) : null;
  }

  setAnswerAccess(runId: string, access: TranscriptAccess): void {
    this.driver.run('UPDATE runs SET access_json = ? WHERE id = ?', [JSON.stringify(access), runId]);
  }

  /**
   * Without a record, a run depends on nothing from tools only with evidence of it. The memory of
   * the project it ran in may have been in front of it, so it stays in that project.
   */
  answerAccess(threadId: string): Map<string, TranscriptAccess | null> {
    const rows = this.driver.all<{
      id: string;
      access_json: string | null;
      project: string | null;
      clean: number;
    }>(
      `SELECT r.id, r.access_json, COALESCE(r.project_id, t.project_id) AS project,
         ${cleanEvidenceSql('r.thread_id', 'COALESCE(r.ended_at, r.started_at)')} AS clean
       FROM runs r JOIN threads t ON t.id = r.thread_id
       WHERE r.thread_id = ? OR r.id IN (SELECT run_id FROM messages WHERE thread_id = ? AND run_id IS NOT NULL)`,
      [threadId, threadId],
    );
    return new Map(
      rows.map((row) => {
        const unrecorded =
          row.clean === 1
            ? {
                folderIds: [],
                toolGroups: [],
                ...(row.project === null ? {} : { projectIds: [row.project] }),
              }
            : null;
        return [row.id, parseAccess(row.access_json) ?? unrecorded];
      }),
    );
  }

  /** The same for a summary without a record, which must also come from where the conversation is. */
  cleanUntil(threadId: string, at: string): boolean {
    const row = this.driver.get<{ clean: number }>(
      `SELECT (${cleanEvidenceSql('t.id', '?')} AND NOT EXISTS (SELECT 1 FROM runs r
         WHERE r.thread_id = t.id AND r.project_id IS NOT NULL AND r.project_id IS NOT t.project_id)) AS clean
       FROM threads t WHERE t.id = ?`,
      [Date.parse(at), Date.parse(at), threadId],
    );
    return row?.clean === 1;
  }

  lastTurn(runId: string): number {
    return (
      this.driver.get<{ turn: number }>(
        'SELECT COALESCE(MAX(turn), 0) AS turn FROM run_entries WHERE run_id = ?',
        [runId],
      )?.turn ?? 0
    );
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
