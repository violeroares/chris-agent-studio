import {
  transcriptScopeSchema,
  type PlanChange,
  type PlanEvent,
  type PlanHeader,
  type PlanState,
  type PlanTaskDTO,
  type StoredPlan,
  type TranscriptScope,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { withTransaction } from './transaction';

interface PlanRow {
  id: string;
  thread_id: string;
  number: number;
  state: string;
  anchor_run_id: string | null;
  anchor_offset: number | null;
  last_run_id: string | null;
  origin_plan_id: string | null;
  version: number;
  created_at: number;
  updated_at: number;
}

interface EventRow {
  seq: number;
  run_id: string | null;
  tool_call_id: string | null;
  change_json: string;
  origin_json: string | null;
  at: number;
}

/** A scope that cannot be read is no scope: nothing is granted on it. */
function origin(json: string | null): TranscriptScope | null {
  if (json === null) return null;
  try {
    const parsed = transcriptScopeSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Plans are a header row and their events; the state is what replaying them gives. */
export class PlanRepository {
  constructor(private readonly driver: SqlDriver) {}

  transaction<T>(work: () => T): T {
    return withTransaction(this.driver, work);
  }

  list(threadId: string): StoredPlan[] {
    return this.driver
      .all<PlanRow>('SELECT * FROM plans WHERE thread_id = ? ORDER BY number', [threadId])
      .map((row) => {
        const events = this.driver
          .all<EventRow>('SELECT seq, run_id, tool_call_id, change_json, origin_json, at FROM plan_events WHERE plan_id = ? ORDER BY seq', [row.id])
          .map<PlanEvent>((event) => ({
            seq: event.seq,
            change: JSON.parse(event.change_json) as PlanChange,
            origin: origin(event.origin_json),
            runId: event.run_id,
            toolCallId: event.tool_call_id,
            at: event.at,
          }));
        return {
          id: row.id,
          threadId: row.thread_id,
          number: row.number,
          anchorRunId: row.anchor_run_id,
          anchorOffset: row.anchor_offset,
          lastRunId: row.last_run_id,
          originPlanId: row.origin_plan_id,
          version: row.version,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          state: row.state as PlanState,
          events,
        };
      });
  }

  /**
   * The plans a fork takes with it: what each one was after the first `messages` messages of the
   * conversation, under new ids and with the scope of every text kept (ADR-092).
   */
  copy(fromThreadId: string, toThreadId: string, messages: number, newId: () => string): void {
    const rows = this.driver.all<{ role: string; run_id: string | null; created_at: number }>(
      'SELECT role, run_id, created_at FROM messages WHERE thread_id = ? ORDER BY created_at, rowid',
      [fromThreadId],
    );
    // A run whose answer is copied comes whole; one whose answer is left behind does not come.
    const answers = (part: typeof rows) => new Set(part.filter((row) => row.role !== 'user').map((row) => row.run_id));
    const answered = answers(rows.slice(0, messages));
    const left = answers(rows.slice(messages));
    const until = rows[messages]?.created_at ?? Number.POSITIVE_INFINITY;
    const included = (event: PlanEvent) => answered.has(event.runId) && event.runId !== null ? true : !(event.runId !== null && left.has(event.runId)) && event.at < until;
    for (const plan of this.list(fromThreadId)) {
      const events = plan.events.filter(included);
      const last = events.at(-1);
      if (last === undefined) continue;
      const whole = events.length === plan.events.length;
      let state: PlanState = 'active';
      for (const event of events) if (event.change.kind === 'state') state = event.change.state;
      this.save(
        {
          ...plan,
          id: newId(),
          threadId: toThreadId,
          originPlanId: plan.id,
          lastRunId: last.runId,
          state: whole ? plan.state : state,
          version: whole ? plan.version : new Set(events.map((event) => event.toolCallId ?? String(event.at))).size,
          updatedAt: last.at,
        },
        events,
      );
    }
  }

  save(record: PlanHeader, events: readonly PlanEvent[]): boolean {
    this.driver.run(
      `INSERT INTO plans (id, thread_id, number, state, anchor_run_id, anchor_offset, last_run_id, origin_plan_id, version, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET state = excluded.state, last_run_id = excluded.last_run_id, version = excluded.version, updated_at = excluded.updated_at`,
      [
        record.id,
        record.threadId,
        record.number,
        record.state,
        record.anchorRunId,
        record.anchorOffset,
        record.lastRunId,
        record.originPlanId,
        record.version,
        record.createdAt,
        record.updatedAt,
      ],
    );
    for (const event of events) {
      this.driver.run(
        `INSERT INTO plan_events (plan_id, thread_id, seq, run_id, tool_call_id, change_json, origin_json, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.threadId,
          event.seq,
          event.runId,
          event.toolCallId,
          JSON.stringify(event.change),
          event.origin === null ? null : JSON.stringify(event.origin),
          event.at,
        ],
      );
    }
    // The guard of deleted conversations ignores the insert without an error: ask what was kept.
    return this.driver.get('SELECT 1 FROM plans WHERE id = ? AND version = ?', [record.id, record.version]) !== undefined;
  }

  observed(planId: string): ReadonlyMap<string, PlanTaskDTO['observed']> {
    const rows = this.driver.all<{ plan_task: string; tool_name: string; ok: number; failed: number }>(
      `SELECT plan_task, tool_name, sum(status = 'succeeded') AS ok, sum(status = 'failed') AS failed
FROM tool_calls WHERE plan_id = ? AND plan_task IS NOT NULL AND status IN ('succeeded', 'failed')
GROUP BY plan_task, tool_name ORDER BY plan_task, min(started_at)`,
      [planId],
    );
    const byTask = new Map<string, PlanTaskDTO['observed']>();
    for (const row of rows) {
      byTask.set(row.plan_task, [...(byTask.get(row.plan_task) ?? []), { tool: row.tool_name, ok: row.ok, failed: row.failed }]);
    }
    return byTask;
  }
}
