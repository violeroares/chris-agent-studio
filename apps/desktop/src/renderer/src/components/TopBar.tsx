import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { H1_CLASSES, pickH1Level, type H1Level, type H1Probe } from '../h1-fit';
import { MODES, type Mode } from '../routes';
import type { SidebarState } from '../sidebarState';
import { Icon } from './icons';
import { Menu, type MenuEntry } from './Menu';
import { ModeSelector } from './ModeSelector';

/** Conversation data the adaptive header (h1) renders; owned by the App. */
export interface ConversationHeader {
  readonly title: string;
  readonly onStartRename: () => void;
  readonly onDelete: () => void;
}

interface TopBarProps {
  readonly mode: Mode;
  readonly onModeChange: (mode: Mode) => void;
  readonly sidebarState: SidebarState;
  readonly onToggleSidebar: () => void;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly onBack: () => void;
  readonly onForward: () => void;
  /**
   * Contextual slot for screen-specific content (V2.3 integrated header):
   * project name, activity, Code/Work tools. General screens render nothing
   * here and no fictitious controls are added.
   */
  readonly context?: ReactNode | undefined;
  /**
   * Open conversation (home route with an active thread): switches the header
   * to the adaptive V2.4 R1 structure (nav controls, mode, title menu,
   * actions). When absent, the integrated screen header renders instead.
   */
  readonly conversation?: ConversationHeader | undefined;
  /**
   * «Generando» tag (V2.4 h1, prototype `renderTB`): true while the open
   * thread has a live run. The level fitter measures the dot/label variants
   * of the tag, so this prop must be part of the fit dependencies.
   */
  readonly generating?: boolean | undefined;
  /** A development run, with its own profile: marked so it is never taken for the installed app. */
  readonly development?: boolean | undefined;
  /** The run waits for the user's decision on a tool request (R3): shown instead of «Generando». */
  readonly awaitingApproval?: boolean | undefined;
  /** Panel toggles (V2.4 header, prototype `renderTB`): bottom and context
   * panels, always available in both header variants. */
  readonly bottomPanelOpen: boolean;
  readonly contextPanelOpen: boolean;
  /** True while the context panel occupies its edge: the header draws its
   * bottom separator then (Claude Code Desktop, ADR-106). */
  readonly contextPanelAtEdge: boolean;
  readonly onToggleBottomPanel: () => void;
  readonly onToggleContextPanel: () => void;
  /** True while a project room is open: the two global panel toggles hide
   * there (Claude Desktop parity — the project keeps its own panel control
   * next to the settings gear). They return once the room closes. */
  readonly projectRoom?: boolean | undefined;
}

/**
 * Top bar of the main area (46 px, DESIGN-SYSTEM.md §13 as revised by R0-UX.2
 * and V2.4): visually integrated with the content background (no strip, no
 * bottom border, no brand mark), still the window drag region and the host of
 * the native Windows controls (titleBarOverlay, top-right).
 *
 * Two structures (claude-v2.4.html `renderTB`/R1 patch):
 * - conversation header (`h1`): navigation controls, mode selector (rail or
 *   hidden sidebar only), conversation title with its menu and actions;
 *   three adaptive levels chosen by `h1Fit` against the real available space.
 * - screen header: navigation controls, compact mode fallback and the
 *   contextual slot.
 */
export function TopBar({
  mode,
  onModeChange,
  sidebarState,
  onToggleSidebar,
  canBack,
  canForward,
  onBack,
  onForward,
  context,
  conversation,
  generating = false,
  development = false,
  awaitingApproval = false,
  bottomPanelOpen,
  contextPanelOpen,
  contextPanelAtEdge,
  onToggleBottomPanel,
  onToggleContextPanel,
  projectRoom = false,
}: TopBarProps) {
  const { t } = useTranslation();
  const showNavControls = sidebarState !== 'open';
  const showFold = sidebarState === 'hidden' || sidebarState === 'over';
  const showModeSelector = sidebarState === 'rail' || sidebarState === 'hidden';
  const overlayOpen = sidebarState === 'over';
  const hasConversation = conversation !== undefined;

  const headerRef = useRef<HTMLElement | null>(null);
  // The measured level lives on the DOM (`data-h1`); React state only mirrors
  // it when the title menu opens, so a resize never re-renders the header.
  const [titleLevel, setTitleLevel] = useState<H1Level | null>(null);
  const [titleMenuAnchor, setTitleMenuAnchor] = useState<HTMLElement | null>(null);
  const [modeMenuAnchor, setModeMenuAnchor] = useState<HTMLElement | null>(null);

  // ---- Adaptive level (HANDOFF-R1-UX.md §12, prototype `h1Fit`) ----
  // DOM-only work: the level classes are applied imperatively (the header
  // keeps a stable className so React never overwrites them) and the decision
  // itself is pure (`pickH1Level`).
  const runH1Fit = useCallback(() => {
    const el = headerRef.current;
    if (el === null) {
      return;
    }
    const apply = (classes: readonly string[]): void => {
      for (const name of H1_CLASSES) {
        el.classList.toggle(name, classes.includes(name));
      }
    };
    if (!hasConversation) {
      apply([]);
      el.removeAttribute('data-h1');
      return;
    }
    const left = el.querySelector<HTMLElement>('.h1-left');
    if (left === null) {
      apply([]);
      return;
    }
    const title = el.querySelector<HTMLElement>('.h1-ttl .nm');
    const probe = (): H1Probe => ({
      leftOverflows: left.scrollWidth > left.clientWidth + 2,
      hasTitle: title !== null,
      titleWidth: title?.clientWidth ?? 0,
      titleNatural: title?.scrollWidth ?? 0,
    });
    // Measurements happen with the generation state reduced to its dot, so
    // starting or ending a generation never changes the level (§12.5).
    const measure = (level: H1Level, withGenDot: boolean): H1Probe => {
      apply(withGenDot ? ['h1', `h1-${level}`, 'h1-genc'] : ['h1', `h1-${level}`]);
      return probe();
    };
    const hasGen = el.querySelector('.h1-gen') !== null;
    const decision = pickH1Level({
      dot: {
        wide: measure('wide', true),
        narrow: measure('narrow', true),
        min: measure('min', true),
      },
      label:
        hasGen && title !== null
          ? { wide: measure('wide', false), narrow: measure('narrow', false), min: measure('min', false) }
          : undefined,
    });
    const final = ['h1', `h1-${decision.level}`];
    if (decision.xs) {
      final.push('h1-xs');
    }
    if (decision.genc) {
      final.push('h1-genc');
    }
    apply(final);
    el.dataset['h1'] = decision.xs ? `${decision.level} xs` : decision.level;
  }, [hasConversation]);

  useLayoutEffect(() => {
    runH1Fit();
    // Re-measure once the 200 ms sidebar transition settles (prototype rule).
    const timer = window.setTimeout(() => runH1Fit(), 240);
    return () => window.clearTimeout(timer);
  }, [generating, runH1Fit, conversation?.title, sidebarState]);

  // §12.3.1: the header (real available space) drives the level, plus the
  // window resize (zoom changes the layout metrics).
  useEffect(() => {
    const el = headerRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => runH1Fit());
    observer.observe(el);
    window.addEventListener('resize', runH1Fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', runH1Fit);
    };
  }, [runH1Fit]);

  const activeMode = MODES.find((item) => item.value === mode);

  const titleEntries = useMemo<MenuEntry[]>(() => {
    if (conversation === undefined) {
      return [];
    }
    const entries: MenuEntry[] = [];
    // §12.3.5: at the minimum level with a hidden sidebar, back/forward move
    // into the title menu (the header hides its own history buttons).
    if (titleLevel === 'min' && sidebarState === 'hidden') {
      entries.push(
        {
          kind: 'item',
          id: 'back',
          label: t('back'),
          icon: 'chevL',
          kbd: 'Alt+←',
          disabled: !canBack,
          onSelect: onBack,
        },
        {
          kind: 'item',
          id: 'forward',
          label: t('forward'),
          icon: 'chevR',
          kbd: 'Alt+→',
          disabled: !canForward,
          onSelect: onForward,
        },
        { kind: 'divider', id: 'div-nav' },
      );
    }
    entries.push(
      {
        kind: 'item',
        id: 'rename',
        label: t('renameConversation'),
        icon: 'edit',
        onSelect: conversation.onStartRename,
      },
      { id: 'pin', label: t('projectedPin'), icon: 'pin', disabled: true },
      { id: 'move-project', label: t('projectedMove'), icon: 'projects', disabled: true },
      { id: 'fork-thread', label: t('projectedFork'), icon: 'reply', disabled: true },
      { id: 'export', label: t('projectedExport'), icon: 'download', disabled: true },
      { id: 'archive', label: t('projectedArchive'), icon: 'archive', disabled: true },
      { kind: 'divider', id: 'div-main' },
      {
        kind: 'item',
        id: 'delete',
        label: t('deleteConversation'),
        icon: 'trash',
        danger: true,
        onSelect: conversation.onDelete,
      },
    );
    return entries;
  }, [canBack, canForward, conversation, onBack, onForward, sidebarState, t, titleLevel]);

  const modeEntries = useMemo<MenuEntry[]>(
    () => [
      { kind: 'header', id: 'mode-head', label: t('mode') },
      ...MODES.map((item, index) => ({
        kind: 'item' as const,
        id: `mode-${item.value}`,
        label: t(item.labelKey),
        icon: item.icon,
        checked: mode === item.value,
        kbd: `Ctrl+${index + 1}`,
        onSelect: () => onModeChange(item.value),
      })),
    ],
    [canBack, canForward, hasConversation, mode, onBack, onForward, onModeChange, t],
  );

  return (
    <header className={`${hasConversation ? 'tb' : 'tb tb-general'}${contextPanelAtEdge ? ' edge' : ''}`} data-testid="header" ref={headerRef}>
      <div className={hasConversation ? 'tb-left h1-left' : 'tb-left'}>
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
            <button
              type="button"
              className="ib nc-hist"
              data-testid="nav-back-tb"
              disabled={!canBack}
              aria-label={t('back')}
              title={t('back')}
              onClick={onBack}
            >
              <Icon name="chevL" />
            </button>
            <button
              type="button"
              className="ib nc-hist"
              data-testid="nav-forward-tb"
              disabled={!canForward}
              aria-label={t('forward')}
              title={t('forward')}
              onClick={onForward}
            >
              <Icon name="chevR" />
            </button>
          </div>
        )}
        {showModeSelector && activeMode !== undefined && (
          <>
            <ModeSelector mode={mode} onModeChange={onModeChange} variant={hasConversation ? 'h1' : 'tb'} />
            <button
              type="button"
              className="h1-mbtn"
              data-testid="h1-mode-btn"
              aria-haspopup="menu"
              aria-expanded={modeMenuAnchor !== null}
              aria-label={`${t('mode')}: ${t(activeMode.labelKey)}. ${t('changeMode')}`}
              title={`${t('mode')}: ${t(activeMode.labelKey)}`}
              onClick={(event) => setModeMenuAnchor(event.currentTarget)}
            >
              <Icon name={activeMode.icon} />
              <Icon name="chevD" size="xs" />
            </button>
          </>
        )}
        {conversation !== undefined && (
          <div className="h1-conv" data-testid="h1-conv">
              <>
                <button
                  type="button"
                  className="ttl h1-ttl"
                  data-testid="h1-title-btn"
                  aria-haspopup="menu"
                  aria-expanded={titleMenuAnchor !== null}
                  aria-label={`${conversation.title}. ${t('conversationActions')}`}
                  title={conversation.title}
                  onClick={(event) => {
                    // Mirror the measured level when the menu opens (§12.3.5
                    // decides the menu content at open time, like the prototype).
                    const raw = headerRef.current?.dataset['h1'] ?? '';
                    setTitleLevel(
                      raw.startsWith('min') ? 'min' : raw.startsWith('narrow') ? 'narrow' : 'wide',
                    );
                    setTitleMenuAnchor(event.currentTarget);
                  }}
                >
                  <span className="nm">{conversation.title}</span>
                  <Icon name="chevD" size="sm" />
                </button>
                <span className="h1-acts">
                  <button
                    type="button"
                    className="ib sm"
                    data-testid="h1-rename-btn"
                    aria-label={t('renameConversation')}
                    title={t('renameConversation')}
                    onClick={conversation.onStartRename}
                  >
                    <Icon name="edit" size="sm" />
                  </button>
                  <button
                    type="button"
                    className="ib sm"
                    data-testid="h1-delete-btn"
                    aria-label={t('deleteConversation')}
                    title={t('deleteConversation')}
                    onClick={conversation.onDelete}
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                </span>
              </>
          </div>
        )}
        {!hasConversation && context}
      </div>
      <div className={hasConversation ? 'tb-right h1-right' : 'tb-right'}>
        {development && (
          <span className="tag warn dev-tag" data-testid="dev-profile" title={t('devProfileTitle')}>
            {t('devProfile')}
          </span>
        )}
        {awaitingApproval && (
          <span
            className="tag warn h1-gen"
            role="status"
            title={t('r3_awaitingApproval')}
            data-testid="h1-awaiting"
          >
            <span className="dot warn" aria-hidden="true" />
            <span className="lb">{t('r3_awaitingApproval')}</span>
          </span>
        )}
        {generating && (
          <span
            className="tag acc h1-gen"
            role="status"
            aria-label={t('generatingAria')}
            title={t('generatingLabel')}
            data-testid="h1-generating"
          >
            <span className="dot run" aria-hidden="true" />
            <span className="lb">{t('generatingLabel')}</span>
          </span>
        )}
        {!projectRoom && (
          <>
            <button
              type="button"
              className={`ib sm${bottomPanelOpen ? ' on' : ''}`}
              data-testid="bp-toggle"
              aria-pressed={bottomPanelOpen}
              aria-label={t('bottomPanel')}
              title={t('bottomPanel')}
              onClick={onToggleBottomPanel}
            >
              <Icon name="panelB" size="sm" />
            </button>
            <button
              type="button"
              className={`ib sm${contextPanelOpen ? ' on' : ''}`}
              data-testid="rp-toggle"
              aria-pressed={contextPanelOpen}
              aria-label={t('contextPanel')}
              title={t('contextPanel')}
              onClick={onToggleContextPanel}
            >
              <Icon name="panelR" size="sm" />
            </button>
          </>
        )}
        <div className="wc-spacer" aria-hidden="true" />
      </div>
      <Menu
        anchorEl={titleMenuAnchor}
        entries={titleEntries}
        width={220}
        ariaLabel={conversation?.title}
        onClose={() => setTitleMenuAnchor(null)}
      />
      <Menu
        anchorEl={modeMenuAnchor}
        entries={modeEntries}
        width={200}
        ariaLabel={t('mode')}
        onClose={() => setModeMenuAnchor(null)}
      />
    </header>
  );
}
