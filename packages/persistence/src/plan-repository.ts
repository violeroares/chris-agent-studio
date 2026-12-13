import { planTasksSchema, type PlanTask } from '@cas/protocol';
import type { SqlDriver } from './driver';

export class PlanRepository {
  constructor(private readonly driver: SqlDriver) {}

  get(threadId: string): PlanTask[] {
    const row = this.driver.get<{ tasks: string }>('SELECT tasks FROM thread_plans WHERE thread_id = ?', [threadId]);
    if (row === undefined) return [];
    try {
      return planTasksSchema.parse(JSON.parse(row.tasks));
    } catch {
      return [];
    }
  }

  set(threadId: string, tasks: readonly PlanTask[]): void {
    this.driver.run(
      `INSERT INTO thread_plans (thread_id, tasks, updated_at) VALUES (?, ?, ?)
ON CONFLICT(thread_id) DO UPDATE SET tasks = excluded.tasks, updated_at = excluded.updated_at`,
      [threadId, JSON.stringify(tasks), new Date().toISOString()],
    );
  }
}
