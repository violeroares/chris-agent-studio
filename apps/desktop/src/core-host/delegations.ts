import { randomUUID } from 'node:crypto';
import type { SqlDriver } from '@cas/persistence';
import type { GateRunContext } from '@cas/pi-engine';
import { delegationActivitySchema, type DelegationActivity } from '@cas/protocol';

export interface DelegationUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  measured: number;
  unknown: number;
}

type FinalStatus = 'completed' | 'partial' | 'failed' | 'cancelled';
type Activity = Pick<
  DelegationActivity,
  'task' | 'providerName' | 'tools' | 'folders' | 'startedAt' | 'endedAt' | 'reasoning' | 'result' | 'diagnostic' | 'planTask' | 'createdAt' | 'textOffset'
>;

export class Delegations {
  constructor(private readonly driver: SqlDriver) {}

  start(parent: GateRunContext, callId: string, activity: Activity): string | null {
    const id = randomUUID();
    this.driver.run(
      `INSERT OR IGNORE INTO delegations (id, parent_thread_id, parent_run_id, parent_call_id, status, activity_json)
       VALUES (?, ?, ?, ?, 'queued', ?)`,
      [id, parent.threadId, parent.runId, callId, JSON.stringify(activity)],
    );
    return this.driver.get<{ id: string }>('SELECT id FROM delegations WHERE id = ?', [id])?.id ?? null;
  }

  update(id: string, activity: Activity, status?: 'queued' | 'running' | FinalStatus, usage?: DelegationUsage): void {
    this.driver.run(
      "UPDATE delegations SET activity_json = ?, status = COALESCE(?, status), usage_json = COALESCE(?, usage_json) WHERE id = ? AND status IN ('queued', 'running')",
      [JSON.stringify({ ...activity, lastObservedAt: Date.now() }), status ?? null, usage ? JSON.stringify(usage) : null, id],
    );
  }

  recover(): void {
    this.driver.run(`UPDATE delegations
      SET status = 'interrupted', activity_json = json_set(activity_json, '$.endedAt', json_extract(activity_json, '$.lastObservedAt'))
      WHERE status IN ('queued', 'running')`);
  }

  list(threadId: string, legacy: (id: string, status: string) => Partial<Activity>): DelegationActivity[] {
    return this.driver
      .all<{
        id: string;
        parent_run_id: string;
        parent_call_id: string;
        status: string;
        usage_json: string | null;
        activity_json: string | null;
        model_ref_json: string;
      }>(
        `SELECT d.*, r.model_ref_json FROM delegations d JOIN runs r ON r.id = d.parent_run_id
         WHERE d.parent_thread_id = ? ORDER BY d.rowid`,
        [threadId],
      )
      .flatMap((row) => {
        const activity = row.activity_json ? JSON.parse(row.activity_json) as Partial<Activity> : null;
        if (activity?.result?.startsWith('Unverified excerpts from successful read tools:\n')) {
          activity.result = null;
          activity.diagnostic = [activity.diagnostic, 'No synthesized answer was produced. Raw evidence is available under the tool calls.'].filter(Boolean).join(' ');
        }
        const restored = activity === null || (row.status === 'failed' && activity.diagnostic === undefined)
          ? legacy(row.id, row.status) : {};
        const parsed = delegationActivitySchema.safeParse({
          task: null,
          providerName: null,
          tools: null,
          folders: null,
          startedAt: null,
          endedAt: null,
          reasoning: '',
          result: null,
          ...restored,
          ...activity,
          id: row.id,
          parentRunId: row.parent_run_id,
          parentCallId: row.parent_call_id.replace(/:batch:\d+$/, ''),
          status: row.status,
          modelRef: JSON.parse(row.model_ref_json),
          usage: row.usage_json ? JSON.parse(row.usage_json) : null,
        });
        return parsed.success ? [parsed.data] : [];
      });
  }

  idsForThread(threadId: string): string[] {
    return this.driver
      .all<{ id: string }>('SELECT id FROM delegations WHERE parent_thread_id = ?', [threadId])
      .map(({ id }) => id);
  }
}
