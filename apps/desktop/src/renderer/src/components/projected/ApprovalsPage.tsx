import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { EmptyState, Field, Ghost, ProjectedDialog, SegSoon, SelectSoon, Soon, SoonIcon, SwitchSoon } from './ui';

const CATEGORIES = [
  'projectedFolders',
  'v24_commands',
  'v24_internet',
  'projectedGit',
  'projectedDestructive',
] as const;

/** Rows of the permission matrix (prototype `.perm-grid`). */
const MATRIX: readonly (readonly [string, IconName])[] = [
  ['v24_permRead', 'folder'],
  ['v24_permWrite', 'folder'],
  ['v24_permOutside', 'folder'],
  ['v24_permCommands', 'terminal'],
  ['v24_permInternet', 'globe'],
  ['v24_permGitRead', 'branch'],
  ['v24_permGitWrite', 'branch'],
  ['v24_permDestructive', 'alert'],
  ['v24_permBrowser', 'app'],
  ['v24_permComputer', 'cursor'],
  ['v24_permConnector', 'plug'],
];

function RuleDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <ProjectedDialog title="v24_newRule" submitLabel="v24_saveRule" onClose={onClose} testId="dialog-new-rule">
      <p className="muted">{t('v24_ruleIntro')}</p>
      <div className="field-row">
        <Field label="wsAgent" kind="select" placeholder="v24_allAgents" />
        <Field label="wsProject" kind="select" placeholder="v24_allProjects" />
      </div>
      <Field label="v24_actionType" kind="select" />
      <Field label="v24_pattern" kind="mono" placeholder="v24_patternExample" hint="v24_patternHint" />
      <div className="field">
        <span className="lbl-s">{t('v24_decision')}</span>
        <SegSoon label="v24_decision" options={['v24_allow', 'v24_ask', 'v24_deny']} value="v24_ask" />
      </div>
    </ProjectedDialog>
  );
}

function Pending() {
  const { t } = useTranslation();
  const [category, setCategory] = useState('all');
  return (
    <>
      <div className="filters" role="group" aria-label={t('projectedFilter')}>
        <button type="button" className="chip" aria-pressed={category === 'all'} onClick={() => setCategory('all')}>
          {t('v24_allPending')}
        </button>
        {CATEGORIES.map((key) => (
          <button key={key} type="button" className="chip" aria-pressed={category === key} onClick={() => setCategory(key)}>
            {t(key)}
          </button>
        ))}
      </div>
      <EmptyState art="security" text="v24_approvalsEmpty" />
      <Ghost>
        <div className="auth-it" data-testid="approval-structure">
          <div className="h">
            <Icon name="user" size="sm" />
            <b className="grow ghost-text">{t('v24_requestTitle')}</b>
            <span className="tag dash">
              <Icon name="terminal" size="xs" />
              {t('v24_actionType')}
            </span>
            <span className="tag dash">{t('v24_risk')}</span>
          </div>
          <p className="hint">{t('v24_requestReason')}</p>
          <div className="cmd">{t('v24_requestCommand')}</div>
          <div className="row">
            <Soon label="v24_allowOnce" kind="pri" />
            <Soon label="v24_allowSession" />
            <Soon label="v24_createRuleEllipsis" icon="listCheck" />
            <Soon label="v24_deny" kind="ghost" />
          </div>
        </div>
      </Ghost>
    </>
  );
}

function Rules({ openRule }: { openRule: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="section-row">
        <span className="muted">{t('v24_rulesOrder')}</span>
        <button type="button" className="btn sec sm push" onClick={openRule}>
          <Icon name="plus" size="xs" />
          {t('v24_newRule')}
        </button>
      </div>
      <p className="muted">{t('projectedEmptyRules')}</p>
      <Ghost>
        <div className="list">
          <div className="li ghost">
            <span className="tile">
              <Icon name="terminal" />
            </span>
            <span className="grow">
              <span className="t mono">{t('v24_pattern')}</span>
              <span className="s">
                {t('wsAgent')} · {t('wsProject')} · {t('v24_actionType')}
              </span>
            </span>
            <span className="tag dash">{t('v24_decision')}</span>
            <SwitchSoon label="v24_enableRule" />
            <SoonIcon label="delete" icon="trash" />
          </div>
        </div>
      </Ghost>
    </>
  );
}

function Matrix() {
  const { t } = useTranslation();
  return (
    <>
      <p className="muted">{t('v24_matrixIntro')}</p>
      <div className="table-scroll">
        <div className="grid-table perm-grid" data-testid="permission-matrix">
          <div className="hd">{t('v24_actionOrTool')}</div>
          <div className="hd">{t('projectedGlobal')}</div>
          <div className="hd">
            <SelectSoon label="wsProject" value="wsProject" />
          </div>
          <div className="hd">
            <SelectSoon label="wsAgent" value="wsAgent" />
          </div>
          {MATRIX.map(([name, icon]) => (
            <div className="perm-row" key={name}>
              <div>
                <Icon name={icon} size="sm" />
                {t(name)}
              </div>
              {['projectedGlobal', 'wsProject', 'wsAgent'].map((level) => (
                <div key={level}>
                  <select className="sel" aria-label={`${t(name)} · ${t(level)}`} disabled>
                    <option>{NA_OPTION}</option>
                  </select>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <h2 className="sec">{t('v24_authorizedFolders')}</h2>
      <p className="muted">{t('v24_noFolders')}</p>
      <Ghost>
        <div className="list">
          <div className="li ghost">
            <Icon name="folder" size="sm" />
            <span className="grow mono">{t('v24_folderPath')}</span>
            <SegSoon label="projectedPermissions" options={['v24_read', 'v24_readWrite']} />
          </div>
        </div>
      </Ghost>
    </>
  );
}

const NA_OPTION = '—';

function History() {
  const { t } = useTranslation();
  return (
    <>
      <p className="muted">{t('projectedEmptyApprovalHistory')}</p>
      <Ghost>
        <div className="list">
          <div className="li ghost">
            <span className="tile">
              <Icon name="user" />
            </span>
            <span className="grow">
              <span className="t">{t('v24_requestTitle')}</span>
              <span className="s">
                {t('wsAgent')} · {t('v24_actionType')} · {t('wsDate')}
              </span>
            </span>
            <span className="tag dash">{t('v24_decision')}</span>
          </div>
        </div>
      </Ghost>
      <div className="after-list">
        <Soon label="v24_exportHistory" icon="download" />
      </div>
    </>
  );
}

export function ApprovalsPage({ openSettings }: { openSettings: () => void }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(false);
  return (
    <div className="page">
      <header className="ph">
        <div>
          <h1>{t('v24_approvalsTitle')}</h1>
          <p>{t('v24_approvalsIntro')}</p>
        </div>
        <div className="acts">
          <span className="note">
            <Icon name="shield" size="xs" />
            {t('v24_permissionMode')}
          </span>
          <button type="button" className="btn sec" onClick={openSettings}>
            <Icon name="sliders" size="sm" />
            {t('v24_adjust')}
          </button>
        </div>
      </header>
      <SectionTabs items={['projectedPending', 'projectedRules', 'v24_matrixTab', 'projectedHistory']}>
        {(tab) =>
          tab === 'projectedRules' ? (
            <Rules openRule={() => setDialog(true)} />
          ) : tab === 'v24_matrixTab' ? (
            <Matrix />
          ) : tab === 'projectedHistory' ? (
            <History />
          ) : (
            <Pending />
          )
        }
      </SectionTabs>
      {dialog && <RuleDialog onClose={() => setDialog(false)} />}
    </div>
  );
}
