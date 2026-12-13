import { useEffect, useState } from 'react';
import { MODELS_RUNTIME_METHOD, modelsRuntimeResultSchema, type ModelRef } from '@cas/protocol';
import type { WorkspaceClient } from './workspace/data';

/** Asked while nothing has come back yet, at this pace. */
const ASK_EVERY_MS = 2_000;

/**
 * True while a local engine that can be asked says the model is not loaded yet. `waitingFor` is
 * null as soon as anything arrives, so this never outlives the wait.
 */
export function useModelLoading(client: WorkspaceClient | null, waitingFor: ModelRef | null): boolean {
  const [loading, setLoading] = useState<string | null>(null);
  const key = waitingFor === null ? null : `${waitingFor.providerId}\n${waitingFor.modelId}`;
  useEffect(() => {
    if (client === null || key === null) return undefined;
    const [providerId, modelId] = key.split('\n') as [string, string];
    let cancelled = false;
    const ask = (): void => {
      void client
        .request(MODELS_RUNTIME_METHOD, { providerId })
        .then((result) => {
          const runtime = modelsRuntimeResultSchema.safeParse(result);
          if (cancelled || !runtime.success) return;
          setLoading(runtime.data.supported && !runtime.data.loaded.some((entry) => entry.modelId === modelId) ? key : null);
        })
        .catch(() => undefined);
    };
    const first = setTimeout(ask, 700);
    const timer = setInterval(ask, ASK_EVERY_MS);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [client, key]);
  return key !== null && loading === key;
}
