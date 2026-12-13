import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  TOOLS_LIST_METHOD,
  TOOLS_STATUS_METHOD,
  providersListResultSchema,
  PROVIDERS_LIST_METHOD,
  settingsGetResultSchema,
  toolsListResultSchema,
  toolsStatusResultSchema,
  type ModelRef,
  type ProjectDTO,
} from '@cas/protocol';
import { Icon } from '../icons';
import { useRemote, type WorkspaceClient } from './data';

const NO_PARAMS = {};
const THRESHOLD_KEY = { key: 'compactionThreshold' } as const;
const THRESHOLDS = [80, 70, 60, 50] as const;

/** Project, folders and model of the conversation, as they are. */
export function EnvironmentSection({ client, project, modelRef }: { client: WorkspaceClient | null; project: ProjectDTO | undefined; modelRef: ModelRef | null }) {
  const { t } = useTranslation();
  const providers = useRemote(client, PROVIDERS_LIST_METHOD, NO_PARAMS, providersListResultSchema).data?.providers;
  const provider = providers?.find((candidate) => candidate.id === modelRef?.providerId);
  return (
    <section className="ctx-sec" data-testid="context-environment">
      <h2 className="sec">{t('ctxp_environment')}</h2>
      <div className="ctx-line">
        <Icon name="folder" size="sm" />
        <span>{project?.name ?? t('r2_noProject')}</span>
      </div>
      {project?.folders.map((folder) => (
        <div className="ctx-line" key={folder.id}>
          <Icon name="file" size="sm" />
          <span className="mono ctx-path" title={folder.path}>
            {folder.path}
          </span>
          <span className="ctx-meta">{t(folder.access === 'write' ? 'r3_accessWrite' : 'r3_accessRead')}</span>
        </div>
      ))}
      {modelRef !== null && (
        <div className="ctx-line">
          <Icon name={provider?.location === 'local' ? 'laptop' : 'cloud'} size="sm" />
          <span>
            {modelRef.modelId}
            {provider === undefined ? '' : ` · ${provider.name}`}
          </span>
        </div>
      )}
    </section>
  );
}

/** When compaction starts. It can only come earlier than the policy, never later (UX-16). */
export function ThresholdSelect({ client, onChanged }: { client: WorkspaceClient | null; onChanged: () => void }) {
  const { t } = useTranslation();
  const stored = useRemote(client, SETTINGS_GET_METHOD, client === null ? null : THRESHOLD_KEY, settingsGetResultSchema);
  const [failed, setFailed] = useState(false);
  const value = typeof stored.data?.value === 'number' ? stored.data.value : 80;
  const choose = async (next: number): Promise<void> => {
    if (client === null) return;
    setFailed(false);
    try {
      await client.request(SETTINGS_SET_METHOD, { ...THRESHOLD_KEY, value: next });
      stored.reload();
      onChanged();
    } catch {
      setFailed(true);
    }
  };
  return (
    <>
      <label className="ctx-line">
        <span className="grow">{t('ctxp_thresholdSelect')}</span>
        <select className="sel" data-testid="context-threshold-select" disabled={client === null} value={value} onChange={(event) => void choose(Number(event.target.value))}>
          {THRESHOLDS.map((percent) => (
            <option key={percent} value={percent}>
              {percent === 80 ? t('ctxp_thresholdDefault', { n: percent }) : `${percent} %`}
            </option>
          ))}
        </select>
      </label>
      <p className="ctx-meta">{t('ctxp_thresholdHelp')}</p>
      {failed && <p className="note err" role="alert">{t('ctxp_thresholdFailed')}</p>}
    </>
  );
}

/** The tools this conversation is offered; nothing is listed that the agent cannot call. */
export function ToolsFold({ client, threadId }: { client: WorkspaceClient | null; threadId: string }) {
  const { t } = useTranslation();
  const tools = useRemote(client, TOOLS_LIST_METHOD, client === null ? null : NO_PARAMS, toolsListResultSchema).data?.tools;
  const status = useRemote(client, TOOLS_STATUS_METHOD, client === null ? null : { threadId }, toolsStatusResultSchema).data;
  if (tools === undefined || status === undefined) return null;
  const offered = status.folders.length === 0 ? [] : tools.filter((tool) => status[tool.group]);
  return (
    <details className="ctx-fold" data-testid="context-tools">
      <summary>
        <Icon name="chevR" size="xs" />
        <span className="grow">{t('ctxp_tools')}</span>
        <span className="n">{offered.length}</span>
      </summary>
      {offered.length === 0 ? (
        <p className="muted">{t('ctxp_noTools')}</p>
      ) : (
        <ul>
          {offered.map((tool) => (
            <li key={tool.name} className="mono">
              {tool.name}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
