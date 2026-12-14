import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

const INSTALLED_PROFILE = 'Chris Agent Studio';
const DEVELOPMENT_PROFILE = 'Chris Agent Studio Dev';

export interface ProfileRequest {
  /** `app.getPath('appData')`. */
  readonly appData: string;
  readonly isPackaged: boolean;
  /** Value of `--user-data-dir`, or null without the switch. */
  readonly switchValue: string | null;
  /** `CAS_PROFILE_DIR`, honoured by development runs only. */
  readonly envValue: string | undefined;
}

/** `path` is `parent` or lies inside it, as Windows compares names (case does not count). */
function within(path: string, parent: string): boolean {
  const rest = relative(parent.toLowerCase(), path.toLowerCase());
  return rest === '' || (!rest.startsWith('..') && !isAbsolute(rest));
}

/**
 * Where this run keeps its database, secrets, caches and logs (DEV-01). Only the
 * installed application uses the installed profile: a development run gets its
 * own, whatever it was asked for.
 */
export function resolveProfileDirectory(request: ProfileRequest): string {
  const installed = join(request.appData, INSTALLED_PROFILE);
  if (request.isPackaged) {
    return request.switchValue === null ? installed : resolve(request.switchValue);
  }
  const development = join(request.appData, DEVELOPMENT_PROFILE);
  const asked = request.switchValue ?? request.envValue;
  if (asked === undefined || !isAbsolute(asked) || within(resolve(asked), installed)) return development;
  return resolve(asked);
}

/** Establish the session format before opening or upgrading any product database. */
export function preparePiProfile(dir: string, packaged: boolean): boolean {
  const format = packaged ? 'pi-v1:installed' : 'pi-v1:development';
  const marker = join(dir, 'cas-session-format');
  if (existsSync(marker)) return readFileSync(marker, 'utf8') === format;
  if (
    ['studio.db', 'studio.db-wal', 'pi-sessions', 'blobs', 'checkpoints'].some((name) =>
      existsSync(join(dir, name)),
    )
  )
    return false;
  mkdirSync(dir, { recursive: true });
  writeFileSync(marker, format, { flag: 'wx' });
  return true;
}
