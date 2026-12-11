import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { EmptyState, Field, Ghost, GhostRow, Note, ProjectedDialog, SegSoon, Soon, SwitchSoon } from './ui';

function McpDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <ProjectedDialog title="v24_addMcpTitle" submitLabel="v24_add" onClose={onClose} testId="dialog-add-mcp">
      <Field label="wsName" placeholder="v24_mcpNameHint" />
      <div className="field">
        <span className="lbl-s">{t('projectedType')}</span>
        <SegSoon label="projectedType" options={['v24_localCommand', 'v24_remoteUrl']} value="v24_localCommand" />
      </div>
      <Field label="v24_commandOrUrl" kind="mono" placeholder="v24_mcpCommandHint" />
      <div className="field">
        <span className="lbl-s">{t('v24_initialPermissions')}</span>
        <SegSoon label="v24_initialPermissions" options={['v24_alwaysAsk', 'v24_readOnly']} value="v24_alwaysAsk" />
      </div>
    </ProjectedDialog>
  );
}

function ConnectorRow({ icon, title, sub, onOpen }: {
  icon: IconName;
  title: string;
  sub: readonly string[];
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="list">
      <GhostRow
        icon={icon}
        title={title}
        sub={sub}
        trailing={<span className="tag dash">{t('wsStatus')}</span>}
        onOpen={onOpen}
      />
    </div>
  );
}

/** Tabs whose entries are toggled in place: each has its own anatomy. */
function ToggleList({ intro, empty, icon, title, sub, add }: {
  intro?: string;
  empty: string;
  icon: IconName;
  title: string;
  sub: readonly string[];
  add?: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      {intro !== undefined && <p className="muted intro">{t(intro)}</p>}
      <p className="muted">{t(empty)}</p>
      <Ghost>
        <div className="list">
          <GhostRow icon={icon} title={title} sub={sub} trailing={<SwitchSoon label={title} />} />
        </div>
      </Ghost>
      {add !== undefined && (
        <div className="after-list">
          <Soon label={add} icon="plus" />
        </div>
      )}
    </>
  );
}

export function PluginsPage({ initialSkills, openConnector }: {
  initialSkills: boolean;
  openConnector: () => void;
}) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(false);
  const openDialog = () => setDialog(true);
  return (
    <div className="page">
      <header className="ph">
        <div>
          <h1>{t('v24_pluginsTitle')}</h1>
          <p>{t('v24_pluginsIntro')}</p>
        </div>
        <div className="acts">
          <button type="button" className="btn pri" data-testid="add-connector" onClick={openDialog}>
            <Icon name="plus" size="sm" />
            {t('v24_add')}
          </button>
        </div>
      </header>
      <SectionTabs
        items={['projectedActive', 'projectedAvailable', 'projectedMcp', 'projectedPlugins', 'skills', 'projectedHooks', 'projectedExtensions']}
        initial={initialSkills ? 'skills' : 'projectedActive'}
      >
        {(tab) => {
          if (tab === 'projectedAvailable') {
            return (
              <>
                <EmptyState art="connectors" text="projectedEmptyCatalog" />
                <Ghost>
                  <div className="list">
                    <GhostRow
                      icon="plug"
                      title="v24_connectorName"
                      sub={['projectedDescription']}
                      trailing={<Soon label="projectedConnect" />}
                    />
                  </div>
                </Ghost>
              </>
            );
          }
          if (tab === 'projectedMcp') {
            return (
              <>
                <div className="section-row">
                  <h2 className="sec">{t('v24_mcpLocal')}</h2>
                  <button type="button" className="btn sec sm push" onClick={openDialog}>
                    <Icon name="plus" size="xs" />
                    {t('projectedAddServer')}
                  </button>
                </div>
                <p className="muted">{t('projectedEmptyMcp')}</p>
                <Ghost>
                  <ConnectorRow icon="server" title="v24_serverName" sub={['wsCommand', 'projectedPermissions']} onOpen={openConnector} />
                </Ghost>
                <h2 className="sec">{t('v24_mcpRemote')}</h2>
                <p className="muted">{t('v24_noRemoteServers')}</p>
                <Ghost>
                  <ConnectorRow icon="globe" title="v24_serverName" sub={['wsAddress', 'projectedPermissions']} onOpen={openConnector} />
                </Ghost>
              </>
            );
          }
          if (tab === 'projectedPlugins') {
            return <ToggleList empty="projectedEmptyPlugins" icon="plugins" title="v24_pluginName" sub={['projectedVersion', 'v24_source']} />;
          }
          if (tab === 'skills') {
            return (
              <ToggleList
                intro="projectedSkillsIntro"
                empty="projectedEmptySkills"
                icon="skills"
                title="v24_skillName"
                sub={['projectedDescription']}
                add="projectedAddSkill"
              />
            );
          }
          if (tab === 'projectedHooks') {
            return (
              <ToggleList
                intro="projectedHooksIntro"
                empty="projectedEmptyHooks"
                icon="link"
                title="v24_hookName"
                sub={['v24_event', 'v24_action']}
              />
            );
          }
          if (tab === 'projectedExtensions') {
            return (
              <>
                <ToggleList empty="projectedEmptyExtensions" icon="grid" title="v24_extensionName" sub={['projectedVersion', 'v24_source']} />
                <Note text="v24_extensionsNote" />
              </>
            );
          }
          return (
            <>
              <EmptyState art="connectors" text="v24_connectorsEmpty" />
              <h2 className="sec">{t('projectedConnectors')}</h2>
              <Ghost>
                <ConnectorRow icon="plug" title="v24_connectorName" sub={['v24_source', 'projectedType']} onOpen={openConnector} />
              </Ghost>
              <h2 className="sec">{t('v24_extensionsAndPlugins')}</h2>
              <p className="muted">{t('projectedEmptyExtensions')}</p>
            </>
          );
        }}
      </SectionTabs>
      {dialog && <McpDialog onClose={() => setDialog(false)} />}
    </div>
  );
}
