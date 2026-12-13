import {
  CasError,
  modelRefSchema,
  newEntityId,
  projectDtoSchema,
  projectsCreateParamsSchema,
  type FolderAccess,
  type FolderKind,
  type ProjectDTO,
  type ProjectInput,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { parseNullableJsonColumn, toIso } from './row-helpers';
import { withTransaction } from './transaction';

interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly default_agent_id: string | null;
  readonly default_model_json: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

interface FolderRow {
  readonly id: string;
  readonly path: string;
  readonly kind: string;
  readonly access: string;
  readonly trusted: number;
  readonly added_at: number;
}

const PROJECT_SELECT = `SELECT id, name, description, instructions, default_agent_id, default_model_json,
  created_at, updated_at FROM projects`;

export interface ProjectFolderInput {
  readonly path: string;
  readonly kind: FolderKind;
  readonly access: FolderAccess;
}

/** Persists projects and their granted folders (MODELO-DATOS §3). */
export class ProjectRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(): ProjectDTO[] {
    return this.driver
      .all<ProjectRow>(`${PROJECT_SELECT} ORDER BY name COLLATE NOCASE ASC`)
      .map((row) => this.toDto(row));
  }

  get(projectId: string): ProjectDTO | null {
    const row = this.driver.get<ProjectRow>(`${PROJECT_SELECT} WHERE id = ?`, [projectId]);
    return row === undefined ? null : this.toDto(row);
  }

  create(input: ProjectInput): ProjectDTO {
    const value = projectsCreateParamsSchema.parse(input);
    const now = Date.now();
    const id = newEntityId('prj', now);
    this.driver.run(
      `INSERT INTO projects (id, name, description, instructions, default_agent_id, default_model_json,
         created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        value.name,
        value.description,
        value.instructions,
        value.defaultAgentId,
        value.defaultModelRef && JSON.stringify(value.defaultModelRef),
        now,
        now,
      ],
    );
    return this.require(id);
  }

  update(projectId: string, input: ProjectInput): ProjectDTO {
    const value = projectsCreateParamsSchema.parse(input);
    this.driver.run(
      `UPDATE projects SET name = ?, description = ?, instructions = ?, default_agent_id = ?,
         default_model_json = ?, updated_at = ? WHERE id = ?`,
      [
        value.name,
        value.description,
        value.instructions,
        value.defaultAgentId,
        value.defaultModelRef && JSON.stringify(value.defaultModelRef),
        Date.now(),
        projectId,
      ],
    );
    return this.require(projectId);
  }

  /**
   * Removes the project, its folder grants, memory and documents. Conversations
   * survive without a project. Nothing on disk is touched.
   */
  delete(projectId: string): void {
    withTransaction(this.driver, () => {
      // Runs written before they recorded it keep the project they ran in (ADR-074).
      this.driver.run(
        'UPDATE runs SET project_id = ? WHERE project_id IS NULL AND thread_id IN (SELECT id FROM threads WHERE project_id = ?)',
        [projectId, projectId],
      );
      this.driver.run('UPDATE threads SET project_id = NULL WHERE project_id = ?', [projectId]);
      this.driver.run("DELETE FROM memories WHERE scope = 'project' AND scope_id = ?", [projectId]);
      this.driver.run('DELETE FROM project_docs WHERE project_id = ?', [projectId]);
      this.driver.run("DELETE FROM memory_rejections WHERE scope = 'project' AND scope_id = ?", [projectId]);
      this.driver.run('UPDATE artifacts SET project_id = NULL WHERE project_id = ?', [projectId]);
      this.driver.run('DELETE FROM projects WHERE id = ?', [projectId]);
    });
  }

  /** One grant per path (Windows paths compare case-insensitively). */
  addFolder(projectId: string, input: ProjectFolderInput): ProjectDTO {
    this.require(projectId);
    const now = Date.now();
    this.driver.run(
      `INSERT INTO project_folders (id, project_id, path, path_key, kind, access, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (project_id, path_key) DO UPDATE SET kind = excluded.kind, trusted = 1`,
      [newEntityId('fld', now), projectId, input.path, input.path.toLowerCase(), input.kind, input.access, now],
    );
    return this.require(projectId);
  }

  /** Changing the level never creates a grant: only an existing folder of the project. */
  setFolderAccess(projectId: string, folderId: string, access: FolderAccess): ProjectDTO {
    this.driver.run('UPDATE project_folders SET access = ? WHERE id = ? AND project_id = ?', [access, folderId, projectId]);
    return this.require(projectId);
  }

  /** Trusting or distrusting never changes the access level, nor creates a grant. */
  setFolderTrust(projectId: string, folderId: string, trusted: boolean): ProjectDTO {
    this.driver.run('UPDATE project_folders SET trusted = ? WHERE id = ? AND project_id = ?', [trusted ? 1 : 0, folderId, projectId]);
    return this.require(projectId);
  }

  removeFolder(projectId: string, folderId: string): ProjectDTO {
    this.driver.run('DELETE FROM project_folders WHERE id = ? AND project_id = ?', [folderId, projectId]);
    return this.require(projectId);
  }

  private require(projectId: string): ProjectDTO {
    const project = this.get(projectId);
    if (project === null) {
      throw new CasError('E_VALIDATION', `project "${projectId}" not found`);
    }
    return project;
  }

  private toDto(row: ProjectRow): ProjectDTO {
    const folders = this.driver.all<FolderRow>(
      `SELECT * FROM project_folders
       WHERE project_id = ? ORDER BY added_at ASC, rowid ASC`,
      [row.id],
    );
    const parsed = projectDtoSchema.safeParse({
      id: row.id,
      name: row.name,
      description: row.description,
      instructions: row.instructions,
      defaultAgentId: row.default_agent_id,
      defaultModelRef: parseNullableJsonColumn(modelRefSchema, row.default_model_json, 'projects.default_model_json'),
      folders: folders.map((folder) => ({
        id: folder.id,
        path: folder.path,
        kind: folder.kind,
        access: folder.access,
        trusted: folder.trusted === 1,
        addedAt: toIso(folder.added_at),
      })),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    });
    if (!parsed.success) {
      throw new CasError('E_VALIDATION', 'project row failed schema validation', parsed.error.issues);
    }
    return parsed.data;
  }
}
