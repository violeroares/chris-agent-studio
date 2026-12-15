import { describe, expect, it } from 'vitest';
import { newEntityId, projectResourceKey } from '@cas/protocol';
import { createSqlDriver, migrate, ProjectRepository, ProjectFileRepository, ProjectPinRepository, type SqlDriver } from './index';

const PROJECT = { name: 'Blog', description: 'personal', instructions: 'Escribe en español', defaultAgentId: null, defaultModelRef: null };

async function setup(): Promise<{ driver: SqlDriver; projects: ProjectRepository; files: ProjectFileRepository; pins: ProjectPinRepository }> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  return { driver, projects: new ProjectRepository(driver), files: new ProjectFileRepository(driver), pins: new ProjectPinRepository(driver) };
}

function projectWithFolder(projects: ProjectRepository) {
  const project = projects.create(PROJECT);
  const folder = projects.addFolder(project.id, { path: 'C:\\code\\blog', kind: 'folder', access: 'read' });
  return { project, folder: folder.folders[0]! };
}

describe('ProjectFileRepository', () => {
  it('stores, lists and deletes incorporated files', async () => {
    const ctx = await setup();
    try {
      const { project } = projectWithFolder(ctx.projects);
      const first = ctx.files.create({ projectId: project.id, name: 'notas.md', mimeType: 'text/markdown', kind: 'document', sizeBytes: 12, sha256: 'a'.repeat(64) });
      const second = ctx.files.create({ projectId: project.id, name: 'datos.csv', mimeType: 'text/csv', kind: 'document', sizeBytes: 34, sha256: 'b'.repeat(64) });
      expect(ctx.files.list(project.id).map((file) => file.name)).toEqual(['notas.md', 'datos.csv']);
      expect(first).toMatchObject({ projectId: project.id, kind: 'document', sizeBytes: 12 });
      expect(first.id).not.toBe(second.id);
      expect(ctx.files.get(first.id)).toEqual(first);
      expect(ctx.files.delete(first.id)).toBe('a'.repeat(64));
      expect(ctx.files.delete(first.id)).toBeNull();
      expect(ctx.files.list(project.id).map((file) => file.name)).toEqual(['datos.csv']);
    } finally {
      ctx.driver.close();
    }
  });

  it('tracks hash usage across projects and reports the hashes of a project', async () => {
    const ctx = await setup();
    try {
      const { project } = projectWithFolder(ctx.projects);
      const other = ctx.projects.create({ ...PROJECT, name: 'Otro' });
      const sha = 'c'.repeat(64);
      const mine = ctx.files.create({ projectId: project.id, name: 'a.txt', mimeType: 'text/plain', kind: 'document', sizeBytes: 3, sha256: sha });
      const theirs = ctx.files.create({ projectId: other.id, name: 'b.txt', mimeType: 'text/plain', kind: 'document', sizeBytes: 3, sha256: sha });
      expect(ctx.files.sha256InUse(sha, mine.id)).toBe(true);
      expect(ctx.files.sha256InUse(sha, theirs.id)).toBe(true);
      expect(ctx.files.anyReference(sha)).toBe(true);
      expect(ctx.files.delete(mine.id)).toBe(sha);
      // One reference left: the blob must stay.
      expect(ctx.files.anyReference(sha)).toBe(true);
      expect(ctx.files.sha256sOfProject(project.id)).toEqual([]);
      ctx.files.deleteProject(other.id);
      expect(ctx.files.anyReference(sha)).toBe(false);
    } finally {
      ctx.driver.close();
    }
  });

  it('deleteProject removes the rows and returns their hashes', async () => {
    const ctx = await setup();
    try {
      const { project } = projectWithFolder(ctx.projects);
      ctx.files.create({ projectId: project.id, name: 'a.txt', mimeType: 'text/plain', kind: 'document', sizeBytes: 3, sha256: 'd'.repeat(64) });
      ctx.files.create({ projectId: project.id, name: 'b.txt', mimeType: 'text/plain', kind: 'document', sizeBytes: 4, sha256: 'e'.repeat(64) });
      const shas = ctx.files.deleteProject(project.id);
      expect(shas).toHaveLength(2);
      expect(ctx.files.list(project.id)).toEqual([]);
    } finally {
      ctx.driver.close();
    }
  });
});

describe('ProjectPinRepository', () => {
  it('pins references and never duplicates the same resource', async () => {
    const ctx = await setup();
    try {
      const { project, folder } = projectWithFolder(ctx.projects);
      const first = ctx.pins.add(project.id, { kind: 'folder', folderId: folder.id });
      const again = ctx.pins.add(project.id, { kind: 'folder', folderId: folder.id });
      expect(again.id).toBe(first.id);
      expect(ctx.pins.list(project.id)).toHaveLength(1);

      const filePin = ctx.pins.add(project.id, { kind: 'file', folderId: folder.id, path: 'src/app.ts' });
      expect(filePin.path).toBe('src/app.ts');
      expect(ctx.pins.list(project.id).map((pin) => pin.kind)).toEqual(['folder', 'file']);
      expect(projectResourceKey({ kind: 'file', folderId: folder.id, path: 'src/app.ts' })).toBe(
        projectResourceKey({ kind: 'file', folderId: folder.id, path: 'src/app.ts' }),
      );
    } finally {
      ctx.driver.close();
    }
  });

  it('keeps pins of different projects apart', async () => {
    const ctx = await setup();
    try {
      const { project, folder } = projectWithFolder(ctx.projects);
      const other = ctx.projects.create({ ...PROJECT, name: 'Otro' });
      const otherFolder = ctx.projects.addFolder(other.id, { path: 'C:\\code\\blog', kind: 'folder', access: 'read' }).folders[0]!;
      ctx.pins.add(project.id, { kind: 'folder', folderId: folder.id });
      ctx.pins.add(other.id, { kind: 'folder', folderId: otherFolder.id });
      expect(ctx.pins.list(project.id)).toHaveLength(1);
      expect(ctx.pins.list(other.id)).toHaveLength(1);
    } finally {
      ctx.driver.close();
    }
  });

  it('removes pins by id and cleans up resources that stopped existing', async () => {
    const ctx = await setup();
    try {
      const { project, folder } = projectWithFolder(ctx.projects);
      const docId = newEntityId('doc');
      const fileId = newEntityId('pfl');
      const docPin = ctx.pins.add(project.id, { kind: 'doc', docId });
      ctx.pins.add(project.id, { kind: 'projectFile', fileId });
      const folderPin = ctx.pins.add(project.id, { kind: 'folder', folderId: folder.id });
      expect(ctx.pins.remove(docPin.id)).toBe(true);
      expect(ctx.pins.remove(docPin.id)).toBe(false);
      ctx.pins.deleteFor({ fileId });
      expect(ctx.pins.list(project.id).map((pin) => pin.id)).toEqual([folderPin.id]);
      ctx.pins.deleteForProject(project.id);
      expect(ctx.pins.list(project.id)).toEqual([]);
    } finally {
      ctx.driver.close();
    }
  });

  it('rejects pin rows that do not match the schema', async () => {
    const ctx = await setup();
    try {
      const { project } = projectWithFolder(ctx.projects);
      // A doc pin without docId cannot exist: the insert path always carries one.
      expect(() => ctx.pins.add(project.id, { kind: 'file', folderId: 'fld_x' })).toThrow();
    } finally {
      ctx.driver.close();
    }
  });
});