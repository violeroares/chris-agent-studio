import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { APPEARANCE_PREFS_DEFAULTS, type AppearancePrefs } from '../appearance';
import { SettingsModal } from './SettingsModal';
import type { ProvidersClient } from './ProvidersCategory';

interface RenderOverrides {
  themePreference?: 'light' | 'dark' | 'auto';
  onThemeChange?: (preference: 'light' | 'dark' | 'auto') => void;
  appearance?: Partial<AppearancePrefs>;
  onAppearanceChange?: (patch: Partial<AppearancePrefs>) => void;
  onResetAppearance?: () => void;
  onClose?: () => void;
  client?: ProvidersClient | null;
}

function renderModal(overrides: RenderOverrides = {}) {
  const onThemeChange = overrides.onThemeChange ?? vi.fn();
  const onAppearanceChange = overrides.onAppearanceChange ?? vi.fn();
  const onResetAppearance = overrides.onResetAppearance ?? vi.fn();
  const onClose = overrides.onClose ?? vi.fn();
  const appearance: AppearancePrefs = { ...APPEARANCE_PREFS_DEFAULTS, ...overrides.appearance };
  const result = render(
    <I18nextProvider i18n={i18n}>
      <SettingsModal
        themePreference={overrides.themePreference ?? 'light'}
        onThemeChange={onThemeChange}
        appearance={appearance}
        onAppearanceChange={onAppearanceChange}
        onResetAppearance={onResetAppearance}
        onClose={onClose}
        client={overrides.client ?? null}
      />
    </I18nextProvider>,
  );
  return { ...result, onThemeChange, onAppearanceChange, onResetAppearance, onClose, appearance };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SettingsModal', () => {
  it('renders the dialog over a dimmed background with its own header', () => {
    renderModal();
    const dialog = screen.getByTestId('settings-modal');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('settings-title');
    expect(document.getElementById('settings-title')?.textContent).toBe('Configuración');
    expect(screen.getByTestId('settings-scrim')).toBeTruthy();
    expect(screen.getByTestId('settings-close').getAttribute('aria-label')).toBe('Cerrar');
  });

  it('lists the appearance and providers categories and selects appearance', () => {
    renderModal();
    const tab = screen.getByTestId('set-cat-appearance');
    expect(tab.textContent).toBe('Apariencia');
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('set-cat-providers').textContent).toBe('Proveedores y modelos');
    const select = screen.getByTestId('settings-category-select') as HTMLSelectElement;
    expect(select.value).toBe('appearance');
    expect(select.options).toHaveLength(2);
  });

  it('switches to the providers category and renders its content (R1)', () => {
    renderModal({ client: null });
    fireEvent.click(screen.getByTestId('set-cat-providers'));
    // Appearance controls leave the panel and the providers category reports
    // the missing client honestly instead of faking data.
    expect(screen.queryByTestId('theme-light')).toBeNull();
    expect(screen.getByTestId('providers-category')).toBeTruthy();
    expect(screen.getByText('Sin conexión con el servicio principal.')).toBeTruthy();
  });

  it('renders the appearance sections with name and description rows', () => {
    renderModal();
    expect(screen.getByTestId('settings-cat-title').textContent).toBe('Apariencia');
    expect(screen.getByTestId('group-general').querySelector('h4')?.textContent).toBe('General');
    expect(screen.getByTestId('group-accessibility').querySelector('h4')?.textContent).toBe('Accesibilidad');
    expect(screen.getByTestId('group-code').querySelector('h4')?.textContent).toBe('Código');
    expect(screen.getByTestId('row-theme').querySelector('.set-row-desc')?.textContent).toBe(
      'Claro, oscuro o igual que el sistema.',
    );
    expect(screen.getByTestId('row-zoom').querySelector('.set-row-name')?.textContent).toBe(
      'Zoom de la aplicación',
    );
  });

  it('closes from the header button', () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByTestId('settings-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes from the Escape key', () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(screen.getByTestId('settings-modal'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('focuses the dialog on mount and restores focus to the opener on unmount', () => {
    const opener = document.createElement('button');
    opener.textContent = 'opener';
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const { unmount } = renderModal();
    expect(document.activeElement).toBe(screen.getByTestId('settings-modal'));

    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('traps Tab between the first and the last control', () => {
    renderModal();
    const dialog = screen.getByTestId('settings-modal');
    const items = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not([disabled]), select, [tabindex="0"]'),
    );
    const first = items[0] as HTMLElement;
    const last = items[items.length - 1] as HTMLElement;
    expect(first.getAttribute('data-testid')).toBe('settings-close');

    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('offers the three theme options with the active one pressed', () => {
    renderModal({ themePreference: 'auto' });
    expect(screen.getByTestId('theme-light').textContent).toContain('Claro');
    expect(screen.getByTestId('theme-dark').textContent).toContain('Oscuro');
    expect(screen.getByTestId('theme-auto').textContent).toContain('Sistema');
    expect(screen.getByTestId('theme-auto').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('theme-light').getAttribute('aria-pressed')).toBe('false');
  });

  it('reports theme changes', () => {
    const { onThemeChange } = renderModal();
    fireEvent.click(screen.getByTestId('theme-dark'));
    expect(onThemeChange).toHaveBeenCalledWith('dark');
  });

  it('reflects and reports the interface font preference', () => {
    const { onAppearanceChange } = renderModal({ appearance: { uiFont: 'serif' } });
    const select = screen.getByTestId('font-ui') as HTMLSelectElement;
    expect(select.value).toBe('serif');
    fireEvent.change(select, { target: { value: 'system' } });
    expect(onAppearanceChange).toHaveBeenCalledWith({ uiFont: 'system' });
  });

  it('reports the response font preference with its honest R1 description', () => {
    const { onAppearanceChange } = renderModal();
    fireEvent.change(screen.getByTestId('font-response'), { target: { value: 'serif' } });
    expect(onAppearanceChange).toHaveBeenCalledWith({ responseFont: 'serif' });
    expect(screen.getAllByText('Se aplicará cuando existan conversaciones (R1).')).toHaveLength(2);
  });

  it('offers the six zoom presets and reports the selection', () => {
    const { onAppearanceChange } = renderModal();
    const select = screen.getByTestId('zoom-select') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      '80 %',
      '90 %',
      '100 %',
      '110 %',
      '125 %',
      '150 %',
    ]);
    expect(select.value).toBe('100');
    fireEvent.change(select, { target: { value: '125' } });
    expect(onAppearanceChange).toHaveBeenCalledWith({ zoom: 125 });
  });

  it('reports the conversation width segment with its honest R1 description', () => {
    const { onAppearanceChange } = renderModal();
    expect(screen.getByTestId('chat-width-normal').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('chat-width-wide'));
    expect(onAppearanceChange).toHaveBeenCalledWith({ chatWidth: 'wide' });
  });

  it('reports the motion and contrast segments', () => {
    const { onAppearanceChange } = renderModal();
    expect(screen.getByTestId('motion-system').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('motion-reduced'));
    expect(onAppearanceChange).toHaveBeenCalledWith({ motion: 'reduced' });
    expect(screen.getByTestId('contrast-system').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('contrast-high'));
    expect(onAppearanceChange).toHaveBeenCalledWith({ contrast: 'high' });
  });

  it('reports the code font and size with the typography preview and R9 note', () => {
    const { onAppearanceChange } = renderModal();
    fireEvent.change(screen.getByTestId('font-code'), { target: { value: 'consolas' } });
    expect(onAppearanceChange).toHaveBeenCalledWith({ codeFont: 'consolas' });
    const size = screen.getByTestId('code-size-select') as HTMLSelectElement;
    expect(size.value).toBe('13');
    fireEvent.change(size, { target: { value: '16' } });
    expect(onAppearanceChange).toHaveBeenCalledWith({ codeFontSize: 16 });
    expect(screen.getByTestId('type-preview').textContent).toContain('El veloz murciélago hindú');
    expect(screen.getByText('Se aplicará en la interfaz del modo Code (R9).')).toBeTruthy();
  });

  it('offers the appearance reset action', () => {
    const { onResetAppearance } = renderModal();
    fireEvent.click(screen.getByTestId('appearance-reset'));
    expect(onResetAppearance).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('appearance-reset').textContent).toBe('Restablecer apariencia');
  });
});
