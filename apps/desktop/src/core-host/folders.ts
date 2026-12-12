import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DomainError, type FolderKind } from '@cas/protocol';
import { CORE_HOST_PICK_FOLDER_TYPE, CORE_HOST_FOLDER_PICKED_TYPE } from '../shared/ports';

/** Opens the native folder dialog; resolves null when the user cancels. */
export type FolderPicker = () => Promise<string | null>;

export interface ControlPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

/**
 * Asks main to open the dialog over the control channel (ADR-047). The
 * renderer is not involved, so it can never inject a path.
 */
export function createFolderPicker(port: ControlPort): FolderPicker {
  const pending = new Map<number, (path: string | null) => void>();
  let counter = 0;
  port.on('message', (event) => {
    const data = event.data as { type?: unknown; id?: unknown; path?: unknown } | null;
    if (data === null || typeof data !== 'object' || data.type !== CORE_HOST_FOLDER_PICKED_TYPE) {
      return;
    }
    const resolve = typeof data.id === 'number' ? pending.get(data.id) : undefined;
    if (resolve !== undefined) {
      pending.delete(data.id as number);
      resolve(typeof data.path === 'string' && data.path !== '' ? data.path : null);
    }
  });
  return () =>
    new Promise((resolve) => {
      counter += 1;
      pending.set(counter, resolve);
      port.postMessage({ type: CORE_HOST_PICK_FOLDER_TYPE, id: counter });
    });
}

export interface InspectedFolder {
  /** Canonical path: symbolic links and junctions are resolved. */
  readonly path: string;
  readonly kind: FolderKind;
  /** Volume and file id of the directory: tells a replaced directory from the one the user chose. */
  readonly identity: string;
}

/** Canonical path of an existing directory, whether it is a repository, and its identity. */
export function inspectFolder(path: string): InspectedFolder {
  let canonical: string;
  let identity: string;
  try {
    canonical = realpathSync.native(path);
    const stats = statSync(canonical, { bigint: true });
    if (!stats.isDirectory()) {
      throw new Error('not a directory');
    }
    identity = `${stats.dev}:${stats.ino}`;
  } catch {
    throw new DomainError('VALIDATION', 'the selected path is not an accessible folder');
  }
  return { path: canonical, kind: existsSync(join(canonical, '.git')) ? 'repo' : 'folder', identity };
}

const PICK_TTL_MS = 10 * 60_000;
const PICK_MAX_PENDING = 16;

/**
 * Folders the user chose in the native dialog and has not yet associated with
 * a project. A choice is single-use, expires, and is bound to the canonical
 * path and identity seen at selection time. Associating a folder records it in
 * the project; it is not an authorization for tools (R3 asks separately).
 */
export class PickedFolders {
  private readonly pending = new Map<string, { folder: InspectedFolder; expiresAt: number }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = PICK_TTL_MS,
    private readonly max: number = PICK_MAX_PENDING,
  ) {}

  /** Windows paths compare case-insensitively. */
  private static key(path: string): string {
    return path.toLowerCase();
  }

  remember(folder: InspectedFolder): void {
    this.prune();
    this.pending.delete(PickedFolders.key(folder.path));
    while (this.pending.size >= this.max) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
    this.pending.set(PickedFolders.key(folder.path), { folder, expiresAt: this.now() + this.ttlMs });
  }

  /**
   * Verifies that `path` is exactly what the user chose and that the folder is
   * still the same directory. Throws PERMISSION_DENIED otherwise.
   */
  verify(path: string, inspect: (path: string) => InspectedFolder = inspectFolder): InspectedFolder {
    this.prune();
    const entry = this.pending.get(PickedFolders.key(path));
    if (entry === undefined || entry.folder.path !== path) {
      throw new DomainError('PERMISSION_DENIED', 'folders must be chosen in the folder dialog', { retryable: false });
    }
    const current = inspect(path);
    if (current.path !== entry.folder.path || current.identity !== entry.folder.identity) {
      this.pending.delete(PickedFolders.key(path));
      throw new DomainError('PERMISSION_DENIED', 'the folder changed after it was chosen; choose it again', {
        retryable: false,
      });
    }
    return current;
  }

  /** The choice is spent once the folder is associated. */
  consume(path: string): void {
    this.pending.delete(PickedFolders.key(path));
  }

  private prune(): void {
    const now = this.now();
    for (const [key, entry] of this.pending) {
      if (entry.expiresAt <= now) this.pending.delete(key);
    }
  }
}
