import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ThreadSummary } from '@cas/protocol';
import { i18n, initI18n } from '@cas/ui';
import { ConversationList } from './ConversationList';
import type { WorkspaceClient } from './workspace/data';

const thread = (id: string, extra: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id,
  title: id,
  mode: 'chat',
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastMessageAt: null,
  ...extra,
});

beforeAll(async () => {
  await initI18n('es');
});
afterEach(cleanup);

describe('ConversationList', () => {
  it('separates pinned and archived conversations and offers their actions', () => {
    const onThreadAction = vi.fn();
    const archived = thread('vieja', { archived: true });
    render(
      <I18nextProvider i18n={i18n}>
        <ConversationList
          client={null}
          threads={[thread('suelta'), thread('fija', { pinned: true }), archived]}
          activeThreadId={null}
          liveThreadIds={new Set()}
          onOpenThread={vi.fn()}
          onThreadAction={onThreadAction}
        />
      </I18nextProvider>,
    );
    expect(within(screen.getByTestId('conversations-pinned')).getByTestId('thread-fija')).toBeTruthy();
    expect(within(screen.getByTestId('conversations-loose')).queryByTestId('thread-fija')).toBeNull();
    // Archived ones start folded.
    expect(screen.queryByTestId('thread-vieja')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Archivadas \(1\)/ }));
    fireEvent.click(screen.getByTestId('thread-menu-vieja'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Restaurar' }));
    expect(onThreadAction).toHaveBeenCalledWith(archived, { kind: 'archive', value: false });
  });
});

describe('ConversationList — reserved right-edge slot (0.0.16 dogfooding)', () => {
  const TS = '2026-01-01T00:00:00.000Z';
  const PROJECT_ID = `prj_${'0'.repeat(25)}1`;
  const project = {
    id: PROJECT_ID,
    name: 'Repositorio demo',
    description: '',
    instructions: '',
    defaultAgentId: null,
    defaultModelRef: null,
    folders: [],
    createdAt: TS,
    updatedAt: TS,
  };

  function clientWithProjects(): WorkspaceClient {
    return {
      request: async (method: string) => {
        if (method === 'projects.list') return { projects: [project] };
        throw new Error(`unexpected method ${method}`);
      },
    };
  }

  function renderList(overrides: { live?: string[]; onThreadAction?: boolean; threads?: ThreadSummary[] } = {}) {
    const threads = overrides.threads ?? [thread('charla-a'), thread('charla-b', { projectId: PROJECT_ID })];
    return render(
      <I18nextProvider i18n={i18n}>
        <ConversationList
          client={clientWithProjects()}
          threads={threads}
          activeThreadId={null}
          liveThreadIds={new Set(overrides.live ?? [])}
          onOpenThread={vi.fn()}
          onThreadAction={overrides.onThreadAction === false ? undefined : vi.fn()}
        />
      </I18nextProvider>,
    );
  }

  it('puts the activity dot in the menu slot of the row, beside the title button', () => {
    renderList({ live: ['charla-a'] });
    const item = screen.getByTestId('thread-charla-a');
    const row = item.parentElement as HTMLElement;
    const tail = row.querySelector('.cv-tail') as HTMLElement;
    const dot = screen.getByTestId('thread-generating-charla-a');
    // The dot and the menu share the reserved slot; the title button never holds it.
    expect(item.contains(dot)).toBe(false);
    expect(tail.contains(dot)).toBe(true);
    expect(tail.contains(screen.getByTestId('thread-menu-charla-a'))).toBe(true);
    // The dot keeps its status semantics where it lives.
    expect(dot.getAttribute('role')).toBe('status');
    expect(dot.getAttribute('aria-label')).toBe('Generando respuesta');
  });

  it('keeps the slot on every row so nothing shifts when the state changes', () => {
    renderList({ live: ['charla-a'], threads: [thread('charla-a'), thread('charla-b')] });
    const loose = within(screen.getByTestId('conversations-loose'));
    const rows = [loose.getByTestId('thread-charla-a'), loose.getByTestId('thread-charla-b')].map(
      (item) => item.parentElement as HTMLElement,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.classList.contains('cv-row')).toBe(true);
      expect(row.querySelector('.cv-tail')).toBeTruthy();
    }
    // A row without a live run has the empty slot and no dot.
    expect(screen.queryByTestId('thread-generating-charla-b')).toBeNull();
    expect(screen.getByTestId('thread-menu-charla-b')).toBeTruthy();
  });

  it('keeps the menu reachable while the run goes on', () => {
    const onThreadAction = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <ConversationList
          client={null}
          threads={[thread('charla-a')]}
          activeThreadId={null}
          liveThreadIds={new Set(['charla-a'])}
          onOpenThread={vi.fn()}
          onThreadAction={onThreadAction}
        />
      </I18nextProvider>,
    );
    // While the dot marks the run, the menu in its slot still opens.
    fireEvent.click(screen.getByTestId('thread-menu-charla-a'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cambiar nombre' }));
    expect(onThreadAction).toHaveBeenCalledTimes(1);
  });

  it('applies the same slot to conversations grouped by project', async () => {
    renderList({ live: ['charla-b'] });
    // Project groups appear once the project list has loaded.
    const group = within(await screen.findByTestId(`conversations-${PROJECT_ID}`));
    const item = group.getByTestId('thread-charla-b');
    const tail = item.parentElement!.querySelector('.cv-tail') as HTMLElement;
    expect(tail.contains(screen.getByTestId('thread-generating-charla-b'))).toBe(true);
    expect(tail.contains(screen.getByTestId('thread-menu-charla-b'))).toBe(true);
  });

  it('keeps the dot alone in the slot when the row has no menu actions', () => {
    renderList({ live: ['charla-a'], onThreadAction: false });
    const tail = screen.getByTestId('thread-charla-a').parentElement!.querySelector('.cv-tail') as HTMLElement;
    expect(tail.contains(screen.getByTestId('thread-generating-charla-a'))).toBe(true);
    expect(screen.queryByTestId('thread-menu-charla-a')).toBeNull();
  });

  it('pins the slot contract in the stylesheet: fixed cell, grid stack, dot yields to the menu', () => {
    // jsdom does not apply external CSS; the source is the contract guard.
    const css = readFileSync(resolve(__dirname, '../projected.css'), 'utf8');
    expect(css).toMatch(/\.cv-tail\s*{[^}]*width:\s*28px;[^}]*height:\s*28px;/);
    expect(css).toMatch(/\.cv-tail\s*>\s*\*\s*{[^}]*grid-area:\s*1\s*\/\s*1;/);
    expect(css).toMatch(/\.cv-row:has\(\.cv-more\):hover \.cv-tail \.dot\s*{[^}]*opacity:\s*0;/);
    expect(css).toMatch(/\.cv-row:has\(\.cv-more\):focus-within \.cv-tail \.dot\s*{[^}]*opacity:\s*0;/);
    // 0.0.16 overlap fix: the active row's menu yields while the activity dot
    // holds the slot — the unconditional rule that stacked both on the open
    // (usually running) conversation is gone.
    expect(css).toMatch(/\.cv-row-act:not\(:has\(\.dot\)\) \.cv-more\s*{[^}]*opacity:\s*1;/);
    expect(css).not.toMatch(/\.cv-row-act \.cv-more\s*{\s*opacity:\s*1/);
  });
});
