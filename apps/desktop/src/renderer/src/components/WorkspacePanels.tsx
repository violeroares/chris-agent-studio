/** Bodies of the right (context / Code) and bottom panels, following prototype V2.4. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BpTabId, RpCodeTabId } from '../panels';
import { Icon } from './icons';
import { Illustration } from './Illustrations';
import type { ModelRef } from '@cas/protocol';
import { MEMORY_LIST_METHOD, contextCompactResultSchema, memoryListResultSchema } from '@cas/protocol';
import { useToolCalls, type ToolsClient } from './tools/data';
import { EnvironmentSection, ThresholdSelect, ToolsFold, ContextFold, CompactionHistory } from './workspace/context-sections';
import { BudgetCard, formatTokens, relativeTime, Tokens, tokensToThreshold } from './workspace/budget';
import { compactContext, useContextPlan, useContextRefresh, useProjects, useRemote, useThreads, type WorkspaceClient } from './workspace/data';
import { NA, Soon, SoonIcon } from './projected/ui';
import { RepositoryControls } from './WorkspaceControls';
import { CompactionProgress } from './CompactionProgress';
import { compactionErrorText } from './compaction-error';

function Files() {
  const { t } = useTranslation();
  return (
    <div className="ide">
      <div className="ide-split">
        <div className="ide-tree" aria-label={t('rpTabFiles')}>
          <p className="hint">{t('wsCodeEmpty_files')}</p>
        </div>
        <section className="ide-ed" aria-label={t('wsEditor')}>
          <div className="ed-tabs">
            <SoonIcon label="v24_explorer" icon="sidebar" />
            <span className="hint">{t('wsEditor')}</span>
          </div>
          <div className="ed-crumb">
            <span className="mono grow">{NA}</span>
            <Soon label="v24_seeDiff" icon="branch" kind="ghost" />
            <Soon label="v24_edit" icon="edit" kind="ghost" />
          </div>
          <div className="empty">
            <Illustration name="artifacts" />
            <p>{t('wsEmptyEditor')}</p>
          </div>
        </section>
      </div>
      <div className="ide-foot note">
        <Icon name="branch" size="xs" />
        <span className="mono">{t('wsBranch')}</span>
        <span>· {t('wsChanges')}: {NA}</span>
      </div>
    </div>
  );
}

function Search() {
  const { t } = useTranslation();
  return (
    <div className="srch">
      <div className="row">
        <input className="inp" type="search" placeholder={t('wsSearchFiles')} aria-label={t('wsSearchFiles')} disabled />
        <button type="button" className="ib sm" aria-label={t('v24_matchCase')} title={t('v24_matchCase')} disabled>
          <b>Aa</b>
        </button>
      </div>
      <div className="row">
        <input className="inp mono sm" placeholder={t('wsFilePattern')} aria-label={t('wsFilePattern')} disabled />
        <Soon label="v24_replace" kind="ghost" />
      </div>
      <p className="note">{t('wsCodeEmpty_search')}</p>
    </div>
  );
}

function Git() {
  const { t } = useTranslation();
  return (
    <>
      <div className="git-sec pad row">
        <RepositoryControls />
        <span className="grow" />
        <SoonIcon label="wsReload" icon="refresh" />
      </div>
      <div className="git-sec pad">
        <textarea className="inp" rows={2} placeholder={t('wsCommitMessage')} aria-label={t('wsCommitMessage')} disabled />
        <div className="row after-list">
          <Soon label="wsCommit" icon="commit" kind="pri" />
          <Soon label="wsPush" icon="upload" />
          <span className="grow" />
          <Soon label="v24_suggestMessage" icon="wand" kind="ghost" />
        </div>
        <p className="note">
          <Icon name="shield" size="xs" />
          {t('wsApprovalNote')}
        </p>
      </div>
      <div className="git-sec">
        <div className="h">{t('wsStaged')}</div>
        <p className="note">{t('v24_nothingStaged')}</p>
      </div>
      <div className="git-sec">
        <div className="h">
          {t('wsChanges')}
          <span className="grow" />
          <Soon label="v24_stageAll" kind="ghost" />
        </div>
        <p className="note">{t('wsCodeEmpty_git')}</p>
      </div>
      <div className="git-sec">
        <div className="h">{t('wsRecentHistory')}</div>
        <p className="note">{t('wsEmptyHistory')}</p>
      </div>
    </>
  );
}

function Diff() {
  const { t } = useTranslation();
  return (
    <>
      <div className="panel-bar">
        <span className="note grow">{t('v24_noFilesChanged')}</span>
        <Soon label="wsDiscardAll" kind="ghost" />
        <Soon label="wsAcceptAll" icon="check" kind="pri" />
      </div>
      <div className="empty">
        <Illustration name="search" />
        <p>{t('wsCodeEmpty_diff')}</p>
      </div>
    </>
  );
}

function Browser() {
  const { t } = useTranslation();
  return (
    <div className="brw">
      <div className="brw-tabs">
        <span className="brw-tab">
          <Icon name="globe" size="xs" />
          <span>{t('v24_newTab')}</span>
        </span>
        <SoonIcon label="v24_newTab" icon="plus" />
      </div>
      <div className="brw-bar">
        <SoonIcon label="wsBack" icon="chevL" />
        <SoonIcon label="wsForward" icon="chevR" />
        <SoonIcon label="wsReload" icon="refresh" />
        <label className="brw-url">
          <Icon name="lock" size="xs" />
          <input aria-label={t('wsAddress')} placeholder={t('wsAddress')} disabled />
        </label>
        <SoonIcon label="v24_openExternal" icon="ext" />
      </div>
      <div className="empty">
        <Illustration name="connectors" />
        <p>{t('wsCodeEmpty_browser')}</p>
      </div>
    </div>
  );
}

function Servers() {
  const { t } = useTranslation();
  return (
    <>
      <div className="panel-bar">
        <span className="note grow">{t('wsCodeEmpty_servers')}</span>
        <Soon label="wsStartServer" icon="play" />
      </div>
      <div className="srv ghost">
        <span className="dot" />
        <div className="grow">
          <b className="ghost-text">{t('v24_serverName')}</b>
          <div className="hint mono">{t('wsCommand')}</div>
        </div>
        <Soon label="setOpen" icon="ext" kind="ghost" />
        <Soon label="v24_capStart" icon="play" />
      </div>
    </>
  );
}

function Checkpoints() {
  const { t } = useTranslation();
  return (
    <>
      <div className="panel-bar">
        <span className="note grow">
          <Icon name="info" size="xs" />
          {t('v24_checkpointNote')}
        </span>
        <Soon label="wsNewCheckpoint" icon="flag" />
      </div>
      <p className="note panel-text">{t('wsCodeEmpty_ckpt')}</p>
      <div className="ckpt ghost">
        <span className="rail">
          <i />
        </span>
        <div className="grow">
          <b className="ghost-text">{t('v24_checkpointName')}</b>
          <div className="note">
            {t('wsDate')} · {t('wsAgent')}
          </div>
          <div className="row">
            <Soon label="v24_seeChanges" icon="eye" kind="ghost" />
            <Soon label="v24_restore" icon="history" />
          </div>
        </div>
      </div>
    </>
  );
}

const CODE_VIEWS: Record<Exclude<RpCodeTabId, 'ctx'>, () => React.JSX.Element> = {
  files: Files,
  search: Search,
  git: Git,
  diff: Diff,
  browser: Browser,
  servers: Servers,
  ckpt: Checkpoints,
};

export function CodePanelBody({ tab }: { tab: Exclude<RpCodeTabId, 'ctx'> }) {
  const View = CODE_VIEWS[tab];
  return (
    <div className="code-view" data-testid={`code-panel-${tab}`}>
      <View />
    </div>
  );
}

/** Prototype `ctxView`: budget, usage, memories and files of the open conversation. */
export function ContextBody({ hasConversation, onOpenMemory, client = null, threadId = null, modelRef = null }: {
  hasConversation: boolean;
  onOpenMemory?: (() => void) | undefined;
  client?: WorkspaceClient | null | undefined;
  threadId?: string | null | undefined;
  modelRef?: ModelRef | null | undefined;
}) {
  const { t, i18n } = useTranslation();
  const context = useContextPlan(client, threadId, modelRef);
  useContextRefresh(client, threadId, context.reload);
  const usage = context.data?.usage;
  const remaining = context.data === undefined ? null : tokensToThreshold(context.data.plan);
  const projectId = useThreads(client).data?.threads.find((thread) => thread.id === threadId)?.projectId;
  const project = useProjects(client).data?.projects.find((candidate) => candidate.id === projectId);
  // What the next request carries: approved global and project memories.
  const memories = useRemote(client, MEMORY_LIST_METHOD, { status: 'active' }, memoryListResultSchema).data?.memories.filter(
    (memory) => memory.scope === 'global' || memory.projectId === projectId,
  );
  const [compacting, setCompacting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const compact = async () => {
    if (client === null || threadId === null || modelRef === null) return;
    setCompacting(true);
    setFailure(null);
    setOutcome(null);
    try {
      const { compaction } = contextCompactResultSchema.parse(await compactContext(client, threadId, modelRef));
      // Nothing old enough to summarize is not a failure, and leaves no record.
      setOutcome(t(compaction === null ? 'r2_nothingToCompact' : 'r2_compacted'));
      context.reload();
    } catch (cause) {
      setFailure(compactionErrorText(cause, t));
    } finally {
      setCompacting(false);
    }
  };
  if (!hasConversation) {
    return (
      <div className="viewer" data-testid="context-structure">
        <div className="empty">
          <Illustration name="memory" />
          <p>{t('ctxEmptyNoConv')}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="viewer" data-testid="context-structure">
      <EnvironmentSection client={client} project={project} modelRef={modelRef} />
      <h2 className="sec">{t('ctxp_context')}</h2>
      <BudgetCard flat plan={context.data?.plan} afterBar={<ThresholdSelect client={client} onChanged={context.reload} />} showTimes={false} />
      {(failure ?? context.error) != null && <p className="note err" role="alert">{failure ?? context.error}</p>}
      {outcome !== null && failure === null && <p className="note" role="status">{outcome}</p>}
      {threadId !== null && context.data?.compactionCount !== undefined && (
        <>
          <p className="sr" data-testid="context-compaction-count">{t('ctxp_compactionCount', { count: context.data.compactionCount })}</p>
          {context.data.compactionCount > 0 && <CompactionHistory client={client} threadId={threadId} count={context.data.compactionCount} />}
        </>
      )}
      <ContextFold testId="context-consumption" label={t('r2_cumulative')}>
      <p className="ctx-meta">{t('r2_cumulativeNote')}</p>
      {usage !== undefined && !usage.complete && (
        <p className="ctx-meta" role="note" data-testid="context-usage-partial">
          {t('r2_usagePartial')}
        </p>
      )}
      <div className="ctx-usage" data-testid="context-usage">
        {(
          [
            ['v24_inputTokens', usage?.inputTokens],
            ['v24_outputTokens', usage?.outputTokens],
            ...(usage?.cacheReadTokens === undefined ? [] : [['contextCacheRead', usage.cacheReadTokens] as const]),
            ...(usage?.cacheWriteTokens === undefined ? [] : [['contextCacheWrite', usage.cacheWriteTokens] as const]),
            [
              'r2_totalTokens',
              usage?.inputTokens == null || usage.outputTokens == null ? null : usage.inputTokens + usage.outputTokens,
            ],
          ] as const
        ).map(([key, value]) => (
          <div className="kv" key={key}>
            <span className="k">{t(key)}</span>
            {value === null || value === undefined ? (
              usage?.complete === false ? t('r2_notReported') : NA
            ) : (
              <span>
                {usage?.complete === false ? '≥ ' : ''}
                {usage?.exact === false ? '≈ ' : ''}
                <Tokens value={value} estimated={usage?.exact === false} />
              </span>
            )}
          </div>
        ))}
        <div className="kv">
          <span className="k">{t('v24_estimatedCost')}</span>
          {NA}
        </div>
      </div>
      </ContextFold>
      {threadId !== null && <ToolsFold client={client} threadId={threadId} modelRef={modelRef} />}
      <ContextFold testId="context-memories" label={t('v24_usedMemories')} count={memories?.length ?? 0}>
        {memories === undefined || memories.length === 0 ? (
          <p className="muted">{t('wsEmptyMemory')}</p>
        ) : (
          <ul>
            {memories.map((memory) => (
              <li key={memory.id}>{memory.content}</li>
            ))}
          </ul>
        )}
      </ContextFold>
      {onOpenMemory !== undefined && (
        <div className="after-list">
          <button type="button" className="btn ghost sm" onClick={onOpenMemory}>
            {t('v24_openMemoryPage')}
            <Icon name="arrowR" size="xs" />
          </button>
        </div>
      )}
      {/* Manual compaction after the folds, like the reference: distance left, action right. */}
      <div className="row ctx-actions">
        {remaining !== null && (
          <span
            className="ctx-meta grow"
            data-testid="context-to-threshold"
            title={remaining > 0 ? t('r2_figureEstimated', { n: new Intl.NumberFormat(i18n.language).format(remaining) }) : undefined}
          >
            {remaining > 0 ? t('r2_toThreshold', { n: formatTokens(remaining, i18n.language) }) : t('r2_thresholdPassed')}
          </span>
        )}
        <button
          type="button"
          className="btn sec sm"
          disabled={compacting || client === null || threadId === null || modelRef === null}
          onClick={() => void compact()}
        >
          <Icon name="compress" size="xs" />
          {t('projectedCompactNow')}
        </button>
        {compacting && client !== null && threadId !== null && <CompactionProgress client={client} threadId={threadId} />}
      </div>
      {context.data !== undefined && (
        <p className="ctx-meta ctx-last" data-testid="context-times">
          {context.data.plan.lastCompactionAt === null
            ? t('r2_noCompactionYet')
            : t('r2_compactedAgo', { when: relativeTime(context.data.plan.lastCompactionAt, i18n.language) })}
        </p>
      )}
    </div>
  );
}

const METRICS = ['wsGpu', 'wsVram', 'wsRam', 'wsThroughput', 'wsRequests', 'wsLatency'] as const;

/**
 * The commands the agent ran in this conversation. There is no interactive
 * terminal: what is shown is what the tool calls recorded (UX-09).
 */
function AgentCommands({ client, threadId }: { client: ToolsClient | null; threadId: string | null }) {
  const { t } = useTranslation();
  const commands = useToolCalls(client, threadId).filter((call) => call.toolName.startsWith('terminal__') && call.view !== null);
  if (commands.length === 0) return <div className="term">{t('wsEmptyTerminal')}</div>;
  return (
    <>
      <p className="note panel-text">{t('ctxp_agentCommands')}</p>
      <div className="term" data-testid="agent-commands">
        {commands.map((call) => (
          <div key={call.id} data-status={call.status}>
            <div>
              › {call.view?.target} <span className="faint">{t(`r3_status_${call.status}`)}</span>
            </div>
            {call.resultText !== null && <pre className="term-out">{call.resultText}</pre>}
          </div>
        ))}
      </div>
    </>
  );
}

export function BottomPanelBody({ tab, client = null, threadId = null }: { tab: BpTabId; client?: ToolsClient | null; threadId?: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="bp-view" data-testid={`bottom-panel-${tab}`}>
      {tab === 'terminal' && (
        <>
          <AgentCommands client={client} threadId={threadId} />
          <div className="term-in">
            <span aria-hidden="true">›</span>
            <input aria-label={t('wsCommand')} placeholder={t('wsCommand')} disabled spellCheck={false} />
          </div>
        </>
      )}
      {tab === 'jobs' && (
        <p className="note panel-text">
          <Icon name="info" size="xs" />
          {t('wsEmptyJobs')}
        </p>
      )}
      {tab === 'logs' && <div className="term">{t('wsEmptyLogs')}</div>}
      {tab === 'proc' && (
        <>
          <p className="note panel-text">{t('wsEmptyProcesses')}</p>
          <div className="srv ghost">
            <span className="dot" />
            <b className="grow ghost-text">
              {t('v24_processName')} · {t('projectedType')} · {t('wsProcessId')}
            </b>
            <Soon label="stop" kind="ghost" />
          </div>
        </>
      )}
      {tab === 'tests' && (
        <>
          <div className="panel-bar">
            <span className="grow" />
            <Soon label="wsRunTests" icon="flask" />
          </div>
          <div className="term">{t('wsEmptyTests')}</div>
        </>
      )}
      {tab === 'diag' && (
        <div className="metrics">
          {METRICS.map((metric) => (
            <div key={metric} className="metric">
              <div className="l">{t(metric)}</div>
              <div className="v">{NA}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
