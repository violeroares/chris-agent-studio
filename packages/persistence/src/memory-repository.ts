import {
  CasError,
  memoryContentSchema,
  memoryDtoSchema,
  memoryTitleSchema,
  newEntityId,
  type TranscriptAccess,
  type MemoryDTO,
  type MemoryScope,
  type MemorySource,
  type MemoryStatus,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { withTransaction } from './transaction';
import { cleanEvidenceSql, parseAccess, toIso } from './row-helpers';

interface MemoryRow {
  readonly id: string;
  readonly scope: string;
  readonly scope_id: string | null;
  readonly title: string;
  readonly content: string;
  readonly source: string;
  readonly status: string;
  readonly pinned: number;
  readonly source_thread_id: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

const MEMORY_SELECT = `SELECT m.id, m.scope, m.scope_id, m.title, m.content, m.source, m.status, m.pinned,
  m.source_thread_id, m.created_at, m.updated_at FROM memories m`;

export interface MemoryCreateInput {
  readonly scope: MemoryScope;
  readonly projectId?: string | undefined;
  readonly title: string;
  readonly content: string;
  readonly pinned?: boolean | undefined;
  readonly source?: MemorySource;
  readonly status?: MemoryStatus;
  readonly sourceThreadId?: string | null;
  /** For a memory the app derived: what it was drawn from depended on. */
  readonly access?: TranscriptAccess | undefined;
}

export interface MemoryUpdateInput {
  readonly title?: string | undefined;
  readonly content?: string | undefined;
  readonly pinned?: boolean | undefined;
  readonly status?: MemoryStatus | undefined;
}

export interface MemoryListFilter {
  readonly scope?: MemoryScope | undefined;
  readonly projectId?: string | undefined;
  readonly status?: MemoryStatus | undefined;
  readonly query?: string | undefined;
}

function toDto(row: MemoryRow): MemoryDTO {
  const parsed = memoryDtoSchema.safeParse({
    id: row.id,
    scope: row.scope,
    projectId: row.scope === 'project' ? row.scope_id : null,
    title: row.title,
    content: row.content,
    source: row.source,
    status: row.status,
    pinned: row.pinned === 1,
    sourceThreadId: row.source_thread_id,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'memory row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/**
 * Turns free text into an FTS5 query of quoted prefix terms, so user input is
 * never interpreted as FTS syntax. Returns null when there is no term.
 */
function toFtsQuery(text: string): string | null {
  const terms = text.match(/[\p{L}\p{N}]+/gu);
  return terms === null ? null : terms.map((term) => `"${term}"*`).join(' ');
}

/** Rejections compare by content ignoring case and spacing; global memory has no scope id. */
function rejectionKey(content: string): string {
  return content.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Persists global and project memory, searchable with FTS5. */
export class MemoryRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(filter: MemoryListFilter = {}): MemoryDTO[] {
    const where: string[] = [];
    const params: unknown[] = [];
    let from = MEMORY_SELECT;
    if (filter.query !== undefined && filter.query.trim() !== '') {
      const match = toFtsQuery(filter.query);
      if (match === null) {
        return [];
      }
      from += ' JOIN memories_fts ON memories_fts.rowid = m.rowid';
      where.push('memories_fts MATCH ?');
      params.push(match);
    }
    if (filter.scope !== undefined) {
      where.push('m.scope = ?');
      params.push(filter.scope);
    }
    if (filter.projectId !== undefined) {
      where.push("m.scope = 'project' AND m.scope_id = ?");
      params.push(filter.projectId);
    }
    if (filter.status !== undefined) {
      where.push('m.status = ?');
      params.push(filter.status);
    }
    const clause = where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`;
    return this.driver
      .all<MemoryRow>(`${from}${clause} ORDER BY m.pinned DESC, m.updated_at DESC, m.rowid DESC`, params)
      .map(toDto);
  }

  /**
   * The same memories with what each derived one depends on. Without a record that is nothing only
   * with evidence of it; otherwise it is unknown.
   */
  listForContext(filter: MemoryListFilter = {}): (MemoryDTO & { access: TranscriptAccess | null })[] {
    return this.list(filter).map((memory) => {
      if (memory.source === 'user') return { ...memory, access: { folderIds: [], toolGroups: [] } };
      const row = this.driver.get<{ access_json: string | null; clean: number }>(
        `SELECT m.access_json, (m.source_thread_id IS NOT NULL AND ${cleanEvidenceSql('m.source_thread_id', 'm.created_at', 'm.id')}) AS clean
         FROM memories m WHERE m.id = ?`,
        [memory.id],
      );
      const stored = parseAccess(row?.access_json ?? null);
      return { ...memory, access: stored ?? (row?.clean === 1 ? { folderIds: [], toolGroups: [] } : null) };
    });
  }

  get(memoryId: string): MemoryDTO | null {
    const row = this.driver.get<MemoryRow>(`${MEMORY_SELECT} WHERE m.id = ?`, [memoryId]);
    return row === undefined ? null : toDto(row);
  }

  create(input: MemoryCreateInput): MemoryDTO {
    const now = Date.now();
    const id = newEntityId('mem', now);
    if ((input.scope === 'project') !== (input.projectId !== undefined)) {
      throw new CasError('E_VALIDATION', 'projectId is required exactly for project memory');
    }
    // The column is only named when there is something to record.
    const record = input.access === undefined ? [] : [JSON.stringify(input.access)];
    const [column, value] = record.length === 0 ? ['', ''] : [', access_json', ', ?'];
    this.driver.run(
      `INSERT INTO memories (id, scope, scope_id, title, content, source, status, pinned,
         source_thread_id, created_at, updated_at${column}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${value})`,
      [
        id,
        input.scope,
        input.projectId ?? null,
        memoryTitleSchema.parse(input.title),
        memoryContentSchema.parse(input.content),
        input.source ?? 'user',
        input.status ?? 'active',
        input.pinned === true ? 1 : 0,
        input.sourceThreadId ?? null,
        now,
        now,
        ...record,
      ],
    );
    if ((input.source ?? 'user') === 'user') {
      // Explicitly adding the information lifts an earlier rejection of it.
      this.driver.run('DELETE FROM memory_rejections WHERE scope = ? AND scope_id = ? AND content_key = ?', [
        input.scope,
        input.projectId ?? '',
        rejectionKey(input.content),
      ]);
    }
    return this.require(id);
  }

  /** Rejects a suggestion: it is removed and its content is not proposed again. Active memory cannot be rejected. */
  reject(memoryId: string): void {
    const memory = this.require(memoryId);
    if (memory.status !== 'suggested') {
      throw new CasError('E_VALIDATION', 'only a suggested memory can be rejected');
    }
    withTransaction(this.driver, () => {
      this.driver.run(
        `INSERT OR IGNORE INTO memory_rejections (scope, scope_id, content_key, rejected_at, source_thread_id) VALUES (?, ?, ?, ?, ?)`,
        [memory.scope, memory.projectId ?? '', rejectionKey(memory.content), Date.now(), memory.sourceThreadId],
      );
      this.driver.run('DELETE FROM memories WHERE id = ?', [memoryId]);
    });
  }

  isRejected(scope: MemoryScope, projectId: string | null, content: string): boolean {
    return (
      this.driver.get(
        'SELECT 1 AS found FROM memory_rejections WHERE scope = ? AND scope_id = ? AND content_key = ?',
        [scope, projectId ?? '', rejectionKey(content)],
      ) !== undefined
    );
  }

  update(memoryId: string, input: MemoryUpdateInput): MemoryDTO {
    const current = this.require(memoryId);
    this.driver.run(
      'UPDATE memories SET title = ?, content = ?, pinned = ?, status = ?, updated_at = ? WHERE id = ?',
      [
        memoryTitleSchema.parse(input.title ?? current.title),
        memoryContentSchema.parse(input.content ?? current.content),
        (input.pinned ?? current.pinned) ? 1 : 0,
        input.status ?? current.status,
        Date.now(),
        memoryId,
      ],
    );
    return this.require(memoryId);
  }

  delete(memoryId: string): void {
    this.driver.run('DELETE FROM memories WHERE id = ?', [memoryId]);
  }

  private require(memoryId: string): MemoryDTO {
    const memory = this.get(memoryId);
    if (memory === null) {
      throw new CasError('E_VALIDATION', `memory "${memoryId}" not found`);
    }
    return memory;
  }
}
