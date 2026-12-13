import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './icons';

/** A message written while the agent was working, waiting for its turn (V2.5 E11). */
export interface QueuedMessage {
  readonly id: string;
  readonly text: string;
  /** Project of the conversation when it was written: it is not sent by itself under another one. */
  readonly projectId: string | null;
}

export const QUEUE_LIMIT = 10;
const PREFIX = 'cas.queue.';
const key = (threadId: string): string => `${PREFIX}${threadId}`;

function read(threadId: string | null): QueuedMessage[] {
  if (threadId === null) return [];
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(key(threadId)) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter(
          (item): item is QueuedMessage =>
            typeof item === 'object' && item !== null && typeof (item as QueuedMessage).id === 'string' && typeof (item as QueuedMessage).text === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

/** A deleted conversation leaves nothing it had typed behind. */
export function clearQueue(threadId: string): void {
  window.localStorage.removeItem(key(threadId));
}

/**
 * Removes the queues of conversations that no longer exist: the app may have closed between deleting
 * one and clearing its queue. `threadIds` must be every conversation, archived ones included.
 */
export function reconcileQueues(threadIds: readonly string[]): void {
  const alive = new Set(threadIds.map(key));
  for (const name of Object.keys(window.localStorage)) {
    if (name.startsWith(PREFIX) && !alive.has(name)) window.localStorage.removeItem(name);
  }
}

/** The queue of one conversation, kept on this computer so a restart does not lose what was typed. */
export function useMessageQueue(threadId: string | null) {
  const [state, setState] = useState(() => ({ threadId, items: read(threadId) }));
  // Adjusted while rendering: the queue of the previous conversation is never shown for this one.
  if (state.threadId !== threadId) setState({ threadId, items: read(threadId) });
  const items = state.threadId === threadId ? state.items : [];
  const change = useCallback(
    (update: (current: QueuedMessage[]) => QueuedMessage[]): void => {
      if (threadId === null) return;
      const next = update(read(threadId));
      if (next.length === 0) window.localStorage.removeItem(key(threadId));
      else window.localStorage.setItem(key(threadId), JSON.stringify(next));
      setState({ threadId, items: next });
    },
    [threadId],
  );
  const add = useCallback(
    (text: string, projectId: string | null, first = false): boolean => {
      if (read(threadId).length >= QUEUE_LIMIT) return false;
      const item = { id: crypto.randomUUID(), text, projectId };
      change((current) => (first ? [item, ...current] : [...current, item]));
      return true;
    },
    [change, threadId],
  );
  const remove = useCallback((id: string) => change((current) => current.filter((item) => item.id !== id)), [change]);
  const prioritize = useCallback(
    (id: string) => change((current) => [...current.filter((item) => item.id === id), ...current.filter((item) => item.id !== id)]),
    [change],
  );
  return { items, add, remove, prioritize };
}

export function MessageQueue({
  items,
  canSend,
  onSend,
  onEdit,
  onRemove,
}: {
  items: readonly QueuedMessage[];
  canSend: boolean;
  onSend: (item: QueuedMessage) => void;
  onEdit: (item: QueuedMessage) => void;
  onRemove: (item: QueuedMessage) => void;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <ul className="msg-queue" data-testid="message-queue" aria-label={t('queue_title')}>
      {items.map((item) => (
        <li key={item.id}>
          <span className="q-text">{item.text}</span>
          <button type="button" className="ib sm" disabled={!canSend} title={t('queue_send')} aria-label={t('queue_send')} onClick={() => onSend(item)}>
            <Icon name="up" size="sm" />
          </button>
          <button type="button" className="ib sm" title={t('queue_edit')} aria-label={t('queue_edit')} onClick={() => onEdit(item)}>
            <Icon name="edit" size="sm" />
          </button>
          <button type="button" className="ib sm" title={t('queue_remove')} aria-label={t('queue_remove')} onClick={() => onRemove(item)}>
            <Icon name="x" size="sm" />
          </button>
        </li>
      ))}
    </ul>
  );
}
