import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { SettingsRow } from '../SettingsRow';
import { toolsListResultSchema, TOOLS_LIST_METHOD } from '@cas/protocol';
import { useRemote } from '../workspace/data';
import type { ToolsClient } from '../tools/data';
import { Chips, Ghost, NA, Note, PageHeader, SelectSoon, Soon, SwitchSoon } from './ui';

const PERIODS = ['projectedToday', 'projectedWeek', 'projectedMonth'] as const;

const METRICS = [
  ['projectedTokens', 'projectedTokensBoth'],
  ['projectedCloudCost', 'v24_noBudget'],
  ['projectedProcessedLocally', 'projectedNoTokenCost'],
  ['wsRequests', 'projectedEmptyUsage'],
] as const;

export function UsagePage() {
  const { t } = useTranslation();
  const id = useId();
  const [period, setPeriod] = useState<string>('projectedMonth');
  return (
    <div className="page">
      <PageHeader
        title="projectedUsage"
        description="projectedUsageIntro"
        actions={
          <>
            <div className="seg" role="group" aria-label={t('projectedUsagePeriod')}>
              {PERIODS.map((item) => (
                <button key={item} type="button" aria-pressed={period === item} onClick={() => setPeriod(item)}>
                  {t(item)}
                </button>
              ))}
            </div>
            <Soon label="projectedExport" icon="download" small={false} />
          </>
        }
      />
      <div className="res-grid four">
        {METRICS.map(([name, note]) => (
          <div className="res-card" key={name}>
            <div className="l">
              <span>{t(name)}</span>
            </div>
            <div className="v na">{NA}</div>
            <p className="note">{t(note)}</p>
          </div>
        ))}
      </div>
      <SectionTabs items={['projectedByAgent', 'projectedByProject', 'projectedByConversation', 'projectedByModel']}>
        {(tab) => (
          <>
            <p className="muted">{t('projectedEmptyUsage')}</p>
            <div className="usage-row">
              <span>{t(tab)}</span>
              <span className="bar" />
              <span className="n">{t('projectedTokens')}</span>
              <span className="n">{t('projectedCost')}</span>
            </div>
          </>
        )}
      </SectionTabs>
      <h2 className="sec">{t('projectedBudgetAlerts')}</h2>
      <SettingsRow name={t('projectedBudgetLimit')} description={t('v24_budgetLimitHelp')} labelFor={`${id}-cap`}>
        <SelectSoon id={`${id}-cap`} label="projectedBudgetLimit" />
      </SettingsRow>
      <SettingsRow name={t('projectedBudgetThreshold')} labelFor={`${id}-warn`}>
        <SelectSoon id={`${id}-warn`} label="projectedBudgetThreshold" />
      </SettingsRow>
      <Note text="v24_usageNote" />
    </div>
  );
}

const TOOLS: readonly (readonly [IconName, string, string])[] = [
  ['globe', 'setWebSearch', 'v24_toolWebHelp'],
  ['app', 'v24_browserTool', 'v24_toolBrowserHelp'],
  ['cursor', 'v24_computerTool', 'v24_toolComputerHelp'],
];

const NO_PARAMS = {};

function Registry({ client }: { client: ToolsClient | null }) {
  const { t } = useTranslation();
  const tools = useRemote(client, TOOLS_LIST_METHOD, NO_PARAMS, toolsListResultSchema);
  return (
    <section aria-labelledby="registry-title" data-testid="tool-registry">
      <h2 className="sec" id="registry-title">
        {t('r3_registryTitle')}
      </h2>
      <p className="muted">{t('r3_registryIntro')}</p>
      <div className="list">
        {tools.data?.tools.map((tool) => (
          <div className="li" key={tool.name} data-testid={`registry-${tool.name}`}>
            <span className="tile">
              <Icon name={tool.group === 'terminal' ? 'terminal' : 'folder'} />
            </span>
            <span className="grow">
              <span className="t mono">{tool.name}</span>
              <span className="s">{tool.description}</span>
              <span className="s">
                {tool.effects.map((effect) => t(`r3_effect_${effect}`)).join(' · ')} · {t(tool.idempotent ? 'r3_idempotent' : 'r3_notIdempotent')}
              </span>
            </span>
            <span className={`tag ${tool.trustLevel === 'N2' ? 'warn' : 'info'}`} title={t(tool.trustLevel === 'N2' ? 'r3_n2Help' : 'r3_n1Help')}>
              {t(tool.trustLevel === 'N2' ? 'r3_n2' : 'r3_n1')}
            </span>
          </div>
        ))}
      </div>
      {tools.error !== undefined && <p className="note err" role="alert">{tools.error}</p>}
      <Note icon="shield" text="r3_registryNote" />
    </section>
  );
}

export function ToolsPage({ openSettings, client = null }: { openSettings: () => void; client?: ToolsClient | null }) {
  const { t } = useTranslation();
  return (
    <div className="page">
      <PageHeader
        title="projectedTools"
        description="r3_toolsIntro"
        actions={
          <button type="button" className="btn sec" onClick={openSettings}>
            <Icon name="sliders" size="sm" />
            {t('v24_adjust')}
          </button>
        }
      />
      <Registry client={client} />
      <div className="list">
        {TOOLS.map(([icon, name, help]) => (
          <div className="li" key={name}>
            <span className="tile">
              <Icon name={icon} />
            </span>
            <span className="grow">
              <span className="t">{t(name)}</span>
              <span className="s">{t(help)}</span>
            </span>
            <span className="tag dash">{t('v24_notAvailable')}</span>
            <SwitchSoon label={name} />
          </div>
        ))}
      </div>
      <Note icon="shield" text="v24_toolsNote" />
    </div>
  );
}

export function ActivityPage() {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('all');
  return (
    <div className="page">
      <PageHeader title="wsActivity" description="v24_activityIntro" />
      <Chips items={['all', 'projectedInProgress', 'projectedHistory']} value={filter} onChange={setFilter} />
      <Note text="v24_noJobs" />
      <Ghost>
        <div className="job" data-testid="job-structure">
          <span className="dot" />
          <span>
            <b className="ghost-text">{t('v24_jobName')}</b>
            <br />
            <small>
              {t('wsAgent')} · {t('wsDate')}
            </small>
          </span>
          <span className="bar" />
          <Soon label="stop" kind="ghost" />
        </div>
      </Ghost>
    </div>
  );
}
