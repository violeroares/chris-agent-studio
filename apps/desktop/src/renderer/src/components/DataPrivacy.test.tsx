import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { DataPrivacy } from './DataPrivacy';

beforeAll(async () => {
  await initI18n('es');
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
});
afterEach(cleanup);

const STATUS = {
  cleanup: { conversations: 2, restorePoints: 1, approvedMemories: 3 },
  rejections: 4,
  pendingFiles: 0,
  backups: [
    { id: 'studio.db.pre-0022', kind: 'migration', path: 'C:\\datos\\studio.db.pre-0022', createdAt: '2026-01-02T03:04:05.000Z', bytes: 2048, restorePoints: 0 },
  ],
};

function open(status: unknown = STATUS) {
  const request = vi.fn(async (method: string) =>
    method === 'privacy.status' ? status : method === 'privacy.cleanup' ? { conversations: 2, backupId: 'pre-purge-x', filesPending: false } : { ok: true },
  );
  render(
    <I18nextProvider i18n={i18n}>
      <DataPrivacy client={{ request }} />
    </I18nextProvider>,
  );
  return request;
}

describe('DataPrivacy', () => {
  it('does nothing until confirmed, and then copies by default and keeps what was not chosen', async () => {
    const request = open();
    fireEvent.click(await screen.findByTestId('privacy-cleanup'));
    expect(request).not.toHaveBeenCalledWith('privacy.cleanup', expect.anything());
    fireEvent.click(screen.getByTestId('dialog-submit'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('privacy.cleanup', { approvedMemories: 'keep', restorePoints: 'keep', backup: true }, expect.anything()),
    );
  });

  it('warns when the copy is turned off', async () => {
    open();
    fireEvent.click(await screen.findByTestId('privacy-backup'));
    expect(screen.getByTestId('privacy-no-backup')).toBeTruthy();
  });

  it('says what a copy holds and deletes it only after asking', async () => {
    const request = open();
    const row = await screen.findByTestId('backup-studio.db.pre-0022');
    expect(row.textContent).toContain('solo la base de datos');
    expect(row.textContent).toContain('C:\\datos');
    fireEvent.click(screen.getByTestId('backup-delete-studio.db.pre-0022'));
    expect(request).not.toHaveBeenCalledWith('privacy.deleteBackup', expect.anything());
    fireEvent.click(screen.getByTestId('dialog-submit'));
    await waitFor(() => expect(request).toHaveBeenCalledWith('privacy.deleteBackup', { id: 'studio.db.pre-0022' }));
  });

  it('offers no cleanup when there is nothing left behind', async () => {
    open({ ...STATUS, cleanup: { conversations: 0, restorePoints: 0, approvedMemories: 0 }, backups: [] });
    await screen.findByTestId('privacy-clean');
    expect(screen.queryByTestId('privacy-cleanup')).toBeNull();
  });
});
