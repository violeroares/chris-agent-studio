import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { Route } from '../routes';
import { PlaceholderPage } from './PlaceholderPage';

const ILLUSTRATED: readonly Route[] = [
  'projects',
  'artifacts',
  'agents',
  'tasks',
  'plugins',
  'skills',
  'engines',
  'memory',
];

function renderPage(route: Route) {
  return render(
    <I18nextProvider i18n={i18n}>
      <PlaceholderPage route={route} />
    </I18nextProvider>,
  );
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
});

describe('PlaceholderPage', () => {
  it('renders an original illustration and the honest note per section', () => {
    for (const route of ILLUSTRATED) {
      const { container, unmount } = renderPage(route);
      expect(container.querySelector(`[data-testid="page-${route}"]`)).toBeTruthy();
      expect(container.querySelector('svg.ill')).toBeTruthy();
      expect(screen.getByText('Disponible en una etapa posterior del desarrollo.')).toBeTruthy();
      unmount();
    }
  });

  it('uses a distinct illustration per section', () => {
    const paths = ILLUSTRATED.map((route) => {
      const { container, unmount } = renderPage(route);
      const path = container.querySelector('svg.ill')?.innerHTML ?? '';
      unmount();
      return path;
    });
    expect(new Set(paths).size).toBe(ILLUSTRATED.length);
  });

  it('renders nothing for the welcome route', () => {
    const { container: homeContainer, unmount: unmountHome } = renderPage('inicio');
    expect(homeContainer.firstChild).toBeNull();
    unmountHome();
  });
});
