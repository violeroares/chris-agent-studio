// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS_SET_SETTINGS_METHOD } from '@cas/protocol';
import { i18n, initI18n } from '@cas/ui';
import { ModePill } from './ModePill';
import { PermissionSettings } from './PermissionSettings';

afterEach(cleanup);
beforeAll(async () => {
  await initI18n('es');
});
const show = (node: React.ReactElement) => render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);

const answer = {
  global: {},
  project: {},
  agent: {},
  effective: { mode: 'ask', read: 'ask', write: 'ask', command_read: 'ask', command: 'ask' },
};

function fakeClient(refuse = false) {
  const request = vi.fn(async (method: string) => {
    if (method !== PERMISSIONS_SET_SETTINGS_METHOD) return answer;
    if (refuse) throw new Error('not confirmed');
    return { layer: {} };
  });
  return { request };
}

describe('permission interface', () => {
  it('saves one layer per change and shows the effective value the Core Host sends', async () => {
    const client = fakeClient();
    show(<PermissionSettings client={client} projects={[]} agents={[]} />);
    const select = screen.getByRole('combobox', { name: 'Modo · Global' });
    await waitFor(() => expect(select).toHaveProperty('disabled', false));
    fireEvent.change(select, { target: { value: 'develop' } });
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(PERMISSIONS_SET_SETTINGS_METHOD, { scope: 'global', layer: { mode: 'develop' } }, expect.anything()),
    );
    expect(screen.getByTestId('perm-effective-mode').textContent).toBe('Preguntar siempre');
  });

  it('says so when a widening was not confirmed', async () => {
    show(<ModePill client={fakeClient(true)} projectId={null} agentId={null} />);
    fireEvent.click(await screen.findByTestId('cmp-mode'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Acceso completo/ }));
    await waitFor(() => expect(screen.getByTestId('cmp-mode').getAttribute('title')).toContain('No se guardó'));
  });
});
