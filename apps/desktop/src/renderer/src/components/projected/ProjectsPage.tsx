import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Route } from '../../routes';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { EmptyState, Field, Ghost, GhostRow, Note, PageHeader, ProjectedDialog, Soon, SoonIcon } from './ui';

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
        <button type="button" className="send" aria-label={t('send')} disabled>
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

function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [multi, setMulti] = useState(false);
  return (
    <ProjectedDialog title="projectedNewProject" wide submitLabel="v24_createProject" onClose={onClose} testId="dialog-new-project">
      <Field label="wsName" placeholder="v24_projectNameHint" />
      <Field label="projectedDescription" kind="textarea" rows={2} />
      <div className="field">
        <span className="lbl-s">{t('v24_workStyle')}</span>
        <div role="radiogroup" aria-label={t('v24_workStyle')}>
          {([
            [false, 'user', 'v24_singleAgent', 'v24_singleAgentHelp'],
            [true, 'agents', 'v24_multiAgent', 'v24_multiAgentHelp'],
          ] as const).map(([value, icon, label, help]) => (
            <button key={label} type="button" className="opt-card" role="radio" aria-checked={multi === value} onClick={() => setMulti(value)}>
              <Icon name={icon} />
              <span>
                <b>{t(label)}</b>
                <small>{t(help)}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      <Field label={multi ? 'v24_coordinator' : 'wsAgent'} kind="select" />
      <div className="field">
        <span className="lbl-s">{t('v24_localFolder')}</span>
        <Soon label="v24_chooseFolder" icon="folder" small={false} />
      </div>
      <Field label="projectedInstructions" kind="textarea" rows={2} placeholder="v24_projectInstructionsHint" />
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

function ProjectConversations() {
  const { t } = useTranslation();
  return (
    <div className="page narrow">
      <Note icon="user" text="v24_directNote" />
      <ComposerSoon placeholder="v24_directPlaceholder" />
      <h2 className="sec">{t('v24_projectConversations')}</h2>
      <EmptyState art="projects" text="v24_noProjectConversations" />
    </div>
  );
}

function AsideSection({ icon, title, children, action }: {
  icon: IconName;
  title: string;
  children: React.ReactNode;
  action?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="aside-sec">
      <h4 aria-label={t(title)}>
        <Icon name={icon} size="xs" />
        {t(title)}
        {action !== undefined && <SoonIcon label={action} icon={action === 'edit' ? 'edit' : 'plus'} />}
      </h4>
      {children}
    </div>
  );
}

function ProjectDetails({ navigate }: { navigate: (route: Route) => void }) {
  const { t } = useTranslation();
  const link = (route: Route, label: string) => (
    <button type="button" className="btn ghost sm" onClick={() => navigate(route)}>
      {t(label)}
      <Icon name="arrowR" size="xs" />
    </button>
  );
  return (
    <div className="page">
      <div className="cols">
        <div>
          <h2 className="sec first">{t('projectedDescription')}</h2>
          <p className="muted">{t('v24_noDescription')}</p>
          <AsideSection icon="doc" title="v24_projectInstructions" action="edit">
            <p>{t('v24_noInstructions')}</p>
          </AsideSection>
          <AsideSection icon="check" title="v24_todos">
            <p>{t('v24_noTodos')}</p>
          </AsideSection>
          <AsideSection icon="history" title="v24_recentActivity">
            <p>{t('projectedEmptyActivity')}</p>
          </AsideSection>
        </div>
        <aside>
          <AsideSection icon="folder" title="projectedFolders" action="v24_addFolder">
            <p>{t('v24_noFolders')}</p>
          </AsideSection>
          <AsideSection icon="branch" title="projectedGit">
            <p>{t('v24_noRepos')}</p>
          </AsideSection>
          <AsideSection icon="md" title="v24_documentation">
            <p>{t('v24_noDocs')}</p>
          </AsideSection>
          <AsideSection icon="brain" title="v24_projectMemory">
            {link('memory', 'v24_seeMemory')}
          </AsideSection>
          <AsideSection icon="shield" title="projectedPermissions">
            {link('approvals', 'v24_projectPermissions')}
          </AsideSection>
          <AsideSection icon="agents" title="v24_assignedAgents">
            <p>{t('projectedEmptyAgents')}</p>
          </AsideSection>
        </aside>
      </div>
    </div>
  );
}

export function ProjectsPage({ navigate }: { navigate: (route: Route) => void }) {
  const { t } = useTranslation();
  const [detail, setDetail] = useState(false);
  const [dialog, setDialog] = useState<'project' | 'thread' | null>(null);
  const close = () => setDialog(null);

  if (detail) {
    return (
      <div className="proj-view" data-testid="project-detail">
        <div className="proj-head">
          <button type="button" className="btn ghost sm" data-testid="project-back" onClick={() => setDetail(false)}>
            <Icon name="chevL" size="sm" />
            {t('projects')}
          </button>
          <span className="faint">/</span>
          <h1>{t('v24_projectName')}</h1>
          <span className="tag dash">
            <Icon name="eye" size="xs" />
            {t('v24_structure')}
          </span>
          <span className="grow" />
          <SoonIcon label="v24_projectOptions" icon="more" small={false} />
        </div>
        <SectionTabs
          className="ptabs"
          panelClassName="proj-panel"
          items={['wsCoordination', 'conversations', 'projectedProjectDetails']}
          icons={{ wsCoordination: 'agents', conversations: 'chat', projectedProjectDetails: 'folder' }}
        >
          {(tab) =>
            tab === 'wsCoordination' ? (
              <Coordination onNewThread={() => setDialog('thread')} />
            ) : tab === 'conversations' ? (
              <ProjectConversations />
            ) : (
              <ProjectDetails navigate={navigate} />
            )
          }
        </SectionTabs>
        {dialog === 'thread' && <NewThreadDialog onClose={close} />}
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
            <button type="button" className="btn pri" onClick={() => setDialog('project')}>
              <Icon name="plus" size="sm" />
              {t('projectedNewProject')}
            </button>
          </>
        }
      />
      <EmptyState art="projects" text="v24_projectsEmpty">
        <button type="button" className="btn sec" onClick={() => setDialog('project')}>
          {t('projectedFirstProject')}
        </button>
      </EmptyState>
      <Ghost>
        <div className="list">
          <GhostRow
            icon="projects"
            title="v24_projectName"
            sub={['conversations', 'v24_threads', 'v24_repositories']}
            onOpen={() => setDetail(true)}
            openLabel="v24_openProject"
          />
        </div>
      </Ghost>
      {dialog === 'project' && <NewProjectDialog onClose={close} />}
    </div>
  );
}
