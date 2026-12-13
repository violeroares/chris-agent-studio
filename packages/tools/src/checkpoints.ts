import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile, lstat } from 'node:fs/promises';
import * as nodePath from 'node:path';
import { randomBytes } from 'node:crypto';
import { DomainError, type CheckpointFile, type GrantedFolder, type RestoreReport } from '@cas/protocol';
import { PathDeniedError, PathGuard } from './path-guard';
import { sha256Hex } from './util';

/**
 * Checkpoints (SEGURIDAD §3 T3, ROADMAP R3: "checkpoints antes de escribir").
 * A checkpoint copies the files an operation may change into the app's own
 * data folder, with a manifest of their hashes. Restoring puts them back.
 *
 * - `files` mode (fs.write_file / fs.edit): the exact files about to change.
 * - `folder` mode (terminal.run): every regular file of the granted folder up
 *   to the limits below, skipping `.git`, `node_modules`, links, excluded and
 *   sensitive files. When a limit stops the snapshot it is marked
 *   `complete: false` and the approval dialog warns before the command runs.
 *
 * Restoring never deletes a file that was not created by a tracked write: files
 * that exist now and were absent at a folder snapshot are reported as extras.
 */

export const SNAPSHOT_LIMITS = {
  maxFiles: 5_000,
  maxTotalBytes: 200 * 1024 * 1024,
  maxFileBytes: 20 * 1024 * 1024,
} as const;

const SKIPPED = new Set(['.git', 'node_modules']);
const MAX_EXTRAS = 200;

interface ManifestEntry {
  /** Path relative to the folder root, forward slashes. */
  readonly rel: string;
  readonly existed: boolean;
  readonly sha256: string | null;
  readonly size: number;
  readonly blob: string | null;
  /** Hash the tool left behind; restore refuses to overwrite later changes without force. */
  afterSha256?: string | null;
}

interface Manifest {
  readonly version: 1;
  readonly id: string;
  readonly mode: 'files' | 'folder';
  readonly root: string;
  readonly complete: boolean;
  readonly createdAt: number;
  readonly entries: ManifestEntry[];
  readonly skipped: number;
}

export interface CaptureRequest {
  readonly id: string;
  readonly folder: GrantedFolder;
  readonly mode: { readonly kind: 'files'; readonly files: readonly string[] } | { readonly kind: 'folder' };
  readonly protectedRoots: readonly string[];
  readonly signal: AbortSignal;
}

export interface CaptureResult {
  readonly fileCount: number;
  readonly bytes: number;
  readonly complete: boolean;
}

function relOf(root: string, absolute: string): string {
  return nodePath.relative(root, absolute).split(nodePath.sep).join('/');
}

export class CheckpointService {
  constructor(private readonly baseDir: string) {}

  private dir(id: string): string {
    if (!/^chk_[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) {
      throw new DomainError('VALIDATION', 'invalid checkpoint id', { retryable: false });
    }
    return nodePath.join(this.baseDir, id);
  }

  async capture(request: CaptureRequest): Promise<CaptureResult> {
    const dir = this.dir(request.id);
    await mkdir(nodePath.join(dir, 'blobs'), { recursive: true });
    const guard = await PathGuard.create([request.folder], { protectedRoots: request.protectedRoots });
    const entries: ManifestEntry[] = [];
    let bytes = 0;
    let skipped = 0;
    let complete = true;
    let counter = 0;

    const addFile = async (absolute: string, required = false): Promise<void> => {
      // A file about to be created may sit in folders that do not exist yet.
      const resolved = await guard.resolve(absolute, { mustExist: false, expect: 'file', allowMissingParents: true }).catch(() => null);
      if (resolved === null) {
        skipped += 1;
        // A file the operation will change but that cannot be recorded makes the snapshot insufficient.
        if (required) complete = false;
        return;
      }
      const rel = relOf(resolved.root, resolved.absolute);
      if (!resolved.exists) {
        entries.push({ rel, existed: false, sha256: null, size: 0, blob: null });
        return;
      }
      const size = (await stat(resolved.absolute)).size;
      if (size > SNAPSHOT_LIMITS.maxFileBytes || bytes + size > SNAPSHOT_LIMITS.maxTotalBytes || entries.length >= SNAPSHOT_LIMITS.maxFiles) {
        complete = false;
        return;
      }
      counter += 1;
      const blob = `b${counter}`;
      const handle = await guard.openChecked(resolved, 'r');
      let data: Buffer;
      try {
        data = await handle.readFile();
      } finally {
        await handle.close();
      }
      await writeFile(nodePath.join(dir, 'blobs', blob), data);
      bytes += data.length;
      entries.push({ rel, existed: true, sha256: sha256Hex(data), size: data.length, blob });
    };

    const walk = async (directory: string): Promise<void> => {
      const children = await readdir(directory, { withFileTypes: true });
      children.sort((a, b) => a.name.localeCompare(b.name));
      for (const child of children) {
        if (request.signal.aborted) throw new DomainError('CANCELLED', 'checkpoint cancelled');
        if (!complete && entries.length >= SNAPSHOT_LIMITS.maxFiles) return;
        const absolute = nodePath.join(directory, child.name);
        if (child.isSymbolicLink()) {
          skipped += 1;
          continue;
        }
        if (child.isDirectory()) {
          if (SKIPPED.has(child.name.toLowerCase())) continue;
          await walk(absolute);
        } else if (child.isFile()) {
          const resolved = await guard.resolve(absolute, { expect: 'file' }).catch(() => null);
          if (resolved === null || resolved.sensitive) {
            skipped += 1;
            continue;
          }
          await addFile(absolute);
        }
      }
    };

    if (request.mode.kind === 'files') {
      for (const file of request.mode.files) {
        await addFile(file, true);
      }
    } else {
      await walk(request.folder.path);
    }
    const manifest: Manifest = {
      version: 1,
      id: request.id,
      mode: request.mode.kind,
      root: request.folder.path,
      complete,
      createdAt: Date.now(),
      entries,
      skipped,
    };
    await writeFile(nodePath.join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
    return { fileCount: entries.filter((entry) => entry.existed).length, bytes, complete };
  }

  /** Records the hash a tool left behind, so a later restore can tell what changed since. */
  async recordAfter(id: string, absolute: string, sha256: string | null): Promise<void> {
    const manifest = await this.read(id);
    const rel = relOf(manifest.root, absolute);
    const entry = manifest.entries.find((candidate) => candidate.rel === rel);
    if (entry === undefined) return;
    entry.afterSha256 = sha256;
    await writeFile(nodePath.join(this.dir(id), 'manifest.json'), JSON.stringify(manifest), 'utf8');
  }

  private async read(id: string): Promise<Manifest> {
    try {
      return JSON.parse(await readFile(nodePath.join(this.dir(id), 'manifest.json'), 'utf8')) as Manifest;
    } catch {
      throw new DomainError('VALIDATION', 'the checkpoint is missing or damaged', { retryable: false });
    }
  }

  /**
   * Restores a checkpoint inside `folder` (the folder the project grants today:
   * a checkpoint can never write outside it, whatever its manifest says).
   */
  async restore(id: string, folder: GrantedFolder, options: { force: boolean; protectedRoots: readonly string[]; signal: AbortSignal }): Promise<RestoreReport> {
    const manifest = await this.read(id);
    if (manifest.root.toLowerCase() !== folder.path.toLowerCase()) {
      throw new DomainError('PERMISSION_DENIED', 'the checkpoint belongs to a different folder', { retryable: false });
    }
    if (folder.access !== 'write') {
      throw new DomainError('PERMISSION_DENIED', 'restoring needs write access to the folder', { retryable: false });
    }
    const guard = await PathGuard.create([folder], { protectedRoots: options.protectedRoots });
    const report: { restored: string[]; removed: string[]; skipped: RestoreReport['skipped']; extras: string[] } = {
      restored: [],
      removed: [],
      skipped: [],
      extras: [],
    };
    for (const entry of manifest.entries) {
      if (options.signal.aborted) throw new DomainError('CANCELLED', 'restore cancelled');
      const absolute = nodePath.join(folder.path, ...entry.rel.split('/'));
      let resolved;
      try {
        resolved = await guard.resolve(absolute, { mustExist: false, expect: 'file', allowMissingParents: true });
      } catch {
        report.skipped.push({ path: entry.rel, reason: 'path_denied' });
        continue;
      }
      const currentSha = resolved.exists ? await readFile(resolved.absolute).then(sha256Hex).catch(() => null) : null;
      const alreadyOriginal = entry.existed ? currentSha === entry.sha256 : !resolved.exists;
      if (alreadyOriginal) continue;
      if (!options.force && manifest.mode === 'files') {
        // Evidence that the current content is what the operation left behind. Without the
        // recorded hash (interrupted before the result was stored, or its write failed) the
        // file may be someone else's: a normal restore does not touch it.
        if (entry.afterSha256 === undefined) {
          report.skipped.push({ path: entry.rel, reason: 'unverified' });
          continue;
        }
        if (currentSha !== (entry.afterSha256 ?? null)) {
          report.skipped.push({ path: entry.rel, reason: 'changed_since' });
          continue;
        }
      }
      try {
        if (entry.existed && entry.blob !== null) {
          for (const missing of resolved.missingDirs) {
            await mkdir(missing).catch(() => undefined);
            const made = await lstat(missing);
            if (made.isSymbolicLink()) throw new PathDeniedError('changed', 'a directory was replaced');
          }
          const temp = nodePath.join(resolved.parent, `.cas-${randomBytes(6).toString('hex')}.tmp`);
          await copyFile(nodePath.join(this.dir(id), 'blobs', entry.blob), temp);
          await guard.assertParentUnchanged(
            resolved.missingDirs.length > 0 ? await guard.resolve(absolute, { mustExist: false, expect: 'file' }) : resolved,
          );
          await rename(temp, resolved.absolute).catch(async (error) => {
            await rm(temp, { force: true });
            throw error;
          });
          report.restored.push(entry.rel);
        } else if (resolved.exists) {
          await rm(resolved.absolute);
          report.removed.push(entry.rel);
        }
      } catch {
        report.skipped.push({ path: entry.rel, reason: 'failed' });
      }
    }
    if (manifest.mode === 'folder') {
      const known = new Set(manifest.entries.map((entry) => entry.rel.toLowerCase()));
      const walk = async (directory: string): Promise<void> => {
        for (const child of await readdir(directory, { withFileTypes: true })) {
          if (report.extras.length >= MAX_EXTRAS) return;
          if (child.isSymbolicLink()) continue;
          const absolute = nodePath.join(directory, child.name);
          if (child.isDirectory()) {
            if (!SKIPPED.has(child.name.toLowerCase())) await walk(absolute);
          } else if (child.isFile() && !known.has(relOf(folder.path, absolute).toLowerCase())) {
            const resolved = await guard.resolve(absolute, { expect: 'file' }).catch(() => null);
            if (resolved !== null && !resolved.sensitive) report.extras.push(relOf(folder.path, absolute));
          }
        }
      };
      await walk(folder.path).catch(() => undefined);
    }
    return report;
  }

  /** What a point holds, and which of its copies are gone. An unreadable manifest is a damaged point. */
  async files(id: string): Promise<CheckpointFile[]> {
    const manifest = await this.read(id);
    return Promise.all(
      manifest.entries.map(async (entry) => ({
        path: entry.rel,
        existed: entry.existed,
        size: entry.size,
        missing: entry.blob !== null && (await stat(nodePath.join(this.dir(id), 'blobs', entry.blob)).then(() => false, () => true)),
      })),
    );
  }

  async remove(id: string): Promise<void> {
    await rm(this.dir(id), { recursive: true, force: true });
  }
}
