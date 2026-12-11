import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { SettingsRow } from '../SettingsRow';
import { Chips, Ghost, NA, SelectSoon, Soon, SoonIcon, SwitchSoon } from './ui';

const BUDGET_PARTS = [
  'v24_partInstructions',
  'memory',
  'v24_partFiles',
  'v24_partConversation',
  'v24_partFree',
  'v24_partResponse',
  'v24_partReasoning',
] as const;

/** Context budget anatomy (prototype `.budget`); figures appear once context accounting exists. */
export function BudgetCard() {
  const { t } = useTranslation();
  return (
    <div className="budget" data-testid="context-budget">
      <p className="note">
        {t('projectedModel')} · {t('projectedLocation')}
      </p>
      <div className="big">
        {NA} <small>{t('v24_ofTokens')}</small>
      </div>
      <div className="ctxbar" aria-hidden="true" />
      <div className="legend">
        {BUDGET_PARTS.map((part, index) => (
          <span key={part}>
            <i className={`budget-key k${index}`} />
            {t(part)}
          </span>
        ))}
      </div>
    </div>
  );
}

function SelectRow({ name, description, value }: { name: string; description?: string; value?: string }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <SettingsRow name={t(name)} description={description === undefined ? undefined : t(description)} labelFor={id}>
      <SelectSoon id={id} label={name} {...(value === undefined ? {} : { value })} />
    </SettingsRow>
  );
}

function SwitchRow({ name, description }: { name: string; description: string }) {
  const { t } = useTranslation();
  return (
    <SettingsRow name={t(name)} description={t(description)}>
      <SwitchSoon label={name} />
    </SettingsRow>
  );
}

function Context() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <div className="section-row">
        <label className="lbl-s" htmlFor={id}>
          {t('v24_conversation')}
        </label>
        <SelectSoon id={id} label="v24_conversation" className="sel wide" />
        <span className="push">
          <Soon label="projectedCompactNow" icon="compress" />
        </span>
      </div>
      <BudgetCard />
      <SelectRow name="projectedResponseReserve" description="v24_responseReserveHelp" />
      <SelectRow name="projectedReasoningReserve" description="v24_reasoningReserveHelp" />
      <SettingsRow name={t('setAutoCompact')} description={t('v24_autoCompactHelp')}>
        <SelectSoon label="v24_threshold" className="sel auto" />
        <SwitchSoon label="setAutoCompact" />
      </SettingsRow>
      <details className="disclosure">
        <summary className="btn ghost sm">
          <Icon name="agents" size="xs" />
          {t('v24_budgetsPerAgent')}
        </summary>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                {['wsAgent', 'projectedModel', 'v24_context', 'v24_output', 'capReasoning'].map((key) => (
                  <th key={key} scope="col">
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="empty-cell" colSpan={5}>
                  {t('projectedEmptyAgents')}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function Memories() {
  const { t } = useTranslation();
  const id = useId();
  const [scope, setScope] = useState('all');
  return (
    <>
      <Chips items={['all', 'projectedGlobal', 'projects', 'conversations', 'agents']} value={scope} onChange={setScope} />
      <p className="muted">{t('wsEmptyMemory')}</p>
      <Ghost>
        <div className="list">
          <div className="li ghost">
            <span className="grow">
              <span className="t">{t('v24_memoryText')}</span>
              <span className="s">
                <span className="tag dash">{t('projectedScope')}</span>
                {t('v24_source')} · {t('v24_lastUsed')}
              </span>
            </span>
            <SoonIcon label="v24_inspectMemory" icon="eye" />
            <SoonIcon label="v24_editMemory" icon="edit" />
            <SoonIcon label="delete" icon="trash" />
          </div>
        </div>
      </Ghost>
      <div className="add-row">
        <input className="inp" placeholder={t('v24_memoryAddHint')} aria-label={t('v24_newMemory')} disabled />
        <SelectSoon label="projectedScope" value="projectedGlobal" className="sel auto" />
        <Soon label="v24_add" small={false} />
      </div>
      <SwitchRow name="v24_learnAuto" description="v24_learnAutoHelp" />
      <div className="field spaced">
        <label htmlFor={id}>{t('v24_globalInstructions')}</label>
        <textarea id={id} className="inp" rows={3} disabled />
      </div>
      <Soon label="v24_saveInstructions" kind="pri" />
    </>
  );
}

function Decisions() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <div className="section-row">
        <label className="lbl-s" htmlFor={id}>
          {t('wsProject')}
        </label>
        <SelectSoon id={id} label="wsProject" />
      </div>
      {(
        [
          ['v24_projectDecisions', 'flag', 'projectedEmptyDecisions'],
          ['v24_pendingTasks', 'clock', 'v24_noTodos'],
          ['v24_summaries', 'compress', 'v24_noSummaries'],
        ] as const
      ).map(([title, icon, empty]) => (
        <section key={title}>
          <h2 className="sec">{t(title)}</h2>
          <div className="dec">
            <Icon name={icon} size="sm" />
            <span className="grow">{t(empty)}</span>
          </div>
        </section>
      ))}
    </>
  );
}

function Compaction() {
  const { t } = useTranslation();
  return (
    <>
      <SwitchRow name="setAutoCompact" description="v24_compactHelp" />
      <SwitchRow name="v24_keepOriginal" description="v24_keepOriginalHelp" />
      <SettingsRow name={t('v24_alwaysKeep')} description={t('v24_alwaysKeepHelp')}>
        <div className="chip-row">
          {['projectedDecisions', 'v24_todos', 'v24_acceptedCode', 'v24_citedFiles'].map((key) => (
            <button key={key} type="button" className="chip" disabled>
              {t(key)}
            </button>
          ))}
        </div>
      </SettingsRow>
      <h2 className="sec">{t('v24_compactionHistory')}</h2>
      <p className="muted">{t('projectedEmptyCompaction')}</p>
      <Ghost>
        <div className="list">
          <div className="li ghost">
            <span className="tile">
              <Icon name="compress" />
            </span>
            <span className="grow">
              <span className="t">{t('v24_conversation')}</span>
              <span className="s">
                {t('wsDate')} · {t('projectedTokens')}
              </span>
            </span>
            <Soon label="v24_seeSummary" kind="ghost" />
            <Soon label="v24_restoreOriginal" kind="ghost" />
          </div>
        </div>
      </Ghost>
      <h2 className="sec">{t('v24_retention')}</h2>
      <SelectRow name="v24_keepConversations" description="v24_keepConversationsHelp" />
      <SelectRow name="v24_unusedMemories" description="v24_unusedMemoriesHelp" />
    </>
  );
}

export function MemoryPage() {
  const { t } = useTranslation();
  return (
    <div className="page narrow">
      <header className="ph">
        <div>
          <h1>{t('v24_memoryTitle')}</h1>
          <p>{t('v24_memoryIntro')}</p>
        </div>
      </header>
      <SectionTabs items={['contextTitle', 'memory', 'projectedDecisions', 'projectedCompaction']}>
        {(tab) =>
          tab === 'memory' ? (
            <Memories />
          ) : tab === 'projectedDecisions' ? (
            <Decisions />
          ) : tab === 'projectedCompaction' ? (
            <Compaction />
          ) : (
            <Context />
          )
        }
      </SectionTabs>
    </div>
  );
}
