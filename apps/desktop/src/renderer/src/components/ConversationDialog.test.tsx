import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { ConversationDialog } from './ConversationDialog';

beforeAll(async () => {
  await initI18n('es');
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
});
afterEach(cleanup);

const open = (uncertain: number, generating = false) =>
  render(
    <I18nextProvider i18n={i18n}>
      <ConversationDialog action="delete" title="Charla" generating={generating} uncertain={uncertain} onClose={vi.fn()} onSubmit={vi.fn()} />
    </I18nextProvider>,
  );

describe('ConversationDialog: deleting', () => {
  it('says nothing about uncertain operations when there are none', () => {
    open(0);
    expect(screen.queryByTestId('conversation-delete-uncertain')).toBeNull();
  });

  it('warns that uncertain results stay to be reviewed', () => {
    open(2);
    expect(screen.getByTestId('conversation-delete-uncertain').textContent).toContain('2 operaciones');
    expect(screen.getByTestId('conversation-delete-uncertain').textContent).toContain('Aprobaciones');
  });

  it('does not promise that a running operation will stop', () => {
    open(0, true);
    expect(screen.getByTestId('conversation-delete-dialog').textContent).toContain('puede terminar haciendo cambios');
  });

  it('offers to take what it leaves behind, keeping it unless chosen', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <I18nextProvider i18n={i18n}>
        <ConversationDialog action="delete" title="Charla" generating={false} preview={{ forks: 1, restorePoints: 2, approvedMemories: 1 }} onClose={vi.fn()} onSubmit={onSubmit} />
      </I18nextProvider>,
    );
    const text = screen.getByTestId('conversation-delete-dialog').textContent;
    expect(text).toContain('bifurca');
    expect(text).toContain('Tus archivos no se modifican');
    expect(text).toContain('proveedores');
    fireEvent.click(screen.getByTestId('conversation-delete-points'));
    fireEvent.click(screen.getByTestId('conversation-dialog-submit'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('Charla', { restorePoints: 'delete', approvedMemories: 'keep' }));
  });
});
