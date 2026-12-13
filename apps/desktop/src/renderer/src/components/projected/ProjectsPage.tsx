import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PROJECTS_ADD_FOLDER_METHOD,
  PROJECTS_CREATE_METHOD,
  PROJECTS_DELETE_METHOD,
  PROJECTS_REMOVE_FOLDER_METHOD,
  PROJECTS_SET_FOLDER_TRUST_METHOD,
  PROJECTS_UPDATE_METHOD,
  PROJECT_DOCS_CREATE_METHOD,
  PROJECT_DOCS_DELETE_METHOD,
  PROJECT_DOCS_LIST_METHOD,
  PROJECT_DOCS_UPDATE_METHOD,
  projectDocResultSchema,
  projectDocsListResultSchema,
  type ProjectDocDTO,
  projectResultSchema,
  projectsPickFolderResultSchema,
  type ProjectDTO,
} from '@cas/protocol';
import type { Route } from '../../routes';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { announceProjectsChanged,
  errorText,
  modelKey,
  useAgents,
  useModelOptions,
  useProjects,
  pickFolderPath,
  useRemote,
  useThreads,
  type WorkspaceClient,
} from '../workspace/data';
import { EmptyState, Field, Note, PageHeader, ProjectedDialog, Soon, SoonIcon } from './ui';

async function pickFolder(client: WorkspaceClient): Promise<string | null> {
  return projectsPickFolderResultSchema.parse(await pickFolderPath(client)).path;
}

async function addFolder(client: WorkspaceClient, projectId: string, path: string): Promise<void> {
  // The trust question is the user's to answer, however long it takes.
  projectResultSchema.parse(await client.request(PROJECTS_ADD_FOLDER_METHOD, { projectId, path }, { timeoutMs: 30 * 60_000 }));
  announceProjectsChanged();
}

/** Composer anatomy for surfaces whose conversations do not exist yet. */
function ComposerSoon({ placeholder }: { placeholder: string }) {
  const { t } = useTranslation();
  return (
    <div className="cmp">
      <textarea
        className="cmp-input"
        rows={1}
        placeholder={t(placeholder)}
        aria-label={t('message')}
        disabled
      />
      <div className="cmp-bar">
        <SoonIcon label="projectedAttach" icon="clip" small={false} />
        <SoonIcon label="projectedTools" icon="tools" small={false} />
        <span className="grow" />
        <button type="button" className="pill" disabled>
          <Icon name="cloud" />
          <span>{t('projectedModel')}</span>
          <Icon name="chevD" size="xs" />
        </button>
        <button type="button" className="send send-none" aria-label={t('send')} disabled>
          <Icon name="up" />
        </button>
      </div>
    </div>
  );
}

function NewThreadDialog({ onClose }: { onClose: () => void }) {
  return (
    <ProjectedDialog title="v24_newThread" submitLabel="v24_createAndDelegate" onClose={onClose} testId="dialog-new-thread">
      <Field label="wsName" placeholder="v24_threadNameHint" />
      <Field label="v24_goal" kind="textarea" rows={2} />
      <Field label="v24_ownerAgent" kind="select" />
    </ProjectedDialog>
  );
}

/** Create (`project` null) or edit a project. */
function ProjectDialog({
  client,
  project,
  onSaved,
  onWarning,
  onClose,
}: {
  client: WorkspaceClient;
  project: ProjectDTO | null;
  onSaved: () => void;
  onWarning: (message: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const agents = useAgents(client).data?.agents ?? [];
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [instructions, setInstructions] = useState(project?.instructions ?? '');
  const [agentId, setAgentId] = useState(project?.defaultAgentId ?? '');
  const [folder, setFolder] = useState<string | null>(null);
  const models = useModelOptions(client);
  const stored = project?.defaultModelRef ?? null;
  const [model, setModel] = useState(stored ? modelKey(stored) : '');

  const save = async () => {
    const input = {
      name: name.trim(),
      description,
      instructions,
      defaultAgentId: agentId === '' ? null : agentId,
      // A model that is no longer listed is kept as it was.
      defaultModelRef: model === '' ? null : (models.find((option) => modelKey(option.ref) === model)?.ref ?? stored),
    };
    const saved = projectResultSchema.parse(
      project === null
        ? await client.request(PROJECTS_CREATE_METHOD, input)
        : await client.request(PROJECTS_UPDATE_METHOD, { projectId: project.id, ...input }),
    ).project;
    if (folder !== null) {
      // The project already exists: a retry from this form would duplicate it.
      try {
        await addFolder(client, saved.id, folder);
      } catch (cause) {
        onWarning(errorText(cause));
      }
    }
    onSaved();
  };

  return (
    <ProjectedDialog
      title={project === null ? 'projectedNewProject' : 'r2_editProject'}
      submitLabel={project === null ? 'v24_createProject' : 'r2_save'}
      testId={project === null ? 'dialog-new-project' : 'dialog-edit-project'}
      wide
      onClose={onClose}
      onSubmit={save}
      canSubmit={name.trim() !== ''}
    >
      <div className="field">
        <label htmlFor={`${id}-name`}>{t('wsName')}</label>
        <input id={`${id}-name`} data-testid="project-name" className="inp" maxLength={120} placeholder={t('v24_projectNameHint')} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-description`}>{t('projectedDescription')}</label>
        <textarea id={`${id}-description`} className="inp" rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-agent`}>{t('wsAgent')}</label>
        <select id={`${id}-agent`} className="sel" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="">{t('r2_noAgent')}</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-model`}>{t('r2_defaultModel')}</label>
        <select id={`${id}-model`} data-testid="project-model" className="sel" value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="">{t('r2_conversationModel')}</option>
          {models.map((option) => (
            <option key={modelKey(option.ref)} value={modelKey(option.ref)}>
              {option.label}
            </option>
          ))}
          {stored && !models.some((option) => modelKey(option.ref) === modelKey(stored)) && (
            <option value={modelKey(stored)}>{stored.modelId}</option>
          )}
        </select>
      </div>
      {project === null && (
        <div className="field">
          <span className="lbl-s">{t('v24_localFolder')}</span>
          <button
            type="button"
            className="btn sec"
            data-testid="project-pick-folder"
            onClick={() => void pickFolder(client).then((path) => path !== null && setFolder(path), (cause) => onWarning(errorText(cause)))}
          >
            <Icon name="folder" size="sm" />
            {t('v24_chooseFolder')}
          </button>
          {folder !== null && <span className="hint mono">{folder}</span>}
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-instructions`}>{t('projectedInstructions')}</label>
        <textarea id={`${id}-instructions`} className="inp" rows={3} maxLength={20000} placeholder={t('v24_projectInstructionsHint')} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </div>
    </ProjectedDialog>
  );
}

function Coordination({ onNewThread }: { onNewThread: () => void }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('all');
  return (
    <div className="proj-wrap">
      <div className="proj-chat">
        <div className="proj-msgs">
          <EmptyState art="agents" text="v24_coordEmpty" />
        </div>
        <div className="proj-dock">
          <ComposerSoon placeholder="v24_coordPlaceholder" />
          <p className="dock-note hint">{t('v24_coordNote')}</p>
        </div>
      </div>
      <aside className="board" aria-label={t('v24_threads')}>
        <h3>
          <Icon name="agents" size="sm" />
          {t('v24_threads')}
          <button type="button" className="btn ghost sm" onClick={onNewThread}>
            <Icon name="plus" size="xs" />
            {t('v24_thread')}
          </button>
        </h3>
        <div className="filters tight" role="group" aria-label={t('projectedFilter')}>
          {['all', 'projectedActive', 'v24_attention', 'projectedDone'].map((item) => (
            <button key={item} type="button" className="chip sm" aria-pressed={filter === item} onClick={() => setFilter(item)}>
              {t(item)}
            </button>
          ))}
        </div>
        <p className="hint">{t('projectedEmptyBoard')}</p>
        <div className="tcard ghost" data-testid="projected-structure">
          <div className="h">
            <span className="dot" />
            <b className="ghost-text">{t('v24_threadName')}</b>
            <span className="tag dash">{t('wsStatus')}</span>
          </div>
          <div className="g">{t('v24_goal')}</div>
          <div className="m">
            <span>{t('wsAgent')}</span>
            <span>·</span>
            <span>{t('projectedModel')}</span>
            <span>·</span>
            <span>{t('projectedLocation')}</span>
          </div>
          <span className="bar" />
          <div className="acts">
            <Soon label="v24_enterThread" />
            <Soon label="v24_askFix" kind="ghost" />
          </div>
        </div>
        <h3 className="next">
          <Icon name="rocket" size="sm" />
          {t('projectedDelivery')}
        </h3>
        <div className="tcard">
          <div className="g">{t('v24_deliveryHelp')}</div>
          <span className="bar" />
          <div className="acts">
            <Soon label="projectedPrepareDelivery" icon="rocket" />
          </div>
        </div>
      </aside>
    </div>
  );
}

function ProjectConversations({
  client,
  project,
  onOpenThread,
  onNewConversation,
}: {
  client: WorkspaceClient;
  project: ProjectDTO;
  onOpenThread: (threadId: string) => void;
  onNewConversation: (projectId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const threads = useThreads(client);
  const own = threads.data?.threads.filter((thread) => thread.projectId === project.id);
  return (
    <div className="page">
      <div className="list-head">
        <h2 className="sec">{t('v24_projectConversations')}</h2>
        <button type="button" className="btn pri sm" data-testid="project-new-conversation" onClick={() => onNewConversation(project.id)}>
          <Icon name="plus" size="xs" />
          {t('newChat')}
        </button>
      </div>
      {threads.error !== undefined && <p className="note err" role="alert">{threads.error}</p>}
      {own?.length === 0 && <EmptyState art="projects" text="r2_noProjectConversations" />}
      <div className="list">
        {own?.map((thread) => (
          <div className="li clickable" key={thread.id}>
            <span className="tile">
              <Icon name="chat" />
            </span>
            <span className="grow">
              <button type="button" className="li-link t" onClick={() => onOpenThread(thread.id)}>
                {thread.title}
              </button>
              <span className="s">{new Intl.DateTimeFormat(i18n.language).format(new Date(thread.updatedAt))}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AsideSection({ icon, title, children, action }: {
  icon: IconName;
  title: string;
  children: ReactNode;
  action?: { readonly label: string; readonly icon: IconName; readonly onClick: () => void };
}) {
  const { t } = useTranslation();
  return (
    <div className="aside-sec">
      <h4 aria-label={t(title)}>
        <Icon name={icon} size="xs" />
        {t(title)}
        {action !== undefined && (
          <button type="button" className="ib sm" aria-label={t(action.label)} title={t(action.label)} onClick={action.onClick}>
            <Icon name={action.icon} size="xs" />
          </button>
        )}
      </h4>
      {children}
    </div>
  );
}

/** Documentation of the project (RF-PROJ-10): text documents written here. */
function ProjectDocs({ client, projectId }: { client: WorkspaceClient; projectId: string }) {
  const { t } = useTranslation();
  const docs = useRemote(client, PROJECT_DOCS_LIST_METHOD, { projectId }, projectDocsListResultSchema);
  const [editing, setEditing] = useState<ProjectDocDTO | 'new' | null>(null);
  const [removing, setRemoving] = useState<ProjectDocDTO | null>(null);
  const list = docs.data?.docs;
  return (
    <AsideSection icon="md" title="v24_documentation" action={{ label: 'r2_newDoc', icon: 'plus', onClick: () => setEditing('new') }}>
      {docs.error !== undefined && <p className="note err" role="alert">{docs.error}</p>}
      {list?.length === 0 && <p>{t('v24_noDocs')}</p>}
      {list?.map((doc) => (
        <p className="folder-row" key={doc.id}>
          <Icon name="file" size="xs" />
          <button type="button" className="li-link grow" onClick={() => setEditing(doc)}>
            {doc.title}
          </button>
          <button type="button" className="ib sm" aria-label={t('r2_deleteNamed', { name: doc.title })} title={t('delete')} onClick={() => setRemoving(doc)}>
            <Icon name="trash" size="xs" />
          </button>
        </p>
      ))}
      {editing !== null && (
        <DocDialog
          client={client}
          projectId={projectId}
          doc={editing === 'new' ? null : editing}
          onSaved={docs.reload}
          onClose={() => setEditing(null)}
        />
      )}
      {removing !== null && (
        <ProjectedDialog
          title="r2_deleteDoc"
          submitLabel="delete"
          testId="dialog-delete-doc"
          onClose={() => setRemoving(null)}
          onSubmit={async () => {
            await client.request(PROJECT_DOCS_DELETE_METHOD, { docId: removing.id });
            docs.reload();
          }}
        >
          <p>{t('r2_deleteDocConfirm', { name: removing.title })}</p>
        </ProjectedDialog>
      )}
    </AsideSection>
  );
}

function DocDialog({ client, projectId, doc, onSaved, onClose }: {
  client: WorkspaceClient;
  projectId: string;
  doc: ProjectDocDTO | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [title, setTitle] = useState(doc?.title ?? '');
  const [content, setContent] = useState(doc?.content ?? '');
  const save = async () => {
    const input = { title: title.trim(), content };
    projectDocResultSchema.parse(
      doc === null
        ? await client.request(PROJECT_DOCS_CREATE_METHOD, { projectId, ...input })
        : await client.request(PROJECT_DOCS_UPDATE_METHOD, { docId: doc.id, ...input }),
    );
    onSaved();
  };
  return (
    <ProjectedDialog
      title={doc === null ? 'r2_newDoc' : 'r2_editDoc'}
      submitLabel="r2_save"
      testId="dialog-doc"
      wide
      onClose={onClose}
      onSubmit={save}
      canSubmit={title.trim() !== ''}
    >
      <div className="field">
        <label htmlFor={`${id}-title`}>{t('wsName')}</label>
        <input id={`${id}-title`} data-testid="doc-title" className="inp" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-content`}>{t('r2_docContent')}</label>
        <textarea id={`${id}-content`} data-testid="doc-content" className="inp mono" rows={12} maxLength={200000} value={content} onChange={(e) => setContent(e.target.value)} />
      </div>
      <Note text="r2_docNote" />
    </ProjectedDialog>
  );
}

function ProjectDetails({
  client,
  project,
  navigate,
  onOpenPermissions,
  onEdit,
  onChanged,
  onWarning,
}: {
  client: WorkspaceClient;
  project: ProjectDTO;
  navigate: (route: Route) => void;
  onOpenPermissions: (projectId: string) => void;
  onEdit: () => void;
  onChanged: () => void;
  onWarning: (message: string) => void;
}) {
  const { t } = useTranslation();
  const agent = useAgents(client).data?.agents.find((candidate) => candidate.id === project.defaultAgentId);
  const repos = project.folders.filter((folder) => folder.kind === 'repo');
  const link = (route: Route, label: string) => (
    <button type="button" className="btn ghost sm" onClick={() => navigate(route)}>
      {t(label)}
      <Icon name="arrowR" size="xs" />
    </button>
  );
  const run = (action: () => Promise<unknown>) => void action().then(onChanged, (cause) => onWarning(errorText(cause)));
  const grant = () =>
    run(async () => {
      const path = await pickFolder(client);
      if (path !== null) await addFolder(client, project.id, path);
    });
  const trust = (folderId: string, trusted: boolean) =>
    run(async () => {
      await client.request(PROJECTS_SET_FOLDER_TRUST_METHOD, { projectId: project.id, folderId, trusted }, { timeoutMs: 30 * 60_000 });
      announceProjectsChanged();
    });
  const edit = { label: 'r2_editProject', icon: 'edit', onClick: onEdit } as const;
  return (
    <div className="page">
      <div className="cols detail-cols">
        <div>
          <h2 className="sec first">{t('projectedDescription')}</h2>
          <p className="muted">{project.description === '' ? t('v24_noDescription') : project.description}</p>
          <AsideSection icon="doc" title="v24_projectInstructions" action={edit}>
            <p className="prewrap">{project.instructions === '' ? t('v24_noInstructions') : project.instructions}</p>
          </AsideSection>
          <AsideSection icon="check" title="v24_todos">
            <p>{t('v24_noTodos')}</p>
          </AsideSection>
          <AsideSection icon="history" title="v24_recentActivity">
            <p>{t('projectedEmptyActivity')}</p>
          </AsideSection>
        </div>
        <aside>
          <AsideSection icon="folder" title="projectedFolders" action={{ label: 'v24_addFolder', icon: 'plus', onClick: grant }}>
            {project.folders.length === 0 && <p>{t('v24_noFolders')}</p>}
            {project.folders.map((folder) => (
              <p className="folder-row" key={folder.id}>
                <span className="mono grow">{folder.path}</span>
                {!folder.trusted && <span className="muted">{t('v26_untrusted')}</span>}
                <button
                  type="button"
                  className="btn ghost sm"
                  data-testid={folder.trusted ? 'folder-distrust' : 'folder-trust'}
                  aria-label={t(folder.trusted ? 'v26_distrustNamed' : 'v26_trustNamed', { name: folder.path })}
                  onClick={() => trust(folder.id, !folder.trusted)}
                >
                  {t(folder.trusted ? 'v26_distrust' : 'v26_trust')}
                </button>
                <button
                  type="button"
                  className="ib sm"
                  aria-label={t('r2_removeNamed', { name: folder.path })}
                  title={t('r2_remove')}
                  onClick={() => run(() => client.request(PROJECTS_REMOVE_FOLDER_METHOD, { projectId: project.id, folderId: folder.id }).then(announceProjectsChanged))}
                >
                  <Icon name="x" size="xs" />
                </button>
              </p>
            ))}
            {project.folders.length > 0 && <Note text="r2_folderAccessNote" />}
          </AsideSection>
          <AsideSection icon="branch" title="projectedGit">
            {repos.length === 0 ? (
              <p>{t('v24_noRepos')}</p>
            ) : (
              repos.map((folder) => (
                <p className="mono" key={folder.id}>
                  {folder.path.split(/[\\/]/).filter(Boolean).pop()}
                </p>
              ))
            )}
          </AsideSection>
          <ProjectDocs client={client} projectId={project.id} />
          <AsideSection icon="brain" title="v24_projectMemory">
            {link('memory', 'v24_seeMemory')}
          </AsideSection>
          <AsideSection icon="shield" title="projectedPermissions">
            <button type="button" className="btn ghost sm" data-testid="project-permissions" onClick={() => onOpenPermissions(project.id)}>
              {t('v24_projectPermissions')}
              <Icon name="arrowR" size="xs" />
            </button>
          </AsideSection>
          <AsideSection icon="agents" title="v24_assignedAgents" action={edit}>
            <p>{agent?.name ?? t('r2_noAgent')}</p>
          </AsideSection>
        </aside>
      </div>
    </div>
  );
}

export function ProjectsPage({
  client,
  navigate,
  onOpenThread,
  onNewConversation,
  onOpenPermissions,
  initialProjectId,
}: {
  onOpenPermissions: (projectId: string) => void;
  initialProjectId?: string | undefined;
  client: WorkspaceClient | null;
  navigate: (route: Route) => void;
  onOpenThread: (threadId: string) => void;
  onNewConversation: (projectId: string) => void;
}) {
  const { t } = useTranslation();
  const projects = useProjects(client);
  const list = projects.data?.projects;
  const [openId, setOpenId] = useState<string | null>(initialProjectId ?? null);
  const [dialog, setDialog] = useState<'create' | 'edit' | 'delete' | 'thread' | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const close = () => setDialog(null);
  const open = list?.find((project) => project.id === openId);
  const alert = (warning ?? projects.error) !== undefined && (warning ?? projects.error) !== null && (
    <p className="note err" role="alert">
      {warning ?? projects.error}
    </p>
  );

  if (open !== undefined && client !== null) {
    return (
      <div className="proj-view" data-testid="project-detail">
        <div className="proj-head">
          <button type="button" className="btn ghost sm" data-testid="project-back" onClick={() => setOpenId(null)}>
            <Icon name="chevL" size="sm" />
            {t('projects')}
          </button>
          <span className="faint">/</span>
          <h1>{open.name}</h1>
          <span className="grow" />
          <button type="button" className="ib" aria-label={t('r2_editProject')} title={t('r2_editProject')} onClick={() => setDialog('edit')}>
            <Icon name="edit" size="sm" />
          </button>
          <button type="button" className="ib" aria-label={t('r2_deleteProject')} title={t('r2_deleteProject')} onClick={() => setDialog('delete')}>
            <Icon name="trash" size="sm" />
          </button>
        </div>
        {alert}
        <SectionTabs
          className="ptabs"
          panelClassName="proj-panel"
          items={['wsCoordination', 'conversations', 'projectedProjectDetails']}
          initial="conversations"
          icons={{ wsCoordination: 'agents', conversations: 'chat', projectedProjectDetails: 'folder' }}
        >
          {(tab) =>
            tab === 'wsCoordination' ? (
              <Coordination onNewThread={() => setDialog('thread')} />
            ) : tab === 'conversations' ? (
              <ProjectConversations client={client} project={open} onOpenThread={onOpenThread} onNewConversation={onNewConversation} />
            ) : (
              <ProjectDetails
                client={client}
                project={open}
                navigate={navigate}
                onOpenPermissions={onOpenPermissions}
                onEdit={() => setDialog('edit')}
                onChanged={() => {
                  setWarning(null);
                  projects.reload();
                }}
                onWarning={setWarning}
              />
            )
          }
        </SectionTabs>
        {dialog === 'thread' && <NewThreadDialog onClose={close} />}
        {dialog === 'edit' && (
          <ProjectDialog client={client} project={open} onSaved={projects.reload} onWarning={setWarning} onClose={close} />
        )}
        {dialog === 'delete' && (
          <ProjectedDialog
            title="r2_deleteProject"
            submitLabel="delete"
            testId="dialog-delete-project"
            onClose={close}
            onSubmit={async () => {
              await client.request(PROJECTS_DELETE_METHOD, { projectId: open.id });
              setOpenId(null);
              projects.reload();
            }}
          >
            <p>{t('r2_deleteProjectConfirm', { name: open.name })}</p>
          </ProjectedDialog>
        )}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="projects"
        description="projectedProjectsIntro"
        actions={
          <>
            <SoonIcon label="projectedSort" icon="sort" />
            <button type="button" className="btn pri" data-testid="new-project" disabled={client === null} onClick={() => setDialog('create')}>
              <Icon name="plus" size="sm" />
              {t('projectedNewProject')}
            </button>
          </>
        }
      />
      {alert}
      {(client === null || list?.length === 0) && (
        <EmptyState art="projects" text="r2_projectsEmpty">
          <button type="button" className="btn sec" disabled={client === null} onClick={() => setDialog('create')}>
            {t('projectedFirstProject')}
          </button>
        </EmptyState>
      )}
      <div className="list">
        {list?.map((project) => (
          <button
            type="button"
            className="li clickable li-row"
            key={project.id}
            aria-label={t('r2_openNamed', { name: project.name })}
            onClick={() => setOpenId(project.id)}
          >
            <span className="tile">
              <Icon name="projects" />
            </span>
            <span className="grow">
              <span className="t">{project.name}</span>
              {project.description !== '' && <span className="s">{project.description}</span>}
            </span>
            <span className="btn ghost sm" aria-hidden="true">
              {t('r2_open')}
              <Icon name="chevR" size="xs" />
            </span>
          </button>
        ))}
      </div>
      {dialog === 'create' && client !== null && (
        <ProjectDialog client={client} project={null} onSaved={projects.reload} onWarning={setWarning} onClose={close} />
      )}
    </div>
  );
}
