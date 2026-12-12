import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DomainError,
  EMPTY_PROFILE,
  PROFILE_GET_METHOD,
  PROFILE_PICK_AVATAR_METHOD,
  PROFILE_REMOVE_AVATAR_METHOD,
  PROFILE_SET_METHOD,
  profileGetParamsSchema,
  profileSetParamsSchema,
  userProfileSchema,
  type ProfileResult,
} from '@cas/protocol';
import { CORE_HOST_AVATAR_PICKED_TYPE, CORE_HOST_PICK_AVATAR_TYPE } from '../shared/ports';
import type { RequestHandler } from './composition';
import type { ControlPort } from './folders';

/** The thumbnail main prepared; null = the person closed the dialog; false = the file is not usable. */
export type AvatarPicker = () => Promise<Uint8Array | null | false>;

const PNG = [0x89, 0x50, 0x4e, 0x47];
const MAX_THUMBNAIL_BYTES = 1024 * 1024;

export function createAvatarPicker(port: ControlPort): AvatarPicker {
  const pending = new Map<number, (result: Uint8Array | null | false) => void>();
  let counter = 0;
  port.on('message', (event) => {
    const data = event.data as { type?: unknown; id?: unknown; base64?: unknown; invalid?: unknown } | null;
    if (data === null || typeof data !== 'object' || data.type !== CORE_HOST_AVATAR_PICKED_TYPE || typeof data.id !== 'number') {
      return;
    }
    const resolve = pending.get(data.id);
    pending.delete(data.id);
    resolve?.(data.invalid === true ? false : typeof data.base64 === 'string' ? Buffer.from(data.base64, 'base64') : null);
  });
  return () =>
    new Promise((resolve) => {
      counter += 1;
      pending.set(counter, resolve);
      port.postMessage({ type: CORE_HOST_PICK_AVATAR_TYPE, id: counter });
    });
}

export interface ProfileHandlerDeps {
  /** Folder of the app's own data where the thumbnail lives. */
  readonly dir: string;
  readonly read: () => unknown;
  readonly write: (value: unknown) => void;
  readonly pickAvatar: AvatarPicker;
}

export function createProfileHandlers(deps: ProfileHandlerDeps): Record<string, RequestHandler> {
  const file = join(deps.dir, 'avatar.png');
  const current = (): ProfileResult => {
    const stored = userProfileSchema.safeParse(deps.read());
    return {
      profile: stored.success ? stored.data : EMPTY_PROFILE,
      avatar: existsSync(file) ? `data:image/png;base64,${readFileSync(file).toString('base64')}` : null,
    };
  };
  return {
    [PROFILE_GET_METHOD]: (params) => {
      profileGetParamsSchema.parse(params ?? {});
      return current();
    },
    [PROFILE_SET_METHOD]: (params) => {
      deps.write(profileSetParamsSchema.parse(params));
      return current();
    },
    [PROFILE_PICK_AVATAR_METHOD]: async () => {
      const picture = await deps.pickAvatar();
      if (picture === false) throw new DomainError('VALIDATION', 'choose a PNG or JPEG picture up to 10 MB');
      if (picture !== null) {
        if (picture.length > MAX_THUMBNAIL_BYTES || !PNG.every((value, index) => picture[index] === value)) {
          throw new DomainError('VALIDATION', 'the picture could not be prepared');
        }
        // Written aside and renamed: a failure leaves the previous picture.
        mkdirSync(deps.dir, { recursive: true });
        writeFileSync(`${file}.tmp`, picture);
        renameSync(`${file}.tmp`, file);
      }
      return current();
    },
    [PROFILE_REMOVE_AVATAR_METHOD]: () => {
      rmSync(file, { force: true });
      return current();
    },
  };
}
