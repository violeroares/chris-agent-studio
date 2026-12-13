import {
  CasError,
  domainErrorDtoSchema,
  modelRefSchema,
  newEntityId,
  reasoningSettingsSchema,
  runDtoSchema,
  runPlacementSchema,
  runStatusSchema,
  runUsageSchema,
  type DomainErrorDTO,
  type ModelRef,
  type ReasoningSettings,
  type RunDTO,
  type RunPlacement,
  type RunStatus,
  type RunUsage,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseJsonColumn, parseNullableJsonColumn, toIso } from './row-helpers';

interface RunRow {
  readonly id: string;
  readonly thread_id: string;
  readonly trigger_message_id: string;
  readonly model_ref_json: string;
  readonly placement_json: string;
  readonly status: string;
  readonly started_at: number | null;
  readonly ended_at: number | null;
  readonly error_json: string | null;
  readonly usage_json: string | null;
  readonly stop_reason: string | null;
  readonly attempts_json: string | null;
  readonly reasoning_settings_json: string | null;
}

/** Every column: a row written before a column existed reads as not having it. */
const RUN_COLUMNS = '*';

export interface RunCreateInput {
  readonly threadId: string;
  readonly triggerMessageId: string;
  readonly modelRef: ModelRef;
  readonly placement: RunPlacement;
  readonly priority?: number;
  /** The reasoning setting the run's requests use (MOD-01); absent = provider default. */
  readonly reasoningSettings?: ReasoningSettings | null;
}

interface RunPatch {
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly usage?: RunUsage | null;
  readonly error?: DomainErrorDTO | null;
  /** The reasoning setting a resumed run adopts (MOD-01). */
  readonly reasoningSettings?: ReasoningSettings | null;
}

export interface RunListFilter {
  readonly threadId?: string;
  readonly status?: RunStatus;
  readonly limit?: number;
}

/** Upper bound for `RunRepository.list` when the caller does not limit. */
export const DEFAULT_RUN_LIST_LIMIT = 100;

function stopDetailOf(json: string | null | undefined): string | undefined {
  if (json == null) return undefined;
  const detail = (JSON.parse(json) as { stopDetail?: unknown }).stopDetail;
  return typeof detail === 'string' ? detail : undefined;
}

function toDto(row: RunRow): RunDTO {
  const modelRef = parseJsonColumn(modelRefSchema, row.model_ref_json, 'runs.model_ref_json');
  const placement = parseJsonColumn(runPlacementSchema, row.placement_json, 'runs.placement_json');
  const error = parseNullableJsonColumn(domainErrorDtoSchema, row.error_json, 'runs.error_json');
  const usage = parseNullableJsonColumn(runUsageSchema, row.usage_json, 'runs.usage_json');
  const durationMs =
    row.started_at !== null && row.ended_at !== null ? Math.max(0, row.ended_at - row.started_at) : null;
  const parsed = runDtoSchema.safeParse({
    id: row.id,
    threadId: row.thread_id,
    triggerMessageId: row.trigger_message_id,
    modelRef,
    placement,
    status: row.status,
    startedAt: row.started_at === null ? null : toIso(row.started_at),
    endedAt: row.ended_at === null ? null : toIso(row.ended_at),
    error,
    usage,
    durationMs,
    ...(row.stop_reason == null ? {} : { stopReason: row.stop_reason }),
    ...(row.stop_reason == null || stopDetailOf(row.attempts_json) === undefined
      ? {}
      : { stopDetail: stopDetailOf(row.attempts_json) }),
    ...(row.reasoning_settings_json == null
      ? {}
      : { reasoningSettings: parseNullableJsonColumn(reasoningSettingsSchema, row.reasoning_settings_json, 'runs.reasoning_settings_json') }),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'run row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists Runs (MODELO-DATOS.md §3 "Ejecuciones", §5). A Run is one model
 * execution over one thread. Status transitions are explicit so the runtime
 * can enforce the lifecycle (queued → streaming → completed/cancelled/failed)
 * and so recovery can mark in-flight runs `interrupted` at startup.
 */
export class RunRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: RunCreateInput): RunDTO {
    const now = Date.now();
    const id = newEntityId('run', now);
    const modelRef = modelRefSchema.parse(input.modelRef);
    const placement = runPlacementSchema.parse(input.placement);
    const reasoning =
      input.reasoningSettings === undefined || input.reasoningSettings === null ? null : JSON.stringify(input.reasoningSettings);
    this.driver.run(
      `INSERT INTO runs (id, thread_id, trigger_message_id, model_ref_json, placement_json,
         status, priority, started_at, ended_at, reasoning_settings_json)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, NULL, NULL, ?)`,
      [
        id,
        input.threadId,
        input.triggerMessageId,
        JSON.stringify(modelRef),
        JSON.stringify(placement),
        input.priority ?? 0,
        reasoning,
      ],
    );
    return this.getOrThrow(id);
  }

  get(runId: string): RunDTO | null {
    const row = this.driver.get<RunRow>(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`, [runId]);
    return row === undefined ? null : toDto(row);
  }

  private getOrThrow(runId: string): RunDTO {
    const run = this.get(runId);
    if (run === null) {
      throw new CasError('E_INTERNAL', `run "${runId}" was not persisted`);
    }
    return run;
  }

  listByThread(threadId: string): RunDTO[] {
    const rows = this.driver.all<RunRow>(
      `SELECT ${RUN_COLUMNS} FROM runs WHERE thread_id = ? ORDER BY started_at DESC`,
      [threadId],
    );
    return rows.map(toDto);
  }

  /**
   * Filtered discovery (R1 block 6, `runs.list`): optional thread/status
   * filters with a bounded limit. Ordered by insertion (rowid DESC) so the
   * newest runs come first even while `started_at` is still NULL (queued).
   */
  list(filter: RunListFilter = {}): RunDTO[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.threadId !== undefined) {
      where.push('thread_id = ?');
      params.push(filter.threadId);
    }
    if (filter.status !== undefined) {
      runStatusSchema.parse(filter.status);
      where.push('status = ?');
      params.push(filter.status);
    }
    let sql = `SELECT ${RUN_COLUMNS} FROM runs`;
    if (where.length > 0) {
      sql += ` WHERE ${where.join(' AND ')}`;
    }
    sql += ' ORDER BY rowid DESC LIMIT ?';
    params.push(filter.limit ?? DEFAULT_RUN_LIST_LIMIT);
    const rows = this.driver.all<RunRow>(sql, params);
    return rows.map(toDto);
  }

  /** The in-flight run for a thread, if any (one-active-run gate, R1-D5). */
  findActiveByThread(threadId: string): RunDTO | null {
    const row = this.driver.get<RunRow>(
      `SELECT ${RUN_COLUMNS} FROM runs WHERE thread_id = ? AND status IN ('queued', 'streaming')
       ORDER BY started_at DESC LIMIT 1`,
      [threadId],
    );
    return row === undefined ? null : toDto(row);
  }

  private patch(runId: string, status: RunStatus, patch: RunPatch): void {
    runStatusSchema.parse(status);
    const sets: string[] = ['status = ?'];
    const params: unknown[] = [status];
    if (patch.startedAt !== undefined) {
      sets.push('started_at = ?');
      params.push(patch.startedAt);
    }
    if (patch.endedAt !== undefined) {
      sets.push('ended_at = ?');
      params.push(patch.endedAt);
    }
    if (patch.usage !== undefined) {
      sets.push('usage_json = ?');
      params.push(patch.usage === null ? null : JSON.stringify(runUsageSchema.parse(patch.usage)));
    }
    if (patch.error !== undefined) {
      sets.push('error_json = ?');
      params.push(patch.error === null ? null : JSON.stringify(domainErrorDtoSchema.parse(patch.error)));
    }
    params.push(runId);
    this.driver.run(`UPDATE runs SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  markStreaming(runId: string, at: number = Date.now()): void {
    this.patch(runId, 'streaming', { startedAt: at });
    // A run that is streaming again has not stopped for any reason.
    this.driver.run('UPDATE runs SET stop_reason = NULL WHERE id = ?', [runId]);
  }

  setModelRef(runId: string, modelRef: ModelRef): void {
    this.driver.run('UPDATE runs SET model_ref_json = ? WHERE id = ?', [JSON.stringify(modelRef), runId]);
  }

  /** The reasoning setting a resumed run adopts (MOD-01); null leaves the stored one. */
  setReasoningSettings(runId: string, settings: ReasoningSettings | null): void {
    this.driver.run('UPDATE runs SET reasoning_settings_json = ? WHERE id = ?', [
      settings === null ? null : JSON.stringify(reasoningSettingsSchema.parse(settings)),
      runId,
    ]);
  }

  markCompleted(runId: string, at: number, usage: RunUsage | null): void {
    this.patch(runId, 'completed', { endedAt: at, usage });
  }

  markCancelled(runId: string, at: number): void {
    this.patch(runId, 'cancelled', { endedAt: at });
  }

  markFailed(runId: string, at: number, error: DomainErrorDTO): void {
    this.patch(runId, 'failed', { endedAt: at, error });
  }

  markInterrupted(runId: string, at: number = Date.now(), reason?: string, detail?: string): void {
    this.patch(runId, 'interrupted', { endedAt: at });
    if (reason !== undefined) this.driver.run('UPDATE runs SET stop_reason = ? WHERE id = ?', [reason, runId]);
    if (detail !== undefined) {
      this.driver.run('UPDATE runs SET attempts_json = ? WHERE id = ?', [JSON.stringify({ stopDetail: detail }), runId]);
    }
  }

  markDiscarded(runId: string, at: number = Date.now()): void {
    this.patch(runId, 'discarded', { endedAt: at });
  }

  /**
   * Startup recovery (MODELO-DATOS.md §5): any run left `queued`/`streaming`
   * when the process died is marked `interrupted` so the UI can offer
   * resume/discard. Returns the affected run ids.
   */
  markActiveRunsInterrupted(at: number = Date.now()): string[] {
    // A cancellation the app did not live to finish stays a cancellation, not an offer to continue.
    const cancelled = this.driver.all<{ id: string }>(
      "SELECT id FROM runs WHERE status IN ('queued', 'streaming') AND stop_reason = 'cancel_requested'",
    );
    for (const { id } of cancelled) {
      this.patch(id, 'cancelled', { endedAt: at });
      this.driver.run("UPDATE runs SET stop_reason = 'cancel_unconfirmed' WHERE id = ?", [id]);
    }
    const rows = this.driver.all<{ id: string }>("SELECT id FROM runs WHERE status IN ('queued', 'streaming')");
    if (rows.length === 0) {
      return cancelled.map((run) => run.id);
    }
    this.driver.run(
      "UPDATE runs SET status = 'interrupted', stop_reason = 'app_restart', ended_at = ? WHERE status IN ('queued', 'streaming')",
      [at],
    );
    return [...cancelled.map((run) => run.id), ...rows.map((row) => row.id)];
  }
}