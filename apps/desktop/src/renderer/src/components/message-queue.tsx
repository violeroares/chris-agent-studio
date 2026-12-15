import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './icons';

/** One staged attachment as it travels inside a queued message (snapshot for the row). */
export interface QueuedAttachment {
  readonly id: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

/** A message written while the agent was working, waiting for its turn (V2.5 E11). */
export interface QueuedMessage {
  readonly id: string;
  readonly text: string;
  /** Project of the conversation when it was written: it is not sent by itself under another one. */
  readonly projectId: string | null;
  /**
   * The attachments staged with the text (0.0.15): text and attachments are one
   * inseparable unit from the composer to the model; they leave the composer
   * together and travel together until the host accepts the send.
   */
  readonly attachments?: readonly QueuedAttachment[];
}

export const QUEUE_LIMIT = 10;
const PREFIX = 'cas.queue.';
const key = (threadId: string): string => `${PREFIX}${threadId}`;

function read(threadId: string | null): QueuedMessage[] {
  if (threadId === null) return [];
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(key(threadId)) ?? '[]');
    return Array.isArray(raw)
      ? raw.flatMap((item): QueuedMessage[] => {
          if (typeof item !== 'object' || item === null) return [];
          const candidate = item as QueuedMessage;
          if (typeof candidate.id !== 'string' || typeof candidate.text !== 'string') return [];
          return [{ ...candidate, attachments: readAttachments(candidate.attachments) }];
        })
      : [];
  } catch {
    return [];
  }
}

/** The attachment snapshots of a stored row; a damaged list is dropped, never guessed. */
function readAttachments(raw: unknown): QueuedAttachment[] {
  if (!Array.isArray(raw)) return [];
  const kept: QueuedAttachment[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const candidate = item as QueuedAttachment;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.name !== 'string' ||
      typeof candidate.sizeBytes !== 'number' ||
      typeof candidate.mimeType !== 'string'
    )
      continue;
    kept.push({ id: candidate.id, name: candidate.name, sizeBytes: candidate.sizeBytes, mimeType: candidate.mimeType });
  }
  return kept;
}

/** A deleted conversation leaves nothing it had typed behind. */
export function clearQueue(threadId: string): void {
  window.localStorage.removeItem(key(threadId));
}

/**
 * Removes the queues of conversations that no longer exist: the app may have closed between deleting
 * one and clearing its queue. `threadIds` must be every conversation, archived ones included.
 */
export function reconcileQueues(threadIds: readonly string[]): string[] {
  const alive = new Set(threadIds.map(key));
  for (const name of Object.keys(window.localStorage)) {
    if (name.startsWith(PREFIX) && !alive.has(name)) window.localStorage.removeItem(name);
  }
  return threadIds.flatMap((id) => read(id).flatMap((item) => item.attachments?.map((attachment) => attachment.id) ?? []));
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
    (text: string, projectId: string | null, attachments: readonly QueuedAttachment[] = [], first = false): boolean => {
      if (read(threadId).length >= QUEUE_LIMIT) return false;
      const item = { id: crypto.randomUUID(), text, projectId, ...(attachments.length > 0 ? { attachments } : {}) };
      change((current) => (first ? [item, ...current] : [...current, item]));
      return true;
    },
    [change, threadId],
  );
  const remove = useCallback((id: string) => change((current) => current.filter((item) => item.id !== id)), [change]);
  /** Edits one row in place: the composer draft is never touched by the queue. */
  const update = useCallback(
    (id: string, patch: { text?: string; attachments?: readonly QueuedAttachment[] }): void =>
      change((current) =>
        current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      ),
    [change],
  );
  const prioritize = useCallback(
    (id: string) => change((current) => [...current.filter((item) => item.id === id), ...current.filter((item) => item.id !== id)]),
    [change],
  );
  return { items, add, remove, prioritize, update };
}

export function MessageQueue({
  items,
  canSend,
  pendingId = null,
  attachments: renderAttachments,
  onSend,
  onEdit,
  onRemove,
}: {
  items: readonly QueuedMessage[];
  canSend: boolean;
  /** The row whose send is in flight: it is said apart instead of freezing silently. */
  readonly pendingId?: string | null;
  /** Draws the attachments of a row (thumbnails and document chips). */
  readonly attachments?: (item: QueuedMessage) => ReactNode;
  onSend: (item: QueuedMessage) => void;
  /** Asks the row to be edited in place; the draft of the composer stays as it is. */
  onEdit: (item: QueuedMessage) => void;
  onRemove: (item: QueuedMessage) => void;
}) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  if (items.length === 0) return null;
  return (
    <ul className="msg-queue" data-testid="message-queue" aria-label={t('queue_title')}>
      {items.map((item) => (
        <li key={item.id} className={pendingId === item.id ? 'q-pending' : undefined} data-testid={`queue-item-${item.id}`}>
          {editingId === item.id ? (
            <span className="q-edit">
              <textarea
                value={draftText}
                rows={2}
                aria-label={t('queue_edit')}
                data-testid="queue-editor"
                onChange={(event) => setDraftText(event.target.value)}
              />
              <button
                type="button"
                className="btn ghost sm"
                data-testid="queue-edit-save"
                onClick={() => {
                  const text = draftText.trim();
                  if (text !== '') onEdit({ ...item, text });
                  setEditingId(null);
                }}
              >
                {t('queue_editSave')}
              </button>
              <button type="button" className="btn ghost sm" data-testid="queue-edit-cancel" onClick={() => setEditingId(null)}>
                {t('queue_editCancel')}
              </button>
            </span>
          ) : (
            <span className="q-body">
              <span className="q-text">{item.text}</span>
              {renderAttachments?.(item) ?? null}
            </span>
          )}
          <button
            type="button"
            className="ib sm"
            data-testid="queue-send"
            disabled={!canSend || pendingId === item.id}
            title={t('queue_send')}
            aria-label={t('queue_send')}
            onClick={() => onSend(item)}
          >
            <Icon name="up" size="sm" />
          </button>
          <button
            type="button"
            className="ib sm"
            data-testid="queue-edit"
            title={t('queue_edit')}
            aria-label={t('queue_edit')}
            onClick={() => {
              setEditingId(item.id);
              setDraftText(item.text);
            }}
          >
            <Icon name="edit" size="sm" />
          </button>
          <button type="button" className="ib sm" data-testid="queue-remove" title={t('queue_remove')} aria-label={t('queue_remove')} onClick={() => onRemove(item)}>
            <Icon name="x" size="sm" />
          </button>
        </li>
      ))}
    </ul>
  );
}
