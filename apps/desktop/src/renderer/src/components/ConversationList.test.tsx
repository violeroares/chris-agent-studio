import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ThreadSummary } from '@cas/protocol';
import { i18n, initI18n } from '@cas/ui';
import { ConversationList } from './ConversationList';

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
