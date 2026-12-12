import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { ModelRef, ThreadSummary } from '@cas/protocol';
import { SearchModal, type SearchModalProps } from './SearchModal';

/** One clock reading: conversations of the same age must not be ordered by when each was built. */
const NOW = Date.now();

function ago(minutes: number): string {
  return new Date(NOW - minutes * 60_000).toISOString();
}

let counter = 0;

function thread(title: string, overrides: Partial<ThreadSummary> = {}): ThreadSummary {
  counter += 1;
  return {
    id: `thr_${String(counter).padStart(25, '0')}`,
    title,
    mode: 'chat',
    status: 'active',
    createdAt: ago(600),
    updatedAt: ago(600),
    lastMessageAt: null,
    ...overrides,
  };
}

function renderSearch(overrides: Partial<SearchModalProps> = {}) {
  const props: SearchModalProps = {
    threads: [],
    recentIds: [],
    query: '',
    phase: 'ready',
    results: [],
    contents: new Map(),
    modelRefs: new Map(),
    modelNames: new Map(),
    themeIsDark: false,
    onQueryChange: vi.fn(),
    onOpenThread: vi.fn(),
    onNewChat: vi.fn(),
    onNewAgent: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenProviders: vi.fn(),
    onCycleTheme: vi.fn(),
    onClose: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  };
  const result = render(
    <I18nextProvider i18n={i18n}>
      <SearchModal {...props} />
    </I18nextProvider>,
  );
  return { ...result, props };
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SearchModal (B.4)', () => {
  it('shows recents and quick actions without a query', () => {
    const a = thread('Primera');
    const b = thread('Segunda', { lastMessageAt: ago(5) });
    const c = thread('Tercera');
    renderSearch({ threads: [a, b, c], recentIds: [b.id] });
    const rows = screen.getAllByRole('option');
    // 3 recents, 5 real actions and 1 projected action.
    expect(rows).toHaveLength(9);
    expect(rows[0]?.textContent).toContain('Segunda');
    expect(rows[0]?.textContent).toContain('hace 5 min');
    expect(rows[1]?.textContent).toContain('Primera');
    expect(rows[3]?.textContent).toContain('Nueva conversación');
    expect(rows[3]?.textContent).toContain('Ctrl+N');
    expect(rows[4]?.textContent).toContain('Abrir Configuración');
    expect(rows[5]?.textContent).toContain('Proveedores y modelos');
    expect(rows[6]?.textContent).toContain('Cambiar tema');
    expect(rows.at(-1)?.getAttribute('aria-disabled')).toBe('true');
    expect(rows.at(-2)?.textContent).toContain('Nuevo agente');
    expect(rows.at(-2)?.getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByText('Recientes')).toBeDefined();
    expect(screen.getByText('Acciones rápidas')).toBeDefined();
  });

  it('caps recents at 5 in Todo and shows up to 20 in Conversaciones', () => {
    const threads = Array.from({ length: 7 }, (_, index) => thread(`Charla ${String(index + 1)}`));
    renderSearch({ threads });
    expect(screen.getAllByRole('option')).toHaveLength(11); // 5 recents + 6 actions
    fireEvent.click(screen.getByTestId('search-cat-convs'));
    expect(screen.getAllByRole('option')).toHaveLength(7);
  });

  it('exposes all projected categories without showing conversation results in them', () => {
    const result = thread('Proyecto de prueba');
    renderSearch({ query: 'Proyecto', phase: 'ready', results: [result] });
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    expect(screen.getByText('Proyecto', { selector: 'mark' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('search-cat-projects'));
    expect(screen.queryByRole('option')).toBeNull();
    expect(screen.getByTestId('search-empty-results')).toBeTruthy();
  });

  it('focuses the input, closes on Escape and restores the opener focus', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount, props } = renderSearch();
    expect(document.activeElement).toBe(screen.getByTestId('search-input'));
    fireEvent.keyDown(screen.getByTestId('search-modal'), { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('navigates rows with arrows (wrapping) and opens the active row with Enter', () => {
    const threads = [thread('Uno'), thread('Dos'), thread('Tres')];
    const first = renderSearch({ threads });
    const input = screen.getByTestId('search-input');
    // Wrap upward from the first row lands on the last action row (the disabled projected one).
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe('gs-o7');
    first.unmount();
    cleanup();
    const second = renderSearch({ threads });
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'ArrowDown' });
    expect(screen.getByTestId('search-input').getAttribute('aria-activedescendant')).toBe('gs-o1');
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'ArrowDown' });
    expect(screen.getByTestId('search-row-2').className).toContain('on');
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'Enter' });
    expect(second.props.onOpenThread).toHaveBeenCalledWith(threads[2]?.id);
    expect(second.props.onClose).toHaveBeenCalledTimes(1);
  });

  it('moves from the input to the categories with Tab and switches with arrows', () => {
    renderSearch({ threads: [thread('Uno')] });
    const input = screen.getByTestId('search-input');
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByTestId('search-cat-all'));
    fireEvent.keyDown(screen.getByTestId('search-cat-all'), { key: 'ArrowRight' });
    expect(screen.getByTestId('search-cat-convs').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByTestId('search-cat-convs'), { key: 'Tab' });
    expect(document.activeElement).toBe(input);
  });

  it('groups results with the total count, offers Ver todo over five and the chip count', () => {
    const results = Array.from({ length: 7 }, (_, index) => thread(`Plan ${String(index + 1)}`));
    renderSearch({ query: 'plan', phase: 'ready', results });
    expect(screen.getAllByRole('option')).toHaveLength(5);
    expect(screen.getByTestId('search-view-all')).toBeDefined();
    expect(screen.getByTestId('search-cat-count').textContent).toBe('7');
    fireEvent.click(screen.getByTestId('search-view-all'));
    expect(screen.getAllByRole('option')).toHaveLength(7);
  });
  it('highlights title matches, snippets content matches and shows the model name', () => {
    const ref: ModelRef = { providerId: 'prv_1', modelId: 'm1' };
    const a = thread('Un plan claro', { lastMessageAt: ago(5) });
    const b = thread('Otro tema');
    renderSearch({
      query: 'plan',
      phase: 'ready',
      results: [a, b],
      contents: new Map([
        [b.id, `${'x'.repeat(40)} un plan concreto ${'y'.repeat(70)}`],
      ]),
      modelRefs: new Map([[a.id, ref]]),
      modelNames: new Map([['prv_1:m1', 'Qwen4 35B']]),
    });
    const rowA = screen.getByTestId('search-row-0');
    expect(rowA.querySelector('mark')?.textContent).toBe('plan');
    expect(rowA.textContent).toContain('Qwen4 35B');
    expect(rowA.textContent).toContain('hace 5 min');
    const snippet = screen.getByTestId('search-row-1').querySelector('.s');
    expect(snippet?.textContent).toContain('un plan concreto');
    expect(snippet?.querySelector('mark')?.textContent).toBe('plan');
    expect(snippet?.textContent?.startsWith('…')).toBe(true);
    expect(snippet?.textContent?.endsWith('…')).toBe(true);
  });

  it('announces the result count in the polite live region', () => {
    const single = thread('Plan único');
    const { unmount } = renderSearch({ query: 'plan', phase: 'ready', results: [single] });
    expect(screen.getByTestId('search-live').textContent).toBe('1 resultado');
    unmount();
    cleanup();
    renderSearch({ query: 'zzz', phase: 'ready', results: [] });
    expect(screen.getByTestId('search-live').textContent).toBe('Sin resultados');
  });

  it('shows the empty-conversations state with its action and the no-results state', () => {
    const first = renderSearch();
    expect(screen.getByTestId('search-empty-conversations')).toBeDefined();
    fireEvent.click(screen.getByTestId('search-new-chat'));
    expect(first.props.onNewChat).toHaveBeenCalledTimes(1);
    expect(first.props.onClose).toHaveBeenCalledTimes(1);
    first.unmount();
    cleanup();
    renderSearch({ query: 'zzz', phase: 'ready', results: [] });
    expect(screen.getByTestId('search-empty-results').textContent).toContain('Sin resultados para «zzz»');
    fireEvent.click(screen.getByTestId('search-cat-convs'));
    expect(screen.getByTestId('search-in-all')).toBeDefined();
    fireEvent.click(screen.getByTestId('search-in-all'));
    expect(screen.getByTestId('search-cat-all').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByTestId('search-in-all')).toBeNull();
  });

  it('shows the error state with retry and the loading state with skeletons', () => {
    const errored = renderSearch({ phase: 'error' });
    const error = screen.getByTestId('search-error');
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toContain('No se pudo buscar');
    fireEvent.click(screen.getByTestId('search-retry'));
    expect(errored.props.onRetry).toHaveBeenCalledTimes(1);
    errored.unmount();
    cleanup();
    renderSearch({ phase: 'loading', query: 'algo' });
    expect(document.querySelectorAll('.gs-skel')).toHaveLength(5);
    expect(screen.getByTestId('search-spin').hidden).toBe(false);
  });

  it('closes on scrim click, not on panel click, and clears the query', () => {
    const { props } = renderSearch({ query: 'x' });
    fireEvent.click(screen.getByTestId('search-modal'));
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('search-scrim'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    const clear = screen.getByTestId('search-clear');
    expect(clear.getAttribute('aria-label')).toBe('Borrar búsqueda');
    fireEvent.click(clear);
    expect(props.onQueryChange).toHaveBeenCalledWith('');
  });

  it('runs the quick action callbacks and closes', () => {
    const { props } = renderSearch({ threads: [thread('Uno')] });
    fireEvent.click(screen.getByTestId('search-row-1'));
    expect(props.onNewChat).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('search-row-3'));
    expect(props.onOpenProviders).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('search-row-4'));
    expect(props.onCycleTheme).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(3);
  });
});
describe('SearchModal — projects (R2)', () => {
  const project = (n: number, name: string, description = '') => ({
    id: `prj_${String(n).padStart(26, '0')}`,
    name,
    description,
    instructions: '',
    defaultAgentId: null,
    defaultModelRef: null,
    folders: [],
    createdAt: ago(600),
    updatedAt: ago(n),
  });

  it('lists the projects in their category and opens one', () => {
    const onOpenProject = vi.fn();
    const first = project(1, 'Melodya');
    const { props } = renderSearch({ projects: [first, project(2, 'FIXSIS')], onOpenProject });
    fireEvent.click(screen.getByTestId('search-cat-projects'));
    expect(screen.getAllByRole('option').map((row) => row.textContent)).toEqual([
      expect.stringContaining('Melodya'),
      expect.stringContaining('FIXSIS'),
    ]);
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(onOpenProject).toHaveBeenCalledWith(first.id);
    expect(props.onClose).toHaveBeenCalled();
  });

  it('finds projects by name or description and counts them', () => {
    renderSearch({
      query: 'tienda',
      projects: [project(1, 'Melodya', 'Tienda de música en línea'), project(2, 'FIXSIS')],
    });
    const rows = screen.getAllByRole('option');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Melodya');
    expect(screen.getByText('Tienda', { selector: 'mark' })).toBeTruthy();
    expect(screen.getByTestId('search-cat-count-projects').textContent).toBe('1');
  });

  it('shows five matches in Todo with a way to see them all', () => {
    const projects = Array.from({ length: 7 }, (_, index) => project(index + 1, `Cliente ${String(index + 1)}`));
    renderSearch({ query: 'Cliente', projects });
    expect(screen.getAllByRole('option')).toHaveLength(5);
    fireEvent.click(screen.getByTestId('search-view-all'));
    expect(screen.getAllByRole('option')).toHaveLength(7);
  });

  it('still shows matching projects when the conversation search fails', () => {
    renderSearch({ query: 'Melodya', phase: 'error', projects: [project(1, 'Melodya')] });
    fireEvent.click(screen.getByTestId('search-cat-projects'));
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });
});

describe('SearchModal — new agent action (R2)', () => {
  it('opens the agent creation flow and closes', () => {
    const { props } = renderSearch();
    fireEvent.click(screen.getByRole('option', { name: /Nuevo agente/ }));
    expect(props.onNewAgent).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalled();
  });
});
