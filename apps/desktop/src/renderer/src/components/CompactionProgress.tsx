import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { compactionStatePayloadSchema, CONTEXT_CANCEL_COMPACT_METHOD } from '@cas/protocol';
import type { WorkspaceClient } from './workspace/data';

/** Which part of the summary is being made, and the way to stop it. */
export function CompactionProgress({ client, threadId }: { readonly client: WorkspaceClient; readonly threadId: string }): ReactElement {
  const { t } = useTranslation();
  const [at, setAt] = useState<{ part: number; parts: number } | null>(null);
  useEffect(
    () =>
      client.onEvent?.('compaction.state', (raw) => {
        const parsed = compactionStatePayloadSchema.safeParse(raw);
        if (!parsed.success || parsed.data.threadId !== threadId) return;
        const { part, parts } = parsed.data;
        if (part !== undefined && parts !== undefined) setAt({ part, parts });
      }),
    [client, threadId],
  );
  return (
    <span className="cmp-progress muted" role="status" data-testid="compaction-progress">
      {at !== null && at.parts > 1 ? t('compactionPart', { part: at.part, parts: at.parts }) : t('r2_compacting')}{' '}
      <button type="button" className="btn sec sm" data-testid="compaction-cancel" onClick={() => void client.request(CONTEXT_CANCEL_COMPACT_METHOD, { threadId }).catch(() => undefined)}>
        {t('compactionCancel')}
      </button>
    </span>
  );
}
