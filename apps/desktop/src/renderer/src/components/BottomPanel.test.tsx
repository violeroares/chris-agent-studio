import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { BottomPanel, type BottomPanelProps } from './BottomPanel';

function renderPanel(overrides: Partial<BottomPanelProps> = {}) {
  const props: BottomPanelProps = {
    open: true,
    tab: 'terminal',
    max: false,
    onTabChange: vi.fn(),
    onToggleMax: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  const result = render(
    <I18nextProvider i18n={i18n}>
      <BottomPanel {...props} />
    </I18nextProvider>,
  );
  return { ...result, props };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(cleanup);

describe('BottomPanel', () => {
  it('hides the panel with the hidden attribute when closed', () => {
    const { unmount } = renderPanel({ open: false });
    expect(screen.getByTestId('bp-panel').hasAttribute('hidden')).toBe(true);
    unmount();
    renderPanel({ open: true });
    expect(screen.getByTestId('bp-panel').hasAttribute('hidden')).toBe(false);
  });

  it('renders the six faithful tabs in prototype order with roving tabindex', () => {
    renderPanel({ tab: 'logs' });
    const labels = ['terminal', 'jobs', 'logs', 'proc', 'tests', 'diag'].map(
      (id) => screen.getByTestId(`bp-tab-${id}`).textContent,
    );
    expect(labels).toEqual(['Terminal', 'Trabajos', 'Registros', 'Procesos', 'Pruebas', 'Diagnóstico']);
    expect(screen.getByTestId('bp-tab-logs').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('bp-tab-logs').getAttribute('tabindex')).toBe('0');
    expect(screen.getByTestId('bp-tab-terminal').getAttribute('tabindex')).toBe('-1');
  });

  it('asks the owner to change the tab when one is clicked', () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByTestId('bp-tab-tests'));
    expect(props.onTabChange).toHaveBeenCalledWith('tests');
  });

  it('moves right and wraps left through the tabs', () => {
    const first = renderPanel({ tab: 'terminal' });
    const list = screen.getByRole('tablist');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(first.props.onTabChange).toHaveBeenLastCalledWith('jobs');
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(first.props.onTabChange).toHaveBeenLastCalledWith('diag');
    first.unmount();
    const last = renderPanel({ tab: 'diag' });
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(last.props.onTabChange).toHaveBeenLastCalledWith('terminal');
  });

  it('jumps to the first and last tab with Home and End', () => {
    const { props } = renderPanel({ tab: 'jobs' });
    const list = screen.getByRole('tablist');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(props.onTabChange).toHaveBeenLastCalledWith('terminal');
    fireEvent.keyDown(list, { key: 'End' });
    expect(props.onTabChange).toHaveBeenLastCalledWith('diag');
  });

  it('exposes the maximize control with its pressed state and label', () => {
    const { props, unmount } = renderPanel();
    const button = screen.getByTestId('bp-max-btn');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Maximizar panel');
    fireEvent.click(button);
    expect(props.onToggleMax).toHaveBeenCalled();
    unmount();
    renderPanel({ max: true });
    expect(screen.getByTestId('bp-max-btn').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('bp-max-btn').getAttribute('aria-label')).toBe('Restaurar panel');
  });

  it('closes through the dedicated close control', () => {
    const { props } = renderPanel();
    const button = screen.getByTestId('bp-close-btn');
    expect(button.getAttribute('aria-label')).toBe('Cerrar panel');
    fireEvent.click(button);
    expect(props.onClose).toHaveBeenCalled();
  });

  it('shows the honest empty state, never simulated content', () => {
    renderPanel({ tab: 'terminal' });
    expect(screen.getByTestId('bottom-panel-terminal').textContent).toContain(
      'No hay terminal conectada.',
    );
    expect(screen.getByRole('textbox', { name: 'Comando' })).toHaveProperty('disabled', true);
    expect(screen.queryByText(/PS C:/)).toBeNull();
  });
});