import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../icons';
import { Illustration, type IllustrationName } from '../Illustrations';

/** Right-panel detail view a projected page can open (prototype `rpView`). */
export type DetailKind = 'agent' | 'task' | 'connector' | 'artifact';

/** Value shown wherever a future capability would put a real number or name. */
export const NA = '—';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <header className="ph">
      <div>
        <h1>{t(title)}</h1>
        {description !== undefined && <p>{t(description)}</p>}
      </div>
      {actions !== undefined && <div className="acts">{actions}</div>}
    </header>
  );
}

/** A future operation: present in the composition, never executable. */
export function Soon({
  label,
  icon,
  kind = 'sec',
  small = true,
}: {
  label: string;
  icon?: IconName;
  kind?: 'pri' | 'sec' | 'ghost';
  small?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" className={`btn ${kind}${small ? ' sm' : ''}`} disabled>
      {icon !== undefined && <Icon name={icon} size={small ? 'xs' : 'sm'} />}
      {t(label)}
    </button>
  );
}

export function SoonIcon({
  label,
  icon,
  small = true,
}: {
  label: string;
  icon: IconName;
  small?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={`ib${small ? ' sm' : ''}`}
      aria-label={t(label)}
      title={t(label)}
      disabled
    >
      <Icon name={icon} size={small ? 'xs' : 'sm'} />
    </button>
  );
}

export function Note({ icon = 'info', text }: { icon?: IconName; text: string }) {
  const { t } = useTranslation();
  return (
    <p className="note">
      <Icon name={icon} size="xs" />
      <span>{t(text)}</span>
    </p>
  );
}

export function EmptyState({
  art,
  text,
  children,
}: {
  art: IllustrationName;
  text: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="empty">
      <Illustration name={art} />
      <p>{t(text)}</p>
      {children}
    </div>
  );
}

/** Single-choice filter chips (prototype `.filters` + `.chip`). */
export function Chips({
  items,
  value,
  onChange,
  className = 'filters',
  label = 'projectedFilter',
}: {
  items: readonly string[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  label?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={className} role="group" aria-label={t(label)}>
      {items.map((item) => (
        <button
          key={item}
          type="button"
          className="chip"
          aria-pressed={value === item}
          onClick={() => onChange(item)}
        >
          {t(item)}
        </button>
      ))}
    </div>
  );
}

/** Segmented control for a setting that cannot be written yet. */
export function SegSoon({
  options,
  value,
  label,
}: {
  options: readonly string[];
  value?: string;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="seg" role="group" aria-label={t(label)}>
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={option === value} disabled>
          {t(option)}
        </button>
      ))}
    </div>
  );
}

export function SwitchSoon({ label }: { label: string }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="sw"
      role="switch"
      aria-checked="false"
      aria-label={t(label)}
      disabled
    />
  );
}

export function SelectSoon({
  label,
  value = 'wsUnavailableValue',
  className = 'sel',
  id,
}: {
  label: string;
  value?: string;
  className?: string;
  id?: string;
}) {
  const { t } = useTranslation();
  return (
    <select className={className} id={id} aria-label={id === undefined ? t(label) : undefined} disabled>
      <option>{t(value)}</option>
    </select>
  );
}

/** Labelled disabled field (prototype `.field`). */
export function Field({
  label,
  placeholder,
  kind = 'input',
  rows = 3,
  hint,
}: {
  label: string;
  placeholder?: string;
  kind?: 'input' | 'textarea' | 'select' | 'date' | 'time' | 'mono';
  rows?: number;
  hint?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const text = placeholder === undefined ? undefined : t(placeholder);
  return (
    <div className="field">
      <label htmlFor={id}>{t(label)}</label>
      {kind === 'textarea' ? (
        <textarea className="inp" id={id} rows={rows} placeholder={text} disabled />
      ) : kind === 'select' ? (
        <SelectSoon id={id} label={label} value={placeholder ?? 'wsUnavailableValue'} />
      ) : (
        <input
          className={`inp${kind === 'mono' ? ' mono' : ''}`}
          id={id}
          type={kind === 'date' || kind === 'time' ? kind : 'text'}
          placeholder={text}
          disabled
        />
      )}
      {hint !== undefined && <span className="hint">{t(hint)}</span>}
    </div>
  );
}

/** Marks a block as the structure of something that has no data yet. */
export function Ghost({ children, label = 'v24_structure' }: { children: ReactNode; label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="ghost-block" data-testid="projected-structure">
      <p className="ghost-label">
        <Icon name="eye" size="xs" />
        {t(label)}
      </p>
      {children}
    </div>
  );
}

/** List row anatomy (tile, title, subline, trailing controls) without data. */
export function GhostRow({
  icon,
  title,
  sub,
  trailing,
  onOpen,
  openLabel,
}: {
  icon: IconName;
  title: string;
  sub: readonly string[];
  trailing?: ReactNode;
  onOpen?: () => void;
  openLabel?: string;
}) {
  const { t } = useTranslation();
  const body = (
    <>
      <span className="tile">
        <Icon name={icon} />
      </span>
      <span className="grow">
        <span className="t">{t(title)}</span>
        <span className="s">
          {sub.map((part, index) => (
            <span key={part} className="row">
              {index > 0 && <span className="sep">·</span>}
              {t(part)}
            </span>
          ))}
        </span>
      </span>
    </>
  );
  if (onOpen === undefined) {
    return (
      <div className="li ghost">
        {body}
        {trailing}
      </div>
    );
  }
  return (
    <div className="li ghost clickable">
      {body}
      {trailing}
      <button type="button" className="btn ghost sm" onClick={onOpen}>
        {t(openLabel ?? 'v24_openDetail')}
        <Icon name="chevR" size="xs" />
      </button>
    </div>
  );
}

/**
 * Modal form. Without `onSubmit` it shows a future operation: navigable and
 * closable, never submitted. With it, a failure keeps the form open.
 */
export function ProjectedDialog({
  title,
  wide = false,
  onClose,
  submitLabel,
  note = 'v24_notAvailableForm',
  testId,
  onSubmit,
  canSubmit = true,
  readOnly = false,
  children,
}: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  submitLabel: string;
  note?: string;
  testId: string;
  onSubmit?: (() => Promise<void>) | undefined;
  canSubmit?: boolean;
  readOnly?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submit = async () => {
    if (onSubmit === undefined) return;
    setBusy(true);
    setFailure(null);
    try {
      await onSubmit();
      onClose();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [opener] = useState(() => document.activeElement);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (typeof node.showModal === 'function') node.showModal();
    else node.setAttribute('open', '');
    close.current?.focus();
    return () => {
      if (typeof node.close === 'function') node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [opener]);

  return (
    <dialog
      ref={dialog}
      className={`dlg${wide ? ' wide' : ''}`}
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="dlg-h">
        <h2 id={titleId}>{t(title)}</h2>
        <button
          ref={close}
          type="button"
          className="ib"
          aria-label={t('v24_close')}
          title={t('v24_close')}
          onClick={onClose}
        >
          <Icon name="x" size="sm" />
        </button>
      </div>
      <div className="dlg-b">
        {children}
        {failure !== null && (
          <p className="note err" role="alert">
            <Icon name="alert" size="xs" />
            <span>{failure}</span>
          </p>
        )}
      </div>
      {!readOnly && <div className="dlg-f">
        {onSubmit === undefined && (
          <span className="note">
            <Icon name="info" size="xs" />
            {t(note)}
          </span>
        )}
        <button type="button" className="btn ghost" onClick={onClose}>
          {t('cancel')}
        </button>
        <button
          type="button"
          className="btn pri"
          data-testid={onSubmit === undefined ? undefined : 'dialog-submit'}
          disabled={onSubmit === undefined || busy || !canSubmit}
          onClick={() => void submit()}
        >
          {t(submitLabel)}
        </button>
      </div>}
    </dialog>
  );
}
