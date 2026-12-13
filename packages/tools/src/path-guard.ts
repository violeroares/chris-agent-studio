import { constants as fsConstants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath, stat, type FileHandle } from 'node:fs/promises';
import * as nodePath from 'node:path';
import { DomainError, type GrantedFolder } from '@cas/protocol';

/**
 * PathGuard (SEGURIDAD §5): the only way N1 tools touch the file system.
 * Every operation re-validates its path from scratch; nothing is cached
 * between operations, and a grant never implies access by itself.
 *
 * Guarantees:
 * - rejects UNC, device and extended-length paths, alternate data streams,
 *   reserved device names, control characters, `..` segments and names Windows
 *   would silently rewrite (trailing dots/spaces);
 * - resolves the final path with `realpath.native` and compares it, without
 *   case sensitivity and with a trailing separator, to the canonical roots;
 * - never follows symbolic links or junctions, and treats any alias between the
 *   requested spelling and the real path (8.3 names, mount points) as a denial;
 * - checks file identity (volume + file id) and re-resolves the path on the
 *   OPEN handle before reading or writing (TOCTOU, see the residual below);
 * - keeps a fixed exclusion list (credentials, system folders, the app's own
 *   data) that no grant can override.
 *
 * Residual (PV-16): Node cannot open without following reparse points nor
 * query `GetFinalPathNameByHandle`. Identity comparison on the handle plus a
 * second canonical resolution shrinks the window to the time between that
 * check and the I/O call; it does not remove it. Documented in ADR-056 and
 * required to be closed before distributing to third parties.
 */

export type PathDeniedReason =
  | 'syntax'
  | 'outside'
  | 'reparse_point'
  | 'alias'
  | 'excluded'
  | 'protected'
  | 'not_found'
  | 'not_a_file'
  | 'not_a_directory'
  | 'already_exists'
  | 'changed'
  | 'no_folder'
  | 'git_internal';

export class PathDeniedError extends DomainError {
  readonly reason: PathDeniedReason;
  constructor(reason: PathDeniedReason, message: string) {
    super('PERMISSION_DENIED', message, { retryable: false, details: { reason } });
    this.reason = reason;
  }
}

const WINDOWS = process.platform === 'win32';
const MAX_PATH_LENGTH = 400;
const MAX_SEGMENT_LENGTH = 255;
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\..*)?$/i;

/** Directory names holding other applications' credentials or the user's keys. */
const EXCLUDED_SEGMENTS = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.codex', '.claude', '.opencode']);
/** Folders of the operating system. */
const SYSTEM_ROOTS_ENV = ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData'];

const SENSITIVE_FILE =
  /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|credentials(?:\..*)?|secrets?\.[a-z0-9]+|.*\.(?:pem|key|pfx|p12|kdbx|ppk))$/i;

/** Whether a base name is one whose content must not be read or changed without the user being asked. */
export function isSensitiveFileName(name: string): boolean {
  return SENSITIVE_FILE.test(name);
}

export interface PathGuardOptions {
  /** The app's own data (database, secrets, checkpoints): never reachable. */
  readonly protectedRoots?: readonly string[];
}

export interface ResolveOptions {
  /** Default `any`. */
  readonly expect?: 'file' | 'dir' | 'any';
  /** Default true. When false a missing target is allowed (creation). */
  readonly mustExist?: boolean;
  /** Creation only: allow missing parent directories (they are reported, not created). */
  readonly allowMissingParents?: boolean;
}

export interface ResolvedPath {
  readonly folder: GrantedFolder;
  /** Canonical root of the matching folder. */
  readonly root: string;
  /** Canonical absolute path (for a missing target: canonical parent + name). */
  readonly absolute: string;
  /** Path relative to the root, with forward slashes ('' for the root). */
  readonly relative: string;
  readonly exists: boolean;
  readonly kind: 'file' | 'dir' | null;
  /** `volume:fileId` of the target (null when missing). */
  readonly identity: string | null;
  /** Identity of the directory that holds (or will hold) the target. */
  readonly parentIdentity: string;
  readonly parent: string;
  readonly nlink: number | null;
  /** Directories that do not exist yet between the root and the target. */
  readonly missingDirs: readonly string[];
  /** Always asks and is never covered by a rule (.env, keys, tokens, hardlinks). */
  readonly sensitive: boolean;
  readonly gitInternal: boolean;
}

function norm(value: string): string {
  return WINDOWS ? value.toLowerCase() : value;
}

function isInside(base: string, target: string): boolean {
  const b = norm(base);
  const t = norm(target);
  if (t === b) return true;
  const prefix = b.endsWith(nodePath.sep) ? b : b + nodePath.sep;
  return t.startsWith(prefix);
}

export function identityOf(stats: BigIntStats): string {
  return `${stats.dev}:${stats.ino}`;
}

function denied(reason: PathDeniedReason, message: string): PathDeniedError {
  return new PathDeniedError(reason, message);
}

/** Syntax checks that need no file system. Throws on anything Windows would reinterpret. */
export function assertSafeSyntax(input: unknown): asserts input is string {
  if (typeof input !== 'string' || input === '') {
    throw denied('syntax', 'the path must be a non-empty string');
  }
  if (input.length > MAX_PATH_LENGTH) {
    throw denied('syntax', 'the path is too long');
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(input)) {
    throw denied('syntax', 'the path contains control characters');
  }
  const unified = input.replace(/\//g, '\\');
  if (unified.startsWith('\\\\')) {
    throw denied('syntax', 'UNC, device and extended-length paths are not allowed');
  }
  const body = unified.replace(/^[a-zA-Z]:/, '');
  if (body.includes(':')) {
    throw denied('syntax', 'alternate data streams are not allowed');
  }
  if (/[<>"|?*]/.test(body)) {
    throw denied('syntax', 'the path contains characters Windows does not allow');
  }
  for (const segment of body.split('\\')) {
    if (segment === '') continue;
    if (segment === '..') {
      throw denied('syntax', 'parent directory segments (..) are not allowed');
    }
    if (segment === '.') continue;
    if (segment.length > MAX_SEGMENT_LENGTH) {
      throw denied('syntax', 'a path segment is too long');
    }
    if (/[. ]$/.test(segment)) {
      throw denied('syntax', 'names ending in a dot or a space are not allowed');
    }
    if (RESERVED_NAMES.test(segment)) {
      throw denied('syntax', 'reserved device names are not allowed');
    }
  }
}

function segmentsOf(path: string): string[] {
  return path.split(/[\\/]+/).filter((segment) => segment !== '');
}

/** Files and folders no grant can reach. Returns the reason or null. */
function exclusionOf(absolute: string, protectedRoots: readonly string[]): 'excluded' | 'protected' | null {
  for (const root of protectedRoots) {
    if (isInside(root, absolute)) {
      return 'protected';
    }
  }
  const segments = segmentsOf(absolute).map((segment) => segment.toLowerCase());
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) {
    return 'excluded';
  }
  const roaming = segments.indexOf('roaming');
  if (roaming > 0 && segments[roaming - 1] === 'appdata' && segments[roaming + 2] === 'credentials') {
    return 'excluded';
  }
  if (WINDOWS) {
    for (const name of SYSTEM_ROOTS_ENV) {
      const value = process.env[name];
      if (value !== undefined && value !== '' && isInside(value, absolute)) {
        return 'excluded';
      }
    }
  }
  return null;
}

export class PathGuard {
  private constructor(
    private readonly roots: readonly { readonly folder: GrantedFolder; readonly root: string }[],
    private readonly protectedRoots: readonly string[],
    readonly unusable: readonly { readonly folderId: string; readonly reason: PathDeniedReason }[],
  ) {}

  /**
   * Canonicalizes the grants. A grant whose folder vanished, was replaced by a
   * link, or sits in an excluded location is unusable rather than silently kept.
   */
  static async create(folders: readonly GrantedFolder[], options: PathGuardOptions = {}): Promise<PathGuard> {
    const protectedRoots: string[] = [];
    for (const raw of options.protectedRoots ?? []) {
      try {
        protectedRoots.push(await realpath(raw));
      } catch {
        protectedRoots.push(nodePath.resolve(raw));
      }
    }
    const roots: { folder: GrantedFolder; root: string }[] = [];
    const unusable: { folderId: string; reason: PathDeniedReason }[] = [];
    for (const folder of folders) {
      try {
        const real = await realpath(folder.path);
        const stats = await stat(real);
        if (!stats.isDirectory()) {
          unusable.push({ folderId: folder.id, reason: 'not_a_directory' });
          continue;
        }
        if (norm(real) !== norm(folder.path)) {
          // The stored canonical path no longer resolves to itself (replaced by a link/junction).
          unusable.push({ folderId: folder.id, reason: 'alias' });
          continue;
        }
        if (exclusionOf(real, protectedRoots) !== null) {
          unusable.push({ folderId: folder.id, reason: 'excluded' });
          continue;
        }
        roots.push({ folder, root: real });
      } catch {
        unusable.push({ folderId: folder.id, reason: 'not_found' });
      }
    }
    return new PathGuard(roots, protectedRoots, unusable);
  }

  get grants(): readonly GrantedFolder[] {
    return this.roots.map((entry) => entry.folder);
  }

  /** Resolves `input` (absolute, or relative to the first usable folder) for one operation. */
  async resolve(input: unknown, options: ResolveOptions = {}): Promise<ResolvedPath> {
    assertSafeSyntax(input);
    const first = this.roots[0];
    if (first === undefined) {
      throw denied('no_folder', 'no usable folder is granted to this conversation');
    }
    const absoluteInput = nodePath.isAbsolute(input) || /^[a-zA-Z]:/.test(input);
    const lexical = nodePath.resolve(absoluteInput ? input : nodePath.join(first.root, input));
    const owner = this.roots.find((entry) => isInside(entry.root, lexical));
    if (owner === undefined) {
      throw denied('outside', 'the path is outside the folders granted to this conversation');
    }
    const mustExist = options.mustExist ?? true;
    const expect = options.expect ?? 'any';

    // Walk from the root: every existing component must be a plain file or directory.
    const rest = segmentsOf(nodePath.relative(owner.root, lexical));
    let current = owner.root;
    let missingChain: string[] = [];
    let parentIdentity = identityOf(await stat(owner.root, { bigint: true }));
    let parent = owner.root;
    let targetStats: BigIntStats | null = null;
    for (let index = 0; index < rest.length; index += 1) {
      const next = nodePath.join(current, rest[index] as string);
      let linkStats: BigIntStats | null = null;
      try {
        linkStats = await lstat(next, { bigint: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') {
          throw denied('not_found', 'the path cannot be inspected');
        }
      }
      if (linkStats === null) {
        missingChain = rest.slice(index).map((_, offset) => nodePath.join(current, ...rest.slice(index, index + offset + 1)));
        break;
      }
      if (linkStats.isSymbolicLink()) {
        throw denied('reparse_point', 'symbolic links and junctions are not followed');
      }
      const isLast = index === rest.length - 1;
      if (!isLast) {
        if (!linkStats.isDirectory()) {
          throw denied('not_a_directory', 'a path component is not a directory');
        }
        parentIdentity = identityOf(linkStats);
        parent = next;
      } else {
        targetStats = linkStats;
      }
      // Any alias between the spelling used and the real path (8.3 name, mount
      // point, reparse point of another kind) is refused, not interpreted.
      let real: string;
      try {
        real = await realpath(next);
      } catch {
        throw denied('not_found', 'the path cannot be resolved');
      }
      if (norm(real) !== norm(next)) {
        throw denied(isInside(owner.root, real) ? 'alias' : 'outside', 'the path resolves somewhere else than it is written');
      }
      // Same file spelled with other letter case: continue with the on-disk spelling.
      current = real;
    }
    if (rest.length === 0) {
      targetStats = await stat(owner.root, { bigint: true });
    }

    const exists = targetStats !== null;
    if (!exists && mustExist) {
      throw denied('not_found', 'the path does not exist');
    }
    if (exists && targetStats !== null) {
      if (expect === 'file' && !targetStats.isFile()) throw denied('not_a_file', 'the path is not a regular file');
      if (expect === 'dir' && !targetStats.isDirectory()) throw denied('not_a_directory', 'the path is not a directory');
      if (!targetStats.isFile() && !targetStats.isDirectory()) throw denied('not_a_file', 'special files are not supported');
    }
    if (!exists && missingChain.length > 1 && options.allowMissingParents !== true) {
      throw denied('not_found', 'the parent directory does not exist');
    }
    const absolute = exists ? current : nodePath.join(owner.root, ...rest);
    const exclusion = exclusionOf(absolute, this.protectedRoots);
    if (exclusion !== null) {
      throw denied(exclusion, exclusion === 'protected' ? 'the location belongs to the application' : 'the location is excluded');
    }
    const relativePath = rest.join('/');
    const baseName = rest[rest.length - 1] ?? '';
    const gitInternal = rest.some((segment) => segment.toLowerCase() === '.git');
    const nlink = targetStats !== null && targetStats.isFile() ? Number(targetStats.nlink) : null;
    const sensitive =
      isSensitiveFileName(baseName) || (nlink !== null && nlink > 1) || (gitInternal && baseName.toLowerCase() === 'config');
    return {
      folder: owner.folder,
      root: owner.root,
      absolute,
      relative: relativePath,
      exists,
      kind: targetStats === null ? null : targetStats.isDirectory() ? 'dir' : 'file',
      identity: targetStats === null ? null : identityOf(targetStats),
      parentIdentity,
      parent: exists ? nodePath.dirname(absolute) : parent,
      nlink,
      missingDirs: missingChain.slice(0, Math.max(0, missingChain.length - 1)),
      sensitive,
      gitInternal,
    };
  }

  /**
   * Opens an existing file and revalidates ON THE HANDLE: same identity as
   * when the path was resolved, and the path still resolves to itself.
   */
  async openChecked(resolved: ResolvedPath, flags: 'r' | 'r+'): Promise<FileHandle> {
    if (resolved.identity === null || resolved.kind !== 'file') {
      throw denied('not_found', 'the file does not exist');
    }
    const handle = await open(resolved.absolute, flags === 'r' ? fsConstants.O_RDONLY : fsConstants.O_RDWR);
    try {
      const stats = await handle.stat({ bigint: true });
      if (!stats.isFile() || identityOf(stats) !== resolved.identity) {
        throw denied('changed', 'the file was replaced while the operation was being prepared');
      }
      const real = await realpath(resolved.absolute);
      if (norm(real) !== norm(resolved.absolute) || !isInside(resolved.root, real)) {
        throw denied('changed', 'the path changed while the operation was being prepared');
      }
      return handle;
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  /** The directory still is the one resolved (before creating or renaming inside it). */
  async assertParentUnchanged(resolved: ResolvedPath): Promise<void> {
    const stats = await stat(resolved.parent, { bigint: true }).catch(() => null);
    if (stats === null || !stats.isDirectory() || identityOf(stats) !== resolved.parentIdentity) {
      throw denied('changed', 'the destination directory changed while the operation was being prepared');
    }
    const real = await realpath(resolved.parent).catch(() => null);
    if (real === null || norm(real) !== norm(resolved.parent) || !isInside(resolved.root, real)) {
      throw denied('changed', 'the destination directory changed while the operation was being prepared');
    }
  }
}
