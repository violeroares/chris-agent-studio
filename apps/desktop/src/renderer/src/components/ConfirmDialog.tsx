import { useEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

/** A question before something that cannot be undone, in CAS's own dialog. */
export function ConfirmDialog({
  title,
  message,
  confirm,
  onConfirm,
  onClose,
}: {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal?.();
    cancel.current?.focus();
    return () => {
      node.close?.();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="conversation-dialog"
      role="alertdialog"
      aria-label={title}
      data-testid="confirm-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="conversation-dialog-head">
        <h2>{title}</h2>
      </header>
      <div className="conversation-dialog-body">
        <p>{message}</p>
      </div>
      <footer className="conversation-dialog-actions">
        <button ref={cancel} type="button" className="btn ghost" onClick={onClose}>
          {t('cancel')}
        </button>
        <button type="button" className="btn danger" data-testid="confirm-dialog-accept" onClick={onConfirm}>
          {confirm}
        </button>
      </footer>
    </dialog>
  );
}
