import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mode } from '../routes';
import type { SidebarState } from '../sidebarState';
import { Icon } from './icons';
import { ModeSelector } from './ModeSelector';

interface TopBarProps {
  readonly mode: Mode;
  readonly onModeChange: (mode: Mode) => void;
  readonly sidebarState: SidebarState;
  readonly onToggleSidebar: () => void;
  /**
   * Contextual slot for screen-specific content (R0-UX.2 §3): conversation
   * title and actions, project name and its settings, context panel,
   * activity, Code tools, Work actions. R0-UX.2 leaves it empty — general
   * screens render nothing here and no fictitious controls are added.
   * Future screens pass their own nodes through this prop so the top bar
   * stays the single reusable structure of the main area.
   */
  readonly context?: ReactNode;
}

/**
 * Top bar of the main area (46 px, DESIGN-SYSTEM.md §13 as revised by
 * R0-UX.2): visually integrated with the content background (no separate
 * strip, no bottom border, no brand mark), still the window drag region and
 * the host of the native Windows controls (titleBarOverlay, top-right).
 * Navigation controls and the compact mode selector appear here only when
 * the sidebar is collapsed or hidden; `context` carries screen-specific
 * content when it exists.
 */
export function TopBar({ mode, onModeChange, sidebarState, onToggleSidebar, context }: TopBarProps) {
  const { t } = useTranslation();
  const showNavControls = sidebarState !== 'open';
  const showFold = sidebarState === 'hidden' || sidebarState === 'over';
  const showModeSelector = sidebarState === 'rail' || sidebarState === 'hidden';
  const overlayOpen = sidebarState === 'over';

  return (
    <header className="tb" data-testid="header">
      <div className="tb-left">
        {showNavControls && (
          <div className="nav-ctl nav-ctl-tb">
            {showFold && (
              <button
                type="button"
                className="ib nc-tg"
                data-testid="sb-toggle-header"
                aria-expanded={overlayOpen}
                data-over={overlayOpen ? 'true' : undefined}
                aria-label={overlayOpen ? t('collapseSidebar') : t('expandSidebar')}
                title={overlayOpen ? t('collapseSidebar') : t('expandSidebar')}
                onClick={onToggleSidebar}
              >
                <Icon name="sidebar" />
              </button>
            )}
            <button type="button" className="ib nc-hist" disabled aria-label={t('back')} title={t('back')}>
              <Icon name="chevL" />
            </button>
            <button
              type="button"
              className="ib nc-hist"
              disabled
              aria-label={t('forward')}
              title={t('forward')}
            >
              <Icon name="chevR" />
            </button>
          </div>
        )}
        {context}
        {showModeSelector && <ModeSelector mode={mode} onModeChange={onModeChange} variant="tb" />}
      </div>
      <div className="tb-right">
        {/* Native Windows controls (titleBarOverlay) occupy the top-right corner. */}
        <div className="wc-spacer" aria-hidden="true" />
      </div>
    </header>
  );
}
