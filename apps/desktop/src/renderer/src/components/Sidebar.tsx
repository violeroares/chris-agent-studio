import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ThreadSummary } from '@cas/protocol';
import { NAV_MAIN, NAV_MORE, type Mode, type Route } from '../routes';
import type { SidebarState } from '../sidebarState';
import { Icon } from './icons';
import { ModeSelector } from './ModeSelector';

interface SidebarProps {
  readonly route: Route;
  readonly mode: Mode;
  readonly onModeChange: (mode: Mode) => void;
  readonly state: SidebarState;
  readonly onToggleCollapsed: () => void;
  readonly onNavigate: (route: Route) => void;
  /** Opens the settings modal (R0-UX.3); settings is not a navigation route. */
  readonly onOpenSettings: () => void;
  /** Conversation list to display (R1); null while the first load is in flight. */
  readonly threads: ThreadSummary[] | null;
  readonly activeThreadId: string | null;
  readonly onOpenThread: (threadId: string) => void;
  readonly onCreateThread: () => void;
  /** Inline search box state (R1 basic search over titles and content). */
  readonly searchOpen: boolean;
  readonly searchQuery: string;
  readonly onToggleSearch: () => void;
  readonly onSearchQueryChange: (query: string) => void;
}

/**
 * Full-height sidebar (V2.2, R0-UX revision): navigation controls and the
 * compact mode selector on the top row, visible items, "Más" section,
 * projects/conversations list and profile footer. Four effective states
 * (DESIGN-SYSTEM.md §12): open, rail (collapsed), hidden (narrow window,
 * inert) and overlay (narrow window, floating above the content).
 * R1: Crear and Buscar are functional (real conversations, inline search);
 * back/forward stay disabled because the app has no navigation history yet
 * (honest affordances, not simulations).
 */
export function Sidebar({
  route,
  mode,
  onModeChange,
  state,
  onToggleCollapsed,
  onNavigate,
  onOpenSettings,
  threads,
  activeThreadId,
  onOpenThread,
  onCreateThread,
  searchOpen,
  searchQuery,
  onToggleSearch,
  onSearchQueryChange,
}: SidebarProps) {
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);

  const collapsed = state === 'rail';
  const hidden = state === 'hidden';
  const overlay = state === 'over';
  const expanded = state === 'open' || overlay;

  const moreCurrent = NAV_MORE.find((item) => item.route === route);
  const tip = (labelKey: string): { 'aria-label'?: string; title?: string } =>
    collapsed ? { 'aria-label': t(labelKey), title: t(labelKey) } : {};

  const className = ['sb'];
  if (collapsed) {
    className.push('col');
  }
  if (hidden) {
    className.push('hid');
  }
  if (overlay) {
    className.push('over');
  }

  return (
    <nav
      className={className.join(' ')}
      aria-label={t('appName')}
      data-testid="sidebar"
      data-state={state}
      inert={hidden}
    >
      <div className="sb-head">
        <div className="nav-ctl nav-ctl-sb">
          <button
            type="button"
            className="ib"
            data-testid="sb-toggle"
            aria-expanded={expanded}
            aria-label={expanded ? t('collapseSidebar') : t('expandSidebar')}
            title={expanded ? t('collapseSidebar') : t('expandSidebar')}
            onClick={onToggleCollapsed}
          >
            <Icon name="sidebar" />
          </button>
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
        {expanded && <ModeSelector mode={mode} onModeChange={onModeChange} variant="sb" />}
      </div>
      <div className="nav">
        <button
          type="button"
          className="ni"
          data-testid="nav-create"
          title={t('newChat')}
          aria-keyshortcuts="Control+N"
          onClick={onCreateThread}
        >
          <Icon name="plus" />
          <span>{t('create')}</span>
        </button>
        <button
          type="button"
          className="ni"
          data-testid="nav-search"
          aria-expanded={searchOpen}
          {...tip('search')}
          onClick={onToggleSearch}
        >
          <Icon name="search" />
          <span>{t('search')}</span>
        </button>
        {NAV_MAIN.map((item) => (
          <button
            key={item.route}
            type="button"
            className="ni"
            data-testid={`nav-${item.route}`}
            aria-current={route === item.route ? 'page' : undefined}
            {...tip(item.labelKey)}
            onClick={() => onNavigate(item.route)}
          >
            <Icon name={item.icon} />
            <span>{t(item.labelKey)}</span>
          </button>
        ))}
        <button
          type="button"
          className="ni"
          data-testid="nav-more"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          {...tip('more')}
          onClick={() => setMoreOpen((open) => !open)}
        >
          <Icon name="more" />
          <span>{t('more')}</span>
        </button>
        {moreOpen &&
          !collapsed &&
          NAV_MORE.map((item) => (
            <button
              key={item.route}
              type="button"
              className="ni ni-more"
              data-testid={`nav-${item.route}`}
              aria-current={route === item.route ? 'page' : undefined}
              onClick={() => {
                setMoreOpen(false);
                onNavigate(item.route);
              }}
            >
              <Icon name={item.icon} />
              <span>{t(item.labelKey)}</span>
            </button>
          ))}
        {!moreOpen && moreCurrent !== undefined && !collapsed && (
          <button
            key={moreCurrent.route}
            type="button"
            className="ni ni-more"
            aria-current="page"
            data-testid={`nav-${moreCurrent.route}`}
          >
            <Icon name={moreCurrent.icon} />
            <span>{t(moreCurrent.labelKey)}</span>
          </button>
        )}
      </div>
      <div className="sb-scroll" aria-label={t('projectsAndConversations')}>
        <div className="sb-sec">{t('projectsAndConversations')}</div>
        {searchOpen && (
          <div className="sb-search">
            <input
              type="search"
              className="txt sb-search-input"
              data-testid="sb-search-input"
              aria-label={t('searchConversations')}
              placeholder={t('searchConversationsPlaceholder')}
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
            />
          </div>
        )}
        {threads !== null && threads.length === 0 && (
          <p className="sb-empty muted">
            {searchQuery !== '' ? t('noThreadsFound') : t('noConversations')}
          </p>
        )}
        {(threads ?? []).map((thread) => (
          <button
            key={thread.id}
            type="button"
            className={`cv-item${thread.id === activeThreadId ? ' act' : ''}`}
            data-testid={`thread-${thread.id}`}
            aria-current={thread.id === activeThreadId ? 'true' : undefined}
            title={thread.title}
            onClick={() => onOpenThread(thread.id)}
          >
            <Icon name="chat" size="sm" />
            <span className="cv-title">{thread.title}</span>
          </button>
        ))}
      </div>
      <div className="me">
        <span className="who" aria-label={t('profile')}>
          <span className="av" style={{ background: 'var(--acc)', color: 'var(--on-acc)' }}>
            C
          </span>
          <span className="who-text">
            <b>Chris</b>
            <small className="muted">{t('localWorkspace')}</small>
          </span>
        </span>
        <button
          type="button"
          className="ib sm"
          data-testid="nav-settings"
          aria-haspopup="dialog"
          aria-label={t('settings')}
          title={t('settings')}
          onClick={onOpenSettings}
        >
          <Icon name="sliders" size="sm" />
        </button>
      </div>
    </nav>
  );
}
