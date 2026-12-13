import { purgeConversation, type PurgeChoices } from './conversation-purge';
import type { SqlDriver } from './driver';
import { withTransaction } from './transaction';

export interface LeftBehind {
  readonly restorePoints: number;
  readonly approvedMemories: number;
}

// Deleted before content was removed with the conversation.
const PENDING = 'SELECT id FROM threads WHERE deleted_at IS NOT NULL AND purged_at IS NULL';

export class PrivacyRepository {
  constructor(private readonly driver: SqlDriver) {}

  private count(sql: string, params: unknown[] = []): number {
    return this.driver.get<{ n: number }>(sql, params)?.n ?? 0;
  }

  private leftBy(threads: string, params: unknown[]): LeftBehind {
    return {
      restorePoints: this.count(`SELECT COUNT(*) AS n FROM checkpoints WHERE thread_id IN (${threads})`, params),
      approvedMemories: this.count(
        `SELECT COUNT(*) AS n FROM memories WHERE source = 'agent' AND status <> 'suggested' AND source_thread_id IN (${threads})`,
        params,
      ),
    };
  }

  deletePreview(threadId: string): LeftBehind & { readonly forks: number } {
    return {
      forks: this.count('SELECT COUNT(*) AS n FROM threads WHERE parent_thread_id = ? AND deleted_at IS NULL', [threadId]),
      ...this.leftBy('?', [threadId]),
    };
  }

  pendingCleanup(): LeftBehind & { readonly conversations: number } {
    return { conversations: this.count(`SELECT COUNT(*) AS n FROM (${PENDING})`), ...this.leftBy(PENDING, []) };
  }

  /** Restore points of the conversations waiting to be cleaned. */
  pendingRestorePoints(): string[] {
    return this.driver.all<{ id: string }>(`SELECT id FROM checkpoints WHERE thread_id IN (${PENDING})`).map((row) => row.id);
  }

  /** All of them or none. */
  purgePending(choices: PurgeChoices): number {
    return withTransaction(this.driver, () => {
      const threads = this.driver.all<{ id: string }>(PENDING);
      for (const { id } of threads) purgeConversation(this.driver, id, choices);
      return threads.length;
    });
  }
}
