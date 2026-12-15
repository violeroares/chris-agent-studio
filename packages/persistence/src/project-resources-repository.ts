import {
  CasError,
  newEntityId,
  projectFileDtoSchema,
  projectPinDtoSchema,
  projectResourceKey,
  type ProjectFileDTO,
  type ProjectPinDTO,
  type ProjectPinRef,
} from '@cas/protocol';
import type { SqlDriver } from './driver';
import { toIso } from './row-helpers';

/**
 * Project context resources: incorporated files and pinned references.
 * Pins are references only — they never copy content or grant access.
 */

interface ProjectFileRow {
  readonly id: string;
  readonly project_id: string;
  readonly name: string;
  readonly mime_type: string;
  readonly kind: string;
  readonly size_bytes: number;
  readonly sha256: string;
  readonly created_at: number;
}

const FILE_SELECT = 'SELECT id, project_id, name, mime_type, kind, size_bytes, sha256, created_at FROM project_files';

function toFileDto(row: ProjectFileRow): ProjectFileDTO {
  const parsed = projectFileDtoSchema.safeParse({
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    mimeType: row.mime_type,
    kind: row.kind,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    createdAt: toIso(row.created_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'project file row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/** Persists the files the person incorporated into a project. */
export class ProjectFileRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(projectId: string): ProjectFileDTO[] {
    return this.driver
      .all<ProjectFileRow>(`${FILE_SELECT} WHERE project_id = ? ORDER BY created_at ASC, rowid ASC`, [projectId])
      .map(toFileDto);
  }

  get(fileId: string): ProjectFileDTO | null {
    const row = this.driver.get<ProjectFileRow>(`${FILE_SELECT} WHERE id = ?`, [fileId]);
    return row === undefined ? null : toFileDto(row);
  }

  create(input: {
    projectId: string;
    name: string;
    mimeType: string;
    kind: ProjectFileDTO['kind'];
    sizeBytes: number;
    sha256: string;
  }): ProjectFileDTO {
    const now = Date.now();
    const id = newEntityId('pfl', now);
    this.driver.run(
      `INSERT INTO project_files (id, project_id, name, mime_type, kind, size_bytes, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.projectId, input.name, input.mimeType, input.kind, input.sizeBytes, input.sha256, now],
    );
    const created = this.get(id);
    if (created === null) {
      throw new CasError('E_INTERNAL', 'the project file was not stored');
    }
    return created;
  }

  /** Removes the row; returns its hash so the caller can clean the blob when unused. */
  delete(fileId: string): string | null {
    const row = this.driver.get<{ sha256: string }>('SELECT sha256 FROM project_files WHERE id = ?', [fileId]);
    if (row === undefined) return null;
    this.driver.run('DELETE FROM project_files WHERE id = ?', [fileId]);
    return row.sha256;
  }

  /** Whether any stored file still references the hash (blob cleanup). */
  sha256InUse(sha256: string, exceptFileId: string): boolean {
    const row = this.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM project_files WHERE sha256 = ? AND id <> ?', [
      sha256,
      exceptFileId,
    ]);
    return (row?.n ?? 0) > 0;
  }

  /** Whether any stored file references the hash, whoever owns it. */
  anyReference(sha256: string): boolean {
    const row = this.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM project_files WHERE sha256 = ?', [sha256]);
    return (row?.n ?? 0) > 0;
  }

  /** The hashes of every file of a project, before its rows go away. */
  sha256sOfProject(projectId: string): string[] {
    return this.driver
      .all<{ sha256: string }>('SELECT sha256 FROM project_files WHERE project_id = ?', [projectId])
      .map((row) => row.sha256);
  }

  /** Removes every file row of a project; returns their hashes for blob cleanup. */
  deleteProject(projectId: string): string[] {
    const shas = this.sha256sOfProject(projectId);
    this.driver.run('DELETE FROM project_files WHERE project_id = ?', [projectId]);
    return shas;
  }
}

interface ProjectPinRow {
  readonly id: string;
  readonly project_id: string;
  readonly resource_key: string;
  readonly kind: string;
  readonly folder_id: string | null;
  readonly rel_path: string | null;
  readonly doc_id: string | null;
  readonly file_id: string | null;
  readonly created_at: number;
}

const PIN_SELECT = `SELECT id, project_id, resource_key, kind, folder_id, rel_path, doc_id, file_id, created_at
  FROM project_pins`;

function toPinDto(row: ProjectPinRow): ProjectPinDTO {
  const parsed = projectPinDtoSchema.safeParse({
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    folderId: row.folder_id,
    path: row.rel_path,
    docId: row.doc_id,
    fileId: row.file_id,
    createdAt: toIso(row.created_at),
  });
  if (!parsed.success) {
    throw new CasError('E_VALIDATION', 'project pin row failed schema validation', parsed.error.issues);
  }
  return parsed.data;
}

/** Persists which project resources the person pinned; references only. */
export class ProjectPinRepository {
  constructor(private readonly driver: SqlDriver) {}

  list(projectId: string): ProjectPinDTO[] {
    return this.driver
      .all<ProjectPinRow>(`${PIN_SELECT} WHERE project_id = ? ORDER BY created_at ASC, rowid ASC`, [projectId])
      .map(toPinDto);
  }

  get(pinId: string): ProjectPinDTO | null {
    const row = this.driver.get<ProjectPinRow>(`${PIN_SELECT} WHERE id = ?`, [pinId]);
    return row === undefined ? null : toPinDto(row);
  }

  /** Pins the reference, or returns the pin that already exists for it. */
  add(projectId: string, ref: ProjectPinRef): ProjectPinDTO {
    // A pin always carries the reference its kind needs: a half-formed one
    // would show a row that can never open.
    const complete =
      (ref.kind === 'folder' && ref.folderId !== undefined) ||
      (ref.kind === 'file' && ref.folderId !== undefined && ref.path !== undefined) ||
      (ref.kind === 'doc' && ref.docId !== undefined) ||
      (ref.kind === 'projectFile' && ref.fileId !== undefined);
    if (!complete) {
      throw new CasError('E_VALIDATION', `a ${ref.kind} pin needs its own resource reference`);
    }
    const key = projectResourceKey(ref);
    const existing = this.driver.get<ProjectPinRow>(
      'SELECT id, project_id, resource_key, kind, folder_id, rel_path, doc_id, file_id, created_at FROM project_pins WHERE project_id = ? AND resource_key = ?',
      [projectId, key],
    );
    if (existing !== undefined) return toPinDto(existing);
    const now = Date.now();
    const id = newEntityId('pin', now);
    this.driver.run(
      `INSERT INTO project_pins (id, project_id, resource_key, kind, folder_id, rel_path, doc_id, file_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, projectId, key, ref.kind, ref.folderId ?? null, ref.path ?? null, ref.docId ?? null, ref.fileId ?? null, now],
    );
    const created = this.get(id);
    if (created === null) {
      throw new CasError('E_INTERNAL', 'the project pin was not stored');
    }
    return created;
  }

  remove(pinId: string): boolean {
    this.driver.run('DELETE FROM project_pins WHERE id = ?', [pinId]);
    // The driver reports no change count; SQLite's changes() does (tool-repositories).
    return (this.driver.get<{ n: number }>('SELECT changes() AS n')?.n ?? 0) > 0;
  }

  /** Drops the pins of a resource that stopped existing (self-healing cleanup). */
  deleteFor(needle: { folderId?: string; docId?: string; fileId?: string }): void {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (needle.folderId !== undefined) {
      clauses.push('folder_id = ?');
      params.push(needle.folderId);
    }
    if (needle.docId !== undefined) {
      clauses.push('doc_id = ?');
      params.push(needle.docId);
    }
    if (needle.fileId !== undefined) {
      clauses.push('file_id = ?');
      params.push(needle.fileId);
    }
    if (clauses.length === 0) return;
    this.driver.run(`DELETE FROM project_pins WHERE ${clauses.join(' OR ')}`, params);
  }

  deleteForProject(projectId: string): void {
    this.driver.run('DELETE FROM project_pins WHERE project_id = ?', [projectId]);
  }
}