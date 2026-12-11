import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHECKPOINTS_CREATE_METHOD,
  CHECKPOINTS_LIST_METHOD,
  CHECKPOINTS_RESTORE_METHOD,
  JOURNAL_LIST_METHOD,
  JOURNAL_RESOLVE_METHOD,
  PERMISSIONS_LIST_METHOD,
  PERMISSIONS_REVOKE_METHOD,
  PROJECTS_SET_FOLDER_ACCESS_METHOD,
  checkpointsListResultSchema,
  checkpointsRestoreResultSchema,
  journalListResultSchema,
  permissionsListResultSchema,
  type ApprovalDTO,
  type CheckpointDTO,
  type ProjectDTO,
  type RestoreReport,
} from '@cas/protocol';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { ApprovalCard, describePattern } from '../tools/ApprovalCard';
import { localizeView } from '../tools/localize-view';
import { useApprovals, type ToolsClient } from '../tools/data';
import { errorText, useProjects, useRemote } from '../workspace/data';
import { EmptyState, Note, ProjectedDialog, SelectSoon } from './ui';

/** Rows of the permission matrix (prototype `.perm-grid`); the matrix stays a projection in R3. */
const MATRIX: readonly (readonly [string, IconName])[] = [
  ['v24_permRead', 'folder'],
  ['v24_permWrite', 'folder'],
  ['v24_permOutside', 'folder'],
  ['v24_permCommands', 'terminal'],
  ['v24_permInternet', 'globe'],
  ['v24_permGitRead', 'branch'],
  ['v24_permGitWrite', 'branch'],
  ['v24_permDestructive', 'alert'],
  ['v24_permBrowser', 'app'],
  ['v24_permComputer', 'cursor'],
  ['v24_permConnector', 'plug'],
];
const NA_OPTION = '—';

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
  const revoke = async (ruleId: string) => {
    if (client === null) return;
    setFailure(null);
    try {
      await client.request(PERMISSIONS_REVOKE_METHOD, { ruleId });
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
          const pattern = describePattern(t, rule.pattern);
          return (
            <div className="li" key={rule.id} data-testid={`rule-${rule.id}`}>
              <span className="tile">
                <Icon name={rule.pattern.kind === 'command' ? 'terminal' : 'folder'} />
              </span>
              <span className="grow">
                <span className="t mono">{pattern}</span>
                <span className="s">
                  {t('r3_projectLabel')}: {projects.find((project) => project.id === rule.projectId)?.name ?? rule.projectId}
                </span>
              </span>
              <span className="tag dash">{t(rule.scope === 'session' ? 'r3_scopeSession' : 'r3_scopeAlways')}</span>
              <button type="button" className="btn sec sm" aria-label={t('r3_revokeNamed', { pattern })} onClick={() => void revoke(rule.id)}>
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

function Matrix({ client }: { client: ToolsClient | null }) {
  const { t } = useTranslation();
  const projects = useProjects(client);
  return (
    <>
      <p className="muted">{t('v24_matrixIntro')}</p>
      <div className="table-scroll">
        <div className="grid-table perm-grid" data-testid="permission-matrix">
          <div className="hd">{t('v24_actionOrTool')}</div>
          <div className="hd">{t('projectedGlobal')}</div>
          <div className="hd">
            <SelectSoon label="wsProject" value="wsProject" />
          </div>
          <div className="hd">
            <SelectSoon label="wsAgent" value="wsAgent" />
          </div>
          {MATRIX.map(([name, icon]) => (
            <div className="perm-row" key={name}>
              <div>
                <Icon name={icon} size="sm" />
                {t(name)}
              </div>
              {['projectedGlobal', 'wsProject', 'wsAgent'].map((level) => (
                <div key={level}>
                  <select className="sel" aria-label={`${t(name)} · ${t(level)}`} disabled>
                    <option>{NA_OPTION}</option>
                  </select>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <Folders client={client} projects={projects.data?.projects ?? []} reload={projects.reload} />
    </>
  );
}

function CheckpointRow({ checkpoint, onRestore }: { checkpoint: CheckpointDTO; onRestore: (checkpoint: CheckpointDTO) => void }) {
  const { t } = useTranslation();
  const when = useWhen();
  return (
    <div className="li cp-row" data-testid={`checkpoint-${checkpoint.id}`}>
      <span className="tile">
        <Icon name="history" />
      </span>
      <span className="grow">
        <span className="t mono">{checkpoint.folderPath}</span>
        <span className="s">
          {when(checkpoint.createdAt)} · {checkpoint.reason} · {t('r3_checkpointFiles', { count: checkpoint.fileCount })}
        </span>
      </span>
      {!checkpoint.complete && <span className="tag warn">{t('r3_checkpointPartial')}</span>}
      {checkpoint.restoredAt !== null && <span className="tag dash">{t('r3_checkpointRestored')}</span>}
      <button type="button" className="btn sec sm" aria-label={t('r3_restoreNamed', { when: when(checkpoint.createdAt) })} onClick={() => onRestore(checkpoint)}>
        {t('r3_restore')}
      </button>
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
          <CheckpointRow key={checkpoint.id} checkpoint={checkpoint} onRestore={setRestoring} />
        ))}
      </div>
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

export function ApprovalsPage({ client, openSettings }: { client: ToolsClient | null; openSettings: () => void }) {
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
          <span className="note">
            <Icon name="shield" size="xs" />
            {t('v24_permissionMode')}
          </span>
          <button type="button" className="btn sec" onClick={openSettings}>
            <Icon name="sliders" size="sm" />
            {t('v24_adjust')}
          </button>
        </div>
      </header>
      <SectionTabs items={['projectedPending', 'projectedRules', 'v24_matrixTab', 'projectedHistory']}>
        {(tab) =>
          tab === 'projectedRules' ? (
            <Rules client={client} projects={projects.data?.projects ?? []} />
          ) : tab === 'v24_matrixTab' ? (
            <Matrix client={client} />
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
