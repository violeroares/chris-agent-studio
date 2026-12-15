import { useCallback, useEffect, useState } from 'react';
import { PLAN_LIST_METHOD, planListResultSchema, planUpdatedPayloadSchema, type PlanDTO } from '@cas/protocol';
/** What a plan needs of the window's connection. */
interface PlanClient {
  request(method: string, params?: unknown): Promise<unknown>;
  onEvent?(event: string, handler: (payload: unknown) => void): () => void;
}

/** A plan seen is only replaced by a later version of it: events may repeat or arrive late. */
export function merge(plans: readonly PlanDTO[], incoming: PlanDTO): readonly PlanDTO[] {
  const index = plans.findIndex((plan) => plan.id === incoming.id);
  const known = plans[index];
  if (known !== undefined) {
    if (known.version > incoming.version ||
        (known.version === incoming.version && JSON.stringify(known) === JSON.stringify(incoming))) return plans;
    return plans.map((plan, position) => position === index ? incoming : plan);
  }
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
          setState((previous) => {
            // An event may have arrived while the list was on its way.
            const plans = parsed.data.plans.reduce<readonly PlanDTO[]>(merge, previous.threadId === id ? previous.plans : []);
            return previous.threadId === id && plans === previous.plans ? previous : { threadId: id, plans };
          });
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
      setState((previous) => {
        const plans = merge(previous.threadId === threadId ? previous.plans : [], parsed.data.plan);
        return previous.threadId === threadId && plans === previous.plans ? previous : { threadId, plans };
      });
    });
  }, [client, threadId]);
  return state.threadId === threadId ? state.plans : [];
}
