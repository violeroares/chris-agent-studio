import { useCallback, useEffect, useState } from 'react';
import { PLAN_LIST_METHOD, planListResultSchema, planUpdatedPayloadSchema, type PlanDTO } from '@cas/protocol';
/** What a plan needs of the window's connection. */
interface PlanClient {
  request(method: string, params?: unknown): Promise<unknown>;
  onEvent?(event: string, handler: (payload: unknown) => void): () => void;
}

/** A plan seen is only replaced by a later version of it: events may repeat or arrive late. */
export function merge(plans: readonly PlanDTO[], incoming: PlanDTO): PlanDTO[] {
  const known = plans.find((plan) => plan.id === incoming.id);
  if (known !== undefined && known.version > incoming.version) return [...plans];
  return [...plans.filter((plan) => plan.id !== incoming.id), incoming].sort((a, b) => a.number - b.number);
}

/** The plans of a conversation, kept current. `refresh` moves when something else may have changed them. */
export function usePlans(client: PlanClient | null, threadId: string | null, refresh: string): readonly PlanDTO[] {
  const [state, setState] = useState<{ threadId: string | null; plans: readonly PlanDTO[] }>({ threadId: null, plans: [] });
  const load = useCallback(
    (id: string, current: () => boolean) => {
      void client?.request(PLAN_LIST_METHOD, { threadId: id }).then(
        (raw) => {
          const parsed = planListResultSchema.safeParse(raw);
          if (!current() || !parsed.success) return;
          setState((previous) => ({
            threadId: id,
            // An event may have arrived while the list was on its way.
            plans: parsed.data.plans.reduce(merge, previous.threadId === id ? [...previous.plans] : []),
          }));
        },
        () => undefined,
      );
    },
    [client],
  );
  useEffect(() => {
    if (threadId === null) return undefined;
    let current = true;
    load(threadId, () => current);
    return () => {
      current = false;
    };
  }, [load, threadId, refresh]);
  useEffect(() => {
    if (client === null || threadId === null) return undefined;
    return client.onEvent?.('plan.updated', (raw: unknown) => {
      const parsed = planUpdatedPayloadSchema.safeParse(raw);
      if (!parsed.success || parsed.data.threadId !== threadId) return;
      setState((previous) => ({ threadId, plans: merge(previous.threadId === threadId ? previous.plans : [], parsed.data.plan) }));
    });
  }, [client, threadId]);
  return state.threadId === threadId ? state.plans : [];
}
