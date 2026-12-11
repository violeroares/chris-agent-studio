import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from './icons';

interface SectionTabsProps {
  readonly items: readonly string[];
  readonly initial?: string;
  readonly label?: string;
  readonly actions?: ReactNode;
  /** Extra class for the tab list (prototype `.ptabs`). */
  readonly className?: string;
  readonly panelClassName?: string;
  readonly icons?: Readonly<Record<string, IconName>>;
  /** Counter appended to a tab label, e.g. pending requests. */
  readonly counts?: Readonly<Record<string, string>>;
  readonly children: (tab: string) => ReactNode;
}

/** Prototype `.tabs` / `.tabbar`: underline tabs with optional trailing actions. */
export function SectionTabs({
  items,
  initial,
  label = 'projectedSections',
  actions,
  className,
  panelClassName,
  icons,
  counts,
  children,
}: SectionTabsProps) {
  const { t } = useTranslation();
  const id = useId();
  const [selected, setSelected] = useState(initial ?? items[0]);
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => item === selected),
  );
  const active = items[selectedIndex];
  if (active === undefined) return null;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const from = tabs.findIndex((tab) => tab === event.target);
    if (from === -1) return;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = (from + tabs.length - 1) % tabs.length;
        break;
      case 'ArrowRight':
        next = (from + 1) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setSelected(items[next]);
    tabs[next]?.focus();
  };

  const list = (
    <div
      className={`tabs${className === undefined ? '' : ` ${className}`}`}
      role="tablist"
      aria-label={t(label)}
      onKeyDown={move}
    >
      {items.map((item, index) => {
        const icon = icons?.[item];
        const count = counts?.[item];
        return (
          <button
            key={item}
            id={`${id}-${index}`}
            type="button"
            role="tab"
            tabIndex={item === active ? 0 : -1}
            aria-selected={item === active}
            aria-controls={`${id}-panel`}
            onClick={() => setSelected(item)}
          >
            {icon !== undefined && <Icon name={icon} size="sm" />}
            {t(item)}
            {count !== undefined && <span className="tab-count">{` · ${count}`}</span>}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      {actions === undefined ? (
        list
      ) : (
        <div className="tabbar">
          {list}
          {actions}
        </div>
      )}
      <section
        id={`${id}-panel`}
        className={panelClassName}
        role="tabpanel"
        aria-labelledby={`${id}-${selectedIndex}`}
        data-testid={`projected-section-${active}`}
      >
        {children(active)}
      </section>
    </>
  );
}
