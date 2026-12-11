/** Bodies of the right (context / Code) and bottom panels, following prototype V2.4. */
import { useTranslation } from 'react-i18next';
import type { BpTabId, RpCodeTabId } from '../panels';
import { Icon } from './icons';
import { Illustration } from './Illustrations';
import { BudgetCard } from './projected/MemoryPage';
import { NA, Soon, SoonIcon } from './projected/ui';
import { RepositoryControls } from './WorkspaceControls';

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

const CODE_VIEWS: Record<RpCodeTabId, () => React.JSX.Element> = {
  files: Files,
  search: Search,
  git: Git,
  diff: Diff,
  browser: Browser,
  servers: Servers,
  ckpt: Checkpoints,
};

export function CodePanelBody({ tab }: { tab: RpCodeTabId }) {
  const View = CODE_VIEWS[tab];
  return (
    <div className="code-view" data-testid={`code-panel-${tab}`}>
      <View />
    </div>
  );
}

/** Prototype `ctxView`: budget, usage, memories and files of the open conversation. */
export function ContextBody({ hasConversation, onOpenMemory }: {
  hasConversation: boolean;
  onOpenMemory?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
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
      <BudgetCard />
      <div className="row">
        <Soon label="projectedCompactNow" icon="compress" />
        <Soon label="v24_adjustBudget" kind="ghost" />
      </div>
      <h2 className="sec">{t('v24_conversationUsage')}</h2>
      {['v24_inputTokens', 'v24_outputTokens', 'v24_estimatedCost'].map((key) => (
        <div className="kv" key={key}>
          <span className="k">{t(key)}</span>
          {NA}
        </div>
      ))}
      <h2 className="sec">{t('v24_usedMemories')}</h2>
      <p className="muted">{t('wsEmptyMemory')}</p>
      <h2 className="sec">{t('v24_filesInContext')}</h2>
      <p className="muted">{t('wsEmptyContext')}</p>
      <Soon label="projectedAttach" icon="clip" />
      {onOpenMemory !== undefined && (
        <div className="after-list">
          <button type="button" className="btn ghost sm" onClick={onOpenMemory}>
            {t('v24_openMemoryPage')}
            <Icon name="arrowR" size="xs" />
          </button>
        </div>
      )}
    </div>
  );
}

const METRICS = ['wsGpu', 'wsVram', 'wsRam', 'wsThroughput', 'wsRequests', 'wsLatency'] as const;

export function BottomPanelBody({ tab }: { tab: BpTabId }) {
  const { t } = useTranslation();
  return (
    <div className="bp-view" data-testid={`bottom-panel-${tab}`}>
      {tab === 'terminal' && (
        <>
          <div className="term">{t('wsEmptyTerminal')}</div>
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
