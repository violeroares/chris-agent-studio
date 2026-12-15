import { Buffer } from 'node:buffer';
import { lstat, readdir } from 'node:fs/promises';
import * as nodePath from 'node:path';
import {
  DomainError,
  PROJECT_FILES_LIST_METHOD,
  PROJECT_FILES_PICK_METHOD,
  PROJECT_FILES_REMOVE_METHOD,
  PROJECT_FOLDER_ENTRIES_METHOD,
  PROJECT_PINS_ADD_METHOD,
  PROJECT_PINS_LIST_METHOD,
  PROJECT_PINS_REMOVE_METHOD,
  PROJECT_RESOURCE_LIMITS,
  RESOURCE_PREVIEW_METHOD,
  projectFileRemoveParamsSchema,
  projectFilesListParamsSchema,
  projectFilesPickParamsSchema,
  projectFilesPickResultSchema,
  projectFolderEntriesParamsSchema,
  projectFolderEntriesResultSchema,
  projectPinAddParamsSchema,
  projectPinRemoveParamsSchema,
  projectPinsListParamsSchema,
  projectPinsListResultSchema,
  resourcePreviewParamsSchema,
  resourcePreviewResultSchema,
  type ProjectDTO,
  type ProjectFileDTO,
  type ProjectFolderDTO,
  type ProjectPinDTO,
  type ResourcePreview,
} from '@cas/protocol';
import {
  BlobStore,
  ProjectDocRepository,
  ProjectFileRepository,
  ProjectPinRepository,
  ProjectRepository,
  inspectContent,
  type SqlDriver,
} from '@cas/persistence';
import { PathGuard, type ResolvedPath } from '@cas/tools';
import type { RequestHandler } from './composition';
import type { FilePicker } from './attachments-service';

/**
 * Project context resources (the Contexto tab): pins, browsing of granted
 * folders, previews and incorporated files.
 *
 * Security (SEGURIDAD): browsing and reading linked folders goes through the
 * same PathGuard the agent tools use — canonical roots from the project's
 * grants, no symlinks, exclusions honoured, the app's own data protected. An
 * untrusted folder is out of reach, as everywhere else (ADR-104). The
 * renderer never sends a path this process did not resolve itself.
 *
 * Incorporated files reuse the attachment mechanisms: the native picker
 * answers with content (never paths), `inspectContent` classifies the real
 * bytes and the content-addressed BlobStore deduplicates identical content.
 * Nothing here is ever sent to the model: availability is not consumption.
 */

export interface ProjectResourcesServiceDeps {
  readonly driver: SqlDriver;
  /** Content-addressed store of the incorporated files (`<data>/project-blobs`). */
  readonly blobsDir: string;
  /** Locations of the app itself: never reachable through a granted folder. */
  readonly protectedRoots: readonly string[];
  /** The native picker (main answers with content, never paths); absent = no pick action. */
  readonly pickFiles?: FilePicker;
}

export interface ProjectResourcesService {
  readonly handlers: Record<string, RequestHandler>;
  /** Cleans the unused copies after the project deletion commits. */
  deleteProject<T>(projectId: string, remove: () => T | Promise<T>): Promise<T>;
}

/** Mime types the viewer shows as text; everything else is honest "no preview". */
const TEXTUAL_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'application/json',
  'text/csv',
  'application/xml',
  'text/xml',
  'text/yaml',
]);

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function base64ToBytes(data: string, maxBytes: number): Uint8Array {
  // base64 inflates by ~4/3; the guard keeps a forged huge payload from being decoded.
  if (data.length > Math.ceil(maxBytes * 1.4) + 1024) {
    throw new DomainError('VALIDATION', 'the file is too large', { retryable: false, details: { reason: 'too_large' } });
  }
  return new Uint8Array(Buffer.from(data, 'base64'));
}

function toIsoString(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function decodePreview(bytes: Uint8Array, sizeBytes: number): ResourcePreview {
  const inspection = inspectContent(bytes, sizeBytes);
  if (!inspection.accepted) {
    return { kind: 'none', reason: inspection.reason ?? 'unsupported', sizeBytes };
  }
  if (inspection.kind === 'image' && IMAGE_MIMES.has(inspection.mimeType)) {
    return {
      kind: 'image',
      dataUrl: `data:${inspection.mimeType};base64,${Buffer.from(bytes).toString('base64')}`,
      sizeBytes,
    };
  }
  if (TEXTUAL_MIMES.has(inspection.mimeType)) {
    const text = Buffer.from(bytes).toString('utf8');
    const clipped = text.length > PROJECT_RESOURCE_LIMITS.previewMaxChars;
    return { kind: 'text', text: clipped ? text.slice(0, PROJECT_RESOURCE_LIMITS.previewMaxChars) : text, truncated: clipped, sizeBytes };
  }
  return { kind: 'none', reason: 'unsupported', sizeBytes };
}

export function createProjectResourcesService(deps: ProjectResourcesServiceDeps): ProjectResourcesService {
  const projects = new ProjectRepository(deps.driver);
  const docs = new ProjectDocRepository(deps.driver);
  const files = new ProjectFileRepository(deps.driver);
  const pins = new ProjectPinRepository(deps.driver);
  const blobs = new BlobStore(deps.blobsDir);
  // Blob hashes are shared across projects. A removal and a same-hash import
  // must not race between the reference check and the filesystem operation.
  let pendingBlobMutation: Promise<unknown> = Promise.resolve();
  const mutateBlobs = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = pendingBlobMutation.then(operation);
    pendingBlobMutation = result.catch(() => undefined);
    return result;
  };

  const requireProject = (projectId: string): ProjectDTO => {
    const project = projects.get(projectId);
    if (project === null) {
      throw new DomainError('VALIDATION', `project "${projectId}" not found`);
    }
    return project;
  };

  /** A folder of the project; browsing needs the workspace trust (ADR-104). */
  const grantedFolder = (project: ProjectDTO, folderId: string): ProjectFolderDTO => {
    const folder = project.folders.find((candidate) => candidate.id === folderId);
    if (folder === undefined) {
      throw new DomainError('VALIDATION', 'that folder is not part of the project');
    }
    if (!folder.trusted) {
      throw new DomainError('PERMISSION_DENIED', 'the folder is not trusted', { retryable: false });
    }
    return folder;
  };

  const guardFor = async (folder: ProjectFolderDTO): Promise<PathGuard> =>
    PathGuard.create([{ id: folder.id, path: folder.path, access: folder.access }], {
      protectedRoots: deps.protectedRoots,
    });

  /** One directory of a granted folder: links skipped, exclusions honoured, bounded. */
  async function listFolder(
    guard: PathGuard,
    resolved: ResolvedPath,
  ): Promise<{ entries: Array<{ name: string; path: string; kind: 'folder' | 'file'; sizeBytes: number | null; modifiedAt: string }>; truncated: boolean }> {
    const entries: Array<{ name: string; path: string; kind: 'folder' | 'file'; sizeBytes: number | null; modifiedAt: string }> = [];
    let truncated = false;
    const names = (await readdir(resolved.absolute, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
    );
    for (const entry of names) {
      if (entries.length >= PROJECT_RESOURCE_LIMITS.listMaxEntries) {
        truncated = true;
        break;
      }
      // Symbolic links are never followed and never shown: the listing says
      // what the app can really open.
      if (entry.isSymbolicLink()) continue;
      const absolute = nodePath.join(resolved.absolute, entry.name);
      // Every entry re-resolves: excluded locations stay undiscoverable, like
      // the agent's fs.list (SEGURIDAD §5).
      const inner = await guard.resolve(absolute, { mustExist: true }).catch(() => null);
      if (inner === null) continue;
      if (inner.kind !== 'file' && inner.kind !== 'dir') continue;
      const stats = await lstat(inner.absolute).catch(() => null);
      entries.push({
        name: entry.name,
        path: inner.relative,
        kind: inner.kind === 'dir' ? 'folder' : 'file',
        sizeBytes: stats === null || inner.kind === 'dir' ? null : stats.size,
        modifiedAt: toIsoString(stats === null ? Date.now() : stats.mtimeMs),
      });
    }
    // Folders first, then the natural order: the same shape the panel shows.
    entries.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder'));
    return { entries, truncated };
  }

  /** The pin references still exist; stale ones are removed as they are found. */
  function pruneStale(project: ProjectDTO, list: readonly ProjectPinDTO[]): ProjectPinDTO[] {
    const folderIds = new Set(project.folders.map((folder) => folder.id));
    const alive: ProjectPinDTO[] = [];
    for (const pin of list) {
      const stale =
        (pin.folderId !== null && !folderIds.has(pin.folderId)) ||
        (pin.docId !== null && docs.get(pin.docId) === null) ||
        (pin.fileId !== null && files.get(pin.fileId) === null);
      if (stale) {
        pins.deleteFor({
          ...(pin.folderId === null ? {} : { folderId: pin.folderId }),
          ...(pin.docId === null ? {} : { docId: pin.docId }),
          ...(pin.fileId === null ? {} : { fileId: pin.fileId }),
        });
        continue;
      }
      alive.push(pin);
    }
    return alive;
  }

  async function previewFolderFile(project: ProjectDTO, folderId: string, path: string): Promise<ResourcePreview> {
    const folder = grantedFolder(project, folderId);
    const guard = await guardFor(folder);
    const resolved = await guard.resolve(path, { expect: 'file' });
    const handle = await guard.openChecked(resolved, 'r');
    const limit = PROJECT_RESOURCE_LIMITS.previewMaxBytes;
    const buffer = Buffer.allocUnsafe(limit + 1);
    let read = 0;
    try {
      const stats = await handle.stat();
      if (stats.size > limit) {
        return { kind: 'none', reason: 'too_large', sizeBytes: stats.size };
      }
      while (read < buffer.length) {
        const { bytesRead } = await handle.read(buffer, read, buffer.length - read, read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
    } finally {
      await handle.close();
    }
    grantedFolder(requireProject(project.id), folderId);
    if (read > limit) return { kind: 'none', reason: 'too_large', sizeBytes: read };
    const bytes = buffer.subarray(0, read);
    return decodePreview(bytes, bytes.length);
  }

  async function previewProjectFile(project: ProjectDTO, fileId: string): Promise<ResourcePreview> {
    const file = files.get(fileId);
    if (file === null || file.projectId !== project.id) {
      throw new DomainError('VALIDATION', `project file "${fileId}" not found`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await blobs.get(file.sha256);
    } catch {
      return { kind: 'none', reason: 'missing', sizeBytes: file.sizeBytes };
    }
    if (bytes.length > PROJECT_RESOURCE_LIMITS.previewMaxBytes) {
      return { kind: 'none', reason: 'too_large', sizeBytes: bytes.length };
    }
    return decodePreview(bytes, bytes.length);
  }

  const handlers: Record<string, RequestHandler> = {
    [PROJECT_PINS_LIST_METHOD]: (params) => {
      const input = projectPinsListParamsSchema.parse(params ?? {});
      const project = requireProject(input.projectId);
      return projectPinsListResultSchema.parse({ pins: pruneStale(project, pins.list(project.id)) });
    },

    [PROJECT_PINS_ADD_METHOD]: async (params) => {
      const input = projectPinAddParamsSchema.parse(params ?? {});
      const project = requireProject(input.projectId);
      let canonicalPath: string | undefined;
      switch (input.kind) {
        case 'folder': {
          grantedFolder(project, input.folderId ?? '');
          break;
        }
        case 'file': {
          const folder = grantedFolder(project, input.folderId ?? '');
          const guard = await guardFor(folder);
          // The pin points at a real file: pinning something missing would
          // show a row that can never open.
          const resolved = await guard.resolve(input.path ?? '', { expect: 'file' });
          grantedFolder(requireProject(project.id), folder.id);
          canonicalPath = resolved.relative;
          break;
        }
        case 'doc': {
          const doc = input.docId === undefined ? null : docs.get(input.docId);
          if (doc === null || doc.projectId !== project.id) {
            throw new DomainError('VALIDATION', 'that document is not part of the project');
          }
          break;
        }
        case 'projectFile': {
          const file = input.fileId === undefined ? null : files.get(input.fileId);
          if (file === null || file.projectId !== project.id) {
            throw new DomainError('VALIDATION', 'that file is not part of the project');
          }
          break;
        }
      }
      const pin = pins.add(project.id, {
        kind: input.kind,
        ...(input.folderId === undefined ? {} : { folderId: input.folderId }),
        ...(canonicalPath === undefined ? {} : { path: canonicalPath }),
        ...(input.docId === undefined ? {} : { docId: input.docId }),
        ...(input.fileId === undefined ? {} : { fileId: input.fileId }),
      });
      return { pin };
    },

    [PROJECT_PINS_REMOVE_METHOD]: (params) => {
      const input = projectPinRemoveParamsSchema.parse(params ?? {});
      if (!pins.remove(input.pinId)) {
        throw new DomainError('VALIDATION', `pin "${input.pinId}" not found`);
      }
      return { ok: true };
    },

    [PROJECT_FOLDER_ENTRIES_METHOD]: async (params) => {
      const input = projectFolderEntriesParamsSchema.parse(params ?? {});
      const project = requireProject(input.projectId);
      const folder = grantedFolder(project, input.folderId);
      const guard = await guardFor(folder);
      const resolved = await guard.resolve(input.path === '' || input.path === '.' ? '.' : input.path, { expect: 'dir' });
      const { entries, truncated } = await listFolder(guard, resolved);
      grantedFolder(requireProject(project.id), input.folderId);
      return projectFolderEntriesResultSchema.parse({ entries, truncated });
    },

    [RESOURCE_PREVIEW_METHOD]: async (params) => {
      const input = resourcePreviewParamsSchema.parse(params ?? {});
      const project = requireProject(input.projectId);
      const preview =
        input.docId !== undefined
          ? (() => {
              const doc = docs.get(input.docId);
              if (doc === null || doc.projectId !== project.id) {
                throw new DomainError('VALIDATION', 'that document is not part of the project');
              }
              return { kind: 'text', text: doc.content, truncated: false, sizeBytes: doc.content.length } as ResourcePreview;
            })()
          : input.fileId !== undefined
            ? await previewProjectFile(project, input.fileId)
            : await previewFolderFile(project, input.folderId ?? '', input.path ?? '');
      return resourcePreviewResultSchema.parse(preview);
    },

    [PROJECT_FILES_LIST_METHOD]: (params) => {
      const input = projectFilesListParamsSchema.parse(params ?? {});
      requireProject(input.projectId);
      return { files: files.list(input.projectId) };
    },

    [PROJECT_FILES_PICK_METHOD]: async (params) => {
      const input = projectFilesPickParamsSchema.parse(params ?? {});
      requireProject(input.projectId);
      if (deps.pickFiles === undefined) {
        throw new DomainError('INVALID_REQUEST', 'no file picker is available in this build');
      }
      const picked = await deps.pickFiles();
      if (picked === null) {
        return projectFilesPickResultSchema.parse({ files: [], skipped: 0 });
      }
      return mutateBlobs(async () => {
        requireProject(input.projectId);
        const batch = picked.slice(0, PROJECT_RESOURCE_LIMITS.maxPickFiles);
        const stored: ProjectFileDTO[] = [];
        let skipped = picked.length - batch.length;
        for (const file of batch) {
          try {
            const bytes = base64ToBytes(file.data, PROJECT_RESOURCE_LIMITS.maxFileBytes);
            if (bytes.length === 0 || bytes.length > PROJECT_RESOURCE_LIMITS.maxFileBytes) {
              skipped += 1;
              continue;
            }
            const inspection = inspectContent(bytes, bytes.length);
            if (!inspection.accepted) {
              skipped += 1;
              continue;
            }
            const sha256 = await blobs.put(bytes);
            stored.push(
              files.create({
                projectId: input.projectId,
                name: file.name.slice(0, 255),
                mimeType: inspection.mimeType,
                kind: inspection.kind,
                sizeBytes: bytes.length,
                sha256,
              }),
            );
          } catch (error) {
            if (error instanceof DomainError) {
              skipped += 1;
              continue;
            }
            throw error;
          }
        }
        return projectFilesPickResultSchema.parse({ files: stored, skipped });
      });
    },

    [PROJECT_FILES_REMOVE_METHOD]: (params) => mutateBlobs(async () => {
      const input = projectFileRemoveParamsSchema.parse(params ?? {});
      const sha256 = files.delete(input.fileId);
      if (sha256 === null) {
        throw new DomainError('VALIDATION', `project file "${input.fileId}" not found`);
      }
      // The row and its pins go; the copy stays while another file needs it.
      if (!files.anyReference(sha256)) {
        await blobs.removeIfPresent(sha256);
      }
      pins.deleteFor({ fileId: input.fileId });
      return { ok: true };
    }),
  };

  return {
    handlers,
    deleteProject: (projectId, remove) => mutateBlobs(async () => {
      const shas = files.sha256sOfProject(projectId);
      const result = await remove();
      for (const sha256 of new Set(shas)) {
        if (!files.anyReference(sha256)) {
          await blobs.removeIfPresent(sha256);
        }
      }
      return result;
    }),
  };
}
