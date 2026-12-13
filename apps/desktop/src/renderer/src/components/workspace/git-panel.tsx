import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GIT_DIFF_METHOD,
  GIT_STATUS_METHOD,
  GIT_SWITCH_METHOD,
  GIT_WORKTREE_METHOD,
  gitDiffResultSchema,
  gitStatusResultSchema,
  gitWorktreeResultSchema,
  type GitFolderDTO,
} from '@cas/protocol';
import { Icon } from '../icons';
import { RepositoryControls } from '../WorkspaceControls';
import { PICK_FOLDER_TIMEOUT_MS, useContextRefresh, useProjects, useRemote, useThreads, type WorkspaceClient } from './data';

/** The repository of the conversation's project: branch, changes, diffs and worktrees (UX-08). */
export function GitPanel({ client, threadId }: { client: WorkspaceClient; threadId: string }) {
  const { t } = useTranslation();
  const projectId = useThreads(client).data?.threads.find((thread) => thread.id === threadId)?.projectId;
  const project = useProjects(client).data?.projects.find((candidate) => candidate.id === projectId);
  if (project === undefined) return <p className="note panel-text">{t('git_noProject')}</p>;
  return <ProjectRepositories key={project.id} client={client} threadId={threadId} projectId={project.id} />;
}

function ProjectRepositories({ client, threadId, projectId }: { client: WorkspaceClient; threadId: string; projectId: string }) {
  const { t } = useTranslation();
  const status = useRemote(client, GIT_STATUS_METHOD, { projectId }, gitStatusResultSchema);
  // What the agent did may have changed the files.
  useContextRefresh(client, threadId, status.reload);
  const [chosen, setChosen] = useState<string | null>(null);
  const repositories = status.data?.folders.filter((folder) => folder.repository !== null) ?? [];
  const current = repositories.find((folder) => folder.folderId === chosen) ?? repositories[0];
  const failures = status.data?.folders.filter((folder) => folder.error !== null) ?? [];
  return (
    <div className="git" data-testid="git-panel">
      <div className="panel-bar">
        {repositories.length > 1 ? (
          <select className="sel grow" aria-label={t('git_repository')} value={current?.folderId} onChange={(event) => setChosen(event.target.value)}>
            {repositories.map((folder) => (
              <option key={folder.folderId} value={folder.folderId}>
                {folder.path}
              </option>
            ))}
          </select>
        ) : (
          <span className="note grow mono ctx-path" title={current?.repository?.root}>
            {current?.repository?.root ?? ''}
          </span>
        )}
        <button type="button" className="ib sm" aria-label={t('wsReload')} title={t('wsReload')} onClick={status.reload}>
          <Icon name="refresh" size="xs" />
        </button>
      </div>
      {status.error !== undefined && status.error !== null && <p className="note err" role="alert">{status.error}</p>}
      {failures.map((folder) => (
        <p className="note err" role="alert" key={folder.folderId}>
          {folder.error}
        </p>
      ))}
      {status.data !== undefined && current === undefined && <p className="note panel-text">{t('git_none')}</p>}
      {current !== undefined && <Repository key={current.folderId} client={client} projectId={projectId} folder={current} reload={status.reload} />}
    </div>
  );
}

function Repository({ client, projectId, folder, reload }: { client: WorkspaceClient; projectId: string; folder: GitFolderDTO; reload: () => void }) {
  const { t } = useTranslation();
  const repository = folder.repository!;
  const [target, setTarget] = useState(repository.branch ?? '');
  const [name, setName] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = { projectId, folderId: folder.folderId };
  const act = async (action: () => Promise<string | null>): Promise<void> => {
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      setNotice(await action());
      reload();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const switchTo = (branch: string, create: boolean) =>
    act(async () => {
      await client.request(GIT_SWITCH_METHOD, { ...ref, branch, create });
      setTarget(branch);
      setName('');
      return t('git_switched', { branch });
    });
  const addWorktree = () =>
    act(async () => {
      const { path } = gitWorktreeResultSchema.parse(
        await client.request(GIT_WORKTREE_METHOD, { ...ref, branch: name }, { timeoutMs: PICK_FOLDER_TIMEOUT_MS }),
      );
      if (path === null) return null;
      setName('');
      return t('git_worktreeAdded', { path });
    });
  const locked = busy || !folder.writable;
  return (
    <>
      <div className="git-sec pad">
        <div className="row">
          <Icon name="branch" size="sm" />
          <b className="mono grow" data-testid="git-branch">
            {repository.branch ?? t('git_detached')}
          </b>
        </div>
        <div className="row git-row">
          <select className="sel grow" aria-label={t('git_branches')} value={target} onChange={(event) => setTarget(event.target.value)}>
            {repository.branches.map((branch) => (
              <option key={branch} value={branch}>
                {branch}
              </option>
            ))}
          </select>
          <button type="button" className="btn sec sm" disabled={locked || target === '' || target === repository.branch} onClick={() => void switchTo(target, false)}>
            {t('git_switch')}
          </button>
        </div>
        <div className="row git-row">
          <input className="inp sm grow" aria-label={t('git_newName')} placeholder={t('git_newName')} value={name} onChange={(event) => setName(event.target.value)} />
          <button type="button" className="btn sec sm" disabled={locked || name === ''} onClick={() => void switchTo(name, true)}>
            {t('git_createBranch')}
          </button>
          <button type="button" className="btn ghost sm" disabled={locked || name === ''} onClick={() => void addWorktree()}>
            {t('git_createWorktree')}
          </button>
        </div>
        {!folder.writable && <p className="note">{t('git_readOnly')}</p>}
        {notice !== null && <p className="note" role="status">{notice}</p>}
        {failure !== null && <p className="note err" role="alert">{failure}</p>}
      </div>
      <div className="git-sec">
        <div className="h">{t('git_changes', { count: repository.changes.length })}</div>
        {repository.changes.length === 0 && <p className="note">{t('git_clean')}</p>}
        {repository.changes.map((change) => (
          <div key={change.path}>
            <button type="button" className="git-file" aria-expanded={open === change.path} onClick={() => setOpen(open === change.path ? null : change.path)}>
              <span className="git-code mono">{change.code.trim()}</span>
              <span className="mono grow ctx-path" title={change.path}>
                {change.path}
              </span>
            </button>
            {open === change.path && <FileDiff client={client} params={{ ...ref, path: change.path }} />}
          </div>
        ))}
        {repository.truncated && <p className="note">{t('git_truncated')}</p>}
      </div>
      <div className="git-sec">
        <div className="h">{t('git_worktrees')}</div>
        {repository.worktrees.map((entry) => (
          <div className="ctx-line" key={entry.path}>
            <span className="mono grow ctx-path" title={entry.path}>
              {entry.path}
            </span>
            <span className="ctx-meta">{entry.branch ?? t('git_detached')}</span>
          </div>
        ))}
        <p className="note">{t('git_worktreeNote')}</p>
      </div>
    </>
  );
}

function FileDiff({ client, params }: { client: WorkspaceClient; params: { projectId: string; folderId: string; path: string } }) {
  const diff = useRemote(client, GIT_DIFF_METHOD, params, gitDiffResultSchema);
  if (diff.error !== undefined && diff.error !== null) return <p className="note err" role="alert">{diff.error}</p>;
  if (diff.data === undefined) return null;
  return (
    <pre className="git-diff" data-testid="git-diff">
      {diff.data?.diff.split('\n').map((line, index) => (
        <span key={index} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : undefined}>
          {line}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

/** The repository and branch of the project a new Code conversation will belong to. */
export function RepositoryPills({ client, projectId }: { client: WorkspaceClient | null; projectId: string | null }) {
  const status = useRemote(client, GIT_STATUS_METHOD, projectId === null ? null : { projectId }, gitStatusResultSchema);
  const repository = status.data?.folders.find((folder) => folder.repository !== null)?.repository;
  // Without a repository both places say so, with the selectors disabled.
  if (repository === undefined || repository === null) return <RepositoryControls />;
  return (
    <div className="row" data-testid="repository-pills">
      <span className="pill outline" title={repository.root}>
        <Icon name="folder" size="sm" />
        <span>{repository.root.split(/[\\/]/).filter(Boolean).pop()}</span>
      </span>
      <span className="pill outline">
        <Icon name="branch" size="sm" />
        <span>{repository.branch ?? '—'}</span>
      </span>
    </div>
  );
}
