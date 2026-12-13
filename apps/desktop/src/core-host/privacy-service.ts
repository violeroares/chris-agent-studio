import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import {
  CheckpointRepository,
  MemoryRepository,
  PrivacyRepository,
  checkpointWal,
  compactSearchIndex,
  copyDatabase,
  type SqlDriver,
} from '@cas/persistence';
import {
  DomainError,
  PRIVACY_CLEANUP_METHOD,
  PRIVACY_CLEAR_REJECTIONS_METHOD,
  PRIVACY_DELETE_BACKUP_METHOD,
  PRIVACY_DELETE_PREVIEW_METHOD,
  PRIVACY_STATUS_METHOD,
  privacyCleanupParamsSchema,
  privacyDeleteBackupParamsSchema,
  privacyDeletePreviewParamsSchema,
  type BackupDTO,
  type PrivacyCleanupParams,
  type PrivacyStatus,
} from '@cas/protocol';

const CLEANUP_PREFIX = 'pre-purge-';
const DATABASE = 'studio.db';

export interface PrivacyServiceOptions {
  readonly driver: SqlDriver;
  /** The profile database; copies made before migrations sit next to it. */
  readonly dbPath: string;
  readonly checkpointsDir: string;
  readonly removeCheckpoint: (checkpointId: string) => Promise<boolean>;
  /** The app closing: checked until the removal starts; from there on it finishes. */
  readonly signal?: AbortSignal | undefined;
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

async function sizeOf(path: string): Promise<number> {
  const info = await stat(path);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const file of await filesUnder(path)) total += (await stat(file)).size;
  return total;
}

/**
 * Cleaning up what earlier versions left of deleted conversations, and the copies the app keeps
 * (E11.1a). Nothing here runs by itself except turning stored rejections into hashes.
 */
export function createPrivacyService(options: PrivacyServiceOptions) {
  const { driver, dbPath } = options;
  const privacy = new PrivacyRepository(driver);
  const memories = new MemoryRepository(driver);
  const checkpoints = new CheckpointRepository(driver);
  const root = dirname(dbPath);
  const backupsDir = join(root, 'backups');

  memories.hashStoredRejections();

  /** A copy cut short holds data and is listed nowhere. */
  async function removeUnfinishedCopies(): Promise<void> {
    const unfinished = (directory: string, matches: (name: string) => boolean) =>
      readdir(directory).then(
        (names) => names.filter((name) => name.endsWith('.partial') && matches(name)).map((name) => join(directory, name)),
        () => [],
      );
    const found = [
      ...(await unfinished(root, (name) => name.startsWith(`${basename(dbPath)}.pre-`))),
      ...(await unfinished(backupsDir, (name) => name.startsWith(CLEANUP_PREFIX))),
    ];
    for (const path of found) await rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
  const tidied = removeUnfinishedCopies();

  async function backups(): Promise<BackupDTO[]> {
    const found: BackupDTO[] = [];
    const add = async (id: string, path: string, kind: BackupDTO['kind'], restorePoints: number) => {
      const info = await stat(path);
      found.push({ id, kind, path, createdAt: info.mtime.toISOString(), bytes: await sizeOf(path), restorePoints });
    };
    const prefix = `${basename(dbPath)}.pre-`;
    for (const name of await readdir(root)) {
      if (name.startsWith(prefix) && !name.endsWith('.partial')) await add(name, join(root, name), 'migration', 0);
    }
    for (const name of await readdir(backupsDir).catch(() => [])) {
      if (!name.startsWith(CLEANUP_PREFIX) || name.endsWith('.partial')) continue;
      const points = await readdir(join(backupsDir, name, 'checkpoints')).catch(() => []);
      await add(name, join(backupsDir, name), 'cleanup', points.length);
    }
    return found.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** The database and the restore points about to go, checked and listed. All of it or an error. */
  async function copyBeforeCleanup(checkpointIds: readonly string[]): Promise<string> {
    const name = `${CLEANUP_PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}`;
    const temporary = join(backupsDir, `${name}.partial`);
    try {
      await mkdir(temporary, { recursive: true });
      await copyDatabase(driver, join(temporary, DATABASE), '', driver.backend);
      for (const id of checkpointIds) {
        options.signal?.throwIfAborted();
        const source = join(options.checkpointsDir, id);
        // A point whose files are already missing has nothing to copy; the listing says so.
        if (await stat(source).then(() => true, () => false)) {
          await cp(source, join(temporary, 'checkpoints', id), { recursive: true, errorOnExist: true });
        }
      }
      const files = [];
      for (const path of await filesUnder(temporary)) {
        const data = await readFile(path);
        files.push({
          path: relative(temporary, path).split(sep).join('/'),
          bytes: data.length,
          sha256: createHash('sha256').update(data).digest('hex'),
        });
      }
      const manifest = {
        createdAt: new Date().toISOString(),
        scope: 'The database and the restore points removed by a cleanup of deleted conversations.',
        notIncluded: ['your project files', 'system keys', 'window settings', 'restore points made afterwards'],
        files,
      };
      await writeFile(join(temporary, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
      await rename(temporary, join(backupsDir, name));
      return name;
    } catch (error) {
      await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
      throw new DomainError('INTERNAL', 'the copy could not be made; nothing was removed', { retryable: true, cause: error });
    }
  }

  async function cleanup(choices: PrivacyCleanupParams) {
    // Not before the tidying at start is over: it must not take the copy being made now.
    await tidied;
    options.signal?.throwIfAborted();
    const points = choices.restorePoints === 'delete' ? privacy.pendingRestorePoints() : [];
    const backupId = choices.backup ? await copyBeforeCleanup(points) : null;
    options.signal?.throwIfAborted();
    const conversations = privacy.purgePending({ approvedMemories: choices.approvedMemories });
    let filesPending = false;
    for (const id of points) {
      if (!(await options.removeCheckpoint(id))) filesPending = true;
    }
    // Maintenance of the database itself, apart from the deletion: freed pages and the log.
    compactSearchIndex(driver);
    driver.exec('VACUUM');
    checkpointWal(driver);
    return { conversations, backupId, filesPending };
  }

  const status = async (): Promise<PrivacyStatus> => ({
    cleanup: privacy.pendingCleanup(),
    rejections: memories.countRejections(),
    pendingFiles: checkpoints.pendingFileDeletions().length,
    backups: await backups(),
  });

  return {
    handlers: {
      [PRIVACY_STATUS_METHOD]: status,
      [PRIVACY_DELETE_PREVIEW_METHOD]: (params: unknown) =>
        privacy.deletePreview(privacyDeletePreviewParamsSchema.parse(params).threadId),
      [PRIVACY_CLEANUP_METHOD]: (params: unknown) => cleanup(privacyCleanupParamsSchema.parse(params)),
      [PRIVACY_DELETE_BACKUP_METHOD]: async (params: unknown) => {
        const { id } = privacyDeleteBackupParamsSchema.parse(params);
        // Only what the listing shows: the id is never used as a path by itself.
        const backup = (await backups()).find((candidate) => candidate.id === id);
        if (backup === undefined) throw new DomainError('VALIDATION', 'copy not found', { retryable: false });
        await rm(backup.path, { recursive: true, force: true });
        return { ok: true as const };
      },
      [PRIVACY_CLEAR_REJECTIONS_METHOD]: () => {
        memories.clearRejections();
        return { ok: true as const };
      },
    },
  };
}
