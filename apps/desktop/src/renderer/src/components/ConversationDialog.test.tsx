import { cleanup, render, screen } from '@testing-library/react';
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
});
