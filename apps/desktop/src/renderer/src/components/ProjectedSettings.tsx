import { useTranslation } from 'react-i18next';
import { SETTINGS_CATEGORIES, type SettingsCategoryId } from '../settingsCategories';
import type { Route } from '../routes';
import { Icon, type IconName } from './icons';
import { Illustration } from './Illustrations';
import { SettingsRow } from './SettingsRow';
import { Note, SegSoon, SelectSoon, Soon, SwitchSoon } from './projected/ui';

type Category = Exclude<SettingsCategoryId, 'appearance' | 'providers'>;
type Language = 'es' | 'en' | 'auto';

/** One settings row: label and description on the left, exactly one control kind on the right. */
type SettingRow = { key: string; description?: string } & (
  | { options: readonly string[] }
  | { segments: readonly string[] }
  | { toggle: true }
  | { destination: Route; button: string }
  | { action: string }
  | { status: string }
  | { heading: true }
);

const ROWS: Partial<Record<Category, readonly SettingRow[]>> = {
  general: [
    { key: 'setStartup', description: 'setStartupHelp', options: ['newChat', 'setLastChat', 'projects'] },
    { key: 'setDefaultMode', options: ['chat', 'work', 'code'] },
    { key: 'v24_setupWizard', description: 'v24_setupWizardHelp', action: 'v24_openWizard' },
    { key: 'v24_recoverJobs', description: 'v24_recoverJobsHelp', toggle: true },
  ],
  tray: [
    { key: 'v24_onClose', description: 'v24_onCloseHelp', options: ['v24_minimizeToTray'] },
    { key: 'setStartWindows', description: 'v24_startMinimizedHelp', toggle: true },
    { key: 'v24_activityDot', description: 'v24_activityDotHelp', toggle: true },
    { key: 'v24_enginesOnExit', description: 'v24_enginesOnExitHelp', options: ['v24_stopManagedEngines'] },
  ],
  lang: [
    { key: 'setReplyLanguage', options: ['setSameLanguage', 'setSpanish', 'setEnglish', 'setSystemLanguage'] },
    { key: 'setRegional', description: 'v24_regionalHelp', options: ['setSystemLanguage', 'setSpanish', 'setEnglish'] },
  ],
  engines: [
    { key: 'setStartEngines', description: 'v24_startEnginesHelp', toggle: true },
    { key: 'setStopEngines', description: 'v24_stopEnginesHelp', toggle: true },
    { key: 'setDetectEngines', description: 'v24_detectEnginesHelp', toggle: true },
    { key: 'projectedLocalEngines', destination: 'engines', button: 'v24_openEngines' },
  ],
  agents: [
    { key: 'setDefaultAgent', options: ['wsUnavailableValue'] },
    { key: 'setAllowTeams', description: 'setAllowTeamsHelp', toggle: true },
    { key: 'setMaxAgents', options: ['2', '4', '6', '8'] },
  ],
  context: [
    { key: 'setAutoCompact', description: 'setAutoCompactHelp', toggle: true },
    { key: 'memory', description: 'v24_memorySettingHelp', destination: 'memory', button: 'v24_openMemory' },
  ],
  tools: [
    { key: 'setWebSearch', toggle: true },
    { key: 'panelTabTerminal', description: 'v24_toolTerminalHelp', toggle: true },
    { key: 'v24_browserTool', toggle: true },
    { key: 'setComputerUse', description: 'v24_toolComputerHelp', toggle: true },
    { key: 'projectedTools', destination: 'tools', button: 'setOpen' },
  ],
  security: [
    { key: 'setPermissionMode', description: 'v24_permissionModeHelp', segments: ['setAlwaysAsk', 'setAllowReads', 'v24_automatic'] },
    { key: 'setAllowedFolders', description: 'setAllowedFoldersHelp', action: 'setManage' },
    { key: 'setBlockedCommands', description: 'v24_blockedCommandsHelp', action: 'v24_editList' },
    { key: 'v24_credentials', description: 'v24_credentialsHelp', status: 'v24_protected' },
    { key: 'v24_approvalsCenter', description: 'v24_approvalsCenterHelp', destination: 'approvals', button: 'setOpen' },
  ],
  notifications: [
    { key: 'v24_showNotifications', segments: ['v24_notifyDesktop', 'v24_notifyInApp', 'v24_notifyMute'] },
    { key: 'v24_notifyWhen', heading: true },
    { key: 'v24_notifyConversation', toggle: true },
    { key: 'setNotifyApproval', toggle: true },
    { key: 'v24_notifyPlan', toggle: true },
    { key: 'v24_notifyFailure', toggle: true },
    { key: 'setNotifyTask', description: 'v24_notifyTaskHelp', toggle: true },
    { key: 'v24_notifyDownload', toggle: true },
    { key: 'v24_notifyDelivery', toggle: true },
    { key: 'v24_notifyTiming', heading: true },
    { key: 'v24_notifyUnfocused', description: 'v24_notifyUnfocusedHelp', toggle: true },
    { key: 'v24_doNotDisturb', description: 'v24_doNotDisturbHelp', options: ['v24_dndOff'] },
    { key: 'setSounds', toggle: true },
  ],
  storage: [
    { key: 'setDataLocation', description: 'v24_dataLocationHelp', action: 'setOpen' },
    { key: 'setDatabase', description: 'v24_databaseHelp', action: 'setOptimize' },
    { key: 'v24_modelFolder', description: 'v24_modelFolderHelp', action: 'v24_change' },
    { key: 'v24_cache', description: 'v24_cacheHelp', action: 'v24_clear' },
  ],
  data: [
    { key: 'projectedExport', description: 'v24_exportHelp', action: 'v24_exportAction' },
    { key: 'v24_import', description: 'v24_importHelp', action: 'v24_importAction' },
    { key: 'v24_autoBackup', description: 'v24_autoBackupHelp', toggle: true },
    { key: 'v24_backupFolder', description: 'v24_backupFolderHelp', action: 'v24_change' },
  ],
  updates: [
    { key: 'projectedVersion', action: 'setCheckUpdates' },
    { key: 'setUpdateChannel', segments: ['setStable', 'setBeta'] },
    { key: 'setAutoInstall', toggle: true },
  ],
  diagnostics: [
    { key: 'setLogLevel', options: ['setLogError', 'setLogWarning', 'setLogInfo', 'setLogDebug'] },
    { key: 'setExportReport', description: 'setExportReportHelp', action: 'projectedExport' },
  ],
};

const SHORTCUTS: readonly (readonly [readonly string[], string])[] = [
  [['Ctrl+N'], 'newChat'],
  [['Ctrl+K'], 'search'],
  [['Ctrl+B'], 'toggleSidebar'],
  [['Ctrl+Alt+B'], 'contextPanel'],
  [['Ctrl+J'], 'bottomPanel'],
  [['Ctrl+1', 'Ctrl+2', 'Ctrl+3'], 'setDefaultMode'],
  [['Ctrl+Shift+L'], 'cycleTheme'],
  [['Ctrl+,'], 'settings'],
  [['Ctrl+Shift+E'], 'engines'],
  [['Ctrl+Shift+P'], 'plugins'],
  [['Enter'], 'send'],
  [['Shift+Enter'], 'setNewLine'],
  [['Esc'], 'stopGeneration'],
  [['Alt+←', 'Alt+→'], 'setNavigationHistory'],
];

/** Preview of the tray menu: part of the design, never operable. */
const TRAY_MENU: readonly (readonly [IconName, string])[] = [
  ['monitor', 'v24_trayOpen'],
  ['plus', 'newChat'],
  ['shield', 'v24_trayApprovals'],
  ['pause', 'v24_trayPauseAll'],
  ['x', 'v24_trayQuit'],
];

const STORAGE_PARTS = ['projectedModels', 'conversations', 'artifacts'] as const;

export function ProjectedSettings({ category, language = 'auto', onLanguage, navigate, openDiagnostics }: {
  category: Category;
  language?: Language | undefined;
  onLanguage?: ((language: Language) => void) | undefined;
  navigate?: ((route: Route) => void) | undefined;
  openDiagnostics?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const entry = SETTINGS_CATEGORIES.find(({ id }) => id === category);
  return (
    <div data-testid={`settings-content-${category}`}>
      <h3 className="set-cat-title">{t(entry?.labelKey ?? category)}</h3>
      {entry?.group === 'projected' && <Note icon="eye" text="v24_projectedCategoryNote" />}
      {category === 'lang' && (
        <SettingsRow name={t('setDisplayLanguage')} labelFor="set-display-language">
          <select
            className="sel"
            id="set-display-language"
            value={language}
            disabled={onLanguage === undefined}
            onChange={(event) => onLanguage?.(event.currentTarget.value as Language)}
          >
            <option value="auto">{t('setSystemLanguage')}</option>
            <option value="es">{t('setSpanish')}</option>
            <option value="en">{t('setEnglish')}</option>
          </select>
        </SettingsRow>
      )}
      {category === 'keys' && (
        <table className="data-table shortcuts">
          <tbody>
            {SHORTCUTS.map(([keys, action]) => (
              <tr key={action}>
                <th scope="row">{t(action)}</th>
                <td>
                  {keys.map((key) => (
                    <kbd className="kbd" key={key}>
                      {key}
                    </kbd>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {category === 'storage' && (
        <div data-testid="storage-usage">
          <div className="ctxbar" aria-hidden="true" />
          <div className="legend">
            {STORAGE_PARTS.map((part, index) => (
              <span key={part}>
                <i className={`budget-key k${index + 1}`} />
                {t(part)} —
              </span>
            ))}
          </div>
        </div>
      )}
      {category === 'diagnostics' && (
        <SettingsRow name={t('v24_diagPanel')} description={t('setDiagnosticsHelp')}>
          <button type="button" className="btn sec sm" disabled={openDiagnostics === undefined} onClick={openDiagnostics}>
            {t('setOpen')}
          </button>
        </SettingsRow>
      )}
      {ROWS[category]?.map((row) => 'heading' in row ? (
        <h4 className="set-subhead" key={row.key}>
          {t(row.key)}
        </h4>
      ) : (
        <SettingsRow key={row.key} name={t(row.key)} description={row.description === undefined ? undefined : t(row.description)}>
          {'options' in row && <SelectSoon label={row.key} value={row.options[0] ?? 'wsUnavailableValue'} />}
          {'segments' in row && <SegSoon label={row.key} options={row.segments} />}
          {'toggle' in row && <SwitchSoon label={row.key} />}
          {'destination' in row && (
            <button type="button" className="btn sec sm" disabled={navigate === undefined} onClick={() => navigate?.(row.destination)}>
              {t(row.button)}
            </button>
          )}
          {'action' in row && <Soon label={row.action} />}
          {'status' in row && <span className="tag ok">{t(row.status)}</span>}
        </SettingsRow>
      ))}
      {category === 'tray' && (
        <>
          <h4 className="set-subhead">{t('v24_trayMenu')}</h4>
          <div className="tray-menu" role="group" aria-label={t('v24_trayMenu')}>
            <span className="tray-menu-title">Chris Agent Studio</span>
            {TRAY_MENU.map(([icon, label]) => (
              <button type="button" key={label} disabled>
                <Icon name={icon} size="sm" />
                {t(label)}
              </button>
            ))}
          </div>
        </>
      )}
      {category === 'security' && (
        <div className="empty set-footnote">
          <Illustration name="security" />
          <p>{t('v24_securityFooter')}</p>
        </div>
      )}
    </div>
  );
}
