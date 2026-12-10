import {
  CasError,
  newEntityId,
  runStepDtoSchema,
  runStepKindSchema,
  runStepPayloadSchema,
  runStepStatusSchema,
  type RunStepDTO,
  type RunStepKind,
  type RunStepPayload,
  type RunStepStatus,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseJsonColumn, toIso } from './row-helpers';

interface RunStepRow {
  readonly id: string;
  readonly run_id: string;
  readonly seq: number;
  readonly kind: string;
  readonly payload_json: string;
  readonly started_at: number;
  readonly ended_at: number | null;
  readonly status: string;
}

const RUN_STEP_COLUMNS = `id, run_id, seq, kind, payload_json, started_at, ended_at, status`;

export interface RunStepAppendInput {
  readonly runId: string;
  readonly kind: RunStepKind;
  readonly payload?: RunStepPayload;
  readonly status?: RunStepStatus;
}

function toDto(row: RunStepRow): RunStepDTO {
  const payload = parseJsonColumn(runStepPayloadSchema, row.payload_json, 'run_steps.payload_json');
  const parsed = runStepDtoSchema.safeParse({
    id: row.id,
    runId: row.run_id,
    seq: row.seq,
    kind: row.kind,
    payload,
    status: row.status,
    startedAt: toIso(row.started_at),
    endedAt: row.ended_at === null ? null : toIso(row.ended_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'run step row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists Run steps (MODELO-DATOS.md §3 "run_steps"). R1 uses them as an
 * auditable trace of the model call: the runtime opens a `model_call` step,
 * throttled-updates its accumulated partial text/reasoning (R1-D6, ≤250 ms)
 * and closes it on completion/cancellation/failure. `seq` is monotonic per
 * run (UNIQUE(run_id, seq)).
 */
export class RunStepRepository {
  constructor(private readonly driver: SqlDriver) {}

  append(input: RunStepAppendInput): RunStepDTO {
    const kind = runStepKindSchema.parse(input.kind);
    const status = runStepStatusSchema.parse(input.status ?? 'running');
    const payload = runStepPayloadSchema.parse(input.payload ?? {});
    const now = Date.now();
    const id = newEntityId('stp', now);
    const nextRow = this.driver.get<{ next: number }>(
      'SELECT COALESCE(MAX(seq), -1) + 1 AS next FROM run_steps WHERE run_id = ?',
      [input.runId],
    );
    const seq = nextRow?.next ?? 0;
    this.driver.run(
      `INSERT INTO run_steps (id, run_id, seq, kind, payload_json, started_at, ended_at, status)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      [id, input.runId, seq, kind, JSON.stringify(payload), now, status],
    );
    return toDto({
      id,
      run_id: input.runId,
      seq,
      kind,
      payload_json: JSON.stringify(payload),
      started_at: now,
      ended_at: null,
      status,
    });
  }

  /** Throttled incremental update of the accumulated partial output. */
  updatePayload(stepId: string, payload: RunStepPayload): void {
    const parsed = runStepPayloadSchema.parse(payload);
    this.driver.run('UPDATE run_steps SET payload_json = ? WHERE id = ?', [
      JSON.stringify(parsed),
      stepId,
    ]);
  }

  close(stepId: string, status: RunStepStatus, at: number = Date.now()): void {
    const parsed = runStepStatusSchema.parse(status);
    this.driver.run('UPDATE run_steps SET status = ?, ended_at = ? WHERE id = ?', [parsed, at, stepId]);
  }

  get(stepId: string): RunStepDTO | null {
    const row = this.driver.get<RunStepRow>(`SELECT ${RUN_STEP_COLUMNS} FROM run_steps WHERE id = ?`, [
      stepId,
    ]);
    return row === undefined ? null : toDto(row);
  }

  listByRun(runId: string): RunStepDTO[] {
    const rows = this.driver.all<RunStepRow>(
      `SELECT ${RUN_STEP_COLUMNS} FROM run_steps WHERE run_id = ? ORDER BY seq ASC`,
      [runId],
    );
    return rows.map(toDto);
  }
}