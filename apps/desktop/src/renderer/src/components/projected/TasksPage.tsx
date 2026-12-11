import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../icons';
import { SectionTabs } from '../SectionTabs';
import { EmptyState, Field, Ghost, GhostRow, ProjectedDialog, Soon, SoonIcon } from './ui';

type When = 'recurring' | 'once' | 'event';

const WHEN: readonly (readonly [When, IconName, string])[] = [
  ['recurring', 'clock', 'v24_recurring'],
  ['once', 'flag', 'v24_once'],
  ['event', 'bolt', 'v24_byEvent'],
];

/** The template catalog is part of the design, not user data; creating from it is not available. */
const TEMPLATES: readonly (readonly [IconName, string, string])[] = [
  ['clock', 'v24_tplMorning', 'v24_tplMorningHelp'],
  ['branch', 'v24_tplIssues', 'v24_tplIssuesHelp'],
  ['doc', 'v24_tplWeekly', 'v24_tplWeeklyHelp'],
  ['folder', 'v24_tplFolder', 'v24_tplFolderHelp'],
  ['branch', 'v24_tplBranches', 'v24_tplBranchesHelp'],
  ['globe', 'v24_tplSite', 'v24_tplSiteHelp'],
];

function TaskDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [when, setWhen] = useState<When>('recurring');
  return (
    <ProjectedDialog title="v24_newTask" wide submitLabel="v24_createTask" onClose={onClose} testId="dialog-new-task">
      <Field label="wsName" placeholder="v24_taskNameHint" />
      <Field label="v24_taskInstruction" kind="textarea" />
      <div className="field">
        <span className="lbl-s">{t('v24_when')}</span>
        <div className="seg" role="group" aria-label={t('v24_when')}>
          {WHEN.map(([value, icon, label]) => (
            <button key={value} type="button" aria-pressed={when === value} onClick={() => setWhen(value)}>
              <Icon name={icon} size="xs" />
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      {when === 'once' && (
        <div className="field-row">
          <Field label="wsDate" kind="date" />
          <Field label="v24_time" kind="time" />
        </div>
      )}
      {when === 'recurring' && (
        <div className="field-row">
          <Field label="v24_frequency" kind="select" placeholder="v24_everyDay" />
          <Field label="v24_time" kind="time" />
        </div>
      )}
      {when === 'event' && <Field label="v24_event" kind="select" placeholder="v24_eventPush" />}
      <div className="field-row">
        <Field label="wsAgent" kind="select" />
        <Field label="projectedModel" kind="select" />
        <Field label="wsProject" kind="select" />
      </div>
      <div className="field">
        <span className="lbl-s">{t('v24_runsOn')}</span>
        <div className="opt-card" aria-disabled="true">
          <Icon name="laptop" />
          <span>
            <b>{t('v24_thisComputer')}</b>
            <small>{t('v24_localTaskHelp')}</small>
          </span>
        </div>
        <div className="opt-card dash" aria-disabled="true">
          <Icon name="cloud" />
          <span>
            <b>{t('v24_remoteSoon')}</b>
            <small>{t('v24_remoteTaskHelp')}</small>
          </span>
        </div>
      </div>
    </ProjectedDialog>
  );
}

export function TasksPage({ openSearch, openTask }: { openSearch: () => void; openTask: () => void }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(false);
  return (
    <div className="page">
      <header className="ph">
        <div>
          <h1>{t('tasks')}</h1>
        </div>
      </header>
      <SectionTabs
        items={['projectedMyTasks', 'projectedTemplates', 'projectedHistory']}
        actions={
          <>
            <button type="button" className="ib" aria-label={t('search')} title={t('search')} onClick={openSearch}>
              <Icon name="search" size="sm" />
            </button>
            <SoonIcon label="projectedFilter" icon="filter" small={false} />
            <SoonIcon label="projectedSort" icon="sort" small={false} />
            <button type="button" className="btn pri sm" data-testid="new-task" onClick={() => setDialog(true)}>
              <Icon name="plus" size="xs" />
              {t('v24_newTask')}
            </button>
          </>
        }
      >
        {(tab) => {
          if (tab === 'projectedTemplates') {
            return (
              <div className="art-grid">
                {TEMPLATES.map(([icon, name, help]) => (
                  <button key={name} type="button" className="art-it short" disabled>
                    <span className="pv">
                      <Icon name={icon} size="lg" />
                    </span>
                    <b>{t(name)}</b>
                    <small>{t(help)}</small>
                  </button>
                ))}
              </div>
            );
          }
          if (tab === 'projectedHistory') {
            return (
              <>
                <EmptyState art="tasks" text="v24_taskHistoryEmpty" />
                <Ghost>
                  <div className="list">
                    <div className="li ghost">
                      <span className="dot" />
                      <span className="grow">
                        <span className="t">{t('v24_taskName')}</span>
                        <span className="s">
                          {t('wsDate')} · {t('v24_duration')}
                        </span>
                      </span>
                      <Soon label="v24_seeResult" kind="ghost" />
                    </div>
                  </div>
                </Ghost>
              </>
            );
          }
          return (
            <>
              <EmptyState art="tasks" text="v24_tasksEmpty">
                <button type="button" className="btn sec" onClick={() => setDialog(true)}>
                  {t('projectedConfigureTask')}
                </button>
              </EmptyState>
              <Ghost>
                <div className="list">
                  <GhostRow
                    icon="clock"
                    title="v24_taskName"
                    sub={['projectedSchedule', 'wsAgent', 'v24_nextRun']}
                    trailing={<span className="tag dash">{t('wsStatus')}</span>}
                    onOpen={openTask}
                    openLabel="v24_openTask"
                  />
                </div>
              </Ghost>
              <p className="task-legend">
                <span className="tag">
                  <Icon name="laptop" size="xs" />
                  {t('v24_thisComputer')}
                </span>
                <span>{t('v24_localTaskHelp')}</span>
              </p>
              <p className="task-legend">
                <span className="tag dash">
                  <Icon name="cloud" size="xs" />
                  {t('v24_remoteSoon')}
                </span>
                <span>{t('v24_remoteTaskHelp')}</span>
              </p>
            </>
          );
        }}
      </SectionTabs>
      {dialog && <TaskDialog onClose={() => setDialog(false)} />}
    </div>
  );
}
