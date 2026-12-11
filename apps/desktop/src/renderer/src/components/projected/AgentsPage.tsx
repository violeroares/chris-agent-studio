import { useTranslation } from 'react-i18next';
import { Icon } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { EmptyState, Ghost, GhostRow, Note, PageHeader, Soon } from './ui';

function AgentList({ openAgent }: { openAgent: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <EmptyState art="agents" text="v24_agentsEmpty">
        <button type="button" className="btn sec" onClick={openAgent}>
          {t('v24_viewAgentSheet')}
        </button>
      </EmptyState>
      <Ghost>
        <div className="list">
          <GhostRow
            icon="user"
            title="v24_agentName"
            sub={['projectedRole', 'projectedModel', 'projectedLocation']}
            trailing={<span className="tag dash">{t('wsStatus')}</span>}
            onOpen={openAgent}
            openLabel="v24_openAgent"
          />
        </div>
      </Ghost>
    </>
  );
}

function Teams() {
  const { t } = useTranslation();
  const node = (x: number, y: number, label: string) => (
    <g>
      <rect x={x} y={y} width="132" height="40" rx="10" />
      <text x={x + 66} y={y + 25} textAnchor="middle">
        {t(label)}
      </text>
    </g>
  );
  return (
    <>
      <Note text="v24_teamsNote" />
      <div className="cols">
        <div>
          <EmptyState art="agents" text="projectedEmptyTeams" />
          <Soon label="projectedNewTeam" icon="plus" />
        </div>
        <Ghost label="v24_teamStructure">
          <svg className="team-diagram" viewBox="0 0 440 150" role="img" aria-label={t('v24_teamStructure')}>
            <path d="M220 48 V74 M220 74 H70 V100 M220 74 V100 M220 74 H370 V100" fill="none" />
            {node(154, 8, 'v24_coordinator')}
            {node(4, 100, 'wsAgent')}
            {node(154, 100, 'wsAgent')}
            {node(304, 100, 'wsAgent')}
          </svg>
          <p className="hint">{t('v24_teamHint')}</p>
        </Ghost>
      </div>
    </>
  );
}

function Running() {
  const { t } = useTranslation();
  return (
    <>
      <EmptyState art="agents" text="v24_runningEmpty" />
      <Ghost>
        <div className="lane" data-testid="agent-run-lane">
          <div className="lane-who">
            <span className="tile">
              <Icon name="user" />
            </span>
            <span>
              <b>{t('v24_agentName')}</b>
              <small>{t('projectedRole')}</small>
            </span>
          </div>
          <div className="lane-what">
            <span className="row">
              <span className="tag dash">{t('wsStatus')}</span>
              <span className="muted">
                {t('v24_goal')} · {t('projectedModel')}
              </span>
            </span>
            <span className="lane-bar" />
          </div>
          <div className="lane-acts">
            <Soon label="v24_pause" />
            <Soon label="stop" kind="ghost" />
          </div>
        </div>
      </Ghost>
      <h2 className="sec">{t('v24_agentFeed')}</h2>
      <p className="muted">{t('v24_agentFeedEmpty')}</p>
    </>
  );
}

export function AgentsPage({ openAgent }: { openAgent: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="page">
      <PageHeader
        title="agents"
        description="projectedAgentsIntro"
        actions={
          <button type="button" className="btn pri" data-testid="new-agent" onClick={openAgent}>
            <Icon name="plus" size="sm" />
            {t('searchFutureAgent')}
          </button>
        }
      />
      <SectionTabs items={['agents', 'projectedTeams', 'projectedRunningAgents']}>
        {(tab) =>
          tab === 'projectedTeams' ? (
            <Teams />
          ) : tab === 'projectedRunningAgents' ? (
            <Running />
          ) : (
            <AgentList openAgent={openAgent} />
          )
        }
      </SectionTabs>
    </div>
  );
}
