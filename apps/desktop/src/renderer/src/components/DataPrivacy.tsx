import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PRIVACY_CLEANUP_METHOD,
  PRIVACY_CLEAR_REJECTIONS_METHOD,
  PRIVACY_DELETE_BACKUP_METHOD,
  PRIVACY_STATUS_METHOD,
  privacyCleanupResultSchema,
  privacyStatusSchema,
  type BackupDTO,
} from '@cas/protocol';
import { Icon } from './icons';
import { ProjectedDialog } from './projected/ui';
import type { ToolsClient } from './tools/data';
import { errorText, useRemote } from './workspace/data';

const NO_PARAMS = {};

const megabytes = (bytes: number, language: string) =>
  `${(bytes / (1024 * 1024)).toLocaleString(language, { maximumFractionDigits: 1 })} MB`;

/** What deleted conversations and the app's own copies still hold, and how to remove it (E11.1a). */
export function DataPrivacy({ client }: { client: ToolsClient | null }) {
  const { t, i18n } = useTranslation();
  const status = useRemote(client, PRIVACY_STATUS_METHOD, NO_PARAMS, privacyStatusSchema);
  const [memories, setMemories] = useState(false);
  const [points, setPoints] = useState(false);
  const [backup, setBackup] = useState(true);
  const [asking, setAsking] = useState<'cleanup' | 'rejections' | BackupDTO | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const data = status.data;
  if (client === null || data === undefined) {
    return status.error === undefined ? null : <p className="note err" role="alert">{status.error}</p>;
  }
  const { cleanup } = data;
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  return (
    <section data-testid="data-privacy" aria-labelledby="privacy-title">
      <h2 className="sec" id="privacy-title">{t('e11_privacyTitle')}</h2>
      {cleanup.conversations === 0 ? (
        <p className="muted" data-testid="privacy-clean">{t('e11_privacyNothing')}</p>
      ) : (
        <>
          <p>{t('e11_privacyPending', { count: cleanup.conversations })}</p>
          {cleanup.approvedMemories > 0 && (
            <label className="check-row">
              <input type="checkbox" checked={memories} onChange={(event) => setMemories(event.target.checked)} />
              <span>{t('e11_alsoMemories', { count: cleanup.approvedMemories })}</span>
            </label>
          )}
          {cleanup.restorePoints > 0 && (
            <label className="check-row">
              <input type="checkbox" checked={points} onChange={(event) => setPoints(event.target.checked)} />
              <span>{t('e11_alsoPoints', { count: cleanup.restorePoints })}</span>
            </label>
          )}
          <label className="check-row">
            <input type="checkbox" data-testid="privacy-backup" checked={backup} onChange={(event) => setBackup(event.target.checked)} />
            <span>{t('e11_backupFirst')}</span>
          </label>
          {!backup && (
            <p className="note err" data-testid="privacy-no-backup">
              <Icon name="alert" size="xs" />
              <span>{t('e11_noBackupWarning')}</span>
            </p>
          )}
          <button type="button" className="btn sec sm" data-testid="privacy-cleanup" onClick={() => setAsking('cleanup')}>
            {t('e11_cleanup')}
          </button>
        </>
      )}
      {done !== null && <p className="note" role="status">{done}</p>}
      {data.pendingFiles > 0 && <p className="note err" role="status">{t('e11_filesPending', { count: data.pendingFiles })}</p>}
      {data.rejections > 0 && (
        <p className="muted">
          {t('e11_rejections', { count: data.rejections })}{' '}
          <button type="button" className="btn ghost sm" onClick={() => setAsking('rejections')}>
            {t('e11_clearRejections')}
          </button>
        </p>
      )}
      <h2 className="sec">{t('e11_copiesTitle')}</h2>
      <p className="muted">{t('e11_copiesHelp')}</p>
      {data.backups.length === 0 && <p className="muted">{t('e11_noCopies')}</p>}
      <div className="list">
        {data.backups.map((copy) => (
          <div className="li" key={copy.id} data-testid={`backup-${copy.id}`}>
            <span className="grow">
              <span className="t">{when(copy.createdAt)} · {megabytes(copy.bytes, i18n.language)}</span>
              <span className="s">
                {copy.kind === 'migration' ? t('e11_copyMigration') : t('e11_copyCleanup', { count: copy.restorePoints })}
              </span>
              <span className="s mono">{copy.path}</span>
            </span>
            <button type="button" className="btn ghost sm" data-testid={`backup-delete-${copy.id}`} onClick={() => setAsking(copy)}>
              {t('e11_delete')}
            </button>
          </div>
        ))}
      </div>
      {asking === 'cleanup' && (
        <ProjectedDialog
          title="e11_cleanup"
          submitLabel="e11_cleanup"
          testId="dialog-privacy-cleanup"
          onClose={() => setAsking(null)}
          onSubmit={async () => {
            setDone(null);
            try {
              const result = privacyCleanupResultSchema.parse(
                await client.request(
                  PRIVACY_CLEANUP_METHOD,
                  { approvedMemories: memories ? 'delete' : 'keep', restorePoints: points ? 'delete' : 'keep', backup },
                  { timeoutMs: 10 * 60_000 },
                ),
              );
              setDone(t(result.filesPending ? 'e11_cleanupFilesPending' : 'e11_cleanupDone', { count: result.conversations }));
              status.reload();
            } catch (cause) {
              throw new Error(errorText(cause), { cause });
            }
          }}
        >
          <p>{t('e11_cleanupConfirm', { count: cleanup.conversations })}</p>
          <p className="muted">{t('e11_deleteScope')}</p>
        </ProjectedDialog>
      )}
      {asking === 'rejections' && (
        <ProjectedDialog
          title="e11_clearRejections"
          submitLabel="e11_clearRejections"
          testId="dialog-privacy-rejections"
          onClose={() => setAsking(null)}
          onSubmit={async () => {
            await client.request(PRIVACY_CLEAR_REJECTIONS_METHOD, {});
            status.reload();
          }}
        >
          <p>{t('e11_clearRejectionsConfirm')}</p>
        </ProjectedDialog>
      )}
      {asking !== null && typeof asking === 'object' && (
        <ProjectedDialog
          title="e11_copyDeleteTitle"
          submitLabel="e11_delete"
          testId="dialog-privacy-copy"
          onClose={() => setAsking(null)}
          onSubmit={async () => {
            await client.request(PRIVACY_DELETE_BACKUP_METHOD, { id: asking.id });
            status.reload();
          }}
        >
          <p>{t('e11_copyDeleteConfirm', { when: when(asking.createdAt) })}</p>
          <p className="mono">{asking.path}</p>
        </ProjectedDialog>
      )}
    </section>
  );
}
