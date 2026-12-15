import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { ThreadSummary } from '@cas/protocol';
import type { Route, Mode } from '../routes';
import type { SidebarState } from '../sidebarState';
import { Sidebar } from './Sidebar';

const TS = '2026-01-01T00:00:00.000Z';

function threadSummary(id: string, title: string, overrides: Partial<ThreadSummary> = {}): ThreadSummary {
  return {
    id,
    title,
    mode: 'chat',
    status: 'active',
    createdAt: TS,
    updatedAt: TS,
    lastMessageAt: null,
    ...overrides,
  };
}

const THREAD_A = threadSummary(`thr_${'0'.repeat(25)}A`, 'Primera charla');
const THREAD_B = threadSummary(`thr_${'0'.repeat(25)}B`, 'Segunda', { mode: 'work' });

function renderSidebar(
  overrides: {
    route?: Route;
    mode?: Mode;
    state?: SidebarState;
    threads?: ThreadSummary[] | null;
    activeThreadId?: string | null;
    liveThreadIds?: ReadonlySet<string>;
    onOpenSearch?: () => void;
    onModeChange?: (mode: Mode) => void;
    onToggleCollapsed?: () => void;
    onNavigate?: (route: Route) => void;
    onOpenSettings?: () => void;
    onOpenSettingsProviders?: (() => void) | null;
    canBack?: boolean;
    canForward?: boolean;
    onBack?: () => void;
    onForward?: () => void;
    onOpenThread?: (threadId: string) => void;
    onCreateThread?: () => void;
  } = {},
) {
  const onModeChange = overrides.onModeChange ?? vi.fn();
  const onToggleCollapsed = overrides.onToggleCollapsed ?? vi.fn();
  const onNavigate = overrides.onNavigate ?? vi.fn();
  const onOpenSettings = overrides.onOpenSettings ?? vi.fn();
  const onOpenSettingsProviders =
    overrides.onOpenSettingsProviders !== undefined ? overrides.onOpenSettingsProviders : vi.fn();
  const onBack = overrides.onBack ?? vi.fn();
  const onForward = overrides.onForward ?? vi.fn();
  const onOpenThread = overrides.onOpenThread ?? vi.fn();
  const onCreateThread = overrides.onCreateThread ?? vi.fn();
  const onOpenSearch = overrides.onOpenSearch ?? vi.fn();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <Sidebar
        route={overrides.route ?? 'inicio'}
        mode={overrides.mode ?? 'chat'}
        onModeChange={onModeChange}
        state={overrides.state ?? 'open'}
        onToggleCollapsed={onToggleCollapsed}
        onNavigate={onNavigate}
        onOpenSettings={onOpenSettings}
        onOpenSettingsProviders={onOpenSettingsProviders}
        canBack={overrides.canBack ?? false}
        canForward={overrides.canForward ?? false}
        onBack={onBack}
        onForward={onForward}
        threads={overrides.threads !== undefined ? overrides.threads : []}
        activeThreadId={overrides.activeThreadId ?? null}
        liveThreadIds={overrides.liveThreadIds ?? new Set()}
        onOpenThread={onOpenThread}
        onCreateThread={onCreateThread}
        onOpenSearch={onOpenSearch}
      />
    </I18nextProvider>,
  );
  return {
    ...result,
    onModeChange,
    onToggleCollapsed,
    onNavigate,
    onOpenSettings,
    onOpenSettingsProviders,
    onBack,
    onForward,
    onOpenThread,
    onCreateThread,
    onOpenSearch,
  };
}

function disabled(testId: string): boolean {
  return screen.getByTestId(testId).hasAttribute('disabled');
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Sidebar', () => {
  it('renders the visible navigation with functional create/search (R1)', () => {
    renderSidebar();
    expect(disabled('nav-create')).toBe(false);
    expect(disabled('nav-search')).toBe(false);
    expect(screen.getByTestId('nav-create').getAttribute('title')).toBe('Nueva conversación');
    // V2.4 R1: the primary action is labelled with its real name + shortcut.
    expect(screen.getByTestId('nav-create').textContent).toContain('Nueva conversación');
    expect(screen.getByTestId('nav-create').textContent).toContain('Ctrl+N');
    expect(screen.getByTestId('nav-search').textContent).toContain('Ctrl+K');
    expect(screen.getByTestId('nav-projects').textContent).toContain('Proyectos');
    expect(screen.getByTestId('nav-artifacts').textContent).toContain('Artefactos');
    expect(screen.getByTestId('nav-agents').textContent).toContain('Agentes');
    expect(screen.getByTestId('nav-tasks').textContent).toContain('Tareas programadas');
  });

  it('creates a conversation from the Crear button', () => {
    const { onCreateThread } = renderSidebar();
    fireEvent.click(screen.getByTestId('nav-create'));
    expect(onCreateThread).toHaveBeenCalledTimes(1);
  });

  it('opens the search modal from the Buscar item (B.4)', () => {
    const { onOpenSearch } = renderSidebar();
    fireEvent.click(screen.getByTestId('nav-search'));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('marks the current route with aria-current', () => {
    renderSidebar({ route: 'agents' });
    expect(screen.getByTestId('nav-agents').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('nav-projects').hasAttribute('aria-current')).toBe(false);
  });

  it('toggles the collapsed state through the top-row control', () => {
    const { onToggleCollapsed } = renderSidebar();
    const toggle = screen.getByTestId('sb-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
  });

  it('hosts the compact mode selector on the top row with accessible names', () => {
    const { onModeChange } = renderSidebar();
    const seg = screen.getByTestId('mode-seg');
    expect(seg.getAttribute('aria-label')).toBe('Modo');
    expect(seg.textContent).toBe('');
    // E1: two modes only — Work is no longer a selector entry.
    expect(screen.queryByTestId('mode-work')).toBeNull();
    expect(screen.getByTestId('mode-chat').getAttribute('aria-label')).toBe('Chat');
    expect(screen.getByTestId('mode-code').getAttribute('aria-label')).toBe('Code');
    expect(screen.getByTestId('mode-chat').getAttribute('title')).toBe('Chat');
    expect(screen.getByTestId('mode-chat').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('mode-code'));
    expect(onModeChange).toHaveBeenCalledWith('code');
  });

  it('renders the rail variant with only the fold control and no mode selector', () => {
    const { container } = renderSidebar({ state: 'rail' });
    expect(container.querySelector('.sb')?.classList.contains('col')).toBe(true);
    expect(screen.queryByTestId('mode-seg')).toBeNull();
    const toggle = screen.getByTestId('sb-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Mostrar navegación');
  });

  it('marks the hidden variant as inert for narrow windows', () => {
    const { container } = renderSidebar({ state: 'hidden' });
    const nav = container.querySelector('.sb');
    expect(nav?.classList.contains('hid')).toBe(true);
    expect(nav?.hasAttribute('inert')).toBe(true);
    expect(nav?.getAttribute('data-state')).toBe('hidden');
  });

  it('marks the overlay variant for narrow windows', () => {
    const { container } = renderSidebar({ state: 'over' });
    expect(container.querySelector('.sb')?.classList.contains('over')).toBe(true);
    expect(screen.getByTestId('mode-seg')).toBeTruthy();
    expect(screen.getByTestId('sb-toggle').getAttribute('aria-expanded')).toBe('true');
  });

  it('opens the More popup menu and navigates from it (V2.4)', () => {
    const { onNavigate } = renderSidebar();
    fireEvent.click(screen.getByTestId('nav-more'));
    expect(screen.getByTestId('nav-more').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('menu-pop').getAttribute('role')).toBe('menu');
    fireEvent.click(screen.getByTestId('menu-item-more-engines'));
    expect(onNavigate).toHaveBeenCalledWith('engines');
    expect(screen.getByTestId('nav-more').getAttribute('aria-expanded')).toBe('false');
  });

  it('shows the More menu shortcut hints (NAVEGACION.md §7)', () => {
    renderSidebar();
    fireEvent.click(screen.getByTestId('nav-more'));
    const plugins = screen.getByTestId('menu-item-more-plugins');
    const engines = screen.getByTestId('menu-item-more-engines');
    expect(plugins.textContent).toContain('Ctrl+Shift+P');
    expect(engines.textContent).toContain('Ctrl+Shift+E');
  });

  it('pins the current More section below the More button', () => {
    renderSidebar({ route: 'memory' });
    expect(screen.getByTestId('nav-more').getAttribute('aria-expanded')).toBe('false');
    const pinned = screen.getAllByTestId('nav-memory');
    expect(pinned.length).toBe(1);
    expect(pinned[0]?.getAttribute('aria-current')).toBe('page');
  });

  it('drives the real navigation history from the sidebar controls', () => {
    const { onBack, onForward } = renderSidebar({ canBack: true, canForward: true });
    fireEvent.click(screen.getByTestId('nav-back-sb'));
    fireEvent.click(screen.getByTestId('nav-forward-sb'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onForward).toHaveBeenCalledTimes(1);
  });

  it('disables the history controls at the boundaries', () => {
    renderSidebar({ canBack: false, canForward: false });
    expect(disabled('nav-back-sb')).toBe(true);
    expect(disabled('nav-forward-sb')).toBe(true);
  });

  it('opens the settings modal from the profile footer (R0-UX.3)', () => {
    const { onNavigate, onOpenSettings } = renderSidebar();
    const button = screen.getByTestId('nav-settings');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(button);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('opens the profile menu with settings and providers deep links (V2.4)', () => {
    const { onOpenSettings, onOpenSettingsProviders } = renderSidebar();
    const profile = screen.getByTestId('profile-btn');
    expect(profile.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(profile);
    expect(profile.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('menu-item-settings').textContent).toContain('Ctrl+,');
    fireEvent.click(screen.getByTestId('menu-item-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(profile);
    fireEvent.click(screen.getByTestId('menu-item-providers'));
    expect(onOpenSettingsProviders).toHaveBeenCalledTimes(1);
  });

  it('hides the providers profile item when the category is not visible', () => {
    renderSidebar({ onOpenSettingsProviders: null });
    fireEvent.click(screen.getByTestId('profile-btn'));
    expect(screen.queryByTestId('menu-item-providers')).toBeNull();
  });

  it('labels the conversation list section (V2.4 R1)', () => {
    const { container } = renderSidebar({ threads: [THREAD_A] });
    expect(container.querySelector('.sb-sec')?.textContent).toBe('Conversaciones');
  });

  it('hides the conversations group while no loose conversation exists', () => {
    // No conversations at all: the honest empty note, without a «Conversaciones» header.
    const empty = renderSidebar();
    expect(empty.container.querySelector('.sb-sec')).toBeNull();
    expect(screen.getByText('Todavía no hay conversaciones.')).toBeTruthy();
    empty.unmount();
    // A pinned-only list has no loose group either.
    renderSidebar({ threads: [threadSummary(THREAD_A.id, 'Primera charla', { pinned: true })] });
    expect(screen.queryByTestId('conversations-loose')).toBeNull();
    expect(screen.getByTestId('conversations-pinned')).toBeTruthy();
  });

  it('brings the conversations group back when a loose one appears', () => {
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          route="inicio"
          mode="chat"
          onModeChange={vi.fn()}
          state="open"
          onToggleCollapsed={vi.fn()}
          onNavigate={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenSettingsProviders={null}
          canBack={false}
          canForward={false}
          onBack={vi.fn()}
          onForward={vi.fn()}
          threads={[]}
          activeThreadId={null}
          liveThreadIds={new Set()}
          onOpenThread={vi.fn()}
          onCreateThread={vi.fn()}
          onOpenSearch={vi.fn()}
        />
      </I18nextProvider>,
    );
    expect(screen.queryByTestId('conversations-loose')).toBeNull();
    rerender(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          route="inicio"
          mode="chat"
          onModeChange={vi.fn()}
          state="open"
          onToggleCollapsed={vi.fn()}
          onNavigate={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenSettingsProviders={null}
          canBack={false}
          canForward={false}
          onBack={vi.fn()}
          onForward={vi.fn()}
          threads={[THREAD_A]}
          activeThreadId={null}
          liveThreadIds={new Set()}
          onOpenThread={vi.fn()}
          onCreateThread={vi.fn()}
          onOpenSearch={vi.fn()}
        />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('conversations-loose')).toBeTruthy();
  });

  it('announces the empty projects list honestly', () => {
    renderSidebar();
    expect(screen.getByText('Todavía no hay conversaciones.')).toBeTruthy();
  });

  it('stays quiet while the first thread load is in flight', () => {
    renderSidebar({ threads: null });
    expect(screen.queryByText('Todavía no hay conversaciones.')).toBeNull();
    expect(screen.queryByText('Sin coincidencias.')).toBeNull();
  });

  it('lists real conversations and opens them on click', () => {
    const { onOpenThread } = renderSidebar({ threads: [THREAD_A, THREAD_B] });
    expect(screen.getByTestId(`thread-${THREAD_A.id}`).textContent).toContain('Primera charla');
    expect(screen.getByTestId(`thread-${THREAD_B.id}`).textContent).toContain('Segunda');
    fireEvent.click(screen.getByTestId(`thread-${THREAD_B.id}`));
    expect(onOpenThread).toHaveBeenCalledWith(THREAD_B.id);
  });

  it('marks the active conversation with aria-current', () => {
    renderSidebar({ threads: [THREAD_A, THREAD_B], activeThreadId: THREAD_A.id });
    expect(screen.getByTestId(`thread-${THREAD_A.id}`).getAttribute('aria-current')).toBe('true');
    expect(screen.getByTestId(`thread-${THREAD_B.id}`).hasAttribute('aria-current')).toBe(false);
  });

  it('marks live conversations with the «Generando» dot (B.3)', () => {
    renderSidebar({ threads: [THREAD_A, THREAD_B], liveThreadIds: new Set([THREAD_A.id]) });
    const dot = screen.getByTestId(`thread-generating-${THREAD_A.id}`);
    expect(dot.classList.contains('dot')).toBe(true);
    expect(dot.classList.contains('run')).toBe(true);
    expect(dot.getAttribute('role')).toBe('status');
    expect(dot.getAttribute('aria-label')).toBe('Generando respuesta');
    // 0.0.16: the dot lives in the row's reserved right-edge slot (the menu's
    // space), beside the title button — never inside it.
    const row = screen.getByTestId(`thread-${THREAD_A.id}`).parentElement as HTMLElement;
    expect(row.classList.contains('cv-row')).toBe(true);
    expect(row.contains(dot)).toBe(true);
    expect(dot.parentElement?.classList.contains('cv-tail')).toBe(true);
    expect(screen.getByTestId(`thread-${THREAD_A.id}`).contains(dot)).toBe(false);
    expect(screen.queryByTestId(`thread-generating-${THREAD_B.id}`)).toBeNull();
  });

  it('renders no dot while no thread has a live run', () => {
    renderSidebar({ threads: [THREAD_A, THREAD_B] });
    expect(screen.queryByTestId(`thread-generating-${THREAD_A.id}`)).toBeNull();
  });

  it('shows the plain empty-list message (inline search is gone in B.4)', () => {
    renderSidebar({ threads: [] });
    expect(screen.getByText('Todavía no hay conversaciones.')).toBeTruthy();
    expect(screen.queryByText('Sin coincidencias.')).toBeNull();
  });
});
