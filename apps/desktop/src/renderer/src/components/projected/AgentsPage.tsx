import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AGENTS_CREATE_METHOD,
  AGENTS_DELETE_METHOD,
  AGENTS_UPDATE_METHOD,
  DEFAULT_AGENT_TOOL_POLICY,
  agentResultSchema,
  type AgentDTO,
} from '@cas/protocol';
import { Icon } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { modelKey, useAgents, useModelOptions, type WorkspaceClient } from '../workspace/data';
import { EmptyState, Ghost, Note, PageHeader, ProjectedDialog, Soon } from './ui';

function AgentList({
  client,
  agents,
  error,
  onCreate,
  onEdit,
  onDelete,
}: {
  client: WorkspaceClient | null;
  agents: readonly AgentDTO[] | undefined;
  error: string | undefined;
  onCreate: () => void;
  onEdit: (agent: AgentDTO) => void;
  onDelete: (agent: AgentDTO) => void;
}) {
  const { t } = useTranslation();
  const models = useModelOptions(client);
  if (error !== undefined) {
    return <p className="note err" role="alert">{error}</p>;
  }
  if (client !== null && agents === undefined) return null;
  if (agents === undefined || agents.length === 0) {
    return (
      <EmptyState art="agents" text="r2_agentsEmpty">
        <button type="button" className="btn sec" disabled={client === null} onClick={onCreate}>
          {t('r2_firstAgent')}
        </button>
      </EmptyState>
    );
  }
  return (
    <div className="list">
      {agents.map((agent) => {
        const model =
          agent.modelRef === null
            ? t('r2_conversationModel')
            : (models.find((option) => modelKey(option.ref) === modelKey(agent.modelRef!))?.label ?? agent.modelRef.modelId);
        return (
          <div className="li" key={agent.id}>
            <span className="tile">
              <Icon name="user" />
            </span>
            <span className="grow">
              <span className="t">{agent.name}</span>
              <span className="s">
                {agent.role !== '' && <>{agent.role} · </>}
                {model}
              </span>
            </span>
            <button type="button" className="ib sm" aria-label={t('r2_editNamed', { name: agent.name })} title={t('r2_edit')} onClick={() => onEdit(agent)}>
              <Icon name="edit" size="xs" />
            </button>
            <button type="button" className="ib sm" aria-label={t('r2_deleteNamed', { name: agent.name })} title={t('delete')} onClick={() => onDelete(agent)}>
              <Icon name="trash" size="xs" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function AgentDialog({
  client,
  agent,
  onSaved,
  onClose,
}: {
  client: WorkspaceClient;
  agent: AgentDTO | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const models = useModelOptions(client);
  const [name, setName] = useState(agent?.name ?? '');
  const [role, setRole] = useState(agent?.role ?? '');
  const [instructions, setInstructions] = useState(agent?.instructions ?? '');
  const [model, setModel] = useState(agent?.modelRef ? modelKey(agent.modelRef) : '');
  const [toolPolicy, setToolPolicy] = useState(agent?.toolPolicy ?? DEFAULT_AGENT_TOOL_POLICY);

  const save = async () => {
    // A model that is no longer listed is kept as it was.
    const modelRef =
      model === ''
        ? null
        : (models.find((option) => modelKey(option.ref) === model)?.ref ?? agent?.modelRef ?? null);
    const input = { name: name.trim(), role: role.trim(), instructions, modelRef, toolPolicy };
    agentResultSchema.parse(
      agent === null
        ? await client.request(AGENTS_CREATE_METHOD, input)
        : await client.request(AGENTS_UPDATE_METHOD, { agentId: agent.id, ...input }),
    );
    onSaved();
  };

  return (
    <ProjectedDialog
      title={agent === null ? 'searchFutureAgent' : 'r2_editAgent'}
      submitLabel={agent === null ? 'r2_createAgent' : 'r2_save'}
      testId="dialog-agent"
      wide
      onClose={onClose}
      onSubmit={save}
      canSubmit={name.trim() !== ''}
    >
      <div className="field">
        <label htmlFor={`${id}-name`}>{t('wsName')}</label>
        <input id={`${id}-name`} data-testid="agent-name" className="inp" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-role`}>{t('projectedRole')}</label>
        <input id={`${id}-role`} data-testid="agent-role" className="inp" maxLength={120} value={role} onChange={(e) => setRole(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-model`}>{t('projectedModel')}</label>
        <select id={`${id}-model`} data-testid="agent-model" className="sel" value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="">{t('r2_conversationModel')}</option>
          {models.map((option) => (
            <option key={modelKey(option.ref)} value={modelKey(option.ref)}>
              {option.label}
            </option>
          ))}
          {agent?.modelRef && !models.some((option) => modelKey(option.ref) === modelKey(agent.modelRef!)) && (
            <option value={modelKey(agent.modelRef)}>{agent.modelRef.modelId}</option>
          )}
        </select>
        <span className="hint">{t('v24_agentProviderHint')}</span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-instructions`}>{t('projectedInstructions')}</label>
        <textarea id={`${id}-instructions`} data-testid="agent-instructions" className="inp" rows={5} maxLength={20000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </div>
      <fieldset className="field" data-testid="agent-tools">
        <legend className="lbl-s">{t('r3_agentTools')}</legend>
        <label className="check-row">
          <input
            type="checkbox"
            data-testid="agent-tool-files"
            checked={toolPolicy.files}
            onChange={(e) => setToolPolicy({ ...toolPolicy, files: e.target.checked })}
          />
          <span>{t('r3_agentToolFiles')}</span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            data-testid="agent-tool-terminal"
            checked={toolPolicy.terminal}
            onChange={(e) => setToolPolicy({ ...toolPolicy, terminal: e.target.checked })}
          />
          <span>{t('r3_agentToolTerminal')}</span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            data-testid="agent-tool-planning"
            checked={toolPolicy.planning}
            onChange={(e) => setToolPolicy({ ...toolPolicy, planning: e.target.checked })}
          />
          <span>{t('e11_agentToolPlanning')}</span>
        </label>
        <span className="hint">{t('r3_agentToolsHint')}</span>
      </fieldset>
    </ProjectedDialog>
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

export function AgentsPage({ client, startNew = false }: { client: WorkspaceClient | null; startNew?: boolean }) {
  const { t } = useTranslation();
  const agents = useAgents(client);
  const [editing, setEditing] = useState<AgentDTO | 'new' | null>(startNew ? 'new' : null);
  const [removing, setRemoving] = useState<AgentDTO | null>(null);
  return (
    <div className="page">
      <PageHeader
        title="agents"
        description="projectedAgentsIntro"
        actions={
          <button type="button" className="btn pri" data-testid="new-agent" disabled={client === null} onClick={() => setEditing('new')}>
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
            <AgentList
              client={client}
              agents={agents.data?.agents}
              error={agents.error}
              onCreate={() => setEditing('new')}
              onEdit={setEditing}
              onDelete={setRemoving}
            />
          )
        }
      </SectionTabs>
      {editing !== null && client !== null && (
        <AgentDialog
          client={client}
          agent={editing === 'new' ? null : editing}
          onSaved={agents.reload}
          onClose={() => setEditing(null)}
        />
      )}
      {removing !== null && client !== null && (
        <ProjectedDialog
          title="r2_deleteAgent"
          submitLabel="delete"
          testId="dialog-delete-agent"
          onClose={() => setRemoving(null)}
          onSubmit={async () => {
            await client.request(AGENTS_DELETE_METHOD, { agentId: removing.id });
            agents.reload();
          }}
        >
          <p>{t('r2_deleteAgentConfirm', { name: removing.name })}</p>
        </ProjectedDialog>
      )}
    </div>
  );
}
