import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { ALL_NAV_ITEMS, type Route } from '../routes';
import { ProjectedPage, type ProjectedPageProps } from './ProjectedPage';

beforeAll(async () => { await initI18n('es'); });
afterEach(cleanup);

function show(route: Exclude<Route, 'inicio'>, props: Partial<ProjectedPageProps> = {}) {
  return render(
    <I18nextProvider i18n={i18n}>
      <ProjectedPage route={route} openProviders={vi.fn()} openSearch={vi.fn()} {...props} />
    </I18nextProvider>,
  );
}

const tab = (name: string | RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

describe('projected pages', () => {
  it.each(ALL_NAV_ITEMS.filter(item => item.route !== 'inicio'))('renders $route from the navigation registry', ({ route }) => {
    if (route === 'inicio') throw new Error('Unexpected home route');
    show(route);
    expect(screen.getByTestId(`projected-page-${route}`)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByText('Disponible en una etapa posterior del desarrollo.')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\b(v24_|projected[A-Z]|ws[A-Z])/);
  });

  it('opens Skills within the Plugins navigation', () => {
    show('skills');
    expect(screen.getByRole('tab', { name: 'Skills' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'Agregar skill' })).toHaveProperty('disabled', true);
  });

  it('gives every Plugins tab its own composition', () => {
    show('plugins');
    const signatures = new Set<string>();
    for (const name of ['Activos', 'Disponibles', 'Servidores MCP', 'Plugins', 'Skills', 'Hooks', 'Extensiones']) {
      tab(name);
      signatures.add(screen.getByRole('tabpanel').innerHTML.replace(/ id="[^"]*"/g, ''));
    }
    expect(signatures.size).toBe(7);
  });

  it('lists configured providers and cached models without presenting them as detected engines', async () => {
    const providerId = 'prv_00000000000000000000000001';
    const request = vi.fn(async (method: string) => method === 'providers.list' ? {
      providers: [{
        id: providerId, name: 'Local test endpoint', baseUrl: 'http://localhost:1234',
        kind: 'openai-compatible', location: 'local', credentialId: null, credentialHint: null,
        enabled: true, settings: {}, createdAt: '2026-12-11T00:00:00Z', updatedAt: '2026-12-11T00:00:00Z',
      }],
    } : {
      models: [{
        id: 'test-model', providerId, displayName: 'Cached test model', contextWindow: null, maxOutputTokens: null,
        contextWindowOverride: null, maxOutputTokensOverride: null, capabilities: [], source: 'provider_api',
      }],
    });
    show('engines', { client: { request } });
    expect(screen.getByText('La detección de motores externos aún no está disponible.')).toBeTruthy();
    expect(screen.queryByText('Local test endpoint')).toBeNull();
    tab('Proveedores y modelos');
    expect(await screen.findByText('Local test endpoint')).toBeTruthy();
    tab('Modelos');
    const modelPanel = within(screen.getByRole('tabpanel'));
    expect(modelPanel.getByText('Cached test model')).toBeTruthy();
    expect(modelPanel.getByText(/No informado.*/, { selector: '.s span:last-child' })).toBeTruthy();
    fireEvent.click(modelPanel.getByRole('button', { name: 'En memoria' }));
    expect(modelPanel.queryByText('Cached test model')).toBeNull();
    expect(request).toHaveBeenCalledWith('models.list', {});
  });

  it('opens an independent project view with an empty board and a disabled composer', () => {
    show('projects');
    fireEvent.click(screen.getByRole('button', { name: 'Ver vista del proyecto' }));
    expect(screen.getByTestId('project-detail')).toBeTruthy();
    expect(screen.getByText('Sin hilos en esta columna.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Mensaje' })).toHaveProperty('disabled', true);
    tab('Detalles del proyecto');
    expect(screen.getByRole('heading', { name: 'Carpetas' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('project-back'));
    expect(screen.queryByTestId('project-detail')).toBeNull();
  });

  it.each([
    ['projects', 'Nuevo proyecto', 'dialog-new-project', 'Crear proyecto'],
    ['tasks', 'Nueva tarea', 'dialog-new-task', 'Crear tarea'],
    ['plugins', 'Agregar', 'dialog-add-mcp', 'Agregar'],
  ] as const)('%s opens its form, never submits it and closes with Escape', (route, opener, testId, submit) => {
    show(route);
    const button = screen.getAllByRole('button', { name: opener })[0]!;
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByTestId(testId);
    expect(within(dialog).getByRole('button', { name: submit, hidden: true })).toHaveProperty('disabled', true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByTestId(testId)).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('opens entity details in the right panel instead of expanding them inline', () => {
    const openDetail = vi.fn();
    show('agents', { openDetail });
    fireEvent.click(screen.getByTestId('new-agent'));
    expect(openDetail).toHaveBeenCalledWith('agent');
  });

  it('offers the four approval views, including the permission matrix', () => {
    show('approvals');
    tab('Permisos por proyecto y agente');
    expect(screen.getByTestId('permission-matrix')).toBeTruthy();
  });
});
