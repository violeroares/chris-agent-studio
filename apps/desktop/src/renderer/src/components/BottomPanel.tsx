import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { BP_TABS, type BpTabId } from '../panels';
import { Icon } from './icons';
import { BottomPanelBody } from './WorkspacePanels';

import type { ToolsClient } from './tools/data';

export interface BottomPanelProps {
  readonly open: boolean;
  readonly tab: BpTabId;
  readonly max: boolean;
  readonly onTabChange: (tab: BpTabId) => void;
  readonly onToggleMax: () => void;
  readonly onClose: () => void;
  readonly client?: ToolsClient | null;
  readonly threadId?: string | null;
}

export function BottomPanel({ open, tab, max, onTabChange, onToggleMax, onClose, client = null, threadId = null }: BottomPanelProps) {
  const { t } = useTranslation();
  const tabsRef = useRef<HTMLDivElement | null>(null);

  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const index = BP_TABS.findIndex((item) => item.id === tab);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? BP_TABS.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + BP_TABS.length) % BP_TABS.length;
    const target = BP_TABS[next];
    if (target === undefined) {
      return;
    }
    onTabChange(target.id);
    tabsRef.current?.querySelector<HTMLElement>(`[data-testid="bp-tab-${target.id}"]`)?.focus();
  };

  const maxLabel = t(max ? 'restorePanel' : 'maximizePanel');

  return (
    <section className="bp" data-testid="bp-panel" hidden={!open} aria-label={t('bottomPanel')}>
      <div className="bp-head">
        <div
          className="rp-tabs"
          role="tablist"
          aria-label={t('bottomPanel')}
          ref={tabsRef}
          onKeyDown={onTabsKeyDown}
        >
          {BP_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="rp-tab"
              role="tab"
              aria-selected={item.id === tab}
              tabIndex={item.id === tab ? 0 : -1}
              data-testid={`bp-tab-${item.id}`}
              onClick={() => onTabChange(item.id)}
            >
              {t(item.labelKey)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ib sm"
          data-testid="bp-clear-btn"
          aria-label={t('v24_clearPanel')}
          title={t('v24_clearPanel')}
          disabled
        >
          <Icon name="trash" size="xs" />
        </button>
        <button
          type="button"
          className="ib sm"
          data-testid="bp-max-btn"
          aria-pressed={max}
          aria-label={maxLabel}
          title={maxLabel}
          onClick={onToggleMax}
        >
          <Icon name={max ? 'minimize' : 'maximize'} size="sm" />
        </button>
        <button
          type="button"
          className="ib sm"
          data-testid="bp-close-btn"
          aria-label={t('closePanel')}
          title={t('closePanel')}
          onClick={onClose}
        >
          <Icon name="x" size="sm" />
        </button>
      </div>
      <div className="bp-body">
        <BottomPanelBody tab={tab} client={open ? client : null} threadId={threadId} />
      </div>
    </section>
  );
}