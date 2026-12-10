import {
  CasError,
  newEntityId,
  threadModeSchema,
  threadSummarySchema,
  type ThreadMode,
  type ThreadSummary,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { escapeLike, toIso } from './row-helpers';

interface ThreadRow {
  readonly id: string;
  readonly title: string;
  readonly mode: string;
  readonly status: string;
  readonly created_at: number;
  readonly updated_at: number;
  readonly last_message_at: number | null;
}

/** Columns shared by every thread read; `last_message_at` is derived. */
const THREAD_SELECT = `SELECT t.id, t.title, t.mode, t.status, t.created_at, t.updated_at,
  (SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = t.id) AS last_message_at
FROM threads t`;

export interface ThreadCreateInput {
  readonly title: string;
  readonly mode?: ThreadMode;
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
      `INSERT INTO threads (id, mode, title, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'active', 'user', ?, ?)`,
      [id, mode, input.title, now, now],
    );
    return toSummary({
      id,
      title: input.title,
      mode,
      status: 'active',
      created_at: now,
      updated_at: now,
      last_message_at: null,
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

  /** Soft delete: marks the thread invisible without removing its rows. */
  delete(threadId: string): void {
    const now = Date.now();
    this.driver.run('UPDATE threads SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [
      now,
      now,
      threadId,
    ]);
  }

  /** Bumps `updated_at` so the thread resurfaces in the list ordering. */
  touch(threadId: string, at: number = Date.now()): void {
    this.driver.run('UPDATE threads SET updated_at = ? WHERE id = ? AND deleted_at IS NULL', [at, threadId]);
  }
}