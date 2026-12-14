import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './icons';

/**
 * Anchored popup menu (prototype `openPop`; NAVEGACION.md §12: Escape closes
 * and returns focus to the opener). Shared by the sidebar ("Más", profile),
 * the adaptive header (conversation title, compact mode) and future screens.
 * Rendered in a portal with fixed positioning; flips above the anchor when it
 * would overflow the bottom edge.
 *
 * Keyboard: focus enters the first enabled item; ArrowUp/ArrowDown/Home/End
 * move between items; Escape, Tab and an outside pointerdown close the menu.
 * Escape/Tab/selection return focus to the anchor; an outside click does not.
 */
export interface MenuItemEntry {
  readonly kind?: 'item';
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName | undefined;
  readonly kbd?: string | undefined;
  /** Secondary mono line below the label (V2.4 `.mdl-sub`, model details). */
  readonly sub?: string | undefined;
  readonly danger?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** Radio semantics with a check mark (mode menus). */
  readonly checked?: boolean | undefined;
  readonly onSelect?: () => void;
}

export interface MenuHeaderEntry {
  readonly kind: 'header';
  readonly id: string;
  readonly label: string;
  /** Leading icon (V2.4 `.mdl-h`: provider location). */
  readonly icon?: IconName | undefined;
}

export interface MenuDividerEntry {
  readonly kind: 'divider';
  readonly id: string;
}

export type MenuEntry = MenuItemEntry | MenuHeaderEntry | MenuDividerEntry;

interface MenuProps {
  /** Element the menu is anchored to; null closes it. */
  readonly anchorEl: HTMLElement | null;
  readonly entries: readonly MenuEntry[];
  readonly width?: number | undefined;
  readonly ariaLabel?: string | undefined;
  readonly onClose: () => void;
}

const GAP = 4;
const MARGIN = 8;

export function Menu({ anchorEl, entries, width = 220, ariaLabel, onClose }: MenuProps) {
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const place = useCallback(() => {
    const anchor = anchorEl;
    const pop = popRef.current;
    if (anchor === null || pop === null) return;
    const rect = anchor.getBoundingClientRect();
    const { offsetHeight: height, offsetWidth: measuredWidth } = pop;
    const left = Math.min(Math.max(MARGIN, rect.left), Math.max(MARGIN, window.innerWidth - measuredWidth - MARGIN));
    let top = rect.bottom + GAP;
    if (top + height > window.innerHeight - MARGIN) {
      const above = rect.top - height - GAP;
      top = above >= MARGIN ? above : Math.max(MARGIN, window.innerHeight - height - MARGIN);
    }
    setPos({ left, top });
  }, [anchorEl]);

  // Position before paint; re-measure when the entries change.
  useLayoutEffect(() => {
    place();
  }, [place, entries, width]);

  // Global interactions while the menu is open.
  useEffect(() => {
    if (anchorEl === null) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && !popRef.current?.contains(target) && !anchorEl.contains(target)) {
        onClose();
      }
    };
    const onReflow = (): void => place();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
    };
  }, [anchorEl, onClose, place]);

  // Enter the menu on the first enabled item.
  useEffect(() => {
    if (anchorEl === null) return;
    popRef.current?.querySelector<HTMLElement>('.mi:not([disabled])')?.focus();
  }, [anchorEl]);

  const closeWithFocus = (restoreFocus: boolean): void => {
    if (restoreFocus && anchorEl !== null && anchorEl.isConnected) anchorEl.focus();
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeWithFocus(true);
      return;
    }
    if (event.key === 'Tab') {
      closeWithFocus(true);
      return;
    }
    const moves: Record<string, 'first' | 'last' | 1 | -1> = {
      ArrowDown: 1,
      ArrowUp: -1,
      Home: 'first',
      End: 'last',
    };
    const move = moves[event.key];
    if (move === undefined) return;
    const items = [...(popRef.current?.querySelectorAll<HTMLElement>('.mi:not([disabled])') ?? [])];
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (move === 'first') next = 0;
    else if (move === 'last') next = items.length - 1;
    else
      next = current < 0 ? (move > 0 ? 0 : items.length - 1) : (current + move + items.length) % items.length;
    items[next]?.focus();
  };

  if (anchorEl === null) return null;

  const renderEntry = (entry: MenuEntry): ReactNode => {
    if (entry.kind === 'header') {
      return (
        <div key={entry.id} className="mh" role="presentation">
          {entry.icon !== undefined && <Icon name={entry.icon} size="xs" />}
          {entry.label}
        </div>
      );
    }
    if (entry.kind === 'divider') {
      return <div key={entry.id} className="mdiv" role="separator" />;
    }
    const radio = entry.checked !== undefined;
    return (
      <button
        key={entry.id}
        type="button"
        role={radio ? 'menuitemradio' : 'menuitem'}
        aria-checked={radio ? entry.checked : undefined}
        className={`mi${entry.danger ? ' danger' : ''}`}
        data-testid={`menu-item-${entry.id}`}
        disabled={entry.disabled === true}
        onClick={() => {
          closeWithFocus(true);
          entry.onSelect?.();
        }}
      >
        {radio && (
          <span className="chkm" aria-hidden="true">
            {entry.checked ? <Icon name="check" size="sm" /> : null}
          </span>
        )}
        {entry.icon !== undefined && <Icon name={entry.icon} size="sm" />}
        {entry.sub !== undefined ? (
          <span className="lbl-col">
            <span className="lbl">{entry.label}</span>
            <span className="mdl-sub">{entry.sub}</span>
          </span>
        ) : (
          <span className="lbl">{entry.label}</span>
        )}
        {entry.kbd !== undefined && entry.kbd !== '' && (
          <span className="r">
            <span className="kbd">{entry.kbd}</span>
          </span>
        )}
      </button>
    );
  };

  return createPortal(
    <div
      ref={popRef}
      className="pop"
      role="menu"
      aria-label={ariaLabel}
      data-testid="menu-pop"
      style={{ left: pos?.left ?? MARGIN, top: pos?.top ?? MARGIN, width: `min(${width}px, calc(100vw - 16px))` }}
      onKeyDown={onKeyDown}
    >
      {entries.map(renderEntry)}
    </div>,
    anchorEl.closest('dialog[open]') ?? document.body,
  );
}
