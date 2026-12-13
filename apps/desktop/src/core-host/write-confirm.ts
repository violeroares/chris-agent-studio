import {
  CORE_HOST_CONFIRM_PERMISSIONS_TYPE,
  CORE_HOST_CONFIRM_TRUST_TYPE,
  CORE_HOST_CONFIRM_WRITE_TYPE,
  CORE_HOST_WRITE_CONFIRMED_TYPE,
} from '../shared/ports';
import type { PermissionConfirmer, WriteAccessConfirmer } from './tools-service';
import type { TrustConfirmer } from './workspace-handlers';

interface ControlPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

/** Asks main to confirm in its own window; answers `false` on anything but a clear yes. */
export function createConfirmers(port: ControlPort): {
  readonly writeAccess: WriteAccessConfirmer;
  readonly permissions: PermissionConfirmer;
  readonly folderTrust: TrustConfirmer;
} {
  const pending = new Map<number, (confirmed: boolean) => void>();
  let counter = 0;
  port.on('message', (event) => {
    const data = event.data as { type?: unknown; id?: unknown; confirmed?: unknown } | null;
    if (data === null || typeof data !== 'object' || data.type !== CORE_HOST_WRITE_CONFIRMED_TYPE) {
      return;
    }
    const resolve = typeof data.id === 'number' ? pending.get(data.id) : undefined;
    if (resolve !== undefined) {
      pending.delete(data.id as number);
      resolve(data.confirmed === true);
    }
  });
  const ask = (message: Record<string, unknown>): Promise<boolean> =>
    new Promise((resolve) => {
      counter += 1;
      pending.set(counter, resolve);
      port.postMessage({ ...message, id: counter });
    });
  return {
    writeAccess: (info) =>
      ask({ type: CORE_HOST_CONFIRM_WRITE_TYPE, projectName: info.projectName, folderPath: info.folderPath, writes: info.writes }),
    permissions: (info) =>
      ask({ type: CORE_HOST_CONFIRM_PERMISSIONS_TYPE, scope: info.scope, name: info.name, changes: info.changes }),
    folderTrust: (folderPath) => ask({ type: CORE_HOST_CONFIRM_TRUST_TYPE, folderPath }),
  };
}
