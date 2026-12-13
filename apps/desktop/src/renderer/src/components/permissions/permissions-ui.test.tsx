// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS_SET_SETTINGS_METHOD } from '@cas/protocol';
import { i18n, initI18n } from '@cas/ui';
import { LegacyAccessNotice } from './LegacyAccessNotice';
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
  effective: { mode: 'manual', rules: { allow: [], ask: [], deny: [] } },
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
    fireEvent.change(select, { target: { value: 'acceptEdits' } });
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(PERMISSIONS_SET_SETTINGS_METHOD, { scope: 'global', layer: { mode: 'acceptEdits' } }, expect.anything()),
    );
    expect(screen.getByTestId('perm-effective-mode').textContent).toBe('Manual');
  });

  it('says so when a widening was not confirmed', async () => {
    show(<ModePill client={fakeClient(true)} projectId={null} agentId={null} />);
    fireEvent.click(await screen.findByTestId('cmp-mode'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Acceso completo/ }));
    await waitFor(() => expect(screen.getByTestId('cmp-mode').getAttribute('title')).toContain('No se guardó'));
  });

  it('saves typed rules, one per line, and points out what is not a rule', async () => {
    const client = fakeClient();
    show(<PermissionSettings client={client} projects={[]} agents={[]} />);
    const deny = await screen.findByTestId('perm-rules-global-deny');
    fireEvent.change(deny, { target: { value: 'git push' } });
    fireEvent.blur(deny);
    expect(screen.getByRole('alert').textContent).toContain('git push');
    fireEvent.change(deny, { target: { value: 'Terminal(git push *)\nEdit' } });
    fireEvent.blur(deny);
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(PERMISSIONS_SET_SETTINGS_METHOD, { scope: 'global', layer: { rules: { deny: ['Terminal(git push *)', 'Edit'] } } }, expect.anything()),
    );
  });

  it('offers full access once where the old mode was, and never turns it on by itself', async () => {
    const legacy = { ...answer, global: { mode: 'acceptEdits', legacyFullAccess: true } };
    const request = vi.fn(async (method: string) => (method === PERMISSIONS_SET_SETTINGS_METHOD ? { layer: {} } : legacy));
    show(<LegacyAccessNotice client={{ request }} projectId={null} agentId={null} />);
    await screen.findByTestId('legacy-access-notice');
    expect(request).not.toHaveBeenCalledWith(PERMISSIONS_SET_SETTINGS_METHOD, expect.anything(), expect.anything());
    fireEvent.click(screen.getByTestId('legacy-enable'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(PERMISSIONS_SET_SETTINGS_METHOD, { scope: 'global', layer: { mode: 'bypass' } }, expect.anything()),
    );
  });
});
