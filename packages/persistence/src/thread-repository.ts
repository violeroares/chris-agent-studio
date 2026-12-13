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
import { PlanRepository } from './plan-repository';
import { checkpointWal, compactSearchIndex, purgeConversation, type PurgeChoices } from './conversation-purge';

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
  /** Absent before migration 0019 (upgrade tests read older schemas). */
  readonly pinned_at?: number | null;
  readonly archived_at?: number | null;
}

/** Columns shared by every thread read; `last_message_at` is derived. */
const THREAD_SELECT = `SELECT t.*,
  (SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = t.id) AS last_message_at
FROM threads t`;

export interface ThreadCreateInput {
  readonly title: string;
  readonly mode?: ThreadMode;
  readonly projectId?: string | null;
  readonly agentId?: string | null;
  /** The title is a placeholder: the first message may replace it. */
  readonly autoTitle?: boolean;
}

export interface ThreadOrganizeInput {
  readonly pinned?: boolean | undefined;
  readonly archived?: boolean | undefined;
}

export interface ThreadForkInput {
  readonly messageId: string;
  /** False copies what came before the message: it is about to be rewritten. */
  readonly include: boolean;
  readonly title: string;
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
    pinned: row.pinned_at != null,
    archived: row.archived_at != null,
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
    // Upgrade tests create conversations on schemas that do not have the column yet.
    if (input.autoTitle === true && this.driver.all<{ name: string }>('PRAGMA table_info(threads)').some((column) => column.name === 'auto_title')) {
      this.driver.run('UPDATE threads SET auto_title = 1 WHERE id = ?', [id]);
    }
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

  /** True while the title is the placeholder it was created with. */
  awaitsTitle(threadId: string): boolean {
    const row = this.driver.get<{ auto_title?: number }>('SELECT * FROM threads WHERE id = ? AND deleted_at IS NULL', [threadId]);
    return row?.auto_title === 1;
  }

  /** Pinned and archived are how a conversation is listed; neither changes what it holds. */
  organize(threadId: string, input: ThreadOrganizeInput): ThreadSummary {
    const now = Date.now();
    for (const [column, value] of [['pinned_at', input.pinned], ['archived_at', input.archived]] as const) {
      if (value !== undefined) {
        this.driver.run(`UPDATE threads SET ${column} = ? WHERE id = ? AND deleted_at IS NULL`, [value ? now : null, threadId]);
      }
    }
    return this.require(threadId);
  }

  /**
   * A new conversation with the messages up to one of them, in the same project and agent.
   * Each answer keeps the run it came from, so what it was allowed to read still decides
   * whether it can be sent. Nothing is run and nothing done is undone.
   */
  fork(threadId: string, input: ThreadForkInput): ThreadSummary {
    const source = this.require(threadId);
    const rows = this.driver.all<{ id: string }>('SELECT id FROM messages WHERE thread_id = ? ORDER BY created_at, rowid', [threadId]);
    const at = rows.findIndex((row) => row.id === input.messageId);
    if (at < 0) throw new CasError('E_VALIDATION', `message "${input.messageId}" not found`);
    return withTransaction(this.driver, () => {
      const fork = this.create({
        title: input.title,
        mode: source.mode,
        projectId: source.projectId ?? null,
        agentId: source.agentId ?? null,
      });
      this.driver.run('UPDATE threads SET parent_thread_id = ? WHERE id = ?', [threadId, fork.id]);
      const copied = rows.slice(0, input.include ? at + 1 : at);
      for (const row of copied) {
        const id = newEntityId('msg');
        this.driver.run(
          `INSERT INTO messages (id, thread_id, role, content_json, model_ref_json, run_id,
             token_count, token_count_kind, status, created_at)
           SELECT ?, ?, role, content_json, model_ref_json, run_id, token_count, token_count_kind, status, created_at
           FROM messages WHERE id = ?`,
          [id, fork.id, row.id],
        );
      }
      new PlanRepository(this.driver).copy(threadId, fork.id, copied.length, () => newEntityId('pln'));
      return this.require(fork.id);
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

  private require(threadId: string): ThreadSummary {
    const summary = this.get(threadId);
    if (summary === null) throw new CasError('E_VALIDATION', `thread "${threadId}" not found`);
    return summary;
  }

  rename(threadId: string, title: string): ThreadSummary {
    const now = Date.now();
    // Checked first so a database read before migration 0019 can still be renamed.
    if (this.awaitsTitle(threadId)) this.driver.run('UPDATE threads SET auto_title = 0 WHERE id = ?', [threadId]);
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
  delete(threadId: string, choices: PurgeChoices = {}): void {
    const now = Date.now();
    withTransaction(this.driver, () => {
      this.driver.run('UPDATE threads SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL', [
        now,
        now,
        threadId,
      ]);
      // Cascades do not fire on a soft delete: the content is removed explicitly and the rows that
      // hold states, usage and access records stay (E11.1a, R3.1-DISENO §2).
      purgeConversation(this.driver, threadId, choices);
    });
    compactSearchIndex(this.driver);
    checkpointWal(this.driver);
  }

  /** Bumps `updated_at` so the thread resurfaces in the list ordering. */
  touch(threadId: string, at: number = Date.now()): void {
    this.driver.run('UPDATE threads SET updated_at = ? WHERE id = ? AND deleted_at IS NULL', [at, threadId]);
  }
}