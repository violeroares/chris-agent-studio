import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ThreadSummary } from '@cas/protocol';
import { NAV_MAIN, NAV_MORE, type Mode, type Route } from '../routes';
import type { SettingsCategoryId } from '../settingsCategories';
import type { SidebarState } from '../sidebarState';
import { Icon } from './icons';
import { Menu, type MenuEntry } from './Menu';
import { ModeSelector } from './ModeSelector';

interface SidebarProps {
  readonly route: Route;
  readonly mode: Mode;
  readonly onModeChange: (mode: Mode) => void;
  readonly state: SidebarState;
  readonly onToggleCollapsed: () => void;
  readonly onNavigate: (route: Route) => void;
  /** Opens the settings modal (R0-UX.3); settings is not a navigation route. */
  readonly onOpenSettings: (category?: SettingsCategoryId) => void;
  /** Profile-menu deep link to the providers category; null hides the item. */
  readonly onOpenSettingsProviders: (() => void) | null;
  /** Real navigation history (NAVEGACION.md §7): back/forward controls. */
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly onBack: () => void;
  readonly onForward: () => void;
  /** Conversation list to display (R1); null while the first load is in flight. */
  readonly threads: ThreadSummary[] | null;
  readonly activeThreadId: string | null;
  /** Threads with a live run (B.3): renders the «Generando» dot. */
  readonly liveThreadIds: ReadonlySet<string>;
  readonly onOpenThread: (threadId: string) => void;
  readonly onCreateThread: () => void;
  /** Opens the global search modal (B.4); Ctrl+K toggles it from App too. */
  readonly onOpenSearch: () => void;
  /** Permission requests waiting for the user (R3): marks «Más» and the approvals entry. */
  readonly pendingApprovals?: number;
  /** Threads blocked on a permission request (R3). */
  readonly awaitingThreadIds?: ReadonlySet<string>;
}

/**
 * Full-height sidebar (V2.2/V2.4, R0-UX revision): navigation controls and
 * the compact mode selector on the top row, visible items, "Más" popup menu,
 * "Conversaciones" list and profile footer with its menu. Four effective
 * states (DESIGN-SYSTEM.md §12): open, rail (collapsed), hidden (narrow
 * window, inert) and overlay (narrow window, floating above the content).
 * R1: Crear, the search-modal trigger and the conversation list are real;
 * back/forward drive the in-app navigation history.
 */
export function Sidebar({
  route,
  mode,
  onModeChange,
  state,
  onToggleCollapsed,
  onNavigate,
  onOpenSettings,
  onOpenSettingsProviders,
  canBack,
  canForward,
  onBack,
  onForward,
  threads,
  activeThreadId,
  liveThreadIds,
  onOpenThread,
  onCreateThread,
  onOpenSearch,
  pendingApprovals = 0,
  awaitingThreadIds,
}: SidebarProps) {
  const { t } = useTranslation();
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [profileAnchor, setProfileAnchor] = useState<HTMLElement | null>(null);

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

  const moreEntries = useMemo<MenuEntry[]>(
    () =>
      NAV_MORE.map((item) => ({
        kind: 'item' as const,
        id: `more-${item.route}`,
        label: item.route === 'approvals' && pendingApprovals > 0 ? `${t(item.labelKey)} (${pendingApprovals})` : t(item.labelKey),
        icon: item.icon,
        kbd: item.kbd,
        onSelect: () => onNavigate(item.route),
      })),
    [onNavigate, pendingApprovals, t],
  );

  const profileEntries = useMemo<MenuEntry[]>(() => {
    const entries: MenuEntry[] = [
      { kind: 'header', id: 'profile-head', label: `Chris · ${t('localWorkspace')}` },
      {
        kind: 'item',
        id: 'settings',
        label: t('settings'),
        icon: 'sliders',
        kbd: 'Ctrl+,',
        onSelect: onOpenSettings,
      },
    ];
    if (onOpenSettingsProviders !== null) {
      entries.push({
        kind: 'item',
        id: 'providers',
        label: t('providersAndModels'),
        icon: 'cloud',
        onSelect: onOpenSettingsProviders,
      });
    }
    entries.push(
      { id: 'shortcuts', label: t('setShortcuts'), icon: 'keyboard', onSelect: () => onOpenSettings('keys') },
      { id: 'profile-language', label: t('setLanguage'), icon: 'lang', onSelect: () => onOpenSettings('lang') },
      { kind: 'divider', id: 'profile-transfer' },
      { id: 'profile-export', label: t('projectedExport'), icon: 'download', disabled: true },
      { id: 'profile-import', label: t('projectedImport'), icon: 'upload', disabled: true },
    );
    return entries;
  }, [onOpenSettings, onOpenSettingsProviders, t]);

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
          <button
            type="button"
            className="ib nc-hist"
            data-testid="nav-back-sb"
            disabled={!canBack}
            aria-label={t('back')}
            title={t('back')}
            aria-keyshortcuts="Alt+ArrowLeft"
            onClick={onBack}
          >
            <Icon name="chevL" />
          </button>
          <button
            type="button"
            className="ib nc-hist"
            data-testid="nav-forward-sb"
            disabled={!canForward}
            aria-label={t('forward')}
            title={t('forward')}
            aria-keyshortcuts="Alt+ArrowRight"
            onClick={onForward}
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
          <span>{t('newChat')}</span>
          <span className="cnt kbd">Ctrl+N</span>
        </button>
        <button
          type="button"
          className="ni"
          data-testid="nav-search"
          aria-keyshortcuts="Control+K"
          {...tip('search')}
          onClick={onOpenSearch}
        >
          <Icon name="search" />
          <span>{t('search')}</span>
          <span className="cnt kbd">Ctrl+K</span>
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
          aria-expanded={moreAnchor !== null}
          {...tip('more')}
          onClick={(event) => {
            // Capture synchronously: state updaters run after dispatch.
            const anchor = event.currentTarget;
            setMoreAnchor((current) => (current === anchor ? null : anchor));
            setProfileAnchor(null);
          }}
        >
          <Icon name="more" />
          <span>{t('more')}</span>
          {pendingApprovals > 0 && (
            <span className="dot warn" role="img" aria-label={t('r3_pendingCount', { count: pendingApprovals })} data-testid="nav-approvals-dot" />
          )}
        </button>
        {moreAnchor === null && moreCurrent !== undefined && !collapsed && (
          <button
            key={moreCurrent.route}
            type="button"
            className="ni ni-more"
            aria-current="page"
            data-testid={`nav-${moreCurrent.route}`}
            onClick={() => onNavigate(moreCurrent.route)}
          >
            <Icon name={moreCurrent.icon} />
            <span>{t(moreCurrent.labelKey)}</span>
          </button>
        )}
      </div>
      <div className="sb-scroll" aria-label={t('conversations')}>
        <div className="sb-sec">{t('conversations')}</div>
        {threads !== null && threads.length === 0 && (
          <p className="sb-empty muted">{t('noConversations')}</p>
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
            <span className="cv-title">{thread.title}</span>
            {awaitingThreadIds?.has(thread.id) === true && (
              <span
                className="dot warn"
                role="status"
                aria-label={t('r3_awaitingApproval')}
                title={t('r3_awaitingApproval')}
                data-testid={`thread-awaiting-${thread.id}`}
              />
            )}
            {liveThreadIds.has(thread.id) && awaitingThreadIds?.has(thread.id) !== true && (
              <span
                className="dot run"
                role="status"
                aria-label={t('generatingAria')}
                title={t('generatingLabel')}
                data-testid={`thread-generating-${thread.id}`}
              />
            )}
          </button>
        ))}
      </div>
      <div className="me">
        <button
          type="button"
          className="who"
          data-testid="profile-btn"
          aria-haspopup="menu"
          aria-expanded={profileAnchor !== null}
          aria-label={t('profile')}
          title={t('profile')}
          onClick={(event) => {
            // Capture synchronously: state updaters run after dispatch.
            const anchor = event.currentTarget;
            setProfileAnchor((current) => (current === anchor ? null : anchor));
            setMoreAnchor(null);
          }}
        >
          <span className="av" style={{ background: 'var(--acc)', color: 'var(--on-acc)' }}>
            C
          </span>
          <span className="who-text">
            <b>Chris</b>
            <small className="muted">{t('localWorkspace')}</small>
          </span>
        </button>
        <button
          type="button"
          className="ib sm"
          data-testid="nav-settings"
          aria-haspopup="dialog"
          aria-label={t('settings')}
          title={t('settings')}
          onClick={() => onOpenSettings()}
        >
          <Icon name="sliders" size="sm" />
        </button>
      </div>
      <Menu
        anchorEl={moreAnchor}
        entries={moreEntries}
        width={340}
        ariaLabel={t('more')}
        onClose={() => setMoreAnchor(null)}
      />
      <Menu
        anchorEl={profileAnchor}
        entries={profileEntries}
        width={280}
        ariaLabel={t('profile')}
        onClose={() => setProfileAnchor(null)}
      />
    </nav>
  );
}
