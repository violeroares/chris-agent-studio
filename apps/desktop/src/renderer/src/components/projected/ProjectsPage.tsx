import {
  projectPresentation,
  saveProjectPresentation,
  projectIcons,
  projectColors,
  type ProjectPresentation,
} from './project-presentation';
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MEMORY_LIST_METHOD,
  memoryListResultSchema,
  ARTIFACTS_GET_METHOD,
  ARTIFACTS_LIST_METHOD,
  artifactsGetResultSchema,
  artifactsListResultSchema,
  RUNS_LIST_METHOD,
  runsListResultSchema,
  type ThreadSummary,
  type ModelRef,
  PROJECTS_SET_FOLDER_ACCESS_METHOD,
  PROJECTS_ADD_FOLDER_METHOD,
  PERMISSION_MODES,
  PERMISSIONS_SET_SETTINGS_METHOD,
  type PermissionMode,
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
import { usePermissionSettings } from '../permissions/data';
import { ContextBody } from '../WorkspacePanels';
import { Menu, type MenuEntry } from '../Menu';
import { relativeTime } from '../workspace/budget';
import {
  announceProjectsChanged,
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
import { EmptyState, Note, PageHeader, ProjectedDialog } from './ui';

async function pickFolder(client: WorkspaceClient): Promise<string | null> {
  return projectsPickFolderResultSchema.parse(await pickFolderPath(client)).path;
}

async function addFolder(client: WorkspaceClient, projectId: string, path: string): Promise<void> {
  // The trust question is the user's to answer, however long it takes.
  projectResultSchema.parse(
    await client.request(PROJECTS_ADD_FOLDER_METHOD, { projectId, path }, { timeoutMs: 30 * 60_000 }),
  );
  announceProjectsChanged();
}

function ProjectDialog({
  client,
  project,
  onSaved,
  onWarning,
  onClose,
  appearance,
  onAppearance,
  onOpenPermissions,
}: {
  client: WorkspaceClient;
  project: ProjectDTO | null;
  onSaved: () => void;
  onWarning: (message: string) => void;
  onClose: () => void;
  appearance?: ProjectPresentation | undefined;
  onAppearance: (id: string, patch: ProjectPresentation) => void;
  onOpenPermissions: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [section, setSection] = useState<'general' | 'memory' | 'environment' | 'permissions'>('general');
  const [mode, setMode] = useState<PermissionMode | '' | undefined>();
  const [appearanceMenu, setAppearanceMenu] = useState<HTMLElement | null>(null);
  const [icon, setIcon] = useState(appearance?.icon ?? 'projects');
  const [color, setColor] = useState(appearance?.color ?? 'neutral');
  const { settings } = usePermissionSettings(project === null ? null : client, project?.id ?? null, null);
  const memories = useRemote(
    client,
    MEMORY_LIST_METHOD,
    project === null || section !== 'memory' ? null : { scope: 'project', projectId: project.id },
    memoryListResultSchema,
  );
  const agents = useAgents(client).data?.agents ?? [];
  const models = useModelOptions(client);
  const stored = project?.defaultModelRef ?? null;
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [instructions, setInstructions] = useState(project?.instructions ?? '');
  const [agentId, setAgentId] = useState(project?.defaultAgentId ?? '');
  const [folder, setFolder] = useState<string | null>(null);
  const [model, setModel] = useState(stored ? modelKey(stored) : '');
  const [localWarning, setLocalWarning] = useState<string | null>(null);
  const creating = project === null;
  const warn = (message: string) => {
    setLocalWarning(message);
    onWarning(message);
  };

  const save = async () => {
    const input = {
      name: name.trim(),
      description,
      instructions,
      defaultAgentId: agentId === '' ? null : agentId,
      defaultModelRef:
        model === '' ? null : (models.find((option) => modelKey(option.ref) === model)?.ref ?? stored),
    };
    const saved = projectResultSchema.parse(
      creating
        ? await client.request(PROJECTS_CREATE_METHOD, input)
        : await client.request(PROJECTS_UPDATE_METHOD, { projectId: project.id, ...input }),
    ).project;
    if (appearance?.icon !== icon || appearance?.color !== color) onAppearance(saved.id, { icon, color });
    if (mode !== undefined && settings !== undefined) {
      try {
        const { legacyFullAccess: _, mode: _oldMode, ...layer } = settings.project ?? {};
        await client.request(
          PERMISSIONS_SET_SETTINGS_METHOD,
          { scope: 'project', targetId: saved.id, layer: { ...layer, ...(mode === '' ? {} : { mode }) } },
          { timeoutMs: 30 * 60_000 },
        );
      } catch (cause) {
        warn(errorText(cause));
      }
    }
    if (folder !== null) {
      try {
        await addFolder(client, saved.id, folder);
      } catch (cause) {
        warn(errorText(cause));
      }
    }
    onSaved();
  };
  const nameField = (
    <div className="project-name-field">
      <button
        type="button"
        className="project-badge"
        data-project-color={color}
        aria-label={t('projectIcon')}
        aria-haspopup="menu"
        aria-expanded={appearanceMenu !== null}
        onClick={(event) => setAppearanceMenu(event.currentTarget)}
      >
        <Icon name={icon} size="sm" />
      </button>
      <input
        id={id + '-name'}
        data-testid="project-name"
        className="inp"
        maxLength={120}
        placeholder={t('v24_projectNameHint')}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Menu
        anchorEl={appearanceMenu}
        width={218}
        onClose={() => setAppearanceMenu(null)}
        ariaLabel={t('projectIcon')}
        entries={[
          { kind: 'header', id: 'icon', label: t('projectIcon') },
          ...projectIcons.map((item): MenuEntry => ({
            id: item,
            label: t('projectIcon_' + item),
            icon: item,
            checked: item === icon,
            onSelect: () => setIcon(item),
          })),
          { kind: 'divider', id: 'div-color' },
          { kind: 'header', id: 'color', label: t('projectColor') },
          ...projectColors.map((item): MenuEntry => ({
            id: item,
            label: t('projectColor_' + item),
            checked: item === color,
            onSelect: () => setColor(item),
          })),
        ]}
      />
    </div>
  );
  const descriptionField = (
    <div className="field">
      <label htmlFor={id + '-description'}>{t(creating ? 'projectObjective' : 'projectedDescription')}</label>
      <textarea
        id={id + '-description'}
        className="inp"
        rows={3}
        maxLength={2000}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
    </div>
  );
  const sections = [
    { id: 'general', label: 'projectGeneral', icon: 'sliders' },
    { id: 'memory', label: 'memory', icon: 'brain' },
    { id: 'environment', label: 'ctxp_environment', icon: 'laptop' },
    { id: 'permissions', label: 'projectedPermissions', icon: 'shield' },
  ] as const;
  return (
    <ProjectedDialog
      title={creating ? 'projectedNewProject' : 'projectSettings'}
      submitLabel={creating ? 'v24_createProject' : 'r2_save'}
      testId={creating ? 'dialog-new-project' : 'dialog-edit-project'}
      wide={!creating}
      onClose={onClose}
      onSubmit={save}
      canSubmit={name.trim() !== ''}
    >
      {creating ? (
        <div className="project-create-form">
          <div className="field">
            <label htmlFor={id + '-name'}>{t('wsName')}</label>
            {nameField}
          </div>
          {descriptionField}
          <div className="project-folder-box">
            <div className="project-folder-row">
              <strong className="grow">{t('projectContext')}</strong>
              <button
                type="button"
                className="ib sm"
                aria-label={t('v24_chooseFolder')}
                data-testid="project-pick-folder"
                onClick={() =>
                  void pickFolder(client).then(
                    (path) => {
                      if (path !== null) setFolder(path);
                    },
                    (cause) => warn(errorText(cause)),
                  )
                }
              >
                <Icon name="plus" size="sm" />
              </button>
            </div>
            {folder === null ? (
              <button
                type="button"
                className="project-choose-folder"
                onClick={() =>
                  void pickFolder(client).then(
                    (path) => {
                      if (path !== null) setFolder(path);
                    },
                    (cause) => warn(errorText(cause)),
                  )
                }
              >
                {t('v24_chooseFolder')}
              </button>
            ) : (
              <div className="project-folder-row">
                <Icon name="folder" size="sm" />
                <span className="mono grow">{folder}</span>
                <button
                  type="button"
                  className="ib sm"
                  aria-label={t('r2_remove')}
                  onClick={() => setFolder(null)}
                >
                  <Icon name="x" size="sm" />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="project-preferences">
          <nav aria-label={t('projectSettings')}>
            {sections.map((item) => (
              <button
                key={item.id}
                type="button"
                className="btn ghost"
                aria-pressed={section === item.id}
                onClick={() => setSection(item.id)}
              >
                <Icon name={item.icon} size="sm" />
                {t(item.label)}
              </button>
            ))}
          </nav>
          <section
            className="project-preferences-body"
            aria-label={t(sections.find((item) => item.id === section)!.label)}
          >
            <h3>{t(sections.find((item) => item.id === section)!.label)}</h3>
            {section === 'general' && (
              <>
                <div className="project-setting-row">
                  <label htmlFor={id + '-name'}>{t('projectNameAndIcon')}</label>
                  {nameField}
                </div>
                {descriptionField}
                <div className="field">
                  <label htmlFor={id + '-instructions'}>{t('projectedInstructions')}</label>
                  <textarea
                    id={id + '-instructions'}
                    className="inp"
                    rows={5}
                    maxLength={20000}
                    value={instructions}
                    onChange={(event) => setInstructions(event.target.value)}
                  />
                  <span className="muted project-count">
                    {new Intl.NumberFormat(i18n.language).format(instructions.length)} / 20,000
                  </span>
                </div>
                <div className="project-setting-row">
                  <label htmlFor={id + '-model'}>{t('r2_defaultModel')}</label>
                  <select
                    id={id + '-model'}
                    data-testid="project-model"
                    className="sel"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                  >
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
                {agents.length > 0 && (
                  <div className="project-setting-row">
                    <label htmlFor={id + '-agent'}>{t('wsAgent')}</label>
                    <select
                      id={id + '-agent'}
                      className="sel"
                      value={agentId}
                      onChange={(event) => setAgentId(event.target.value)}
                    >
                      <option value="">{t('r2_noAgent')}</option>
                      {agents.map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}
            {section === 'memory' && (
              <>
                {memories.error && (
                  <p className="note err" role="alert">
                    {memories.error}
                  </p>
                )}
                {memories.data?.memories.length === 0 && <p className="muted">{t('projectNoMemories')}</p>}
                {memories.data?.memories.map((memory) => (
                  <details className="project-memory-row" key={memory.id}>
                    <summary>{memory.title}</summary>
                    <p className="prewrap">{memory.content}</p>
                  </details>
                ))}
              </>
            )}
            {section === 'environment' && (
              <ProjectFolders client={client} project={project} onChange={onSaved} onWarning={warn} />
            )}
            {section === 'permissions' && (
              <>
                {settings && (
                  <div className="project-setting-row">
                    <label htmlFor={id + '-permission'}>{t('perm_mode')}</label>
                    <select
                      className="sel"
                      id={id + '-permission'}
                      value={mode ?? settings.project?.mode ?? ''}
                      onChange={(event) =>
                        setMode(PERMISSION_MODES.find((item) => item === event.target.value) ?? '')
                      }
                    >
                      <option value="">{t('projectPermissionInherit')}</option>
                      {PERMISSION_MODES.map((item) => (
                        <option key={item} value={item}>
                          {t('perm_mode_' + item)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <button
                  type="button"
                  className="btn sec sm"
                  data-testid="project-permissions"
                  onClick={() => onOpenPermissions(project.id)}
                >
                  {t('v24_projectPermissions')}
                </button>
              </>
            )}
          </section>
        </div>
      )}
      {localWarning && (
        <p className="note err" role="alert">
          {localWarning}
        </p>
      )}
    </ProjectedDialog>
  );
}

export type ProjectChatRenderer = (props: {
  project: ProjectDTO;
  thread: ThreadSummary | null;
  chatKey: string;
  onCreated: (thread: ThreadSummary) => void;
  openContext: () => void;
  agentId: string | null | undefined;
  onAgentChange: (agentId: string | null | undefined) => void;
}) => ReactNode;

/* Right-rail width: persisted per workspace so a resize survives close/reopen and restarts.
 * The rail may grow far past the conversation (Claude Desktop parity); the conversation
 * column keeps a usable minimum width. */
const RAIL_MIN_W = 246;
const RAIL_DEFAULT_W = 340;
const RAIL_STORAGE_KEY = 'cas.project.railWidth';

function readRailWidth(): number {
  try {
    const value = Number(globalThis.localStorage?.getItem(RAIL_STORAGE_KEY));
    return Number.isFinite(value) && value >= RAIL_MIN_W ? value : RAIL_DEFAULT_W;
  } catch {
    return RAIL_DEFAULT_W;
  }
}

function clampRailW(width: number, available: number): number {
  const max = Math.max(RAIL_MIN_W, available - RAIL_MIN_W);
  return Math.min(Math.max(width, RAIL_MIN_W), max);
}

function writeRailWidth(width: number): void {
  try {
    globalThis.localStorage?.setItem(RAIL_STORAGE_KEY, String(Math.round(width)));
  } catch {
    /* Optional visual preference. */
  }
}

function ProjectWorkspace({
  client,
  project,
  onOpenThread,
  onNewConversation,
  renderProjectChat,
  onEdit,
  onMemory,
  headBadge,
  headMenu,
  onTogglePanel,
  modelRef,
  openUsageNonce,
  openPanelNonce,
}: {
  client: WorkspaceClient;
  project: ProjectDTO;
  onOpenThread: (id: string) => void;
  onNewConversation: (id: string) => void;
  renderProjectChat?: ProjectChatRenderer | undefined;
  onEdit: () => void;
  onMemory: () => void;
  /** Project badge and context menu of the conversation header. */
  headBadge: ReactNode;
  headMenu: ReactNode;
  /** Presses the project panel visibility control wherever it sits. */
  onTogglePanel: () => void;
  modelRef: ModelRef | null;
  openUsageNonce?: number | undefined;
  openPanelNonce?: number | undefined;
}) {
  const { t, i18n } = useTranslation();
  const threads = useThreads(client);
  const artifacts = useRemote(client, ARTIFACTS_LIST_METHOD, {}, artifactsListResultSchema);
  // Real per-thread run state for the thread groups (newest-first; first hit wins).
  const runs = useRemote(client, RUNS_LIST_METHOD, { limit: 200 }, runsListResultSchema);
  const [selection, setSelection] = useState<{ thread: ThreadSummary | null; revision: number } | null>(null);
  const [railTab, setRailTab] = useState<'threads' | 'context'>('threads');
  const [rightPanel, setRightPanel] = useState<'rail' | 'usage' | null>('rail');
  const [railW, setRailW] = useState<number>(readRailWidth);
  const [railDrag, setRailDrag] = useState(false);
  // A new nonce is a button press: applied while rendering, once per value.
  const [seenUsageNonce, setSeenUsageNonce] = useState(0);
  if (openUsageNonce !== undefined && openUsageNonce !== seenUsageNonce) {
    setSeenUsageNonce(openUsageNonce);
    if (openUsageNonce > 0) setRightPanel('usage');
  }
  const [seenPanelNonce, setSeenPanelNonce] = useState(0);
  if (openPanelNonce !== undefined && openPanelNonce !== seenPanelNonce) {
    setSeenPanelNonce(openPanelNonce);
    if (openPanelNonce > 0) setRightPanel((cur) => (cur === null ? 'rail' : null));
  }
  // Narrow windows auto-hide the right rail (the conversation keeps all the
  // width); the previous panel is restored when the window widens again.
  const [narrow, setNarrow] = useState(() => globalThis.matchMedia?.('(max-width: 1000px)').matches ?? false);
  const prevRightPanel = useRef<'rail' | 'usage' | null>(null);
  useEffect(() => {
    const mq = globalThis.matchMedia?.('(max-width: 1000px)');
    if (mq === undefined) return;
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    if (narrow) {
      setRightPanel((cur) => {
        if (cur !== null) {
          prevRightPanel.current = cur;
          return null;
        }
        return cur;
      });
    } else if (prevRightPanel.current !== null) {
      setRightPanel(prevRightPanel.current);
      prevRightPanel.current = null;
    }
  }, [narrow]);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const startRailDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const node = workspaceRef.current;
    if (node === null) return;
    event.preventDefault();
    setRailDrag(true);
    document.body.style.cursor = 'col-resize';
    const move = (pointer: PointerEvent) => {
      const rect = node.getBoundingClientRect();
      setRailW(clampRailW(rect.right - pointer.clientX, rect.width));
    };
    const up = () => {
      setRailDrag(false);
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setRailW((width) => {
        writeRailWidth(width);
        return width;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const [query, setQuery] = useState('');
  const [agentId, setAgentId] = useState<string | null | undefined>();
  const [artifactId, setArtifactId] = useState<string | null>(null);
  const artifact = useRemote(
    client,
    ARTIFACTS_GET_METHOD,
    artifactId === null ? null : { id: artifactId },
    artifactsGetResultSchema,
  );
  const refreshThreads = threads.reload;
  const refreshArtifacts = artifacts.reload;
  const refreshRuns = runs.reload;
  useEffect(() => {
    const events = client as WorkspaceClient & {
      onEvent?: (event: string, handler: () => void) => () => void;
    };
    const offThread = events.onEvent?.('thread.updated', refreshThreads);
    const offRun = events.onEvent?.('run.completed', refreshArtifacts);
    // Keep the thread groups' states and counters in real time: any run state
    // change re-reads the runs so a working thread is not shown as inactive.
    const offRunState = events.onEvent?.('run.state', refreshRuns);
    const offRunCreated = events.onEvent?.('run.created', refreshRuns);
    const offRunDone = events.onEvent?.('run.completed', refreshRuns);
    const offRunFailed = events.onEvent?.('run.failed', refreshRuns);
    return () => {
      offThread?.();
      offRun?.();
      offRunState?.();
      offRunCreated?.();
      offRunDone?.();
      offRunFailed?.();
    };
  }, [client, refreshThreads, refreshArtifacts, refreshRuns]);
  const own = (threads.data?.threads ?? []).filter((thread) => thread.projectId === project.id);
  const results = (artifacts.data?.artifacts ?? [])
    .filter((item) => item.projectId === project.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (selection === null && threads.data !== undefined) setSelection({ thread: own[0] ?? null, revision: 0 });
  const current =
    selection === null
      ? (own[0] ?? null)
      : (own.find((thread) => thread.id === selection.thread?.id) ?? selection.thread);
  const select = (thread: ThreadSummary | null) => {
    if (!renderProjectChat) {
      if (thread === null) onNewConversation(project.id);
      else onOpenThread(thread.id);
      return;
    }
    setAgentId(undefined);
    setSelection((previous) => ({ thread, revision: (previous?.revision ?? 0) + 1 }));
  };
  const visible = own.filter((thread) =>
    thread.title.toLocaleLowerCase(i18n.language).includes(query.trim().toLocaleLowerCase(i18n.language)),
  );
  const runStatusByThread = new Map<string, string>();
  for (const run of runs.data?.runs ?? []) if (!runStatusByThread.has(run.threadId)) runStatusByThread.set(run.threadId, run.status);
  const stateOf = (thread: ThreadSummary): 'active' | 'waiting' | 'inactive' => {
    const status = runStatusByThread.get(thread.id);
    if (status === 'queued' || status === 'streaming') return 'active';
    if (status === 'interrupted') return 'waiting';
    return 'inactive';
  };
  const pinnedThreads = visible.filter((thread) => thread.pinned === true);
  const ungrouped = visible.filter((thread) => thread.pinned !== true);
  const activeThreads = ungrouped.filter((thread) => stateOf(thread) === 'active');
  const waitingThreads = ungrouped.filter((thread) => stateOf(thread) === 'waiting');
  const inactiveThreads = ungrouped.filter((thread) => stateOf(thread) === 'inactive');
  const threadArtifacts = (threadId: string) => results.filter((item) => item.threadId === threadId);
  const threadGroups = [
    { key: 'pinned', label: t('projectPinnedHeading'), icon: 'pin', threads: pinnedThreads },
    { key: 'active', label: t('groupActive'), icon: 'refresh', threads: activeThreads },
    { key: 'waiting', label: t('groupWaiting'), icon: 'clock', threads: waitingThreads },
    { key: 'inactive', label: t('groupInactive'), icon: 'chat', threads: inactiveThreads },
  ] as const;
  const revision = selection?.revision ?? 0;
  return (
    <div
      ref={workspaceRef}
      className={'project-workspace' + (rightPanel === null ? ' project-workspace-full' : '')}
      style={{ '--railw': `${railW}px` } as CSSProperties}
    >
      <section className="project-conversation" aria-label={t('conversations')}>
        {/* The conversation header owns the conversation column (Claude Desktop
         * structure): project icon, name, menu and settings. The panel visibility
         * control lives in the rail head while the panel is open and sits here,
         * next to the gear, while it is hidden, so every width stays reachable. */}
        <div className="project-conv-head">
          {headBadge}
          <h1>{project.name}</h1>
          {headMenu}
          <span className="grow" />
          <button
            type="button"
            className="ib sm"
            aria-label={t('r2_editProject')}
            title={t('projectSettings')}
            onClick={onEdit}
          >
            <Icon name="gear" size="sm" />
          </button>
          {rightPanel === null && (
            <button
              type="button"
              className="ib sm project-head-panel"
              aria-label={t('contextPanel')}
              title={t('contextPanel')}
              onClick={onTogglePanel}
            >
              <Icon name="panelR" size="sm" />
            </button>
          )}
        </div>
        {renderProjectChat ? (
          (threads.data !== undefined || selection !== null) &&
          renderProjectChat({
            project,
            thread: current,
            chatKey: project.id + '/' + revision,
            openContext: () => setRightPanel('usage'),
            agentId,
            onAgentChange: setAgentId,
            onCreated: (thread) => {
              setSelection((previous) =>
                (previous?.revision ?? 0) === revision ? { thread, revision } : previous,
              );
              threads.reload();
            },
          })
        ) : (
          <button type="button" className="btn sec" onClick={() => select(null)}>
            {t('newChat')}
          </button>
        )}
      </section>
      {rightPanel !== null && (
        <aside className="project-workspace-rail" aria-label={t('contextPanel')}> 
          {rightPanel === 'usage' ? (
            <>
              <div className="project-rail-head">
                <button
                  type="button"
                  className="ib sm"
                  aria-label={t('back')}
                  title={t('back')}
                  onClick={() => setRightPanel('rail')}
                >
                  <Icon name="chevL" size="sm" />
                </button>
                <span className="lbl-s grow">{t('contextTitle')}</span>
                <button
                  type="button"
                  className="ib sm project-head-panel"
                  aria-label={t('contextPanel')}
                  title={t('contextPanel')}
                  onClick={onTogglePanel}
                >
                  <Icon name="panelR" size="sm" />
                </button>
              </div>
              <div className="project-rail-body">
                <ContextBody
                  hasConversation={current !== null}
                  client={client}
                  threadId={current?.id ?? null}
                  modelRef={modelRef}
                  onOpenMemory={onMemory}
                />
              </div>
            </>
          ) : (
            <>
              <div className="project-rail-head">
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-pressed={railTab === 'threads'}
                  onClick={() => setRailTab('threads')}
                >
                  <Icon name="chat" size="sm" />
                  {t('projectThreads')}
                </button>
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-pressed={railTab === 'context'}
                  onClick={() => setRailTab('context')}
                >
                  <Icon name="doc" size="sm" />
                  {t('projectContext')}
                </button>
                <button
                  type="button"
                  className="ib sm"
                  data-testid="project-new-conversation"
                  aria-label={t('newChat')}
                  title={t('newChat')}
                  onClick={() => {
                    setRightPanel('rail');
                    setRailTab('threads');
                    select(null);
                  }}
                >
                  <Icon name="plus" size="sm" />
                </button>
                <span className="grow" />
                <button
                  type="button"
                  className="ib sm project-head-panel"
                  aria-label={t('contextPanel')}
                  title={t('contextPanel')}
                  onClick={onTogglePanel}
                >
                  <Icon name="panelR" size="sm" />
                </button>
              </div>
              {railTab === 'threads' ? (
                <div className="project-rail-body project-rail-threads">
                  {own.length > 0 && (
                    <label className="project-search-field">
                      <Icon name="search" size="sm" />
                      <input
                        type="search"
                        aria-label={t('projectThreadSearch')}
                        placeholder={t('projectThreadSearch')}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                  )}
                  {threads.error !== undefined && (
                    <p className="note err" role="alert">
                      {threads.error}
                    </p>
                  )}
                  {results.length > 0 && (
                    <details className="project-group project-artifacts-group" open>
                      <summary>
                        <Icon name="doc" size="sm" />
                        <span className="group-label">{t('artifacts')}</span>
                        <span className="group-count">{results.length}</span>
                        <Icon name="chevD" size="sm" />
                      </summary>
                      <div className="project-artifact-strip">
                        {results.map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            className="project-artifact-card"
                            onClick={() => setArtifactId(item.id)}
                          >
                            <span className="project-artifact-thumb">{item.preview.slice(0, 90)}</span>
                            <span className="project-artifact-meta">
                              <strong>{item.title}</strong>
                              <time dateTime={item.updatedAt}>{relativeTime(item.updatedAt, i18n.language)}</time>
                            </span>
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                  {threadGroups
                    .filter((group) => group.threads.length > 0)
                    .map((group) => (
                      <details className="project-group" key={group.key} open>
                        <summary>
                          <Icon name={group.icon} size="sm" />
                          <span className="group-label">{group.label}</span>
                          <span className="group-count">{group.threads.length}</span>
                          <Icon name="chevD" size="sm" />
                        </summary>
                        <ul className="project-thread-list">
                          {group.threads.map((thread) => (
                            <li key={thread.id}>
                              <button
                                type="button"
                                aria-label={thread.title}
                                aria-current={thread.id === current?.id ? 'true' : undefined}
                                onClick={() => select(thread)}
                              >
                                <Icon name={group.icon} size="sm" />
                                <span className="thread-title">{thread.title}</span>
                                <time dateTime={thread.updatedAt}>{relativeTime(thread.updatedAt, i18n.language)}</time>
                              </button>
                              {threadArtifacts(thread.id).length > 0 && (
                                <div className="project-thread-artifacts">
                                  {threadArtifacts(thread.id).map((item) => (
                                    <button
                                      type="button"
                                      key={item.id}
                                      className="project-result"
                                      onClick={() => setArtifactId(item.id)}
                                    >
                                      <span className="project-result-preview">{item.preview}</span>
                                      <strong>{item.title}</strong>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  {own.length === 0 && <p className="muted">{t('projectThreadsEmpty')}</p>}
                </div>
              ) : (
                <div className="project-rail-body">
                  {project.description && <p className="project-description">{project.description}</p>}
                  <AsideSection
                    icon="doc"
                    title="v24_projectInstructions"
                    action={{ label: 'projectEditInstructions', icon: 'edit', onClick: onEdit }}
                  >
                    {project.instructions && <p className="prewrap">{project.instructions}</p>}
                  </AsideSection>
                  {project.folders.length > 0 && (
                    <AsideSection icon="folder" title="projectedFolders">
                      {project.folders.map((folder) => (
                        <p className="mono prewrap" key={folder.id}>
                          {folder.path}
                        </p>
                      ))}
                    </AsideSection>
                  )}
                  <ProjectDocs client={client} projectId={project.id} />
                  {results.length > 0 && (
                    <details className="project-result-fold" open>
                      <summary>{t('artifacts')}</summary>
                      <div className="project-result-strip">
                        {results.map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            onClick={() => setArtifactId(item.id)}
                            className="project-result"
                          >
                            <span className="project-result-preview">{item.preview}</span>
                            <strong>{item.title}</strong>
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
            </>
          )}
          <div
            className={`rz rz-v project-rail-resizer${railDrag ? ' drag' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('resizeContextPanel')}
            tabIndex={0}
            data-testid="project-rail-resizer"
            onPointerDown={startRailDrag}
          />
        </aside>
      )}
      {artifactId !== null && (
        <ProjectedDialog
          title="artifacts"
          submitLabel="v24_close"
          testId="project-artifact"
          wide
          readOnly
          onClose={() => setArtifactId(null)}
        >
          {artifact.error !== undefined && (
            <p className="note err" role="alert">
              {artifact.error}
            </p>
          )}
          {artifact.data && (
            <>
              <h3>{artifact.data.artifact.title}</h3>
              <pre className="project-artifact-content">{artifact.data.content}</pre>
            </>
          )}
        </ProjectedDialog>
      )}
    </div>
  );
}

function AsideSection({
  icon,
  title,
  children,
  action,
}: {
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
          <button
            type="button"
            className="ib sm"
            aria-label={t(action.label)}
            title={t(action.label)}
            onClick={action.onClick}
          >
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
    <AsideSection
      icon="md"
      title="v24_documentation"
      action={{ label: 'r2_newDoc', icon: 'plus', onClick: () => setEditing('new') }}
    >
      {docs.error !== undefined && (
        <p className="note err" role="alert">
          {docs.error}
        </p>
      )}
      {list?.length === 0 && <p>{t('v24_noDocs')}</p>}
      {list?.map((doc) => (
        <p className="folder-row" key={doc.id}>
          <Icon name="file" size="xs" />
          <button type="button" className="li-link grow" onClick={() => setEditing(doc)}>
            {doc.title}
          </button>
          <button
            type="button"
            className="ib sm"
            aria-label={t('r2_deleteNamed', { name: doc.title })}
            title={t('delete')}
            onClick={() => setRemoving(doc)}
          >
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

function DocDialog({
  client,
  projectId,
  doc,
  onSaved,
  onClose,
}: {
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
        <input
          id={`${id}-title`}
          data-testid="doc-title"
          className="inp"
          maxLength={160}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-content`}>{t('r2_docContent')}</label>
        <textarea
          id={`${id}-content`}
          data-testid="doc-content"
          className="inp mono"
          rows={12}
          maxLength={200000}
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
      </div>
      <Note text="r2_docNote" />
    </ProjectedDialog>
  );
}

function ProjectFolders({
  client,
  project,
  onChange,
  onWarning,
}: {
  client: WorkspaceClient;
  project: ProjectDTO;
  onChange: () => void;
  onWarning: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<{ anchor: HTMLElement; folder: ProjectDTO['folders'][number] } | null>(
    null,
  );
  const run = (action: () => Promise<unknown>) =>
    void action().then(
      () => {
        announceProjectsChanged();
        onChange();
      },
      (cause) => onWarning(errorText(cause)),
    );
  const entries: MenuEntry[] =
    menu === null
      ? []
      : [
          {
            id: 'trust',
            label: t(menu.folder.trusted ? 'v26_distrust' : 'v26_trust'),
            icon: 'shield',
            onSelect: () =>
              run(() =>
                client.request(
                  PROJECTS_SET_FOLDER_TRUST_METHOD,
                  {
                    projectId: project.id,
                    folderId: menu.folder.id,
                    trusted: !menu.folder.trusted,
                  },
                  { timeoutMs: 30 * 60_000 },
                ),
              ),
          },
          ...(['read', 'write'] as const).map((access): MenuEntry => ({
            id: access,
            label: t(access === 'read' ? 'r3_accessRead' : 'r3_accessWrite'),
            checked: access === menu.folder.access,
            onSelect: () => {
              if (access !== menu.folder.access)
                run(() =>
                  client.request(
                    PROJECTS_SET_FOLDER_ACCESS_METHOD,
                    {
                      projectId: project.id,
                      folderId: menu.folder.id,
                      access,
                    },
                    { timeoutMs: 30 * 60_000 },
                  ),
                );
            },
          })),
          {
            id: 'remove',
            label: t('r2_remove'),
            icon: 'trash',
            danger: true,
            onSelect: () =>
              run(() =>
                client.request(PROJECTS_REMOVE_FOLDER_METHOD, {
                  projectId: project.id,
                  folderId: menu.folder.id,
                }),
              ),
          },
        ];
  return (
    <section className="project-local-env">
      <h3>
        <Icon name="laptop" size="sm" /> {t('projectLocalComputer')}
      </h3>
      <div className="project-folder-box">
        <div className="project-folder-row">
          <span className="muted grow">{t('projectedFolders')}</span>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() =>
              run(async () => {
                const path = await pickFolder(client);
                if (path !== null) await addFolder(client, project.id, path);
              })
            }
          >
            <Icon name="plus" size="xs" />
            {t('v24_addFolder')}
          </button>
        </div>
        {project.folders.map((folder) => (
          <div className="project-folder-row" key={folder.id}>
            <Icon name={folder.kind === 'repo' ? 'branch' : 'folder'} size="sm" />
            <span className="mono grow" title={folder.path}>
              {folder.path}
            </span>
            <span className="muted">
              {t(
                !folder.trusted
                  ? 'v26_untrusted'
                  : folder.access === 'write'
                    ? 'r3_accessWrite'
                    : 'r3_accessRead',
              )}
            </span>
            <button
              type="button"
              className="ib sm"
              aria-label={t('projectFolderActions', { path: folder.path })}
              aria-haspopup="menu"
              aria-expanded={menu?.folder.id === folder.id}
              onClick={(event) => setMenu({ anchor: event.currentTarget, folder })}
            >
              <Icon name="more" size="sm" />
            </button>
          </div>
        ))}
      </div>
      <Menu
        anchorEl={menu?.anchor ?? null}
        entries={entries}
        onClose={() => setMenu(null)}
        width={216}
        ariaLabel={t('projectedFolders')}
      />
    </section>
  );
}

export function ProjectsPage({
  client,
  navigate,
  onOpenThread,
  onNewConversation,
  onOpenPermissions,
  initialProjectId,
  openProjectId,
  onOpenProjectChange,
  renderProjectChat,
  modelRef = null,
  openUsageNonce,
}: {
  onOpenPermissions: (projectId: string) => void;
  initialProjectId?: string | undefined;
  openProjectId?: string | null | undefined;
  onOpenProjectChange?: ((id: string | null) => void) | undefined;
  modelRef?: ModelRef | null;
  client: WorkspaceClient | null;
  navigate: (route: Route) => void;
  onOpenThread: (threadId: string) => void;
  onNewConversation: (projectId: string) => void;
  renderProjectChat?: ProjectChatRenderer | undefined;
  openUsageNonce?: number | undefined;
}) {
  const { t, i18n } = useTranslation();
  const projects = useProjects(client);
  const list = projects.data?.projects;
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<'activity' | 'name'>('activity');
  const [sortMenu, setSortMenu] = useState<HTMLElement | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [presentation, setPresentation] = useState(projectPresentation);
  const [projectMenu, setProjectMenu] = useState<{ anchor: HTMLElement; project: ProjectDTO } | null>(null);
  // The open project is owned by the navigation history (App) so back/forward
  // move between list and room; the local state only mirrors it.
  const [localOpenId, setOpenIdState] = useState<string | null>(initialProjectId ?? null);
  const openId = openProjectId === undefined ? localOpenId : openProjectId;
  const setOpenId = (id: string | null): void => {
    setOpenIdState(id);
    onOpenProjectChange?.(id);
  };
  const [dialog, setDialog] = useState<{ kind: 'create' } | { kind: 'edit' | 'delete'; id: string } | null>(
    null,
  );
  const [warning, setWarning] = useState<string | null>(null);
  const [panelNonce, setPanelNonce] = useState(0);
  const close = () => setDialog(null);
  const changePresentation = (id: string, patch: ProjectPresentation) => {
    const next = { ...presentation, [id]: { ...presentation[id], ...patch } };
    setPresentation(next);
    saveProjectPresentation(next);
  };
  const filtered =
    list
      ?.filter(
        (project) =>
          (presentation[project.id]?.archived === true) === showArchived &&
          (project.name + ' ' + project.description)
            .toLocaleLowerCase(i18n.language)
            .includes(query.trim().toLocaleLowerCase(i18n.language)),
      )
      .sort((a, b) =>
        sort === 'name'
          ? a.name.localeCompare(b.name, i18n.language)
          : b.updatedAt.localeCompare(a.updatedAt),
      ) ?? [];
  const open = list?.find((project) => project.id === openId);
  const target =
    dialog && dialog.kind !== 'create' ? list?.find((project) => project.id === dialog.id) : undefined;
  const requestedProject = projectMenu?.project;
  const presentationOfMenu = requestedProject && presentation[requestedProject.id];
  const entries: MenuEntry[] = !requestedProject
    ? []
    : [
        {
          id: 'pin',
          label: t(presentationOfMenu?.pinned ? 'projectUnpin' : 'projectPin'),
          icon: 'pin',
          onSelect: () => changePresentation(requestedProject.id, { pinned: !presentationOfMenu?.pinned }),
        },
        {
          id: 'archive',
          label: t(presentationOfMenu?.archived ? 'projectRestore' : 'projectArchive'),
          icon: 'archive',
          onSelect: () => {
            changePresentation(requestedProject.id, { archived: !presentationOfMenu?.archived });
            if (openId === requestedProject.id) setOpenId(null);
          },
        },
        { kind: 'divider', id: 'separator' },
        {
          id: 'delete',
          label: t('delete'),
          icon: 'trash',
          danger: true,
          onSelect: () => setDialog({ kind: 'delete', id: requestedProject.id }),
        },
      ];
  const badge = (project: ProjectDTO) => (
    <span className="project-badge" data-project-color={presentation[project.id]?.color ?? 'neutral'}>
      <Icon
        name={projectIcons.find((icon) => icon === presentation[project.id]?.icon) ?? 'projects'}
        size="sm"
      />
    </span>
  );
  const more = (project: ProjectDTO, className = 'ib sm') => (
    <button
      type="button"
      className={className}
      aria-haspopup="menu"
      aria-expanded={requestedProject?.id === project.id}
      aria-label={t('projectActions')}
      onClick={(event) => setProjectMenu({ anchor: event.currentTarget, project })}
    >
      <Icon name="more" size="sm" />
    </button>
  );
  const group = (items: readonly ProjectDTO[], label?: string) =>
    items.length > 0 && (
      <section className="project-card-group">
        {label && <h2>{label}</h2>}
        <div className="project-card-grid">
          {items.map((project) => (
            <article
              key={project.id}
              className="project-card"
              onContextMenu={(event) => {
                event.preventDefault();
                setProjectMenu({ anchor: event.currentTarget, project });
              }}
            >
              <button
                type="button"
                className="project-card-open"
                aria-label={t('r2_openNamed', { name: project.name })}
                onClick={() => setOpenId(project.id)}
              >
                {badge(project)}
                <span>
                  <strong>{project.name}</strong>
                  <time dateTime={project.updatedAt}>{relativeTime(project.updatedAt, i18n.language)}</time>
                </span>
              </button>
              {more(project, 'ib sm project-card-menu')}
            </article>
          ))}
        </div>
      </section>
    );
  const alert = warning ?? projects.error;
  return (
    <>
      {open && client ? (
        <div className="project-room" data-testid="project-detail">
          {alert && (
            <p className="note err" role="alert">
              {alert}
            </p>
          )}
          <ProjectWorkspace
            key={open.id}
            client={client}
            project={open}
            onOpenThread={onOpenThread}
            onNewConversation={onNewConversation}
            renderProjectChat={renderProjectChat}
            modelRef={modelRef ?? open.defaultModelRef}
            onEdit={() => setDialog({ kind: 'edit', id: open.id })}
            onMemory={() => navigate('memory')}
            headBadge={badge(open)}
            headMenu={more(open)}
            onTogglePanel={() => setPanelNonce((current) => current + 1)}
            openUsageNonce={openUsageNonce}
            openPanelNonce={panelNonce}
          />
        </div>
      ) : (
        <div className="project-catalog">
          <PageHeader
            title="projects"
            description="projectedProjectsSubtitle"
            actions={
              <>
                {client && (list?.length ?? 0) > 0 && (
                  <>
                    <button
                      type="button"
                      className="ib"
                      aria-label={t('projectSearch')}
                      aria-expanded={searchOpen}
                      onClick={() => {
                        setSearchOpen(!searchOpen);
                        if (searchOpen) setQuery('');
                      }}
                    >
                      <Icon name="search" size="sm" />
                    </button>
                    <button
                      type="button"
                      className="ib"
                      aria-label={t('projectedSort')}
                      aria-haspopup="menu"
                      aria-expanded={sortMenu !== null}
                      onClick={(event) => setSortMenu(event.currentTarget)}
                    >
                      <Icon name="sort" size="sm" />
                    </button>
                  </>
                )}
                {client && (
                  <button
                    type="button"
                    className="btn pri"
                    data-testid="new-project"
                    onClick={() => setDialog({ kind: 'create' })}
                  >
                    <Icon name="plus" size="sm" />
                    {t('projectedNewProject')}
                  </button>
                )}
              </>
            }
          />
          {alert && (
            <p className="note err" role="alert">
              {alert}
            </p>
          )}
          {searchOpen && (
            <label className="project-search-field">
              <Icon name="search" size="sm" />
              <input
                autoFocus
                type="search"
                aria-label={t('projectSearch')}
                placeholder={t('projectSearch')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          )}
          {showArchived ? (
            group(filtered, t('projectsArchived'))
          ) : (
            <>
              {group(
                filtered.filter((project) => presentation[project.id]?.pinned),
                t('projectPinnedHeading'),
              )}
              {group(filtered.filter((project) => !presentation[project.id]?.pinned))}
            </>
          )}
          {list?.length === 0 && <EmptyState art="projects" text="r2_projectsEmpty" />}
          {filtered.length === 0 && (list?.length ?? 0) > 0 && (
            <p className="muted">{t('projectNoMatches')}</p>
          )}
        </div>
      )}
      <Menu
        anchorEl={sortMenu}
        ariaLabel={t('projectedSort')}
        width={222}
        onClose={() => setSortMenu(null)}
        entries={[
          {
            id: 'activity',
            label: t('projectLastActivity'),
            checked: sort === 'activity',
            onSelect: () => setSort('activity'),
          },
          { id: 'name', label: t('wsName'), checked: sort === 'name', onSelect: () => setSort('name') },
          ...(showArchived || list?.some((project) => presentation[project.id]?.archived)
            ? [
                {
                  id: 'archived',
                  label: t('projectsArchived'),
                  checked: showArchived,
                  onSelect: () => setShowArchived(!showArchived),
                },
              ]
            : []),
        ]}
      />
      <Menu
        anchorEl={projectMenu?.anchor ?? null}
        ariaLabel={t('projectActions')}
        width={218}
        onClose={() => setProjectMenu(null)}
        entries={entries}
      />
      {client &&
        dialog &&
        (dialog.kind === 'create' || target) &&
        (dialog.kind === 'delete' && target ? (
          <ProjectedDialog
            title="r2_deleteProject"
            submitLabel="delete"
            testId="dialog-delete-project"
            onClose={close}
            onSubmit={async () => {
              await client.request(PROJECTS_DELETE_METHOD, { projectId: target.id });
              if (openId === target.id) setOpenId(null);
              projects.reload();
            }}
          >
            <p>{t('r2_deleteProjectConfirm', { name: target.name })}</p>
          </ProjectedDialog>
        ) : (
          <ProjectDialog
            key={target?.id ?? 'create'}
            client={client}
            project={target ?? null}
            onSaved={projects.reload}
            onWarning={setWarning}
            onClose={close}
            appearance={target ? presentation[target.id] : undefined}
            onAppearance={(id, patch) => changePresentation(id, patch)}
            onOpenPermissions={(id) => {
              close();
              onOpenPermissions(id);
            }}
          />
        ))}
    </>
  );
}
