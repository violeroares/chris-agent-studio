import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  TOOLS_LIST_METHOD,
  TOOLS_STATUS_METHOD,
  providersListResultSchema,
  PROVIDERS_LIST_METHOD,
  COMPACTIONS_LIST_METHOD,
  MODELS_LIST_METHOD,
  modelsListResultSchema,
  compactionsListResultSchema,
  settingsGetResultSchema,
  toolsListResultSchema,
  toolsStatusResultSchema,
  type ModelRef,
  type ProjectDTO,
} from '@cas/protocol';
import { Icon } from '../icons';
import { formatTokens, relativeTime } from './budget';
import { useRemote, type WorkspaceClient } from './data';

const NO_PARAMS = {};
const THRESHOLD_KEY = { key: 'compactionThreshold' } as const;
const THRESHOLDS = [80, 70, 60, 50] as const;

/** Project, folders and model of the conversation, as they are. */
export function EnvironmentSection({ client, project, modelRef }: { client: WorkspaceClient | null; project: ProjectDTO | undefined; modelRef: ModelRef | null }) {
  const { t, i18n } = useTranslation();
  const providers = useRemote(client, PROVIDERS_LIST_METHOD, NO_PARAMS, providersListResultSchema).data?.providers;
  const provider = providers?.find((candidate) => candidate.id === modelRef?.providerId);
  const models = useRemote(client, MODELS_LIST_METHOD, modelRef === null ? null : { providerId: modelRef.providerId }, modelsListResultSchema).data?.models;
  const maxWindow = models?.find((model) => model.id === modelRef?.modelId)?.maxContextWindow;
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
            {maxWindow != null && <span className="ctx-meta"> · {t('ctxp_maxWindow', { n: formatTokens(maxWindow, i18n.language) })}</span>}
          </span>
        </div>
      )}
    </section>
  );
}

/** A closed row of the panel that opens in place, with how much is inside. */
export function ContextFold({ label, count, testId, children }: { label: string; count?: number; testId: string; children: ReactNode }) {
  return (
    <details className="ctx-fold" data-testid={testId}>
      <summary>
        <Icon name="chevR" size="xs" />
        <span className="grow">{label}</span>
        {count !== undefined && <span className="n">{count}</span>}
      </summary>
      {children}
    </details>
  );
}

/** What each compaction of this conversation did, newest first. */
export function CompactionHistory({ client, threadId, count }: { client: WorkspaceClient | null; threadId: string; count: number }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  // BUG-01 (0.0.9): the schema accepts only threadId; an extra parameter used
  // to fail validation and leave the list empty.
  const list = useRemote(client, COMPACTIONS_LIST_METHOD, open ? { threadId } : null, compactionsListResultSchema).data?.compactions;
  return (
    <details className="ctx-fold" data-testid="context-compaction-history" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <Icon name="chevR" size="xs" />
        <span className="grow">{t('ctxp_history')}</span>
        <span className="n">{count}</span>
      </summary>
      <ul>
        {[...(list ?? [])].reverse().map((compaction) => (
          <li key={compaction.id}>
            {relativeTime(compaction.createdAt, i18n.language)} · {formatTokens(compaction.tokensBefore, i18n.language)} →{' '}
            {formatTokens(compaction.tokensAfter, i18n.language)}
          </li>
        ))}
      </ul>
    </details>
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
      {/* UX-03 (0.0.9): the explanation of the threshold is asked for, not
          standing under the selector. */}
      <details className="ctx-estimate" data-testid="context-threshold-help">
        <summary>{t('ctxp_thresholdHelpShort')}</summary>
        <p className="ctx-meta">{t('ctxp_thresholdHelp')}</p>
      </details>
      {failed && <p className="note err" role="alert">{t('ctxp_thresholdFailed')}</p>}
    </>
  );
}

/** The tools this conversation is offered; nothing is listed that the agent cannot call. */
export function ToolsFold({ client, threadId, modelRef }: { client: WorkspaceClient | null; threadId: string; modelRef?: ModelRef | null }) {
  const { t } = useTranslation();
  const tools = useRemote(client, TOOLS_LIST_METHOD, client === null ? null : NO_PARAMS, toolsListResultSchema).data?.tools;
  const status = useRemote(client, TOOLS_STATUS_METHOD, client === null ? null : { threadId, ...(modelRef == null ? {} : { modelRef }) }, toolsStatusResultSchema).data;
  if (tools === undefined || status === undefined) return null;
  const offered = status.offeredNames ?? (status.folders.length === 0 ? [] : tools.filter((tool) => status[tool.group]).map((tool) => tool.name));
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
            <li key={tool} className="mono">
              {tool}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
