import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { ConnectionError } from './ConnectionError';

function renderPanel(props: Partial<React.ComponentProps<typeof ConnectionError>> = {}) {
  const onReconnect = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <ConnectionError kind="disconnected" detail={null} onReconnect={onReconnect} {...props} />
    </I18nextProvider>,
  );
  return { onReconnect };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
});

describe('ConnectionError (H03)', () => {
  it('shows the lost-connection title for a disconnected session', () => {
    renderPanel();
    expect(screen.getByTestId('connection-error')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(
      'Conexión con el servicio principal perdida',
    );
  });

  it('shows the failed-connection title for a boot error', () => {
    renderPanel({ kind: 'error' });
    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudo conectar con el servicio principal',
    );
  });

  it('shows the failure detail when present and omits it otherwise', () => {
    renderPanel({ detail: 'core host exited (code 1)' });
    expect(screen.getByText('core host exited (code 1)')).toBeTruthy();
    cleanup();
    renderPanel({ detail: null });
    expect(screen.queryByText('core host exited (code 1)')).toBeNull();
  });

  it('explains that nothing is replayed automatically', () => {
    renderPanel();
    expect(screen.getByText(/se repite automáticamente/i)).toBeTruthy();
  });

  it('offers the explicit reconnect action', () => {
    const { onReconnect } = renderPanel();
    const button = screen.getByTestId('connection-reconnect');
    expect(button.textContent).toBe('Reconectar');
    fireEvent.click(button);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});