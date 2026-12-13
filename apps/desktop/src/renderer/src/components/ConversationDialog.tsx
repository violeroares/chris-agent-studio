import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PrivacyDeletePreview } from '@cas/protocol';

export interface DeleteChoices {
  readonly restorePoints: 'keep' | 'delete';
  readonly approvedMemories: 'keep' | 'delete';
}

interface ConversationDialogProps {
  readonly action: 'rename' | 'delete';
  readonly title: string;
  readonly generating: boolean;
  /** Operations of the conversation whose result is unknown and not yet reviewed. */
  readonly uncertain?: number;
  /** What deleting would leave behind, so it can be chosen. */
  readonly preview?: PrivacyDeletePreview | undefined;
  readonly onClose: () => void;
  readonly onSubmit: (title: string, choices?: DeleteChoices) => Promise<void>;
}

export function ConversationDialog({ action, title, generating, uncertain = 0, preview, onClose, onSubmit }: ConversationDialogProps) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [points, setPoints] = useState(false);
  const [memories, setMemories] = useState(false);
  const destructive = action === 'delete';
  const next = value.trim();

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    const opener = document.activeElement;
    node.showModal();
    if (input.current !== null) {
      input.current.focus();
      input.current.select();
    } else {
      cancel.current?.focus();
    }
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      else document.querySelector<HTMLElement>('[data-testid="cmp-input"]')?.focus();
    };
  }, []);

  const canSubmit = !busy && (destructive || (next !== '' && next !== title));
  const submit = async () => {
    if (!canSubmit || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await (destructive
        ? onSubmit(next, { restorePoints: points ? 'delete' : 'keep', approvedMemories: memories ? 'delete' : 'keep' })
        : onSubmit(next));
      onClose();
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="conversation-dialog"
      role={destructive ? 'alertdialog' : undefined}
      aria-labelledby="conversation-dialog-title"
      aria-describedby={destructive ? 'conversation-dialog-message' : undefined}
      data-testid={`conversation-${action}-dialog`}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <header className="conversation-dialog-head">
          <h2 id="conversation-dialog-title">{t(destructive ? 'deleteConversation' : 'renameConversation')}</h2>
        </header>
        <div className="conversation-dialog-body">
          {destructive ? (
            <p id="conversation-dialog-message">
              {t(generating ? 'confirmDeleteActiveConversation' : 'confirmDeleteConversation', { title })}
            </p>
          ) : (
            <label className="conversation-name-field">
              {t('renameTitle')}
              <input ref={input} className="txt" value={value} maxLength={200} disabled={busy}
                data-testid="conversation-rename-input" onChange={(event) => setValue(event.currentTarget.value)} />
            </label>
          )}
          {destructive && uncertain > 0 && (
            <p data-testid="conversation-delete-uncertain">{t('deleteUncertainNote', { count: uncertain })}</p>
          )}
          {destructive && preview !== undefined && preview.restorePoints > 0 && (
            <label className="check-row">
              <input type="checkbox" data-testid="conversation-delete-points" checked={points} disabled={busy} onChange={(event) => setPoints(event.target.checked)} />
              <span>{t('e11_alsoPoints', { count: preview.restorePoints })}</span>
            </label>
          )}
          {destructive && preview !== undefined && preview.approvedMemories > 0 && (
            <label className="check-row">
              <input type="checkbox" data-testid="conversation-delete-memories" checked={memories} disabled={busy} onChange={(event) => setMemories(event.target.checked)} />
              <span>{t('e11_alsoMemories', { count: preview.approvedMemories })}</span>
            </label>
          )}
          {destructive && preview !== undefined && preview.forks > 0 && <p>{t('e11_forksNote', { count: preview.forks })}</p>}
          {destructive && <p className="muted">{t('e11_deleteScope')}</p>}
          {failed && <p role="alert">{t(destructive ? 'conversationDeleteFailed' : 'conversationRenameFailed')}</p>}
        </div>
        <footer className="conversation-dialog-actions">
          <button ref={cancel} type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="submit" className={`btn ${destructive ? 'danger' : 'pri'}`} disabled={!canSubmit}
            data-testid="conversation-dialog-submit">
            {t(destructive ? 'deleteConversation' : 'save')}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
