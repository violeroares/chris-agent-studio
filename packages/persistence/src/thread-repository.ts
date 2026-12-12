import {
  CasError,
  newEntityId,
  threadModeSchema,
  threadSummarySchema,
  type ThreadMode,
  type ThreadSummary,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { withTransaction } from './transaction';
import { escapeLike, toIso } from './row-helpers';

interface ThreadRow {
  readonly id: string;
  readonly title: string;
  readonly mode: string;
  readonly status: string;
  readonly created_at: number;
  readonly updated_at: number;
  readonly last_message_at: number | null;
  readonly project_id: string | null;
  readonly agent_id: string | null;
}

/** Columns shared by every thread read; `last_message_at` is derived. */
const THREAD_SELECT = `SELECT t.id, t.title, t.mode, t.status, t.created_at, t.updated_at,
  t.project_id, t.agent_id,
  (SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = t.id) AS last_message_at
FROM threads t`;

export interface ThreadCreateInput {
  readonly title: string;
  readonly mode?: ThreadMode;
  readonly projectId?: string | null;
  readonly agentId?: string | null;
}

/** `undefined` leaves a field unchanged; null clears it. */
export interface ThreadAssignInput {
  readonly projectId?: string | null | undefined;
  readonly agentId?: string | null | undefined;
}

export interface ThreadListParams {
  readonly limit?: number;
}

export interface ThreadSearchParams {
  readonly query: string;
  readonly limit?: number;
}

function toSummary(row: ThreadRow): ThreadSummary {
  const parsed = threadSummarySchema.safeParse({
    id: row.id,
    title: row.title,
    mode: row.mode,
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    lastMessageAt: row.last_message_at === null ? null : toIso(row.last_message_at),
    projectId: row.project_id,
    agentId: row.agent_id,
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'thread row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Persists conversation threads (MODELO-DATOS.md §3). R1 subset: create,
 * list, basic search (LIKE over title + message content, R1-D8), get,
 * rename and soft delete. `deleted_at IS NULL` marks a thread visible;
 * deletion never removes message/run rows (they cascade only on a hard
 * delete, which R1 does not perform).
 */
export class ThreadRepository {
  constructor(private readonly driver: SqlDriver) {}

  create(input: ThreadCreateInput): ThreadSummary {
    const mode = threadModeSchema.parse(input.mode ?? 'chat');
    const now = Date.now();
    const id = newEntityId('thr', now);
    this.driver.run(
      `INSERT INTO threads (id, mode, title, status, created_by, created_at, updated_at, project_id, agent_id)
       VALUES (?, ?, ?, 'active', 'user', ?, ?, ?, ?)`,
      [id, mode, input.title, now, now, input.projectId ?? null, input.agentId ?? null],
    );
    return toSummary({
      id,
      title: input.title,
      mode,
      status: 'active',
      created_at: now,
      updated_at: now,
      last_message_at: null,
      project_id: input.projectId ?? null,
      agent_id: input.agentId ?? null,
    });
  }

  list(params: ThreadListParams = {}): ThreadSummary[] {
    const limit = params.limit;
    const sql = limit === undefined ? `${THREAD_SELECT} WHERE t.deleted_at IS NULL ORDER BY t.updated_at DESC` : `${THREAD_SELECT} WHERE t.deleted_at IS NULL ORDER BY t.updated_at DESC LIMIT ?`;
    const rows = limit === undefined ? this.driver.all<ThreadRow>(sql) : this.driver.all<ThreadRow>(sql, [limit]);
    return rows.map(toSummary);
  }

  search(params: ThreadSearchParams): ThreadSummary[] {
    const pattern = `%${escapeLike(params.query)}%`;
    const limit = params.limit ?? 50;
    const sql = `${THREAD_SELECT}
WHERE t.deleted_at IS NULL
  AND (t.title LIKE ? ESCAPE '\\'
       OR EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.content_json LIKE ? ESCAPE '\\'))
ORDER BY t.updated_at DESC
LIMIT ?`;
    const rows = this.driver.all<ThreadRow>(sql, [pattern, pattern, limit]);
    return rows.map(toSummary);
  }

  get(threadId: string): ThreadSummary | null {
    const row = this.driver.get<ThreadRow>(`${THREAD_SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`, [
      threadId,
    ]);
    return row === undefined ? null : toSummary(row);
  }

  rename(threadId: string, title: string): ThreadSummary {
    const now = Date.now();
    this.driver.run('UPDATE threads SET title = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [
      title,
      now,
      threadId,
    ]);
    const summary = this.get(threadId);
    if (summary === null) {
      throw new CasError('E_VALIDATION', `thread "${threadId}" not found`);
    }
    return summary;
  }

  assign(threadId: string, input: ThreadAssignInput): ThreadSummary {
    const now = Date.now();
    if (input.projectId !== undefined) {
      withTransaction(this.driver, () => {
        // Runs written before they recorded it keep the project they ran in (ADR-074).
        this.driver.run(
          'UPDATE runs SET project_id = (SELECT project_id FROM threads WHERE id = ?) WHERE thread_id = ? AND project_id IS NULL',
          [threadId, threadId],
        );
        this.driver.run('UPDATE threads SET project_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [
          input.projectId,
          now,
          threadId,
        ]);
      });
    }
    if (input.agentId !== undefined) {
      this.driver.run('UPDATE threads SET agent_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [
        input.agentId,
        now,
        threadId,
      ]);
    }
    const summary = this.get(threadId);
    if (summary === null) {
      throw new CasError('E_VALIDATION', `thread "${threadId}" not found`);
    }
    return summary;
  }

  /** Soft delete: marks the thread invisible without removing its rows. */
  delete(threadId: string): void {
    const now = Date.now();
    withTransaction(this.driver, () => {
      this.driver.run('UPDATE threads SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [
        now,
        now,
        threadId,
      ]);
      // Cascades do not fire on a soft delete: content read by tools is removed explicitly
      // (R3.1-DISENO §2), including summaries built from it. SQLite pages, the WAL and earlier
      // copies may still hold it.
      this.driver.run('DELETE FROM run_entries WHERE thread_id = ?', [threadId]);
      this.driver.run('DELETE FROM compactions WHERE thread_id = ? AND scope_json IS NOT NULL', [threadId]);
    });
  }

  /** Bumps `updated_at` so the thread resurfaces in the list ordering. */
  touch(threadId: string, at: number = Date.now()): void {
    this.driver.run('UPDATE threads SET updated_at = ? WHERE id = ? AND deleted_at IS NULL', [at, threadId]);
  }
}