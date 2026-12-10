import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { SidebarState } from '../sidebarState';
import { TopBar } from './TopBar';

function renderTopBar(
  overrides: {
    mode?: 'chat' | 'work' | 'code';
    sidebarState?: SidebarState;
    onModeChange?: (mode: 'chat' | 'work' | 'code') => void;
    onToggleSidebar?: () => void;
    context?: ReactNode;
  } = {},
) {
  const onModeChange = overrides.onModeChange ?? vi.fn();
  const onToggleSidebar = overrides.onToggleSidebar ?? vi.fn();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <TopBar
        mode={overrides.mode ?? 'chat'}
        onModeChange={onModeChange}
        sidebarState={overrides.sidebarState ?? 'open'}
        onToggleSidebar={onToggleSidebar}
        context={overrides.context}
      />
    </I18nextProvider>,
  );
  return { ...result, onModeChange, onToggleSidebar };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TopBar', () => {
  it('renders no brand mark and no controls while the sidebar is open (R0-UX.2)', () => {
    const { container } = renderTopBar();
    expect(container.querySelector('.brand')).toBeNull();
    expect(container.querySelector('header svg')).toBeNull();
    expect(screen.queryByTestId('mode-seg')).toBeNull();
    expect(screen.queryByTestId('sb-toggle-header')).toBeNull();
    expect(screen.queryByTestId('theme-toggle')).toBeNull();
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
    const back = screen.getByLabelText('Atrás');
    expect(back.hasAttribute('disabled')).toBe(true);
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
    const { onModeChange } = renderTopBar({ mode: 'work', sidebarState: 'hidden' });
    expect(screen.getByTestId('mode-work').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('mode-chat').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('mode-code').getAttribute('aria-label')).toBe('Code');
    fireEvent.click(screen.getByTestId('mode-code'));
    expect(onModeChange).toHaveBeenCalledWith('code');
  });

  it('toggles the sidebar from the top bar fold control', () => {
    const { onToggleSidebar } = renderTopBar({ sidebarState: 'hidden' });
    fireEvent.click(screen.getByTestId('sb-toggle-header'));
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it('renders the contextual slot between the nav controls and the mode fallback', () => {
    const { container } = renderTopBar({
      sidebarState: 'hidden',
      context: <span data-testid="ctx-slot">Título de la conversación</span>,
    });
    const left = container.querySelector('.tb-left');
    expect(left?.textContent).toContain('Título de la conversación');
    const children = [...(left?.children ?? [])];
    const hasTestId = (child: Element, testId: string): boolean =>
      child.getAttribute('data-testid') === testId ||
      child.querySelector(`[data-testid="${testId}"]`) !== null;
    const ctxIndex = children.findIndex((child) => hasTestId(child, 'ctx-slot'));
    const segIndex = children.findIndex((child) => hasTestId(child, 'mode-seg'));
    expect(ctxIndex).toBeGreaterThanOrEqual(0);
    expect(segIndex).toBeGreaterThan(ctxIndex);
  });

  it('keeps the native-controls spacer on the right', () => {
    const { container } = renderTopBar();
    expect(container.querySelector('.tb-right .wc-spacer')).toBeTruthy();
  });
});
