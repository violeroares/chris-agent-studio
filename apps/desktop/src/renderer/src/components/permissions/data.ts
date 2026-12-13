import { useEffect, useMemo, useState } from 'react';
import {
  PERMISSIONS_GET_SETTINGS_METHOD,
  PERMISSIONS_SET_SETTINGS_METHOD,
  permissionsGetSettingsResultSchema,
  type PermissionLayer,
  type PermissionScope,
} from '@cas/protocol';
import { useRemote, type WorkspaceClient } from '../workspace/data';

const saved = new Set<() => void>();

/** The settings and the effective result as the Core Host works them out; nothing is decided here. */
export function usePermissionSettings(client: WorkspaceClient | null, projectId: string | null, agentId: string | null) {
  const params = useMemo(
    () => ({ ...(projectId === null ? {} : { projectId }), ...(agentId === null ? {} : { agentId }) }),
    [projectId, agentId],
  );
  const remote = useRemote(client, PERMISSIONS_GET_SETTINGS_METHOD, client === null ? null : params, permissionsGetSettingsResultSchema);
  const [refused, setRefused] = useState(false);
  const { reload } = remote;
  useEffect(() => {
    saved.add(reload);
    return () => void saved.delete(reload);
  }, [reload]);

  /** Widening is confirmed in a native dialog of the privileged process, so this can take a while. */
  const save = async (scope: PermissionScope, targetId: string | null, layer: PermissionLayer): Promise<void> => {
    if (client === null) return;
    setRefused(false);
    try {
      await client.request(
        PERMISSIONS_SET_SETTINGS_METHOD,
        { scope, ...(targetId === null ? {} : { targetId }), layer },
        { timeoutMs: 30 * 60_000 },
      );
    } catch {
      setRefused(true);
    }
    saved.forEach((listener) => listener());
  };
  return { settings: remote.data, error: remote.error, refused, save };
}
