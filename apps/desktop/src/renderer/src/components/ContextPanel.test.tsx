import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { ContextPanel, type ContextPanelProps } from './ContextPanel';

function renderPanel(overrides: Partial<ContextPanelProps> = {}) {
  const props: ContextPanelProps = {
    open: true,
    fullscreen: false,
    max: false,
    hasConversation: false,
    variant: 'ctx',
    onToggleMax: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  const result = render(
    <I18nextProvider i18n={i18n}>
      <ContextPanel {...props} />
    </I18nextProvider>,
  );
  return { ...result, props };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(cleanup);

describe('ContextPanel', () => {
  it('hides the panel with the hidden attribute when closed', () => {
    const { unmount } = renderPanel({ open: false });
    expect(screen.getByTestId('rp-panel').hasAttribute('hidden')).toBe(true);
    unmount();
    renderPanel({ open: true });
    expect(screen.getByTestId('rp-panel').hasAttribute('hidden')).toBe(false);
  });

  it('fills the workspace when explicitly opened in compact presentation', () => {
    const { unmount } = renderPanel();
    expect(screen.getByTestId('rp-panel').className).not.toContain('fullscreen');
    unmount();
    renderPanel({ fullscreen: true });
    expect(screen.getByTestId('rp-panel').className).toContain('fullscreen');
    expect(screen.getByTestId('rp-max-btn').hasAttribute('hidden')).toBe(true);
  });

  it('renders the faithful title and the panel controls', () => {
    renderPanel();
    expect(screen.getByText('Contexto y uso')).toBeDefined();
    expect(screen.getByTestId('rp-max-btn').getAttribute('aria-label')).toBe('Maximizar panel');
    expect(screen.getByTestId('rp-close-btn').getAttribute('aria-label')).toBe('Cerrar panel');
  });

  it('asks the owner to toggle maximize and close', () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByTestId('rp-max-btn'));
    expect(props.onToggleMax).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('rp-close-btn'));
    expect(props.onClose).toHaveBeenCalled();
  });

  it('prompts to open a conversation when none is active', () => {
    renderPanel({ hasConversation: false });
    expect(screen.getByTestId('context-structure').textContent).toContain(
      'Abre una conversación para ver su contexto.',
    );
  });

  it('shows distinct context and memory sections for an active conversation', () => {
    renderPanel({ hasConversation: true });
    expect(screen.getByTestId('context-memories')).toBeTruthy();
    expect(screen.getByTestId('context-usage')).toBeTruthy();
  });
});

describe('ContextPanel (code variant)', () => {
  it('switches the head to the seven faithful code tabs with Files selected', () => {
    renderPanel({ variant: 'code' });
    for (const id of ['files', 'search', 'git', 'diff', 'browser', 'servers', 'ckpt']) {
      expect(screen.getByTestId(`rp-code-tab-${id}`)).toBeTruthy();
    }
    expect(screen.getByTestId('rp-code-tab-files').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText('Contexto y uso')).toBeNull();
  });

  it('selects a code tab on click', () => {
    renderPanel({ variant: 'code' });
    fireEvent.click(screen.getByTestId('rp-code-tab-servers'));
    expect(screen.getByTestId('rp-code-tab-servers').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('rp-code-tab-files').getAttribute('aria-selected')).toBe('false');
  });

  it('moves through the code tabs with arrows, Home and End', () => {
    renderPanel({ variant: 'code' });
    const list = screen.getByRole('tablist');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(screen.getByTestId('rp-code-tab-search').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(list, { key: 'End' });
    expect(screen.getByTestId('rp-code-tab-ckpt').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(screen.getByTestId('rp-code-tab-files').getAttribute('aria-selected')).toBe('true');
  });

  it('renders a different body and disabled controls for each Code tab', () => {
    renderPanel({ variant: 'code' });
    for (const id of ['files', 'search', 'git', 'diff', 'browser', 'servers', 'ckpt']) {
      fireEvent.click(screen.getByTestId(`rp-code-tab-${id}`));
      const body = screen.getByTestId(`code-panel-${id}`);
      expect(body.querySelector(':is(button, input, textarea):not([disabled])')).toBeNull();
      expect(body.textContent?.trim()).not.toBe('');
    }
  });
});

describe('ContextPanel (context inside Code, UX-07)', () => {
  it('shows the context, not the files, when the context button asks for it', () => {
    renderPanel({ variant: 'code', codeTabRequest: { tab: 'ctx', nonce: 1 }, hasConversation: true });
    expect(screen.getByTestId('context-structure')).toBeTruthy();
    expect(screen.queryByTestId('code-panel-files')).toBeNull();
    fireEvent.click(screen.getByTestId('rp-code-tab-files'));
    expect(screen.queryByTestId('rp-code-tab-ctx')).toBeNull();
  });
});
