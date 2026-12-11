import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  MODELS_LIST_METHOD,
  PROVIDERS_LIST_METHOD,
  modelsListResultSchema,
  providersListResultSchema,
  type ProviderDTO,
  type ProviderModel,
} from '@cas/protocol';
import { useTranslation } from 'react-i18next';
import { formatContextWindow, formatCount } from '../../chat-format';
import { Icon } from '../icons';
import type { ProvidersClient } from '../ProvidersCategory';
import { SectionTabs } from '../SectionTabs';
import { SettingsRow } from '../SettingsRow';
import { Chips, NA, Note, ProjectedDialog, SelectSoon, Soon, SoonIcon } from './ui';

interface Catalog {
  readonly providers: readonly ProviderDTO[];
  readonly models: readonly ProviderModel[];
}

type CatalogStatus = 'projectedCatalogFailed' | 'projectedCatalogLoading' | 'projectedEmptyCatalog';

const ENGINE_CAPS = [
  'v24_capStart',
  'v24_capStop',
  'v24_capLoad',
  'v24_capUnload',
  'v24_capConcurrency',
  'v24_capContext',
  'v24_capKvCache',
] as const;

const MODEL_CAPS = [
  ['reasoning', 'capReasoning'],
  ['vision', 'capVision'],
  ['tools', 'capTools'],
  ['json_schema', 'capJsonSchema'],
  ['prompt_cache', 'capPromptCache'],
  ['exact_token_count', 'capExactTokens'],
  ['streaming', 'capStreaming'],
] as const;

const PARAMS = [
  'temperature',
  'providerTopP',
  'v24_topK',
  'maxOutputTokens',
  'v24_contextSize',
  'v24_gpuLayers',
  'v24_parallel',
  'v24_batch',
] as const;

/** Reads the persisted R1 catalog; it never probes the network. */
function useCatalog(client: ProvidersClient | null): { catalog: Catalog | null; status: CatalogStatus } {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (client === null) return;
    let current = true;
    void Promise.all([
      client.request(PROVIDERS_LIST_METHOD, {}),
      client.request(MODELS_LIST_METHOD, {}),
    ])
      .then(([providers, models]) => {
        if (!current) return;
        setCatalog({
          providers: providersListResultSchema.parse(providers).providers,
          models: modelsListResultSchema.parse(models).models,
        });
        setFailed(false);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [client]);
  const status: CatalogStatus = failed
    ? 'projectedCatalogFailed'
    : catalog === null && client !== null
      ? 'projectedCatalogLoading'
      : 'projectedEmptyCatalog';
  return { catalog, status };
}

function Layers() {
  const { t } = useTranslation();
  const [cloud, setCloud] = useState(false);
  const layers = [
    ['wsAgent', 'v24_agentName', 'projectedRole'],
    ['projectedModel', 'v24_modelName', 'v24_modelMaker'],
    cloud
      ? ['v24_aiProvider', 'v24_providerName', 'v24_providerKind']
      : ['v24_inferenceEngine', 'v24_engineName', 'v24_engineKind'],
    cloud
      ? ['projectedLocation', 'v24_cloud', 'v24_cloudHelp']
      : ['projectedLocation', 'v24_thisComputer', 'v24_privateHelp'],
  ] as const;
  return (
    <>
      <div className="section-row">
        <span className="lbl-s">{t('v24_howAgentConnects')}</span>
        <div className="seg push" role="group" aria-label={t('v24_example')}>
          <button type="button" aria-pressed={!cloud} onClick={() => setCloud(false)}>
            {t('v24_exampleLocal')}
          </button>
          <button type="button" aria-pressed={cloud} onClick={() => setCloud(true)}>
            {t('v24_exampleCloud')}
          </button>
        </div>
      </div>
      <div className="layers">
        {layers.map(([name, value, detail]) => (
          <div className="layer" key={name}>
            <div className="n">{t(name)}</div>
            <div className="v">{t(value)}</div>
            <div className="d">{t(detail)}</div>
          </div>
        ))}
      </div>
    </>
  );
}

function ParamsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <ProjectedDialog title="v24_engineParams" wide submitLabel="v24_apply" onClose={onClose} testId="dialog-engine-params">
      <div className="dlg-grid">
        {PARAMS.map((name) => (
          <div className="field" key={name}>
            <label htmlFor={`${id}-${name}`}>{t(name)}</label>
            <input id={`${id}-${name}`} className="range" type="range" disabled />
            <span className="hint">{t('wsUnavailableValue')}</span>
          </div>
        ))}
        <div className="field">
          <label htmlFor={`${id}-kv`}>{t('v24_capKvCache')}</label>
          <SelectSoon id={`${id}-kv`} label="v24_capKvCache" />
        </div>
      </div>
    </ProjectedDialog>
  );
}

function EngineBlock({ tag, note, actions }: { tag: string; note: string; actions: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="engine ghost" data-testid="engine-block">
      <div>
        <h3>
          <Icon name="chip" size="sm" />
          <span className="ghost-text">{t('v24_engineName')}</span>
          <span className="tag dash">{t(tag)}</span>
        </h3>
        <p className="hint">
          {t('v24_engineKind')} · {t('wsAddress')}
        </p>
        <div className="caps">
          {ENGINE_CAPS.map((cap) => (
            <span className="cap" key={cap}>
              <span className="dot" />
              {t(cap)}
            </span>
          ))}
        </div>
        <p className="hint">{t(note)}</p>
      </div>
      <div className="acts">{actions}</div>
    </div>
  );
}

function LocalEngines({ openParams }: { openParams: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="section-row">
        <span className="muted">{t('v24_enginesIntro')}</span>
        <span className="push">
          <Soon label="v24_detectEngines" icon="search" />
        </span>
      </div>
      <h2 className="sec">{t('projectedManaged')}</h2>
      <p className="muted">{t('projectedEmptyEngines')}</p>
      <EngineBlock
        tag="v24_stopped"
        note="v24_managedNote"
        actions={
          <>
            <Soon label="v24_capStart" icon="play" kind="pri" />
            <button type="button" className="btn ghost sm" onClick={openParams}>
              <Icon name="sliders" size="xs" />
              {t('v24_parameters')}
            </button>
          </>
        }
      />
      <h2 className="sec">{t('projectedExternal')}</h2>
      <p className="muted">{t('projectedEmptyExternalEngines')}</p>
      <EngineBlock tag="v24_externalTag" note="v24_externalNote" actions={<Soon label="v24_useInAgents" />} />
      <h2 className="sec">{t('projectedNotInstalled')}</h2>
      <p className="muted">{t('projectedEmptyInstallableEngines')}</p>
      <EngineBlock tag="v24_notDetected" note="v24_notInstalledNote" actions={<Soon label="v24_configurePath" />} />
    </>
  );
}

function Providers({ catalog, status, openProviders }: {
  catalog: Catalog | null;
  status: CatalogStatus;
  openProviders: () => void;
}) {
  const { t } = useTranslation();
  const providers = catalog?.providers ?? [];
  return (
    <>
      <div className="section-row">
        <h2 className="sec">{t('v24_configuredProviders')}</h2>
        <button type="button" className="btn sec sm push" onClick={openProviders}>
          <Icon name="sliders" size="xs" />
          {t('v24_manageProviders')}
        </button>
      </div>
      {providers.length === 0 ? (
        <p className="muted">{t(status)}</p>
      ) : (
        <ul className="list">
          {providers.map((provider) => {
            const count = catalog?.models.filter((model) => model.providerId === provider.id).length ?? 0;
            return (
              <li key={provider.id} className="li">
                <span className="tile">
                  <Icon name={provider.location === 'local' ? 'laptop' : 'cloud'} />
                </span>
                <span className="grow">
                  <span className="t">{provider.name}</span>
                  <span className="s">
                    <span>{t(provider.location === 'local' ? 'projectedLocal' : 'projectedRemote')}</span>
                    <span className="sep">·</span>
                    <span>{t('v24_modelCount', { count })}</span>
                    {provider.credentialHint !== null && (
                      <>
                        <span className="sep">·</span>
                        <span className="mono">••••{provider.credentialHint}</span>
                      </>
                    )}
                  </span>
                </span>
                <span className="tag">{t(provider.enabled ? 'v24_enabled' : 'v24_disabled')}</span>
                <button type="button" className="btn ghost sm" onClick={openProviders}>
                  {t('v24_manage')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Note icon="lock" text="v24_keysNote" />
    </>
  );
}

const MODEL_FILTERS = ['all', 'projectedInMemory', 'projectedDownloaded', 'projectedAvailable', 'projectedRemote'] as const;

function Models({ catalog, status }: { catalog: Catalog | null; status: CatalogStatus }) {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<string>('all');
  const entries =
    catalog?.models.flatMap((model) => {
      const provider = catalog.providers.find((item) => item.id === model.providerId);
      if (provider === undefined) return [];
      if (filter !== 'all' && (filter !== 'projectedRemote' || provider.location === 'local')) return [];
      return [{ model, provider }];
    }) ?? [];
  return (
    <>
      <div className="section-row">
        <Chips items={MODEL_FILTERS} value={filter} onChange={setFilter} className="filters tight" />
        <span className="note push">
          <Icon name="disk" size="xs" />
          {t('v24_discoveredNote')}
        </span>
      </div>
      {entries.length === 0 ? (
        <p className="muted">
          {t(filter === 'all' || filter === 'projectedRemote' ? status : 'projectedCatalogStateUnavailable')}
        </p>
      ) : (
        <ul className="list">
          {entries.map(({ model, provider }) => {
            const context = model.contextWindowOverride ?? model.contextWindow;
            const output = model.maxOutputTokensOverride ?? model.maxOutputTokens;
            return (
              <li key={`${provider.id}:${model.id}`} className="mcat">
                <div>
                  <div className="t">
                    <Icon name={provider.location === 'local' ? 'laptop' : 'cloud'} size="sm" />
                    <span>{model.displayName}</span>
                    {MODEL_CAPS.filter(([cap]) => model.capabilities.includes(cap)).map(([cap, label]) => (
                      <span key={cap} className="tag cap">
                        {t(label)}
                      </span>
                    ))}
                  </div>
                  <div className="s">
                    <span>{provider.name}</span>
                    <span className="sep">·</span>
                    <span>
                      {t('contextWindowLabel')}: {formatContextWindow(context, i18n.language) ?? t('notInformed')}
                    </span>
                    <span className="sep">·</span>
                    <span>
                      {t('maxOutputLabel')}: {output === null ? t('notInformed') : formatCount(output, i18n.language)}
                    </span>
                  </div>
                </div>
                <div className="acts">
                  <SoonIcon label="v24_modelParameters" icon="sliders" />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Stepper({ label }: { label: string }) {
  const { t } = useTranslation();
  return (
    <div className="stepper" role="group" aria-label={t(label)}>
      <SoonIcon label="v24_less" icon="chevL" />
      <b>{NA}</b>
      <SoonIcon label="v24_more" icon="chevR" />
    </div>
  );
}

function Resources() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <div className="res-grid">
        {(['v24_vram', 'v24_ram', 'v24_modelDisk'] as const).map((name) => (
          <div className="res-card" key={name}>
            <div className="l">
              <span>{t(name)}</span>
            </div>
            <div className="v na">{NA}</div>
            <span className="bar" />
            <p className="note">{t('v24_noMeasure')}</p>
          </div>
        ))}
      </div>
      <h2 className="sec">{t('v24_directories')}</h2>
      {(
        [
          ['projectedModels', 'v24_dirModelsHelp'],
          ['v24_cache', 'v24_dirCacheHelp'],
          ['v24_data', 'v24_dirDataHelp'],
        ] as const
      ).map(([name, help]) => (
        <SettingsRow key={name} name={t(name)} description={t(help)}>
          <Soon label="v24_change" />
          {name === 'v24_cache' && <Soon label="v24_clean" kind="ghost" />}
        </SettingsRow>
      ))}
      <Soon label="v24_addModelFolder" icon="plus" kind="ghost" />
      <h2 className="sec">{t('v24_concurrency')}</h2>
      <SettingsRow name={t('v24_localRequests')}>
        <Stepper label="v24_localRequests" />
      </SettingsRow>
      <SettingsRow name={t('v24_cloudRequests')}>
        <Stepper label="v24_cloudRequests" />
      </SettingsRow>
      <SettingsRow name={t('v24_noSlot')} labelFor={`${id}-slot`}>
        <SelectSoon id={`${id}-slot`} label="v24_noSlot" value="v24_queueRequests" />
      </SettingsRow>
      <h2 className="sec">{t('v24_limitsPer')}</h2>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              {['v24_engineOrProvider', 'v24_simultaneous', 'v24_maxContext', 'v24_maxOutput', 'v24_dailyCap'].map((key) => (
                <th key={key} scope="col">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="empty-cell" colSpan={5}>
                {t('v24_noLimits')}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <h2 className="sec">{t('v24_perModel')}</h2>
      <Note text="v24_perModelNote" />
      <SettingsRow name={t('projectedModel')} labelFor={`${id}-model`}>
        <SelectSoon id={`${id}-model`} label="projectedModel" />
      </SettingsRow>
      {(['v24_contextSize', 'v24_outputBudget'] as const).map((name) => (
        <SettingsRow key={name} name={t(name)} labelFor={`${id}-${name}`}>
          <input id={`${id}-${name}`} className="range" type="range" disabled />
        </SettingsRow>
      ))}
      <SettingsRow name={t('capReasoning')} labelFor={`${id}-reason`}>
        <SelectSoon id={`${id}-reason`} label="capReasoning" />
      </SettingsRow>
      <SettingsRow name={t('v24_keepLoaded')} labelFor={`${id}-keep`}>
        <SelectSoon id={`${id}-keep`} label="v24_keepLoaded" />
      </SettingsRow>
    </>
  );
}

function Diagnostics({ openDiagnostics }: { openDiagnostics: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="section-row">
        <span className="muted">{t('v24_diagIntro')}</span>
        <button type="button" className="btn sec sm push" onClick={openDiagnostics}>
          <Icon name="panelB" size="xs" />
          {t('v24_openDiagPanel')}
        </button>
      </div>
      <h2 className="sec">{t('v24_requestQueue')}</h2>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              {['v24_request', 'wsAgent', 'projectedModel', 'projectedTokens', 'wsStatus'].map((key) => (
                <th key={key} scope="col">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="empty-cell" colSpan={5}>
                {t('v24_noRequests')}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <h2 className="sec">{t('v24_system')}</h2>
      {['v24_gpu', 'v24_cpu', 'v24_memoryHw', 'v24_system'].map((key) => (
        <div className="kv" key={key}>
          <span className="k">{t(key)}</span>
          {t('v24_notMeasured')}
        </div>
      ))}
    </>
  );
}

export function EnginesPage({ client, openProviders, openDiagnostics }: {
  client: ProvidersClient | null;
  openProviders: () => void;
  openDiagnostics: () => void;
}) {
  const { t } = useTranslation();
  const { catalog, status } = useCatalog(client);
  const [params, setParams] = useState(false);
  return (
    <div className="page">
      <header className="ph">
        <div>
          <h1>{t('v24_enginesTitle')}</h1>
          <p>{t('projectedEnginesIntro')}</p>
        </div>
      </header>
      <Layers />
      <SectionTabs items={['projectedLocalEngines', 'providersAndModels', 'projectedModels', 'projectedLimits', 'panelTabDiag']}>
        {(tab) =>
          tab === 'providersAndModels' ? (
            <Providers catalog={catalog} status={status} openProviders={openProviders} />
          ) : tab === 'projectedModels' ? (
            <Models catalog={catalog} status={status} />
          ) : tab === 'projectedLimits' ? (
            <Resources />
          ) : tab === 'panelTabDiag' ? (
            <Diagnostics openDiagnostics={openDiagnostics} />
          ) : (
            <LocalEngines openParams={() => setParams(true)} />
          )
        }
      </SectionTabs>
      {params && <ParamsDialog onClose={() => setParams(false)} />}
    </div>
  );
}
