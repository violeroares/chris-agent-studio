import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PROJECT_FILES_LIST_METHOD,
  PROJECT_FILES_PICK_METHOD,
  PROJECT_FILES_REMOVE_METHOD,
  PROJECT_FOLDER_ENTRIES_METHOD,
  PROJECT_PINS_ADD_METHOD,
  PROJECT_PINS_LIST_METHOD,
  PROJECT_PINS_REMOVE_METHOD,
  RESOURCE_PREVIEW_METHOD,
  newEntityId,
} from '@cas/protocol';
import { createSqlDriver, migrate, ProjectRepository, type SqlDriver } from '@cas/persistence';
import { createProjectResourcesService } from './project-resources-service';
import type { AttachmentFileInput } from './attachments-service';

/** A real 1x1 PNG: content inspection must recognise it by bytes, not name. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cas-projres-'));
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const granted = join(root, 'granted');
  mkdirSync(join(granted, 'docs'), { recursive: true });
  writeFileSync(join(granted, 'readme.md'), '# Hola\n\nContenido de la prueba.');
  writeFileSync(join(granted, 'docs', 'nota.txt'), 'una nota');
  writeFileSync(join(granted, 'picture.png'), Buffer.from(PNG_BASE64, 'base64'));

  const driver: SqlDriver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const projects = new ProjectRepository(driver);
  const project = projects.create({
    name: 'Blog',
    description: 'personal',
    instructions: 'Escribe en español',
    defaultAgentId: null,
    defaultModelRef: null,
  });
  const folder = projects.addFolder(project.id, { path: granted, kind: 'folder', access: 'read' }).folders[0]!;
  const service = createProjectResourcesService({
    driver,
    blobsDir: join(dataDir, 'project-blobs'),
    protectedRoots: [dataDir],
  });
  return {
    root,
    dataDir,
    granted,
    driver,
    projects,
    project,
    folder,
    service,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

describe('project pins', () => {
  it('pins a folder, never duplicates it, and removes it', async () => {
    const ctx = await setup();
    try {
      const first = (await ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
        projectId: ctx.project.id,
        kind: 'folder',
        folderId: ctx.folder.id,
      })) as { pin: { id: string } };
      const again = (await ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
        projectId: ctx.project.id,
        kind: 'folder',
        folderId: ctx.folder.id,
      })) as { pin: { id: string } };
      expect(again.pin.id).toBe(first.pin.id);
      const listed = (await ctx.service.handlers[PROJECT_PINS_LIST_METHOD]!({ projectId: ctx.project.id })) as {
        pins: unknown[];
      };
      expect(listed.pins).toHaveLength(1);
      await ctx.service.handlers[PROJECT_PINS_REMOVE_METHOD]!({ pinId: first.pin.id });
      const after = (await ctx.service.handlers[PROJECT_PINS_LIST_METHOD]!({ projectId: ctx.project.id })) as {
        pins: unknown[];
      };
      expect(after.pins).toHaveLength(0);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('refuses pins of resources that are not the project\'s', async () => {
    const ctx = await setup();
    try {
      await expect(
        ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
          projectId: ctx.project.id,
          kind: 'folder',
          folderId: newEntityId('fld'),
        }),
      ).rejects.toThrow(/not part of the project/);
      await expect(
        ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
          projectId: ctx.project.id,
          kind: 'doc',
          docId: newEntityId('doc'),
        }),
      ).rejects.toThrow(/not part of the project/);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('pins a file of a granted folder only when the file exists', async () => {
    const ctx = await setup();
    try {
      const pin = (await ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
        projectId: ctx.project.id,
        kind: 'file',
        folderId: ctx.folder.id,
        path: 'readme.md',
      })) as { pin: { path: string } };
      expect(pin.pin.path).toBe('readme.md');
      await expect(
        ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
          projectId: ctx.project.id,
          kind: 'file',
          folderId: ctx.folder.id,
          path: 'no-existe.txt',
        }),
      ).rejects.toThrow();
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('drops the pins of a folder that left the project', async () => {
    const ctx = await setup();
    try {
      await ctx.service.handlers[PROJECT_PINS_ADD_METHOD]!({
        projectId: ctx.project.id,
        kind: 'folder',
        folderId: ctx.folder.id,
      });
      ctx.projects.removeFolder(ctx.project.id, ctx.folder.id);
      const listed = (await ctx.service.handlers[PROJECT_PINS_LIST_METHOD]!({ projectId: ctx.project.id })) as {
        pins: unknown[];
      };
      expect(listed.pins).toHaveLength(0);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });
});

describe('browsing granted folders', () => {
  it('lists a directory with real names, kinds, sizes and dates', async () => {
    const ctx = await setup();
    try {
      const result = (await ctx.service.handlers[PROJECT_FOLDER_ENTRIES_METHOD]!({
        projectId: ctx.project.id,
        folderId: ctx.folder.id,
        path: '',
      })) as { entries: Array<{ name: string; kind: string; sizeBytes: number | null; modifiedAt: string }>; truncated: boolean };
      expect(result.truncated).toBe(false);
      // Folders first, files after.
      expect(result.entries.map((entry) => entry.name)).toEqual(['docs', 'picture.png', 'readme.md']);
      const readme = result.entries.find((entry) => entry.name === 'readme.md');
      expect(readme).toMatchObject({ kind: 'file' });
      expect(readme?.sizeBytes).toBeGreaterThan(0);
      expect(new Date(readme?.modifiedAt ?? '').toString()).not.toBe('Invalid Date');
      const docs = result.entries.find((entry) => entry.name === 'docs');
      expect(docs).toMatchObject({ kind: 'folder', sizeBytes: null });
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('navigates into a subfolder', async () => {
    const ctx = await setup();
    try {
      const result = (await ctx.service.handlers[PROJECT_FOLDER_ENTRIES_METHOD]!({
        projectId: ctx.project.id,
        folderId: ctx.folder.id,
        path: 'docs',
      })) as { entries: Array<{ name: string; path: string }> };
      expect(result.entries.map((entry) => entry.path)).toEqual(['docs/nota.txt']);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('never leaves the granted folder', async () => {
    const ctx = await setup();
    try {
      await expect(
        ctx.service.handlers[PROJECT_FOLDER_ENTRIES_METHOD]!({
          projectId: ctx.project.id,
          folderId: ctx.folder.id,
          path: '..',
        }),
      ).rejects.toThrow();
      await expect(
        ctx.service.handlers[PROJECT_FOLDER_ENTRIES_METHOD]!({
          projectId: ctx.project.id,
          folderId: ctx.folder.id,
          path: join(ctx.root, 'outside'),
        }),
      ).rejects.toThrow();
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('refuses an untrusted folder', async () => {
    const ctx = await setup();
    try {
      ctx.projects.setFolderTrust(ctx.project.id, ctx.folder.id, false);
      await expect(
        ctx.service.handlers[PROJECT_FOLDER_ENTRIES_METHOD]!({
          projectId: ctx.project.id,
          folderId: ctx.folder.id,
          path: '',
        }),
      ).rejects.toThrow(/not trusted/);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });
});

describe('previews', () => {
  it('shows markdown as text and images as images', async () => {
    const ctx = await setup();
    try {
      const text = (await ctx.service.handlers[RESOURCE_PREVIEW_METHOD]!({
        projectId: ctx.project.id,
        folderId: ctx.folder.id,
        path: 'readme.md',
      })) as { kind: string; text?: string };
      expect(text.kind).toBe('text');
      expect(text.text).toContain('# Hola');

      const image = (await ctx.service.handlers[RESOURCE_PREVIEW_METHOD]!({
        projectId: ctx.project.id,
        folderId: ctx.folder.id,
        path: 'picture.png',
      })) as { kind: string; dataUrl?: string };
      expect(image.kind).toBe('image');
      expect(image.dataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('is honest about oversized and unsupported files', async () => {
    const ctx = await setup();
    try {
      writeFileSync(join(ctx.granted, 'big.txt'), Buffer.alloc(2 * 1024 * 1024 + 1, 97));
      const big = (await ctx.service.handlers[RESOURCE_PREVIEW_METHOD]!({
        projectId: ctx.project.id,
        folderId: ctx.folder.id,
        path: 'big.txt',
      })) as { kind: string; reason?: string };
      expect(big).toMatchObject({ kind: 'none', reason: 'too_large' });

      writeFileSync(join(ctx.granted, 'archive.zip'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
      const binary = (await ctx.service.handlers[RESOURCE_PREVIEW_METHOD]!({
        projectId: ctx.project.id,
        folderId: ctx.folder.id,
        path: 'archive.zip',
      })) as { kind: string };
      expect(binary.kind).toBe('none');
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('refuses a preview of an untrusted folder', async () => {
    const ctx = await setup();
    try {
      ctx.projects.setFolderTrust(ctx.project.id, ctx.folder.id, false);
      await expect(
        ctx.service.handlers[RESOURCE_PREVIEW_METHOD]!({
          projectId: ctx.project.id,
          folderId: ctx.folder.id,
          path: 'readme.md',
        }),
      ).rejects.toThrow(/not trusted/);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });
});

describe('incorporated files', () => {
  function pickerWith(files: readonly AttachmentFileInput[] | null) {
    return async () => files;
  }

  it('stores picked content, classifies it and lists it', async () => {
    const ctx = await setup();
    try {
      const withPicker = createProjectResourcesService({
        driver: ctx.driver,
        blobsDir: join(ctx.dataDir, 'project-blobs'),
        protectedRoots: [ctx.dataDir],
        pickFiles: pickerWith([
          { name: 'notas.md', sizeBytes: 12, data: Buffer.from('# Notas\n').toString('base64') },
          { name: 'foto.png', sizeBytes: 0, data: PNG_BASE64 },
          { name: 'vacio.txt', sizeBytes: 0, data: '' },
        ]),
      });
      const result = (await withPicker.handlers[PROJECT_FILES_PICK_METHOD]!({ projectId: ctx.project.id })) as {
        files: Array<{ name: string; mimeType: string; kind: string; sizeBytes: number }>;
        skipped: number;
      };
      expect(result.files.map((file) => file.name)).toEqual(['notas.md', 'foto.png']);
      expect(result.files[0]).toMatchObject({ mimeType: 'text/markdown', kind: 'document' });
      expect(result.files[1]).toMatchObject({ mimeType: 'image/png', kind: 'image' });
      expect(result.skipped).toBe(1);

      const listed = (await ctx.service.handlers[PROJECT_FILES_LIST_METHOD]!({ projectId: ctx.project.id })) as {
        files: Array<{ id: string; name: string }>;
      };
      expect(listed.files.map((file) => file.name)).toEqual(['notas.md', 'foto.png']);

      const preview = (await ctx.service.handlers[RESOURCE_PREVIEW_METHOD]!({
        projectId: ctx.project.id,
        fileId: listed.files[0]?.id,
      })) as { kind: string; text?: string };
      expect(preview).toMatchObject({ kind: 'text' });
      expect(preview.text).toContain('# Notas');
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('removes the file and its copy when nothing references it', async () => {
    const ctx = await setup();
    try {
      const withPicker = createProjectResourcesService({
        driver: ctx.driver,
        blobsDir: join(ctx.dataDir, 'project-blobs'),
        protectedRoots: [ctx.dataDir],
        pickFiles: pickerWith([{ name: 'notas.md', sizeBytes: 8, data: Buffer.from('# Notas\n').toString('base64') }]),
      });
      const picked = (await withPicker.handlers[PROJECT_FILES_PICK_METHOD]!({ projectId: ctx.project.id })) as {
        files: Array<{ id: string; sha256: string }>;
      };
      const blobPath = join(ctx.dataDir, 'project-blobs', picked.files[0]!.sha256);
      expect(existsSync(blobPath)).toBe(true);
      await withPicker.handlers[PROJECT_FILES_REMOVE_METHOD]!({ fileId: picked.files[0]!.id });
      expect(existsSync(blobPath)).toBe(false);
      await expect(withPicker.handlers[PROJECT_FILES_REMOVE_METHOD]!({ fileId: picked.files[0]!.id })).rejects.toThrow(
        /not found/,
      );
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('needs a picker and reports a cancelled choice honestly', async () => {
    const ctx = await setup();
    try {
      await expect(ctx.service.handlers[PROJECT_FILES_PICK_METHOD]!({ projectId: ctx.project.id })).rejects.toThrow(
        /no file picker/,
      );
      const cancelled = createProjectResourcesService({
        driver: ctx.driver,
        blobsDir: join(ctx.dataDir, 'project-blobs'),
        protectedRoots: [ctx.dataDir],
        pickFiles: pickerWith(null),
      });
      const result = (await cancelled.handlers[PROJECT_FILES_PICK_METHOD]!({ projectId: ctx.project.id })) as {
        files: unknown[];
        skipped: number;
      };
      expect(result).toEqual({ files: [], skipped: 0 });
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });

  it('deleteProject removes rows, pins and unreferenced copies', async () => {
    const ctx = await setup();
    try {
      const withPicker = createProjectResourcesService({
        driver: ctx.driver,
        blobsDir: join(ctx.dataDir, 'project-blobs'),
        protectedRoots: [ctx.dataDir],
        pickFiles: pickerWith([{ name: 'notas.md', sizeBytes: 8, data: Buffer.from('# Notas\n').toString('base64') }]),
      });
      const picked = (await withPicker.handlers[PROJECT_FILES_PICK_METHOD]!({ projectId: ctx.project.id })) as {
        files: Array<{ id: string; sha256: string }>;
      };
      await withPicker.handlers[PROJECT_PINS_ADD_METHOD]!({
        projectId: ctx.project.id,
        kind: 'projectFile',
        fileId: picked.files[0]!.id,
      });
      const blobPath = join(ctx.dataDir, 'project-blobs', picked.files[0]!.sha256);
      await ctx.service.deleteProject(ctx.project.id, () => new ProjectRepository(ctx.driver).delete(ctx.project.id));
      expect(existsSync(blobPath)).toBe(false);
      const rows = ctx.driver.all<{ id: string }>('SELECT id FROM project_files');
      expect(rows).toHaveLength(0);
      const pinRows = ctx.driver.all<{ id: string }>('SELECT id FROM project_pins');
      expect(pinRows).toHaveLength(0);
    } finally {
      ctx.cleanup();
      ctx.driver.close();
    }
  });
});