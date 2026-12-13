import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHECKPOINTS_CREATE_METHOD,
  CHECKPOINTS_DELETE_METHOD,
  CHECKPOINTS_FILES_METHOD,
  CHECKPOINTS_LIST_METHOD,
  CHECKPOINTS_RESTORE_METHOD,
  JOURNAL_LIST_METHOD,
  JOURNAL_RESOLVE_METHOD,
  PERMISSIONS_LIST_METHOD,
  PERMISSIONS_REVOKE_METHOD,
  PROJECTS_SET_FOLDER_ACCESS_METHOD,
  checkpointsDeleteResultSchema,
  checkpointsFilesResultSchema,
  checkpointsListResultSchema,
  checkpointsRestoreResultSchema,
  journalListResultSchema,
  permissionsListResultSchema,
  type PermissionRuleDTO,
  type ApprovalDTO,
  type CheckpointDTO,
  type CheckpointFile,
  type ProjectDTO,
  type RestoreReport,
} from '@cas/protocol';
import { Icon } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { ApprovalCard, describeRule } from '../tools/ApprovalCard';
import { localizeView } from '../tools/localize-view';
import { useApprovals, type ToolsClient } from '../tools/data';
import { announceProjectsChanged, errorText, useAgents, useProjects, useRemote } from '../workspace/data';
import { PermissionSettings } from '../permissions/PermissionSettings';
import { EmptyState, Note, ProjectedDialog } from './ui';

const NO_PARAMS = {};
const UNCERTAIN_PARAMS = { uncertainOnly: true, limit: 100 };
const CHECKPOINT_PARAMS = { limit: 50 };

type Filter = 'all' | 'files' | 'commands';

function useWhen() {
  const { i18n } = useTranslation();
  return (iso: string): string => new Date(iso).toLocaleString(i18n.language);
}

function Uncertain({ client }: { client: ToolsClient }) {
  const { t } = useTranslation();
  const when = useWhen();
  const entries = useRemote(client, JOURNAL_LIST_METHOD, UNCERTAIN_PARAMS, journalListResultSchema);
  const [failure, setFailure] = useState<string | null>(null);
  const list = entries.data?.entries ?? [];
  if (list.length === 0) return null;
  const resolve = async (entryId: string, action: 'mark_done' | 'dismiss') => {
    setFailure(null);
    try {
      await client.request(JOURNAL_RESOLVE_METHOD, { entryId, action });
      entries.reload();
    } catch (cause) {
      setFailure(errorText(cause));
    }
  };
  return (
    <section data-testid="uncertain-operations" aria-labelledby="uncertain-title">
      <h2 className="sec" id="uncertain-title">
        {t('r3_uncertainTitle')}
      </h2>
      <p className="muted">{t('r3_uncertainHelp')}</p>
      <div className="list">
        {list.map((entry) => (
          <div className="li" key={entry.id} data-testid={`uncertain-${entry.id}`}>
            <span className="tile">
              <Icon name="alert" />
            </span>
            <span className="grow">
              <span className="t">{entry.summary}</span>
              <span className="s">
                {entry.trustLevel} · {when(entry.intentAt)}
              </span>
            </span>
            <button type="button" className="btn sec sm" onClick={() => void resolve(entry.id, 'mark_done')}>
              {t('r3_markDone')}
            </button>
            <button type="button" className="btn ghost sm" onClick={() => void resolve(entry.id, 'dismiss')}>
              {t('r3_dismiss')}
            </button>
          </div>
        ))}
      </div>
      {failure !== null && <p className="note err" role="alert">{failure}</p>}
    </section>
  );
}

function Pending({ client, projects }: { client: ToolsClient | null; projects: readonly ProjectDTO[] }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>('all');
  const { approvals, error, reload } = useApprovals(client, { status: 'pending', limit: 100 });
  const shown = (approvals ?? []).filter((approval) =>
    filter === 'all' ? true : filter === 'commands' ? approval.toolName === 'terminal.run' : approval.toolName.startsWith('fs.'),
  );
  return (
    <>
      <p className="muted">{t('r3_pendingIntro')}</p>
      <div className="filters" role="group" aria-label={t('projectedFilter')}>
        {(['all', 'files', 'commands'] as const).map((key) => (
          <button key={key} type="button" className="chip" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {key === 'all' ? t('v24_allPending') : key === 'files' ? t('r3_filterFiles') : t('r3_filterCommands')}
          </button>
        ))}
      </div>
      {error !== undefined && <p className="note err" role="alert">{error}</p>}
      {client !== null && shown.length === 0 && approvals !== undefined && <EmptyState art="security" text="r3_noPending" />}
      <div className="chat-approvals" data-testid="pending-approvals">
        {client !== null &&
          shown.map((approval: ApprovalDTO) => (
            <ApprovalCard
              key={approval.id}
              client={client}
              approval={approval}
              projectName={projects.find((project) => project.id === approval.projectId)?.name}
              onDecided={reload}
            />
          ))}
      </div>
      {client !== null && <Uncertain client={client} />}
    </>
  );
}

function Rules({ client, projects }: { client: ToolsClient | null; projects: readonly ProjectDTO[] }) {
  const { t } = useTranslation();
  const rules = useRemote(client, PERMISSIONS_LIST_METHOD, NO_PARAMS, permissionsListResultSchema);
  const [failure, setFailure] = useState<string | null>(null);
  const list = rules.data?.rules ?? [];
  const revoke = async (rule: PermissionRuleDTO) => {
    if (client === null) return;
    setFailure(null);
    try {
      await client.request(PERMISSIONS_REVOKE_METHOD, rule);
      rules.reload();
    } catch (cause) {
      setFailure(errorText(cause));
    }
  };
  return (
    <>
      <p className="muted">{t('r3_rulesIntro')}</p>
      {rules.data !== undefined && list.length === 0 && <p className="muted" data-testid="no-rules">{t('r3_noRules')}</p>}
      <div className="list" data-testid="rules-list">
        {list.map((rule) => {
          const pattern = describeRule(t, rule.rule);
          const key = `${rule.scope}:${rule.projectId}:${rule.rule}`;
          return (
            <div className="li" key={key} data-testid={`rule-${rule.scope}`}>
              <span className="tile">
                <Icon name={rule.rule.startsWith('Terminal') ? 'terminal' : 'folder'} />
              </span>
              <span className="grow">
                <span className="t mono">{pattern}</span>
                <span className="s">
                  {t('r3_projectLabel')}: {projects.find((project) => project.id === rule.projectId)?.name ?? rule.projectId}
                </span>
              </span>
              <span className="tag dash">{t(rule.scope === 'session' ? 'r3_scopeSession' : 'r3_scopeAlways')}</span>
              <button type="button" className="btn sec sm" aria-label={t('r3_revokeNamed', { pattern })} onClick={() => void revoke(rule)}>
                {t('r3_revoke')}
              </button>
            </div>
          );
        })}
      </div>
      {failure !== null && <p className="note err" role="alert">{failure}</p>}
      {rules.error !== undefined && <p className="note err" role="alert">{rules.error}</p>}
    </>
  );
}

function Folders({ client, projects, reload }: { client: ToolsClient | null; projects: readonly ProjectDTO[]; reload: () => void }) {
  const { t } = useTranslation();
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const folders = projects.flatMap((project) => project.folders.map((folder) => ({ project, folder })));
  const setAccess = async (project: ProjectDTO, folderId: string, access: 'read' | 'write') => {
    if (client === null) return;
    setNotice(null);
    try {
      await client.request(PROJECTS_SET_FOLDER_ACCESS_METHOD, { projectId: project.id, folderId, access }, { timeoutMs: 30 * 60_000 });
      announceProjectsChanged();
      reload();
    } catch {
      // Raising the access needs the user's answer in a native dialog; anything else is a refusal.
      setNotice({ tone: 'err', text: t('r3_accessDenied') });
    }
  };
  const checkpoint = async (project: ProjectDTO, folderId: string) => {
    if (client === null) return;
    setNotice(null);
    try {
      await client.request(CHECKPOINTS_CREATE_METHOD, { projectId: project.id, folderId }, { timeoutMs: 10 * 60_000 });
      setNotice({ tone: 'ok', text: t('r3_checkpointCreated') });
    } catch (cause) {
      setNotice({ tone: 'err', text: errorText(cause) });
    }
  };
  return (
    <>
      <h2 className="sec">{t('v24_authorizedFolders')}</h2>
      <p className="muted">{t('r3_foldersIntro')}</p>
      {folders.length === 0 && <p className="muted">{t('r3_noFolders')}</p>}
      <div className="list" data-testid="authorized-folders">
        {folders.map(({ project, folder }) => (
          <div className="li" key={folder.id} data-testid={`folder-${folder.id}`}>
            <Icon name="folder" size="sm" />
            <span className="grow">
              <span className="t mono">{folder.path}</span>
              <span className="s">{project.name}</span>
            </span>
            <div className="seg access-seg" role="group" aria-label={t('r3_accessChange', { path: folder.path })}>
              <button type="button" aria-pressed={folder.access === 'read'} data-testid={`folder-read-${folder.id}`} onClick={() => void setAccess(project, folder.id, 'read')}>
                {t('r3_accessRead')}
              </button>
              <button type="button" aria-pressed={folder.access === 'write'} data-testid={`folder-write-${folder.id}`} onClick={() => void setAccess(project, folder.id, 'write')}>
                {t('r3_accessWrite')}
              </button>
            </div>
            <button type="button" className="ib sm" title={t('r3_createCheckpoint')} aria-label={t('r3_createCheckpoint')} onClick={() => void checkpoint(project, folder.id)}>
              <Icon name="history" size="xs" />
            </button>
          </div>
        ))}
      </div>
      {notice !== null && (
        <p className={`note ${notice.tone === 'err' ? 'err' : ''}`} role={notice.tone === 'err' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}
    </>
  );
}

function Matrix({ client, initialProjectId }: { client: ToolsClient | null; initialProjectId?: string | undefined }) {
  const projects = useProjects(client);
  const agents = useAgents(client);
  return (
    <>
      <PermissionSettings initialProjectId={initialProjectId} client={client} projects={projects.data?.projects ?? []} agents={agents.data?.agents ?? []} />
      <Folders client={client} projects={projects.data?.projects ?? []} reload={projects.reload} />
    </>
  );
}

function CheckpointRow({
  client,
  checkpoint,
  onRestore,
  onDelete,
}: {
  client: ToolsClient | null;
  checkpoint: CheckpointDTO;
  onRestore: (checkpoint: CheckpointDTO) => void;
  onDelete: (checkpoint: CheckpointDTO) => void;
}) {
  const { t } = useTranslation();
  const when = useWhen();
  const [files, setFiles] = useState<CheckpointFile[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const missing = checkpoint.missingFiles ?? 0;
  const date = when(checkpoint.createdAt);
  const toggle = async () => {
    setFailure(null);
    if (files !== null) return setFiles(null);
    if (client === null) return;
    try {
      setFiles(checkpointsFilesResultSchema.parse(await client.request(CHECKPOINTS_FILES_METHOD, { checkpointId: checkpoint.id })).files);
    } catch (cause) {
      setFailure(errorText(cause));
    }
  };
  return (
    <div data-testid={`checkpoint-${checkpoint.id}`}>
      <div className="li cp-row">
        <span className="tile">
          <Icon name="history" />
        </span>
        <span className="grow">
          <span className="t mono">{checkpoint.folderPath}</span>
          <span className="s">
            {date} · {checkpoint.reason} · {t('r3_checkpointFiles', { count: checkpoint.fileCount })}
          </span>
        </span>
        {!checkpoint.complete && <span className="tag warn">{t('r3_checkpointPartial')}</span>}
        {missing > 0 && <span className="tag warn">{t('e11_checkpointMissing', { count: missing })}</span>}
        {checkpoint.conversationDeleted === true && <span className="tag dash">{t('e11_conversationDeleted')}</span>}
        {checkpoint.restoredAt !== null && <span className="tag dash">{t('r3_checkpointRestored')}</span>}
        <button type="button" className="btn ghost sm" aria-expanded={files !== null} aria-label={t('e11_checkpointFilesNamed', { when: date })} onClick={() => void toggle()}>
          {t('e11_checkpointShowFiles')}
        </button>
        <button type="button" className="btn sec sm" aria-label={t('r3_restoreNamed', { when: date })} onClick={() => onRestore(checkpoint)}>
          {t('r3_restore')}
        </button>
        <button type="button" className="btn ghost sm" aria-label={t('e11_checkpointDeleteNamed', { when: date })} onClick={() => onDelete(checkpoint)}>
          {t('e11_delete')}
        </button>
      </div>
      {files !== null && (
        <ul className="muted" data-testid={`checkpoint-files-${checkpoint.id}`}>
          {files.map((file) => (
            <li key={file.path}>
              <span className="mono">{file.path}</span>
              {!file.existed && ` — ${t('e11_fileWasNew')}`}
              {file.missing && ` — ${t('e11_fileMissing')}`}
            </li>
          ))}
        </ul>
      )}
      {failure !== null && <p className="note err" role="alert">{failure}</p>}
    </div>
  );
}

function RestoreDialog({ client, checkpoint, onDone, onClose }: { client: ToolsClient; checkpoint: CheckpointDTO; onDone: (report: RestoreReport) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [force, setForce] = useState(false);
  // Per-file points come from the file tools (`fs.*`); the rest are whole-folder snapshots.
  const perFile = checkpoint.reason.startsWith('fs.');
  return (
    <ProjectedDialog
      title="r3_restore"
      submitLabel="r3_restore"
      testId="dialog-restore"
      onClose={onClose}
      onSubmit={async () => {
        const result = checkpointsRestoreResultSchema.parse(
          await client.request(CHECKPOINTS_RESTORE_METHOD, { checkpointId: checkpoint.id, force: perFile && force }, { timeoutMs: 10 * 60_000 }),
        );
        onDone(result.report);
      }}
    >
      {perFile ? (
        <>
          <p>{t('r3_restoreConfirm', { folder: checkpoint.folderPath })}</p>
          <label className="check-row">
            <input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />
            <span>{t('r3_restoreForce')}</span>
          </label>
        </>
      ) : (
        // Whole-folder points (terminal, manual) have no per-file evidence: they overwrite what changed since.
        <p data-testid="restore-folder-warning">{t('r3_restoreConfirmFolder', { folder: checkpoint.folderPath })}</p>
      )}
    </ProjectedDialog>
  );
}

function History({ client }: { client: ToolsClient | null }) {
  const { t } = useTranslation();
  const when = useWhen();
  const { approvals } = useApprovals(client, { limit: 100 });
  const checkpoints = useRemote(client, CHECKPOINTS_LIST_METHOD, CHECKPOINT_PARAMS, checkpointsListResultSchema);
  const [restoring, setRestoring] = useState<CheckpointDTO | null>(null);
  const [report, setReport] = useState<RestoreReport | null>(null);
  const [deleting, setDeleting] = useState<CheckpointDTO | null>(null);
  const [filesPending, setFilesPending] = useState(false);
  const decided = useMemo(() => (approvals ?? []).filter((approval) => approval.status !== 'pending'), [approvals]);
  return (
    <>
      <p className="muted">{t('r3_historyIntro')}</p>
      {approvals !== undefined && decided.length === 0 && <p className="muted">{t('r3_noHistory')}</p>}
      <div className="list" data-testid="approval-history">
        {decided.map((approval) => (
          <div className="li" key={approval.id}>
            <span className="tile">
              <Icon name={approval.trustLevel === 'N2' ? 'terminal' : 'shield'} />
            </span>
            <span className="grow">
              <span className="t">{localizeView(t, approval.view).title}</span>
              <span className="s mono">{approval.view.target}</span>
              <span className="s">
                {approval.trustLevel} · {when(approval.createdAt)}
              </span>
            </span>
            <span className={`tag ${approval.status === 'allowed' ? 'ok' : 'dash'}`}>
              {approval.decision !== null ? t(`r3_decision_${approval.decision}`) : t(`r3_approvalStatus_${approval.status}`)}
            </span>
          </div>
        ))}
      </div>
      <h2 className="sec">{t('r3_checkpointsTitle')}</h2>
      <p className="muted">{t('r3_checkpointsHelp')}</p>
      <Note icon="info" text="r3_checkpointsLimits" />
      {checkpoints.data !== undefined && checkpoints.data.checkpoints.length === 0 && <p className="muted">{t('r3_noCheckpoints')}</p>}
      <div className="list" data-testid="checkpoints-list">
        {checkpoints.data?.checkpoints.map((checkpoint) => (
          <CheckpointRow key={checkpoint.id} client={client} checkpoint={checkpoint} onRestore={setRestoring} onDelete={setDeleting} />
        ))}
      </div>
      {filesPending && (
        <p className="note" role="status">
          {t('e11_checkpointFilesPending')}
        </p>
      )}
      {deleting !== null && client !== null && (
        <ProjectedDialog
          title="e11_checkpointDeleteTitle"
          submitLabel="e11_delete"
          testId="dialog-checkpoint-delete"
          onClose={() => setDeleting(null)}
          onSubmit={async () => {
            const result = checkpointsDeleteResultSchema.parse(await client.request(CHECKPOINTS_DELETE_METHOD, { checkpointId: deleting.id }));
            setFilesPending(result.filesPending);
            checkpoints.reload();
          }}
        >
          <p>{t('e11_checkpointDeleteConfirm', { folder: deleting.folderPath })}</p>
        </ProjectedDialog>
      )}
      {report !== null && (
        <p className="note" role="status" data-testid="restore-report">
          {t('r3_restoreDone', { restored: report.restored.length, removed: report.removed.length, skipped: report.skipped.length, extras: report.extras.length })}
        </p>
      )}
      {report !== null && report.skipped.length > 0 && (
        <ul className="muted" data-testid="restore-skipped">
          {report.skipped.map((item) => (
            <li key={item.path}>
              <span className="mono">{item.path}</span> — {t(`r3_skipReason_${item.reason}`)}
            </li>
          ))}
        </ul>
      )}
      {restoring !== null && client !== null && (
        <RestoreDialog
          client={client}
          checkpoint={restoring}
          onDone={(result) => {
            setReport(result);
            checkpoints.reload();
          }}
          onClose={() => setRestoring(null)}
        />
      )}
    </>
  );
}

export function ApprovalsPage({
  client,
  openSettings,
  initialProjectId,
}: {
  client: ToolsClient | null;
  openSettings: () => void;
  /** Opens the permissions tab with this project selected. */
  initialProjectId?: string | undefined;
}) {
  const { t } = useTranslation();
  const projects = useProjects(client);
  return (
    <div className="page">
      <header className="ph">
        <div>
          <h1>{t('v24_approvalsTitle')}</h1>
          <p>{t('v24_approvalsIntro')}</p>
        </div>
        <div className="acts">
          <button type="button" className="btn sec" onClick={openSettings}>
            <Icon name="sliders" size="sm" />
            {t('v24_adjust')}
          </button>
        </div>
      </header>
      <SectionTabs
        items={['projectedPending', 'projectedRules', 'v24_matrixTab', 'projectedHistory']}
        {...(initialProjectId === undefined ? {} : { initial: 'v24_matrixTab' })}
      >
        {(tab) =>
          tab === 'projectedRules' ? (
            <Rules client={client} projects={projects.data?.projects ?? []} />
          ) : tab === 'v24_matrixTab' ? (
            <Matrix client={client} initialProjectId={initialProjectId} />
          ) : tab === 'projectedHistory' ? (
            <History client={client} />
          ) : (
            <Pending client={client} projects={projects.data?.projects ?? []} />
          )
        }
      </SectionTabs>
    </div>
  );
}
