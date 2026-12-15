import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { SidebarState } from '../sidebarState';
import type { Mode } from '../routes';
import { TopBar, type ConversationHeader } from './TopBar';

const CONVERSATION_DEFAULTS: ConversationHeader = {
  title: 'Primera charla',
  onStartRename: () => undefined,
  onDelete: () => undefined,
};

function renderTopBar(
  overrides: {
    mode?: Mode;
    sidebarState?: SidebarState;
    onModeChange?: (mode: Mode) => void;
    onToggleSidebar?: () => void;
    context?: ReactNode;
    canBack?: boolean;
    canForward?: boolean;
    onBack?: () => void;
    onForward?: () => void;
    conversation?: Partial<ConversationHeader> | undefined;
    generating?: boolean | undefined;
    bottomPanelOpen?: boolean;
    contextPanelOpen?: boolean;
    contextPanelAtEdge?: boolean;
    onToggleBottomPanel?: () => void;
    onToggleContextPanel?: () => void;
    projectRoom?: boolean | undefined;
  } = {},
) {
  const onModeChange = overrides.onModeChange ?? vi.fn();
  const onToggleSidebar = overrides.onToggleSidebar ?? vi.fn();
  const onBack = overrides.onBack ?? vi.fn();
  const onForward = overrides.onForward ?? vi.fn();
  const onToggleBottomPanel = overrides.onToggleBottomPanel ?? vi.fn();
  const onToggleContextPanel = overrides.onToggleContextPanel ?? vi.fn();
  const conversation: ConversationHeader | undefined =
    overrides.conversation !== undefined
      ? { ...CONVERSATION_DEFAULTS, ...overrides.conversation }
      : undefined;
  const result = render(
    <I18nextProvider i18n={i18n}>
      <TopBar
        mode={overrides.mode ?? 'chat'}
        onModeChange={onModeChange}
        sidebarState={overrides.sidebarState ?? 'open'}
        onToggleSidebar={onToggleSidebar}
        canBack={overrides.canBack ?? false}
        canForward={overrides.canForward ?? false}
        onBack={onBack}
        onForward={onForward}
        context={overrides.context}
        conversation={conversation}
        generating={overrides.generating ?? false}
        bottomPanelOpen={overrides.bottomPanelOpen ?? false}
        contextPanelOpen={overrides.contextPanelOpen ?? false}
        contextPanelAtEdge={overrides.contextPanelAtEdge ?? overrides.contextPanelOpen ?? false}
        onToggleBottomPanel={onToggleBottomPanel}
        onToggleContextPanel={onToggleContextPanel}
        projectRoom={overrides.projectRoom ?? false}
      />
    </I18nextProvider>,
  );
  return { ...result, onModeChange, onToggleSidebar, onBack, onForward, conversation, onToggleBottomPanel, onToggleContextPanel };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TopBar (screen header)', () => {
  it('renders no brand mark and no navigation controls while the sidebar is open (R0-UX.2)', () => {
    const { container } = renderTopBar();
    expect(container.querySelector('.brand')).toBeNull();
    expect(container.querySelector('.nav-ctl')).toBeNull();
    expect(screen.queryByTestId('mode-seg')).toBeNull();
    expect(screen.queryByTestId('sb-toggle-header')).toBeNull();
    expect(screen.queryByTestId('theme-toggle')).toBeNull();
    // V2.4: the two panel toggles are the only controls in the screen header.
    expect(container.querySelectorAll('.tb-right svg')).toHaveLength(2);
  });

  it('keeps navigation controls out of the top bar while the sidebar is open', () => {
    renderTopBar({ sidebarState: 'open' });
    expect(screen.queryByTestId('sb-toggle-header')).toBeNull();
    expect(screen.queryByLabelText('Atrás')).toBeNull();
    expect(screen.queryByLabelText('Adelante')).toBeNull();
  });

  it('moves back/forward and the compact mode selector to the top bar when collapsed', () => {
    renderTopBar({ sidebarState: 'rail' });
    expect(screen.queryByTestId('sb-toggle-header')).toBeNull();
    expect(screen.getByTestId('mode-seg')).toBeTruthy();
    expect(screen.getByTestId('nav-back-tb').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('nav-forward-tb').hasAttribute('disabled')).toBe(true);
  });

  it('shows fold plus history controls and the mode selector when the sidebar is hidden', () => {
    renderTopBar({ sidebarState: 'hidden' });
    const fold = screen.getByTestId('sb-toggle-header');
    expect(fold.getAttribute('aria-label')).toBe('Mostrar navegación');
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('mode-seg')).toBeTruthy();
    expect(screen.getByLabelText('Atrás').hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText('Adelante').hasAttribute('disabled')).toBe(true);
  });

  it('marks the fold control as expanded while the overlay is open', () => {
    renderTopBar({ sidebarState: 'over' });
    const fold = screen.getByTestId('sb-toggle-header');
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(fold.getAttribute('data-over')).toBe('true');
    // The floating sidebar owns the mode selector while it is visible.
    expect(screen.queryByTestId('mode-seg')).toBeNull();
  });

  it('presses only the active mode and reports changes in the compact selector', () => {
    const { onModeChange } = renderTopBar({ mode: 'code', sidebarState: 'hidden' });
    expect(screen.getByTestId('mode-code').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('mode-chat').getAttribute('aria-pressed')).toBe('false');
    // E1: Work is no longer a mode entry of the selector.
    expect(screen.queryByTestId('mode-work')).toBeNull();
    expect(screen.getByTestId('mode-chat').getAttribute('aria-label')).toBe('Chat');
    fireEvent.click(screen.getByTestId('mode-chat'));
    expect(onModeChange).toHaveBeenCalledWith('chat');
  });

  it('toggles the sidebar from the top bar fold control', () => {
    const { onToggleSidebar } = renderTopBar({ sidebarState: 'hidden' });
    fireEvent.click(screen.getByTestId('sb-toggle-header'));
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it('renders the contextual slot after the mode fallback (V2.3 order)', () => {
    const { container } = renderTopBar({
      sidebarState: 'hidden',
      context: <span data-testid="ctx-slot">Contenido de pantalla</span>,
    });
    const left = container.querySelector('.tb-left');
    expect(left?.textContent).toContain('Contenido de pantalla');
    const children = [...(left?.children ?? [])];
    const hasTestId = (child: Element, testId: string): boolean =>
      child.getAttribute('data-testid') === testId ||
      child.querySelector(`[data-testid="${testId}"]`) !== null;
    const segIndex = children.findIndex((child) => hasTestId(child, 'mode-seg'));
    const ctxIndex = children.findIndex((child) => hasTestId(child, 'ctx-slot'));
    expect(segIndex).toBeGreaterThanOrEqual(0);
    expect(ctxIndex).toBeGreaterThan(segIndex);
  });

  it('keeps the native-controls spacer on the right', () => {
    const { container } = renderTopBar();
    expect(container.querySelector('.tb-right .wc-spacer')).toBeTruthy();
  });

  it('leaves the screen header without adaptive classes', () => {
    const { container } = renderTopBar({ sidebarState: 'rail' });
    const header = container.querySelector('header.tb');
    expect(header?.classList.contains('h1')).toBe(false);
    expect(header?.getAttribute('data-h1')).toBeNull();
  });
});

describe('TopBar (adaptive conversation header)', () => {
  it('renders the h1 structure with title, actions and the measured level', () => {
    const { container } = renderTopBar({ conversation: {} });
    const header = container.querySelector('header.tb');
    // jsdom measurements are zero: the fitter settles on the wide level.
    expect(header?.classList.contains('h1')).toBe(true);
    expect(header?.classList.contains('h1-wide')).toBe(true);
    expect(header?.getAttribute('data-h1')).toBe('wide');
    expect(container.querySelector('.tb-left.h1-left')).toBeTruthy();
    expect(container.querySelector('.tb-right.h1-right')).toBeTruthy();
    const title = screen.getByTestId('h1-title-btn');
    expect(title.textContent).toContain('Primera charla');
    expect(title.getAttribute('aria-haspopup')).toBe('menu');
    expect(screen.getByTestId('h1-rename-btn')).toBeTruthy();
    expect(screen.getByTestId('h1-delete-btn')).toBeTruthy();
  });

  it('hides the history buttons behind the title menu only at the min level', () => {
    // The level is measured, not forced: at wide the buttons stay visible.
    renderTopBar({ conversation: {}, sidebarState: 'hidden', canBack: true });
    expect(screen.getByTestId('nav-back-tb').hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByTestId('nav-back-tb'));
    expect(screen.getByTestId('header').querySelector('.nav-ctl-tb .nc-hist')).toBeTruthy();
  });

  it('drives the real navigation history from the header controls', () => {
    const { onBack, onForward } = renderTopBar({
      conversation: {},
      sidebarState: 'hidden',
      canBack: true,
      canForward: true,
    });
    fireEvent.click(screen.getByTestId('nav-back-tb'));
    fireEvent.click(screen.getByTestId('nav-forward-tb'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onForward).toHaveBeenCalledTimes(1);
  });

  it('keeps the compact mode button and menu out of the DOM while the sidebar is open', () => {
    renderTopBar({ conversation: {}, sidebarState: 'open' });
    expect(screen.queryByTestId('h1-mode-btn')).toBeNull();
    // The wide header owns the icon+label segmented selector instead.
    expect(screen.queryByTestId('mode-seg')).toBeNull();
  });

  it('shows the labelled segmented selector and the compact button when collapsed', () => {
    const { onModeChange } = renderTopBar({ conversation: {}, sidebarState: 'rail' });
    expect(screen.getByTestId('mode-seg').querySelector('.lb')?.textContent).toBe('Chat');
    const compact = screen.getByTestId('h1-mode-btn');
    expect(compact.getAttribute('aria-haspopup')).toBe('menu');
    expect(compact.getAttribute('aria-label')).toContain('Modo: Chat');
    expect(compact.getAttribute('aria-label')).toContain('Cambiar modo');
    fireEvent.click(compact);
    expect(compact.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('menu-item-mode-chat').getAttribute('role')).toBe('menuitemradio');
    expect(screen.getByTestId('menu-item-mode-chat').getAttribute('aria-checked')).toBe('true');
    // E1: Code is the second mode and takes the Ctrl+2 shortcut.
    expect(screen.getByTestId('menu-item-mode-code').textContent).toContain('Ctrl+2');
    fireEvent.click(screen.getByTestId('menu-item-mode-code'));
    expect(onModeChange).toHaveBeenCalledWith('code');
  });

  it('opens the title menu with the real conversation actions', () => {
    const conversation = {
      onStartRename: vi.fn(),
      onDelete: vi.fn(),
    };
    renderTopBar({ conversation });
    fireEvent.click(screen.getByTestId('h1-title-btn'));
    expect(screen.getByTestId('h1-title-btn').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('menu-pop').getAttribute('role')).toBe('menu');
    // The wide level keeps rename/delete visible in the row; the menu repeats
    // them for the narrow/min levels (single source of actions).
    fireEvent.click(screen.getByTestId('menu-item-rename'));
    expect(conversation.onStartRename).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('h1-title-btn'));
    fireEvent.click(screen.getByTestId('menu-item-delete'));
    expect(conversation.onDelete).toHaveBeenCalledTimes(1);
  });

  it('moves back/forward into the title menu at the min level with a hidden sidebar', () => {
    const { onBack, onForward } = renderTopBar({
      conversation: {},
      sidebarState: 'hidden',
      canBack: true,
      canForward: true,
    });
    // The fitter is DOM-measured; the menu reads the level when it opens, so
    // the test simulates the measured minimum state on the header.
    const header = screen.getByTestId('header');
    header.classList.remove('h1-wide');
    header.classList.add('h1-min');
    header.setAttribute('data-h1', 'min');
    fireEvent.click(screen.getByTestId('h1-title-btn'));
    const back = screen.getByTestId('menu-item-back');
    expect(back.textContent).toContain('Atrás');
    expect(back.textContent).toContain('Alt+←');
    expect(screen.getByTestId('menu-item-forward').textContent).toContain('Adelante');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    // Reopen and drive forward (the menu remounts, so re-query the item).
    fireEvent.click(screen.getByTestId('h1-title-btn'));
    fireEvent.click(screen.getByTestId('menu-item-forward'));
    expect(onForward).toHaveBeenCalledTimes(1);
  });


  it('keeps the conversation title accessible as the menu anchor name', () => {
    renderTopBar({ conversation: { title: 'Charla larga de prueba' } });
    const title = screen.getByTestId('h1-title-btn');
    expect(title.getAttribute('aria-label')).toBe('Charla larga de prueba. Acciones de la conversación');
    expect(title.getAttribute('title')).toBe('Charla larga de prueba');
  });

  it('renders the «Generando» status tag while the thread generates', () => {
    renderTopBar({ conversation: {}, generating: true });
    const tag = screen.getByTestId('h1-generating');
    expect(tag.getAttribute('role')).toBe('status');
    expect(tag.getAttribute('aria-label')).toBe('Generando respuesta');
    expect(tag.textContent).toBe('Generando');
    expect(tag.querySelector('.dot.run')).toBeTruthy();
    expect(tag.classList.contains('tag')).toBe(true);
    expect(tag.classList.contains('h1-gen')).toBe(true);
    // The tag lives inside the adaptive right slot.
    expect(screen.getByTestId('header').querySelector('.h1-right .h1-gen')).toBeTruthy();
  });

  it('omits the «Generando» tag when the thread is idle', () => {
    renderTopBar({ conversation: {} });
    expect(screen.queryByTestId('h1-generating')).toBeNull();
  });
});

describe('TopBar (panel toggles)', () => {
  it('renders both toggles with their labels and pressed state', () => {
    const { container } = renderTopBar();
    const bp = screen.getByTestId('bp-toggle');
    const rp = screen.getByTestId('rp-toggle');
    expect(bp.getAttribute('aria-pressed')).toBe('false');
    expect(rp.getAttribute('aria-pressed')).toBe('false');
    expect(bp.getAttribute('aria-label')).toBe('Panel inferior');
    expect(rp.getAttribute('aria-label')).toBe('Panel contextual');
    expect(container.querySelector('.tb-right .wc-spacer')).toBeTruthy();
  });

  it('marks an open panel as on and calls the owner when clicked', () => {
    const { unmount, onToggleBottomPanel, onToggleContextPanel } = renderTopBar({
      bottomPanelOpen: true,
    });
    expect(screen.getByTestId('bp-toggle').className).toContain('on');
    expect(screen.getByTestId('bp-toggle').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('bp-toggle'));
    expect(onToggleBottomPanel).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('rp-toggle'));
    expect(onToggleContextPanel).toHaveBeenCalled();
    unmount();
    renderTopBar({ contextPanelOpen: true });
    expect(screen.getByTestId('rp-toggle').className).toContain('on');
  });

  it('keeps the toggles in the conversation header too', () => {
    renderTopBar({ conversation: {} });
    expect(screen.getByTestId('bp-toggle')).toBeTruthy();
    expect(screen.getByTestId('rp-toggle')).toBeTruthy();
  });

  it('hides the global panel toggles inside a project room and returns them outside', () => {
    const { unmount } = renderTopBar({ projectRoom: true, conversation: {} });
    expect(screen.queryByTestId('bp-toggle')).toBeNull();
    expect(screen.queryByTestId('rp-toggle')).toBeNull();
    unmount();
    renderTopBar({ projectRoom: false, conversation: {} });
    expect(screen.getByTestId('bp-toggle')).toBeTruthy();
    expect(screen.getByTestId('rp-toggle')).toBeTruthy();
  });

  it('draws the header bottom separator only while the context panel is at its edge', () => {
    const closed = renderTopBar();
    expect(closed.container.querySelector('header.tb')?.classList.contains('edge')).toBe(false);
    closed.unmount();
    const open = renderTopBar({ contextPanelOpen: true, contextPanelAtEdge: true });
    expect(open.container.querySelector('header.tb')?.classList.contains('edge')).toBe(true);
    open.unmount();
    // Maximized away or fullscreen: no edge separator.
    const maximized = renderTopBar({ contextPanelOpen: true, contextPanelAtEdge: false });
    expect(maximized.container.querySelector('header.tb')?.classList.contains('edge')).toBe(false);
  });

  // UX-04 (0.0.9): the separator spans the whole window, across the zone of
  // the native controls; the panel keeps its single 1 px edge (the resizer).
  it('keeps the edge separator across the native controls zone and a single panel edge', () => {
    const { container } = renderTopBar({ contextPanelOpen: true, contextPanelAtEdge: true });
    const header = container.querySelector('header.tb') as HTMLElement;
    expect(header).toBeTruthy();
    // The drawn line needs a positioned ancestor and the spacer keeps the
    // controls' zone clear.
    expect(header.className).toContain('edge');
    expect(container.querySelector('.tb-right .wc-spacer')).toBeTruthy();
  });
});
