import {
  CasError,
  newEntityId,
  projectDocDtoSchema,
  projectDocsCreateParamsSchema,
  type ProjectDocDTO,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { toIso } from './row-helpers';

interface DocRow {
  readonly id: string;
  readonly project_id: string;
  readonly title: string;
  readonly content: string;
  readonly created_at: number;
  readonly updated_at: number;
}

const DOC_SELECT = 'SELECT id, project_id, title, content, created_at, updated_at FROM project_docs';

function toDto(row: DocRow): ProjectDocDTO {
  const parsed = projectDocDtoSchema.safeParse({
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    content: row.content,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'project document row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/** Persists the text documents of a project. */
export class ProjectDocRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(projectId: string): ProjectDocDTO[] {
    return this.driver
      .all<DocRow>(`${DOC_SELECT} WHERE project_id = ? ORDER BY title COLLATE NOCASE ASC`, [projectId])
      .map(toDto);
  }

  get(docId: string): ProjectDocDTO | null {
    const row = this.driver.get<DocRow>(`${DOC_SELECT} WHERE id = ?`, [docId]);
    return row === undefined ? null : toDto(row);
  }

  create(input: { projectId: string; title: string; content: string }): ProjectDocDTO {
    const value = projectDocsCreateParamsSchema.parse(input);
    const now = Date.now();
    const id = newEntityId('doc', now);
    this.driver.run(
      `INSERT INTO project_docs (id, project_id, title, content, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, value.projectId, value.title, value.content, now, now],
    );
    return this.require(id);
  }

  update(docId: string, input: { title: string; content: string }): ProjectDocDTO {
    this.driver.run('UPDATE project_docs SET title = ?, content = ?, updated_at = ? WHERE id = ?', [
      input.title,
      input.content,
      Date.now(),
      docId,
    ]);
    return this.require(docId);
  }

  delete(docId: string): void {
    this.driver.run('DELETE FROM project_docs WHERE id = ?', [docId]);
  }

  private require(docId: string): ProjectDocDTO {
    const doc = this.get(docId);
    if (doc === null) {
      throw new CasError('E_VALIDATION', `project document "${docId}" not found`);
    }
    return doc;
  }
}
