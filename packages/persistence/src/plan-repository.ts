import { planTasksSchema, transcriptScopeSchema, type PlanTask, type TranscriptScope } from '@cas/protocol';
import { z } from 'zod';
import type { SqlDriver } from './driver';

/** A task and the scope its title was written under; null when that was never recorded. */
export interface StoredPlanTask extends PlanTask {
  readonly origin: TranscriptScope | null;
}

const originsSchema = z.array(transcriptScopeSchema.nullable());

export class PlanRepository {
  constructor(private readonly driver: SqlDriver) {}

  get(threadId: string): StoredPlanTask[] {
    const row = this.driver.get<{ tasks: string; origins_json: string | null }>(
      'SELECT tasks, origins_json FROM thread_plans WHERE thread_id = ?',
      [threadId],
    );
    if (row === undefined) return [];
    try {
      const tasks = planTasksSchema.parse(JSON.parse(row.tasks));
      const origins = originsSchema.safeParse(JSON.parse(row.origins_json ?? '[]'));
      return tasks.map((task, index) => ({ ...task, origin: origins.success ? (origins.data[index] ?? null) : null }));
    } catch {
      return [];
    }
  }

  set(threadId: string, tasks: readonly StoredPlanTask[]): void {
    this.driver.run(
      `INSERT INTO thread_plans (thread_id, tasks, origins_json, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT(thread_id) DO UPDATE SET tasks = excluded.tasks, origins_json = excluded.origins_json, updated_at = excluded.updated_at`,
      [
        threadId,
        JSON.stringify(tasks.map(({ title, status }) => ({ title, status }))),
        JSON.stringify(tasks.map((task) => task.origin)),
        new Date().toISOString(),
      ],
    );
  }
}
