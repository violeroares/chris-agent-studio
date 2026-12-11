/** Right-panel detail views of projected entities (prototype agentEditor, taskDetail, connDetail, artifact viewer). */
import { useTranslation } from 'react-i18next';
import { Icon } from '../icons';
import { SettingsRow } from '../SettingsRow';
import { Field, Note, SegSoon, SelectSoon, Soon, SoonIcon, SwitchSoon, type DetailKind } from './ui';

export const DETAIL_TITLES: Readonly<Record<DetailKind, string>> = {
  agent: 'wsAgent',
  task: 'v24_scheduledTask',
  connector: 'v24_connector',
  artifact: 'v24_artifactTitle',
};

const AGENT_TOOLS = [
  'rpTabFiles',
  'v24_terminalTool',
  'projectedGit',
  'v24_toolTests',
  'setWebSearch',
  'v24_browserTool',
  'v24_toolDocs',
  'memory',
  'v24_toolDelegate',
] as const;

const AGENT_PERMISSIONS = ['rpTabFiles', 'v24_terminalTool', 'v24_networkInternet', 'v24_mcpConnectors', 'v24_gitWrite'] as const;

function Kv({ label, value = 'v24_notDefined' }: { label: string; value?: string }) {
  const { t } = useTranslation();
  return (
    <div className="kv">
      <span className="k">{t(label)}</span>
      {t(value)}
    </div>
  );
}

function EntityHead({ icon, title, sub }: { icon: 'user' | 'plug'; title: string; sub: string }) {
  const { t } = useTranslation();
  return (
    <div className="entity-head">
      <span className="tile-lg">
        <Icon name={icon} />
      </span>
      <div className="grow">
        <b>{t(title)}</b>
        <small>{t(sub)}</small>
      </div>
      <span className="tag dash">{t('wsStatus')}</span>
    </div>
  );
}

function AgentDetail() {
  const { t } = useTranslation();
  return (
    <div className="viewer" data-testid="detail-agent">
      <Note icon="eye" text="v24_detailStructure" />
      <EntityHead icon="user" title="v24_agentName" sub="projectedRole" />
      <Field label="wsName" />
      <Field label="projectedRole" />
      <Field label="projectedInstructions" kind="textarea" rows={4} />
      <Field label="projectedModel" kind="select" />
      <div className="layers compact">
        {['projectedModel', 'v24_engineOrProvider', 'projectedLocation'].map((key) => (
          <div className="layer" key={key}>
            <div className="n">{t(key)}</div>
            <div className="v">—</div>
          </div>
        ))}
      </div>
      <p className="hint">{t('v24_agentProviderHint')}</p>
      <Field label="v24_fallbackModel" kind="select" />
      <h3 className="perm-title">{t('projectedTools')}</h3>
      <div className="chip-set">
        {AGENT_TOOLS.map((key) => (
          <button key={key} type="button" className="chip" disabled>
            {t(key)}
          </button>
        ))}
      </div>
      <h3 className="perm-title">{t('projectedPermissions')}</h3>
      {AGENT_PERMISSIONS.map((key) => (
        <SettingsRow key={key} name={t(key)}>
          <SegSoon label={key} options={['v24_ask', 'v24_allow', 'v24_block']} />
        </SettingsRow>
      ))}
      <h3 className="perm-title">{t('v24_memoryAndContext')}</h3>
      {['v24_useGlobalMemory', 'v24_useProjectMemory', 'v24_ownMemory'].map((key) => (
        <SettingsRow key={key} name={t(key)}>
          <SwitchSoon label={key} />
        </SettingsRow>
      ))}
      <Field label="v24_maxContext" kind="select" />
      <div className="row">
        <Soon label="save" kind="pri" />
        <Soon label="cancel" kind="ghost" />
        <span className="grow" />
        <SoonIcon label="v24_duplicate" icon="copy" />
        <SoonIcon label="delete" icon="trash" />
      </div>
    </div>
  );
}

function TaskDetail() {
  const { t } = useTranslation();
  return (
    <div className="viewer" data-testid="detail-task">
      <Note icon="eye" text="v24_detailStructure" />
      <div className="row">
        <span className="tag dash">{t('projectedType')}</span>
        <span className="tag dash">{t('projectedLocation')}</span>
      </div>
      <h2 className="perm-title">{t('v24_taskName')}</h2>
      <div className="row">
        <Soon label="v24_runNow" icon="play" kind="pri" />
        <Soon label="v24_pause" icon="pause" />
        <Soon label="v24_edit" icon="edit" />
        <span className="grow" />
        <SoonIcon label="delete" icon="trash" />
      </div>
      <h2 className="sec">{t('v24_instruction')}</h2>
      <p className="muted">{t('v24_notDefined')}</p>
      <Kv label="wsAgent" />
      <Kv label="projectedModel" />
      <Kv label="wsProject" />
      <Kv label="v24_nextRun" />
      <h2 className="sec">{t('v24_historyAndResults')}</h2>
      <p className="muted">{t('v24_taskHistoryEmpty')}</p>
    </div>
  );
}

function ConnectorDetail() {
  const { t } = useTranslation();
  return (
    <div className="viewer" data-testid="detail-connector">
      <Note icon="eye" text="v24_detailStructure" />
      <EntityHead icon="plug" title="v24_connectorName" sub="projectedType" />
      <SettingsRow name={t('v24_enabled')} description={t('v24_connectorEnabledHelp')}>
        <SwitchSoon label="v24_enabled" />
      </SettingsRow>
      <Kv label="v24_transport" />
      <Kv label="v24_commandOrUrl" />
      <Kv label="v24_source" />
      <Kv label="v24_usedBy" />
      <h2 className="sec">{t('v24_toolsAndPermissions')}</h2>
      <SettingsRow name={t('v24_toolName')}>
        <SegSoon label="projectedPermissions" options={['v24_ask', 'v24_allow', 'v24_block']} />
      </SettingsRow>
      <div className="row after-list">
        <Soon label="v24_logs" icon="terminal" />
        <Soon label="v24_remove" kind="ghost" />
      </div>
    </div>
  );
}

export type ArtifactView = 'preview' | 'source';

/** Header controls of the artifact viewer: version, preview/source, copy, export, open. */
export function ArtifactHead({ view, onView }: { view: ArtifactView; onView: (view: ArtifactView) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <span className="art-head-ic">
        <Icon name="artifacts" size="sm" />
      </span>
      <b className="rp-title grow">{t('v24_artifactTitle')}</b>
      <SelectSoon label="projectedVersion" value="v24_noVersion" className="sel version" />
      <div className="seg" role="group" aria-label={t('v24_view')}>
        {(
          [
            ['preview', 'eye', 'projectedPreview'],
            ['source', 'code', 'projectedSource'],
          ] as const
        ).map(([value, icon, label]) => (
          <button key={value} type="button" aria-pressed={view === value} aria-label={t(label)} title={t(label)} onClick={() => onView(value)}>
            <Icon name={icon} size="xs" />
          </button>
        ))}
      </div>
      <SoonIcon label="copyAction" icon="copy" />
      <SoonIcon label="projectedExport" icon="download" />
      <SoonIcon label="v24_openExternal" icon="ext" />
    </>
  );
}

function ArtifactBody({ view }: { view: ArtifactView }) {
  const { t } = useTranslation();
  return (
    <div className="viewer" data-testid="detail-artifact">
      <Note icon="eye" text="v24_detailStructure" />
      {view === 'preview' ? (
        <div className="preview-frame" data-testid="artifact-preview">
          <Icon name="eye" size="lg" />
          <p>{t('v24_previewEmpty')}</p>
        </div>
      ) : (
        <pre className="preview-source" data-testid="artifact-source">
          {t('v24_sourceEmpty')}
        </pre>
      )}
      <h2 className="sec">{t('projectedVersions')}</h2>
      <p className="muted">{t('v24_noVersions')}</p>
    </div>
  );
}

export function DetailBody({ kind, artifactView }: { kind: DetailKind; artifactView: ArtifactView }) {
  switch (kind) {
    case 'agent':
      return <AgentDetail />;
    case 'task':
      return <TaskDetail />;
    case 'connector':
      return <ConnectorDetail />;
    case 'artifact':
      return <ArtifactBody view={artifactView} />;
  }
}
