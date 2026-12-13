import { newEntityId, type ArtifactInput, type ArtifactKind, type ArtifactSummary } from '@cas/protocol';
import type { SqlDriver } from './driver';

interface Row {
  id: string;
  thread_id: string | null;
  project_id: string | null;
  title: string;
  kind: string;
  content: string;
  pinned: number;
  created_at: string;
  updated_at: string;
}

const PREVIEW_CHARS = 280;
// While the conversation exists its project is the artifact's; afterwards, the one kept here.
const SELECT = `SELECT a.id, a.thread_id, CASE WHEN t.id IS NULL THEN a.project_id ELSE t.project_id END AS project_id,
a.title, a.kind, a.content, a.pinned, a.created_at, a.updated_at
FROM artifacts a LEFT JOIN threads t ON t.id = a.thread_id`;

const summary = (row: Row): ArtifactSummary => ({
  id: row.id,
  threadId: row.thread_id,
  projectId: row.project_id,
  title: row.title,
  kind: row.kind as ArtifactKind,
  preview: row.content.slice(0, PREVIEW_CHARS),
  pinned: row.pinned === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class ArtifactRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(): ArtifactSummary[] {
    return this.driver.all<Row>(`${SELECT} ORDER BY a.updated_at DESC, a.id DESC`).map(summary);
  }

  get(id: string): { artifact: ArtifactSummary; content: string } | null {
    const row = this.driver.get<Row>(`${SELECT} WHERE a.id = ?`, [id]);
    return row === undefined ? null : { artifact: summary(row), content: row.content };
  }

  /** The same title in the same conversation is the same artifact, rewritten; `null` if nothing was kept. */
  save(threadId: string, input: ArtifactInput): string | null {
    const now = new Date().toISOString();
    const existing = this.driver.get<{ id: string }>('SELECT id FROM artifacts WHERE thread_id = ? AND title = ?', [threadId, input.title]);
    if (existing !== undefined) {
      this.driver.run('UPDATE artifacts SET kind = ?, content = ?, updated_at = ? WHERE id = ?', [input.kind, input.content, now, existing.id]);
      return existing.id;
    }
    const id = newEntityId('art');
    this.driver.run(
      `INSERT INTO artifacts (id, thread_id, project_id, title, kind, content, pinned, created_at, updated_at)
       VALUES (?, ?, (SELECT project_id FROM threads WHERE id = ?), ?, ?, ?, 0, ?, ?)`,
      [id, threadId, threadId, input.title, input.kind, input.content, now, now],
    );
    // The guard of deleted conversations ignores the insert without an error.
    return this.get(id) === null ? null : id;
  }

  pin(id: string, pinned: boolean): void {
    this.driver.run('UPDATE artifacts SET pinned = ? WHERE id = ?', [pinned ? 1 : 0, id]);
  }

  remove(id: string): void {
    this.driver.run('DELETE FROM artifacts WHERE id = ?', [id]);
  }
}
