import {
  approvalDtoSchema,
  approvalStatusSchema,
  checkpointDtoSchema,
  journalEntryDtoSchema,
  newEntityId,
  operationViewSchema,
  permissionRuleDtoSchema,
  rulePatternSchema,
  toolCallDtoSchema,
  toolEffectSchema,
  CasError,
  type ApprovalDTO,
  type ApprovalDecision,
  type ApprovalStatus,
  type CheckpointDTO,
  type JournalEntryDTO,
  type OperationView,
  type PermissionRuleDTO,
  type RulePattern,
  type ToolCallDTO,
  type ToolCallStatus,
  type ToolEffect,
  type ToolErrorCode,
  type TrustLevel,
} from '@cas/protocol';
import { z } from 'zod';
import type { SqlDriver } from './driver';
import { withTransaction } from './transaction';
import { parseJsonColumn, parseNullableJsonColumn, toIso } from './row-helpers';

/**
 * R3 persistence (MODELO-DATOS §3: tool_calls, approvals, operation_journal,
 * permission_rules, checkpoints). Every row is validated against the protocol
 * schema on the way out; a malformed row is a typed error, never a silent
 * default. Conditional UPDATEs make state transitions atomic: an approval can
 * be decided once and consumed once even with overlapping calls.
 */

function validate<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', `${what} row failed schema validation`, parsed.error.issues);
  }
  return parsed.data;
}

const effectsSchema = z.array(toolEffectSchema);

/** The stored form of a view; an unreadable one is refused before it reaches the database. */
function viewJson(view: OperationView, what: string): string {
  return JSON.stringify(validate(operationViewSchema, view, what));
}

/** A tool call stays readable without its view: the list falls back to the input summary. */
function readableView(json: string | null): OperationView | null {
  try {
    return parseNullableJsonColumn(operationViewSchema, json, 'tool_calls.view_json');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- tool calls

interface ToolCallRow {
  readonly text_offset: number | null;
  readonly id: string;
  readonly run_id: string;
  readonly thread_id: string;
  readonly seq: number;
  readonly tool_name: string;
  readonly tool_version: string;
  readonly trust_level: string;
  readonly effects_json: string;
  readonly status: string;
  readonly input_summary: string;
  readonly view_json: string | null;
  readonly result_text: string | null;
  readonly result_truncated: number;
  readonly error_code: string | null;
  readonly approval_id: string | null;
  readonly operation_digest: string | null;
  readonly checkpoint_id: string | null;
  readonly started_at: number;
  readonly ended_at: number | null;
}

// Every column: a profile being upgraded may not have the newest ones yet.
const TOOL_CALL_COLUMNS = '*';

function toToolCall(row: ToolCallRow): ToolCallDTO {
  return validate(
    toolCallDtoSchema,
    {
      id: row.id,
      runId: row.run_id,
      threadId: row.thread_id,
      seq: row.seq,
      textOffset: row.text_offset ?? null,
      toolName: row.tool_name,
      toolVersion: row.tool_version,
      trustLevel: row.trust_level,
      effects: parseJsonColumn(effectsSchema, row.effects_json, 'tool_calls.effects_json'),
      status: row.status,
      inputSummary: row.input_summary,
      view: readableView(row.view_json),
      resultText: row.result_text,
      resultTruncated: row.result_truncated === 1,
      errorCode: row.error_code,
      approvalId: row.approval_id,
      operationDigest: row.operation_digest,
      checkpointId: row.checkpoint_id,
      startedAt: toIso(row.started_at),
      endedAt: row.ended_at === null ? null : toIso(row.ended_at),
      durationMs: row.ended_at === null ? null : Math.max(0, row.ended_at - row.started_at),
    },
    'tool call',
  );
}

export interface ToolCallCreateInput {
  readonly textOffset?: number;
  readonly runId: string;
  readonly threadId: string;
  readonly providerCallId: string;
  readonly toolName: string;
  readonly toolVersion: string;
  readonly trustLevel: TrustLevel;
  readonly effects: readonly ToolEffect[];
  readonly status: ToolCallStatus;
  readonly inputSummary: string;
  readonly errorCode?: ToolErrorCode | null;
  readonly resultText?: string | null;
  readonly endedAt?: number | null;
  /** Model turn that asked for the call, and hash of tool plus arguments (R3.1). */
  readonly turn?: number;
  readonly callKey?: string;
}

export interface ToolCallUpdate {
  /** The plan task in progress when the operation started. */
  readonly planId?: string;
  readonly planTask?: string;
  readonly status?: ToolCallStatus;
  readonly view?: OperationView | null;
  readonly resultText?: string | null;
  readonly resultTruncated?: boolean;
  readonly errorCode?: ToolErrorCode | null;
  readonly approvalId?: string | null;
  readonly operationDigest?: string | null;
  readonly checkpointId?: string | null;
  readonly endedAt?: number | null;
}

export class ToolCallRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: ToolCallCreateInput, now: number = Date.now()): ToolCallDTO {
    const id = newEntityId('tcl', now);
    const next = this.driver.get<{ next: number }>('SELECT COALESCE(MAX(seq), -1) + 1 AS next FROM tool_calls WHERE run_id = ?', [input.runId]);
    this.driver.run(
      `INSERT INTO tool_calls (id, run_id, thread_id, seq, provider_call_id, tool_name, tool_version, trust_level, effects_json,
         status, input_summary, result_text, error_code, started_at, ended_at, turn, call_key, text_offset)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.runId,
        input.threadId,
        next?.next ?? 0,
        input.providerCallId,
        input.toolName,
        input.toolVersion,
        input.trustLevel,
        JSON.stringify(input.effects),
        input.status,
        input.inputSummary,
        input.resultText ?? null,
        input.errorCode ?? null,
        now,
        input.endedAt ?? null,
        input.turn ?? null,
        input.callKey ?? null,
        input.textOffset ?? null,
      ],
    );
    return this.require(id);
  }

  update(id: string, update: ToolCallUpdate): ToolCallDTO {
    const sets: string[] = [];
    const params: unknown[] = [];
    const set = (column: string, value: unknown): void => {
      sets.push(`${column} = ?`);
      params.push(value);
    };
    if (update.status !== undefined) set('status', update.status);
    if (update.view !== undefined) set('view_json', update.view === null ? null : viewJson(update.view, 'tool call view'));
    if (update.resultText !== undefined) set('result_text', update.resultText);
    if (update.resultTruncated !== undefined) set('result_truncated', update.resultTruncated ? 1 : 0);
    if (update.errorCode !== undefined) set('error_code', update.errorCode);
    if (update.approvalId !== undefined) set('approval_id', update.approvalId);
    if (update.operationDigest !== undefined) set('operation_digest', update.operationDigest);
    if (update.checkpointId !== undefined) set('checkpoint_id', update.checkpointId);
    if (update.planId !== undefined) set('plan_id', update.planId);
    if (update.planTask !== undefined) set('plan_task', update.planTask);
    if (update.endedAt !== undefined) set('ended_at', update.endedAt);
    if (sets.length > 0) {
      this.driver.run(`UPDATE tool_calls SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    }
    return this.require(id);
  }

  get(id: string): ToolCallDTO | null {
    const row = this.driver.get<ToolCallRow>(`SELECT ${TOOL_CALL_COLUMNS} FROM tool_calls WHERE id = ?`, [id]);
    return row === undefined ? null : toToolCall(row);
  }

  listByThread(threadId: string): ToolCallDTO[] {
    return this.driver
      .all<ToolCallRow>(`SELECT ${TOOL_CALL_COLUMNS} FROM tool_calls WHERE thread_id = ? ORDER BY started_at ASC, seq ASC`, [threadId])
      .map(toToolCall);
  }

  /**
   * Startup recovery: a call still pending approval never started (cancelled);
   * one that was running has an unknown outcome and is reported, never retried.
   */
  recoverInterrupted(at: number = Date.now()): { cancelled: number; unknown: number } {
    this.driver.run(`UPDATE tool_calls SET status = 'not_executed', error_code = 'NOT_EXECUTED', ended_at = ? WHERE status = 'planned'`, [at]);
    const pending = this.driver.all<{ id: string }>(`SELECT id FROM tool_calls WHERE status = 'pending_approval'`);
    const running = this.driver.all<{ id: string }>(`SELECT id FROM tool_calls WHERE status = 'running'`);
    this.driver.run(`UPDATE tool_calls SET status = 'cancelled', error_code = 'CANCELLED', ended_at = ? WHERE status = 'pending_approval'`, [at]);
    this.driver.run(`UPDATE tool_calls SET status = 'unknown', error_code = 'RESULT_UNCERTAIN', ended_at = ? WHERE status = 'running'`, [at]);
    return { cancelled: pending.length, unknown: running.length };
  }

  private require(id: string): ToolCallDTO {
    const call = this.get(id);
    if (call === null) throw new CasError('E_INTERNAL', `tool call "${id}" not found`);
    return call;
  }
}

// ----------------------------------------------------------------- approvals

interface ApprovalRow {
  readonly id: string;
  readonly run_id: string;
  readonly thread_id: string;
  readonly project_id: string | null;
  readonly tool_call_id: string;
  readonly tool_name: string;
  readonly tool_version: string;
  readonly trust_level: string;
  readonly effects_json: string;
  readonly view_json: string;
  readonly operation_digest: string;
  readonly data_leaves_device: number;
  readonly rule_pattern_json: string | null;
  readonly status: string;
  readonly decision: string | null;
  readonly created_at: number;
  readonly expires_at: number;
  readonly decided_at: number | null;
  readonly consumed_at: number | null;
}

const APPROVAL_COLUMNS = `id, run_id, thread_id, project_id, tool_call_id, tool_name, tool_version, trust_level, effects_json, view_json,
  operation_digest, data_leaves_device, rule_pattern_json, status, decision, created_at, expires_at, decided_at, consumed_at`;

function toApproval(row: ApprovalRow): ApprovalDTO {
  return validate(
    approvalDtoSchema,
    {
      id: row.id,
      runId: row.run_id,
      threadId: row.thread_id,
      projectId: row.project_id,
      toolCallId: row.tool_call_id,
      toolName: row.tool_name,
      toolVersion: row.tool_version,
      trustLevel: row.trust_level,
      effects: parseJsonColumn(effectsSchema, row.effects_json, 'approvals.effects_json'),
      view: parseJsonColumn(operationViewSchema, row.view_json, 'approvals.view_json'),
      operationDigest: row.operation_digest,
      dataLeavesDevice: row.data_leaves_device === 1,
      rulePattern: parseNullableJsonColumn(rulePatternSchema, row.rule_pattern_json, 'approvals.rule_pattern_json'),
      status: row.status,
      decision: row.decision,
      createdAt: toIso(row.created_at),
      expiresAt: toIso(row.expires_at),
      decidedAt: row.decided_at === null ? null : toIso(row.decided_at),
    },
    'approval',
  );
}

export interface ApprovalCreateInput {
  readonly runId: string;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly toolVersion: string;
  readonly trustLevel: TrustLevel;
  readonly effects: readonly ToolEffect[];
  readonly view: OperationView;
  readonly operationDigest: string;
  readonly dataLeavesDevice: boolean;
  readonly rulePattern: RulePattern | null;
  readonly expiresAt: number;
}

export interface ApprovalListParams {
  readonly status?: ApprovalStatus;
  readonly threadId?: string;
  readonly limit?: number;
}

export class ApprovalRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: ApprovalCreateInput, now: number = Date.now()): ApprovalDTO {
    const id = newEntityId('apr', now);
    this.driver.run(
      `INSERT INTO approvals (id, run_id, thread_id, project_id, tool_call_id, tool_name, tool_version, trust_level, effects_json,
         view_json, operation_digest, data_leaves_device, rule_pattern_json, status, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        id,
        input.runId,
        input.threadId,
        input.projectId,
        input.toolCallId,
        input.toolName,
        input.toolVersion,
        input.trustLevel,
        JSON.stringify(input.effects),
        viewJson(input.view, 'approval view'),
        input.operationDigest,
        input.dataLeavesDevice ? 1 : 0,
        input.rulePattern === null ? null : JSON.stringify(input.rulePattern),
        now,
        input.expiresAt,
      ],
    );
    return this.require(id);
  }

  get(id: string): ApprovalDTO | null {
    const row = this.driver.get<ApprovalRow>(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE id = ?`, [id]);
    return row === undefined ? null : this.read(row);
  }

  list(params: ApprovalListParams = {}): ApprovalDTO[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (params.status !== undefined) {
      where.push('status = ?');
      args.push(approvalStatusSchema.parse(params.status));
    }
    if (params.threadId !== undefined) {
      where.push('thread_id = ?');
      args.push(params.threadId);
    }
    // What a deleted conversation asked for has nothing left to show.
    where.push('thread_id NOT IN (SELECT id FROM threads WHERE deleted_at IS NOT NULL)');
    const sql = `SELECT ${APPROVAL_COLUMNS} FROM approvals ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC LIMIT ?`;
    return this.driver.all<ApprovalRow>(sql, [...args, params.limit ?? 200]).flatMap((row) => this.read(row) ?? []);
  }

  /**
   * Decides a pending approval exactly once. Returns false when it was not
   * pending any more (already decided, expired or cancelled): a stale or
   * repeated click can never turn a denial into an allow.
   */
  decide(id: string, decision: ApprovalDecision, now: number = Date.now()): boolean {
    const status: ApprovalStatus = decision === 'deny' ? 'denied' : 'allowed';
    return this.transition(
      `UPDATE approvals SET status = ?, decision = ?, decided_at = ? WHERE id = ? AND status = 'pending' AND expires_at > ?`,
      [status, decision, now, id, now],
    );
  }

  /** Marks the approval as spent; it can authorize one execution only. */
  consume(id: string, now: number = Date.now()): boolean {
    return this.transition(`UPDATE approvals SET consumed_at = ? WHERE id = ? AND status = 'allowed' AND consumed_at IS NULL`, [now, id]);
  }

  expire(id: string, now: number = Date.now()): boolean {
    return this.transition(`UPDATE approvals SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'`, [now, id]);
  }

  cancel(id: string, now: number = Date.now()): boolean {
    return this.transition(`UPDATE approvals SET status = 'cancelled', decided_at = ? WHERE id = ? AND status = 'pending'`, [now, id]);
  }

  /** Startup: nothing can still be waiting for a decision after a restart. */
  cancelAllPending(now: number = Date.now()): string[] {
    const ids = this.driver.all<{ id: string }>(`SELECT id FROM approvals WHERE status = 'pending'`).map((row) => row.id);
    this.driver.run(`UPDATE approvals SET status = 'cancelled', decided_at = ? WHERE status = 'pending'`, [now]);
    return ids;
  }

  private transition(sql: string, params: unknown[]): boolean {
    this.driver.run(sql, params);
    const changed = this.driver.get<{ n: number }>('SELECT changes() AS n');
    return (changed?.n ?? 0) > 0;
  }

  /**
   * One unreadable row must not hide the others. What cannot be shown cannot
   * be approved: a pending one is cancelled, never allowed.
   */
  private read(row: ApprovalRow): ApprovalDTO | null {
    try {
      return toApproval(row);
    } catch (error) {
      if (!(error instanceof CasError)) throw error;
      this.cancel(row.id);
      return null;
    }
  }

  private require(id: string): ApprovalDTO {
    const approval = this.get(id);
    if (approval === null) throw new CasError('E_INTERNAL', `approval "${id}" not found`);
    return approval;
  }
}

// -------------------------------------------------------------------- journal

interface JournalRow {
  readonly id: string;
  readonly run_id: string;
  readonly tool_call_id: string;
  readonly tool_name: string;
  readonly summary: string;
  readonly operation_digest: string;
  readonly phase: string;
  readonly idempotent: number;
  readonly trust_level: string;
  readonly checkpoint_id: string | null;
  readonly canonical_json: string | null;
  readonly outcome: string | null;
  readonly resolution: string | null;
  readonly at: number;
}

const JOURNAL_COLUMNS = `id, run_id, tool_call_id, tool_name, summary, operation_digest, phase, idempotent, trust_level, checkpoint_id,
  canonical_json, outcome, resolution, at`;

export interface JournalIntentInput {
  readonly runId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly summary: string;
  readonly operationDigest: string;
  readonly idempotent: boolean;
  readonly trustLevel: TrustLevel;
  readonly checkpointId: string | null;
  readonly canonicalJson: string;
}

export interface UncertainOperation {
  readonly entry: JournalEntryDTO;
  readonly canonicalJson: string | null;
}

export interface PriorOperationRow {
  readonly canonicalJson: string | null;
  readonly outcome: 'succeeded' | 'failed' | 'unknown' | null;
  readonly resolution: string | null;
  readonly callStatus: string | null;
  readonly callError: string | null;
  readonly trustLevel: string;
  readonly sameRun: boolean;
  readonly runStatus: string;
  readonly sameRequest: boolean;
}

/** Append-only operation journal (SEGURIDAD §10): `intent` before, `outcome` after. */
export class JournalRepository {
  constructor(private readonly driver: SqlDriver) {}

  appendIntent(input: JournalIntentInput, now: number = Date.now()): string {
    const id = newEntityId('jrn', now);
    this.driver.run(
      `INSERT INTO operation_journal (id, run_id, tool_call_id, tool_name, summary, operation_digest, phase, idempotent, trust_level,
         checkpoint_id, canonical_json, at) VALUES (?, ?, ?, ?, ?, ?, 'intent', ?, ?, ?, ?, ?)`,
      [id, input.runId, input.toolCallId, input.toolName, input.summary.slice(0, 500), input.operationDigest, input.idempotent ? 1 : 0, input.trustLevel, input.checkpointId, input.canonicalJson, now],
    );
    return id;
  }

  hasSideEffects(runId: string): boolean {
    const row = this.driver.get<{ id: string }>(
      `SELECT id FROM operation_journal WHERE run_id = ? AND phase = 'intent' AND idempotent = 0 LIMIT 1`,
      [runId],
    );
    return row !== undefined;
  }

  appendOutcome(toolCallId: string, outcome: 'succeeded' | 'failed' | 'unknown', now: number = Date.now()): void {
    const intent = this.intentRow(toolCallId);
    if (intent === undefined) throw new CasError('E_INTERNAL', 'outcome without a recorded intent');
    this.driver.run(
      `INSERT INTO operation_journal (id, run_id, tool_call_id, tool_name, summary, operation_digest, phase, idempotent, trust_level,
         checkpoint_id, outcome, at) VALUES (?, ?, ?, ?, ?, ?, 'outcome', ?, ?, ?, ?, ?)`,
      [newEntityId('jrn', now), intent.run_id, toolCallId, intent.tool_name, intent.summary, intent.operation_digest, intent.idempotent, intent.trust_level, intent.checkpoint_id, outcome, now],
    );
  }

  list(params: { threadId?: string; uncertainOnly?: boolean; limit?: number } = {}): JournalEntryDTO[] {
    const intents = this.driver.all<JournalRow>(
      // Filtered before the limit: an old uncertain operation must not drop out of sight.
      `SELECT j.* FROM operation_journal j WHERE j.phase = 'intent'
         ${params.threadId === undefined ? '' : 'AND j.run_id IN (SELECT id FROM runs WHERE thread_id = ?)'}
         ${
           params.uncertainOnly === true
             ? `AND j.resolution IS NULL AND COALESCE((SELECT o.outcome FROM operation_journal o
                  WHERE o.tool_call_id = j.tool_call_id AND o.phase = 'outcome' ORDER BY o.at DESC LIMIT 1), 'unknown') = 'unknown'`
             : ''
         }
       ORDER BY j.at DESC LIMIT ?`,
      [...(params.threadId === undefined ? [] : [params.threadId]), params.limit ?? 200],
    );
    const entries = intents.map((intent) => this.toEntry(intent));
    return params.uncertainOnly === true ? entries.filter((entry) => this.isUncertain(entry)) : entries;
  }

  /**
   * Operations with effects already started in this conversation with a given tool, with what is
   * needed to judge whether asking for one again repeats it (R3.1-DISENO §5).
   */
  priorOperations(threadId: string, runId: string, toolName: string): PriorOperationRow[] {
    return this.driver
      .all<{
        canonical_json: string | null;
        outcome: 'succeeded' | 'failed' | 'unknown' | null;
        resolution: string | null;
        call_status: string | null;
        call_error: string | null;
        trust_level: string;
        same_run: number;
        run_status: string;
        same_request: number;
      }>(
        `SELECT j.canonical_json, j.resolution, j.trust_level,
                (SELECT o.outcome FROM operation_journal o WHERE o.tool_call_id = j.tool_call_id AND o.phase = 'outcome'
                   ORDER BY o.at DESC LIMIT 1) AS outcome,
                (SELECT c.status FROM tool_calls c WHERE c.id = j.tool_call_id) AS call_status,
                (SELECT c.error_code FROM tool_calls c WHERE c.id = j.tool_call_id) AS call_error,
                (r.id = ?) AS same_run, r.status AS run_status,
                (SELECT m.content_json FROM messages m WHERE m.id = r.trigger_message_id)
                  IS (SELECT m.content_json FROM messages m
                        WHERE m.id = (SELECT trigger_message_id FROM runs WHERE id = ?)) AS same_request
           FROM operation_journal j JOIN runs r ON r.id = j.run_id
          WHERE r.thread_id = ? AND j.phase = 'intent' AND j.tool_name = ? AND j.idempotent = 0
          ORDER BY j.at, j.rowid`,
        [runId, runId, threadId, toolName],
      )
      .map((row) => ({
        canonicalJson: row.canonical_json,
        outcome: row.outcome,
        resolution: row.resolution,
        callStatus: row.call_status,
        callError: row.call_error,
        trustLevel: row.trust_level,
        sameRun: row.same_run === 1,
        runStatus: row.run_status,
        sameRequest: row.same_request === 1,
      }));
  }

  /** Intents with no outcome, or with outcome `unknown`, that the user has not resolved. */
  uncertain(): UncertainOperation[] {
    return this.list({ uncertainOnly: true, limit: 500 }).map((entry) => ({
      entry,
      canonicalJson: this.intentRow(entry.toolCallId)?.canonical_json ?? null,
    }));
  }

  /** Records what recovery established (`reconciled`) or what the user decided. */
  resolve(toolCallId: string, resolution: 'marked_done' | 'dismissed' | 'reconciled'): JournalEntryDTO | null {
    this.driver.run(`UPDATE operation_journal SET resolution = ? WHERE tool_call_id = ? AND phase = 'intent'`, [resolution, toolCallId]);
    const intent = this.intentRow(toolCallId);
    return intent === undefined ? null : this.toEntry(intent);
  }

  getByToolCall(toolCallId: string): JournalEntryDTO | null {
    const intent = this.intentRow(toolCallId);
    return intent === undefined ? null : this.toEntry(intent);
  }

  private isUncertain(entry: JournalEntryDTO): boolean {
    return entry.resolution === null && (entry.outcome === null || entry.outcome === 'unknown');
  }

  private intentRow(toolCallId: string): JournalRow | undefined {
    return this.driver.get<JournalRow>(`SELECT ${JOURNAL_COLUMNS} FROM operation_journal WHERE tool_call_id = ? AND phase = 'intent'`, [toolCallId]);
  }

  private toEntry(intent: JournalRow): JournalEntryDTO {
    const outcome = this.driver.get<JournalRow>(
      `SELECT ${JOURNAL_COLUMNS} FROM operation_journal WHERE tool_call_id = ? AND phase = 'outcome' ORDER BY at DESC LIMIT 1`,
      [intent.tool_call_id],
    );
    return validate(
      journalEntryDtoSchema,
      {
        id: intent.id,
        runId: intent.run_id,
        toolCallId: intent.tool_call_id,
        toolName: intent.tool_name,
        summary: intent.summary,
        operationDigest: intent.operation_digest,
        idempotent: intent.idempotent === 1,
        trustLevel: intent.trust_level,
        checkpointId: intent.checkpoint_id,
        outcome: outcome?.outcome ?? null,
        resolution: intent.resolution,
        intentAt: toIso(intent.at),
        outcomeAt: outcome === undefined ? null : toIso(outcome.at),
      },
      'journal',
    );
  }
}

// ---------------------------------------------------------- permission rules

interface RuleRow {
  readonly id: string;
  readonly project_id: string;
  readonly kind: string;
  readonly folder: string;
  readonly command: string | null;
  readonly cwd: string | null;
  readonly shell: string | null;
  readonly timeout_seconds: number | null;
  readonly created_at: number;
}

function toRule(row: RuleRow): PermissionRuleDTO {
  return validate(
    permissionRuleDtoSchema,
    {
      id: row.id,
      scope: 'always',
      projectId: row.project_id,
      pattern: { kind: row.kind, folder: row.folder, command: row.command, cwd: row.cwd, shell: row.shell, timeoutSeconds: row.timeout_seconds },
      createdAt: toIso(row.created_at),
    },
    'permission rule',
  );
}

/** `allow_always` rules. Session rules live in memory (see the PolicyEngine). */
export class PermissionRuleRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(projectId: string, pattern: RulePattern, now: number = Date.now()): PermissionRuleDTO {
    const existing = this.find(projectId, pattern);
    if (existing !== null) return existing;
    const id = newEntityId('rul', now);
    this.driver.run(
      `INSERT INTO permission_rules (id, project_id, kind, folder, command, cwd, shell, timeout_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, projectId, pattern.kind, pattern.folder, pattern.command, pattern.cwd, pattern.shell, pattern.timeoutSeconds, now],
    );
    const created = this.get(id);
    if (created === null) throw new CasError('E_INTERNAL', 'rule not found after insert');
    return created;
  }

  find(projectId: string, pattern: RulePattern): PermissionRuleDTO | null {
    const row = this.driver.get<RuleRow>(
      `SELECT * FROM permission_rules WHERE project_id = ? AND kind = ? AND folder = ? AND COALESCE(command, '') = ? AND COALESCE(cwd, '') = ? AND COALESCE(shell, '') = ? AND COALESCE(timeout_seconds, 0) = ?`,
      [projectId, pattern.kind, pattern.folder, pattern.command ?? '', pattern.cwd ?? '', pattern.shell ?? '', pattern.timeoutSeconds ?? 0],
    );
    return row === undefined ? null : toRule(row);
  }

  get(id: string): PermissionRuleDTO | null {
    const row = this.driver.get<RuleRow>('SELECT * FROM permission_rules WHERE id = ?', [id]);
    return row === undefined ? null : toRule(row);
  }

  list(projectId?: string): PermissionRuleDTO[] {
    const rows =
      projectId === undefined
        ? this.driver.all<RuleRow>('SELECT * FROM permission_rules ORDER BY created_at DESC')
        : this.driver.all<RuleRow>('SELECT * FROM permission_rules WHERE project_id = ? ORDER BY created_at DESC', [projectId]);
    return rows.map(toRule);
  }

  delete(id: string): void {
    this.driver.run('DELETE FROM permission_rules WHERE id = ?', [id]);
  }
}

// ---------------------------------------------------------------- checkpoints

interface CheckpointRow {
  readonly id: string;
  readonly project_id: string | null;
  readonly thread_id: string | null;
  readonly run_id: string | null;
  readonly folder_path: string;
  readonly reason: string;
  readonly file_count: number;
  readonly bytes: number;
  readonly complete: number;
  readonly created_at: number;
  readonly restored_at: number | null;
}

function toCheckpoint(row: CheckpointRow): CheckpointDTO {
  return validate(
    checkpointDtoSchema,
    {
      id: row.id,
      projectId: row.project_id,
      threadId: row.thread_id,
      runId: row.run_id,
      folderPath: row.folder_path,
      reason: row.reason,
      fileCount: row.file_count,
      bytes: row.bytes,
      complete: row.complete === 1,
      createdAt: toIso(row.created_at),
      restoredAt: row.restored_at === null ? null : toIso(row.restored_at),
    },
    'checkpoint',
  );
}

export interface CheckpointCreateInput {
  readonly id: string;
  readonly projectId: string | null;
  readonly threadId: string | null;
  readonly runId: string | null;
  readonly folderPath: string;
  readonly reason: string;
  readonly fileCount: number;
  readonly bytes: number;
  readonly complete: boolean;
}

export class CheckpointRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: CheckpointCreateInput, now: number = Date.now()): CheckpointDTO {
    this.driver.run(
      `INSERT INTO checkpoints (id, project_id, thread_id, run_id, folder_path, reason, file_count, bytes, complete, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.id, input.projectId, input.threadId, input.runId, input.folderPath, input.reason, input.fileCount, input.bytes, input.complete ? 1 : 0, now],
    );
    const created = this.get(input.id);
    if (created === null) throw new CasError('E_INTERNAL', 'checkpoint not found after insert');
    return created;
  }

  get(id: string): CheckpointDTO | null {
    const row = this.driver.get<CheckpointRow>('SELECT * FROM checkpoints WHERE id = ?', [id]);
    return row === undefined ? null : toCheckpoint(row);
  }

  list(params: { projectId?: string; threadId?: string; limit?: number } = {}): CheckpointDTO[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (params.projectId !== undefined) {
      where.push('project_id = ?');
      args.push(params.projectId);
    }
    if (params.threadId !== undefined) {
      where.push('thread_id = ?');
      args.push(params.threadId);
    }
    const sql = `SELECT * FROM checkpoints ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`;
    return this.driver.all<CheckpointRow>(sql, [...args, params.limit ?? 100]).map(toCheckpoint);
  }

  markRestored(id: string, now: number = Date.now()): void {
    this.driver.run('UPDATE checkpoints SET restored_at = ? WHERE id = ?', [now, id]);
  }

  /** Ids beyond the newest `keep` of a project (retention). */
  olderThanNewest(projectId: string | null, keep: number): string[] {
    const rows = this.driver.all<{ id: string }>(
      projectId === null
        ? 'SELECT id FROM checkpoints WHERE project_id IS NULL ORDER BY created_at DESC LIMIT -1 OFFSET ?'
        : 'SELECT id FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET ?',
      projectId === null ? [keep] : [projectId, keep],
    );
    return rows.map((row) => row.id);
  }

  delete(id: string): void {
    this.driver.run('DELETE FROM checkpoints WHERE id = ?', [id]);
  }

  idsOfThread(threadId: string): string[] {
    return this.driver.all<{ id: string }>('SELECT id FROM checkpoints WHERE thread_id = ?', [threadId]).map((row) => row.id);
  }

  deletedConversations(threadIds: readonly string[]): ReadonlySet<string> {
    if (threadIds.length === 0) return new Set();
    return new Set(
      this.driver
        .all<{ id: string }>(
          `SELECT id FROM threads WHERE deleted_at IS NOT NULL AND id IN (${threadIds.map(() => '?').join(',')})`,
          [...threadIds],
        )
        .map((row) => row.id),
    );
  }

  /** The record goes now; the files are owed until `filesRemoved` says otherwise. */
  release(id: string, now: number = Date.now()): void {
    withTransaction(this.driver, () => {
      this.driver.run('INSERT OR IGNORE INTO pending_file_deletions (checkpoint_id, created_at) VALUES (?, ?)', [id, now]);
      this.delete(id);
    });
  }

  pendingFileDeletions(): string[] {
    return this.driver.all<{ checkpoint_id: string }>('SELECT checkpoint_id FROM pending_file_deletions').map((row) => row.checkpoint_id);
  }

  filesRemoved(id: string): void {
    this.driver.run('DELETE FROM pending_file_deletions WHERE checkpoint_id = ?', [id]);
  }
}
