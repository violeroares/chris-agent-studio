import { EMPTY_PROFILE, type ProfileResult } from '@cas/protocol';
import { ProfileCategory } from './ProfileCategory';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ZOOM_LEVELS,
  type ChatWidth,
  type CodeFontId,
  type ContrastPref,
  type ModelRef,
  type MotionPref,
  type UiFontId,
} from '@cas/protocol';
import type { AppearancePrefs } from '../appearance';
import { SETTINGS_CATEGORIES, type SettingsCategoryId } from '../settingsCategories';
import type { ThemePreference } from '../theme';
import { Icon, type IconName } from './icons';
import type { Route } from '../routes';
import { SettingsRow } from './SettingsRow';
import { DataPrivacy } from './DataPrivacy';
import { ProjectedSettings } from './ProjectedSettings';
import { ProvidersCategory, type ProvidersClient } from './ProvidersCategory';

const THEME_OPTIONS: readonly {
  value: ThemePreference;
  icon: Extract<IconName, 'sun' | 'moon' | 'monitor'>;
  labelKey: string;
}[] = [
  { value: 'light', icon: 'sun', labelKey: 'themeLight' },
  { value: 'dark', icon: 'moon', labelKey: 'themeDark' },
  { value: 'auto', icon: 'monitor', labelKey: 'themeAuto' },
];

const CHAT_WIDTH_OPTIONS: readonly { value: ChatWidth; labelKey: string }[] = [
  { value: 'narrow', labelKey: 'widthNarrow' },
  { value: 'normal', labelKey: 'widthNormal' },
  { value: 'wide', labelKey: 'widthWide' },
];

const MOTION_OPTIONS: readonly { value: MotionPref; labelKey: string }[] = [
  { value: 'system', labelKey: 'followSystem' },
  { value: 'normal', labelKey: 'motionNormal' },
  { value: 'reduced', labelKey: 'motionReduced' },
];

const CONTRAST_OPTIONS: readonly { value: ContrastPref; labelKey: string }[] = [
  { value: 'system', labelKey: 'followSystem' },
  { value: 'normal', labelKey: 'contrastNormal' },
  { value: 'high', labelKey: 'contrastHigh' },
];

/** Code font size options (protocol bounds: 11-20 px). */
const CODE_FONT_SIZES: readonly number[] = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

const UI_FONT_OPTIONS: readonly { value: UiFontId; labelKey: string }[] = [
  { value: 'default', labelKey: 'fontDefault' },
  { value: 'system', labelKey: 'fontSystem' },
  { value: 'serif', labelKey: 'fontSerif' },
];

const CODE_FONT_OPTIONS: readonly { value: CodeFontId; labelKey: string }[] = [
  { value: 'default', labelKey: 'fontCascadia' },
  { value: 'system', labelKey: 'fontMonoSystem' },
  { value: 'consolas', labelKey: 'fontConsolas' },
];

interface AppearanceCategoryProps {
  readonly themePreference: ThemePreference;
  readonly onThemeChange: (preference: ThemePreference) => void;
  readonly appearance: AppearancePrefs;
  readonly onAppearanceChange: (patch: Partial<AppearancePrefs>) => void;
  readonly onResetAppearance: () => void;
}

/**
 * Appearance content of the settings modal (R0-UX.3): the R0-UX.2
 * preferences reorganized into sections and rows — name and description on
 * the left, control on the right, subtle separators, no cards. Every
 * preference keeps its persistence, defaults and behavior from R0-UX.2;
 * the ones bound to future components stay honestly labeled with their stage.
 */
function AppearanceCategory({
  themePreference,
  onThemeChange,
  appearance,
  onAppearanceChange,
  onResetAppearance,
}: AppearanceCategoryProps) {
  const { t } = useTranslation();

  const segment = (
    testIdPrefix: string,
    labelId: string,
    options: readonly { value: string; labelKey: string }[],
    current: string,
    onSelect: (value: string) => void,
  ) => (
    <div className="seg" role="group" aria-labelledby={labelId} data-testid={testIdPrefix}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-testid={`${testIdPrefix}-${option.value}`}
          aria-pressed={current === option.value}
          title={t(option.labelKey)}
          onClick={() => onSelect(option.value)}
        >
          <span className="lb">{t(option.labelKey)}</span>
        </button>
      ))}
    </div>
  );

  const row = (
    testId: string,
    nameKey: string,
    descKey: string | null,
    control: ReactNode,
    labelFor?: string,
    wide?: boolean,
  ) => (
    <SettingsRow testId={testId} name={t(nameKey)} description={descKey === null ? undefined : t(descKey)} labelFor={labelFor} wide={wide}>
      {control}
    </SettingsRow>
  );

  return (
    <>
      <h3 className="set-cat-title" data-testid="settings-cat-title">
        {t('appearance')}
      </h3>

      <section className="set-section" aria-labelledby="general-title" data-testid="group-general">
        <h4 className="set-section-title" id="general-title">
          {t('general')}
        </h4>
        {row(
          'row-theme',
          'theme',
          'descTheme',
          <div
            className="seg theme-seg"
            role="group"
            aria-labelledby="row-theme-label"
            data-testid="theme-seg"
          >
            {THEME_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                data-testid={`theme-${option.value}`}
                aria-pressed={themePreference === option.value}
                title={t(option.labelKey)}
                onClick={() => onThemeChange(option.value)}
              >
                <Icon name={option.icon} />
                <span className="lb">{t(option.labelKey)}</span>
              </button>
            ))}
          </div>,
        )}
        {row(
          'row-ui-font',
          'uiFont',
          'descUiFont',
          <select
            className="sel"
            id="setting-ui-font"
            data-testid="font-ui"
            value={appearance.uiFont}
            onChange={(event) => onAppearanceChange({ uiFont: event.target.value as UiFontId })}
          >
            {UI_FONT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>,
          'setting-ui-font',
        )}
        {row(
          'row-response-font',
          'responseFont',
          'setChatAppearanceHelp',
          <select
            className="sel"
            id="setting-response-font"
            data-testid="font-response"
            value={appearance.responseFont}
            onChange={(event) => onAppearanceChange({ responseFont: event.target.value as UiFontId })}
          >
            {UI_FONT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>,
          'setting-response-font',
        )}
        {row(
          'row-zoom',
          'appZoom',
          'descZoom',
          <select
            className="sel"
            id="setting-zoom"
            data-testid="zoom-select"
            value={String(appearance.zoom)}
            onChange={(event) => {
              const level = ZOOM_LEVELS.find((candidate) => candidate === Number(event.target.value));
              if (level !== undefined) {
                onAppearanceChange({ zoom: level });
              }
            }}
          >
            {ZOOM_LEVELS.map((level) => (
              <option key={level} value={level}>
                {t('zoomOption', { level })}
              </option>
            ))}
          </select>,
          'setting-zoom',
        )}
        {row(
          'row-chat-width',
          'chatWidth',
          'setChatAppearanceHelp',
          segment('chat-width', 'row-chat-width-label', CHAT_WIDTH_OPTIONS, appearance.chatWidth, (value) =>
            onAppearanceChange({ chatWidth: value as ChatWidth }),
          ),
        )}
      </section>

      <section
        className="set-section"
        aria-labelledby="accessibility-title"
        data-testid="group-accessibility"
      >
        <h4 className="set-section-title" id="accessibility-title">
          {t('accessibility')}
        </h4>
        {row(
          'row-motion',
          'motion',
          'descMotion',
          segment('motion', 'row-motion-label', MOTION_OPTIONS, appearance.motion, (value) =>
            onAppearanceChange({ motion: value as MotionPref }),
          ),
        )}
        {row(
          'row-contrast',
          'contrast',
          'descContrast',
          segment('contrast', 'row-contrast-label', CONTRAST_OPTIONS, appearance.contrast, (value) =>
            onAppearanceChange({ contrast: value as ContrastPref }),
          ),
        )}
      </section>

      <section className="set-section" aria-labelledby="code-title" data-testid="group-code">
        <h4 className="set-section-title" id="code-title">
          {t('groupCode')}
        </h4>
        {row(
          'row-code-font',
          'codeFont',
          'appliesInR9',
          <select
            className="sel"
            id="setting-code-font"
            data-testid="font-code"
            value={appearance.codeFont}
            onChange={(event) => onAppearanceChange({ codeFont: event.target.value as CodeFontId })}
          >
            {CODE_FONT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>,
          'setting-code-font',
        )}
        {row(
          'row-code-size',
          'codeFontSize',
          'descCodeSize',
          <select
            className="sel"
            id="setting-code-size"
            data-testid="code-size-select"
            value={String(appearance.codeFontSize)}
            onChange={(event) => {
              const size = CODE_FONT_SIZES.find((candidate) => candidate === Number(event.target.value));
              if (size !== undefined) {
                onAppearanceChange({ codeFontSize: size });
              }
            }}
          >
            {CODE_FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {t('sizeOption', { size })}
              </option>
            ))}
          </select>,
          'setting-code-size',
        )}
        {row(
          'row-type-preview',
          'typePreview',
          'descPreview',
          <div className="preview" data-testid="type-preview">
            {t('previewSample')}
          </div>,
          undefined,
          true,
        )}
      </section>

      <section className="set-section" aria-labelledby="reset-title" data-testid="appearance-actions">
        <h4 className="set-section-title sr" id="reset-title">
          {t('resetAppearance')}
        </h4>
        <div className="set-row">
          <div className="set-row-text">
            <span className="set-row-name">{t('resetAppearance')}</span>
            <span className="set-row-desc muted">{t('descReset')}</span>
          </div>
          <div className="set-row-control">
            <button
              type="button"
              className="btn sec"
              data-testid="appearance-reset"
              onClick={onResetAppearance}
            >
              {t('resetAppearance')}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

interface SettingsModalProps {
  readonly profile?: ProfileResult;
  readonly onProfileChange?: (result: ProfileResult) => void;
  readonly themePreference: ThemePreference;
  readonly onThemeChange: (preference: ThemePreference) => void;
  readonly appearance: AppearancePrefs;
  readonly onAppearanceChange: (patch: Partial<AppearancePrefs>) => void;
  readonly onResetAppearance: () => void;
  readonly onClose: () => void;
  /** Core host bridge for the providers category (R1 block 4); null = no client. */
  readonly client: ProvidersClient | null;
  /** Global default model for new conversations (B.7 §3.2/§3.5). */
  readonly selectedModelRef: ModelRef | null;
  readonly onSelectedModelChange: (ref: ModelRef) => void;
  /** Deep link from the profile menu (V2.4 B.2): opens on this category. */
  readonly language?: 'es' | 'en' | 'auto';
  readonly onLanguage?: (language: 'es' | 'en' | 'auto') => void;
  readonly onNavigate?: (route: Route) => void;
  readonly onOpenDiagnostics?: () => void;
  readonly initialProviderId?: string | undefined;
  readonly initialCategory?: SettingsCategoryId | undefined;
  /** Installed CAS version from real app metadata (APP_INFO); null/undefined hides it. */
  readonly appVersion?: string | null;
}

/**
 * Visibility gate for the focus trap. Chromium implements checkVisibility
 * (display:none subtrees — e.g. the wide-mode category select or the
 * narrow-mode tablist — never receive focus); environments without layout
 * keep every element rather than trapping on an empty list.
 */
function isVisible(element: HTMLElement): boolean {
  const candidate = element as HTMLElement & {
    checkVisibility?: (options?: { checkVisibilityCSS?: boolean }) => boolean;
  };
  if (typeof candidate.checkVisibility === 'function') {
    return candidate.checkVisibility({ checkVisibilityCSS: true });
  }
  return true;
}

/**
 * Settings modal (R0-UX.3): a wide centered dialog rendered inside the
 * existing renderer window (no second BrowserWindow), over a dimmed app
 * background. Own header with title and close button, internal category
 * navigation (tabs on wide dialogs, a category select on narrow ones),
 * independently scrollable content and a focus trap: Escape and the close
 * button close it, focus returns to the control that opened it. The window
 * drag regions and the native Windows controls stay functional (the top bar
 * and the sidebar header render above the dim with their own filter).
 */
export function SettingsModal({
  profile = { profile: EMPTY_PROFILE, avatar: null },
  onProfileChange = () => undefined,
  themePreference,
  onThemeChange,
  appearance,
  onAppearanceChange,
  onResetAppearance,
  onClose,
  client,
  selectedModelRef,
  onSelectedModelChange,
  initialCategory,
  initialProviderId,
  language,
  onLanguage,
  onNavigate,
  onOpenDiagnostics,
  appVersion,
}: SettingsModalProps) {
  const { t } = useTranslation();
  const categories = SETTINGS_CATEGORIES;
  const [categoryId, setCategoryId] = useState<SettingsCategoryId>(() => {
    const fallback = 'appearance';
    return initialCategory !== undefined &&
      categories.some((category) => category.id === initialCategory)
      ? initialCategory
      : fallback;
  });
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Focus management: capture the opener, focus the dialog on mount and
  // return focus to the opener when the modal unmounts (close button,
  // Escape or any future close path).
  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      restoreFocusRef.current?.focus();
    };
  }, []);

  const focusableItems = (): HTMLElement[] => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return [];
    }
    return Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button, select, input, textarea, [href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => !element.hasAttribute('disabled') && isVisible(element));
  };

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    // Focus trap: wrap between the first and last visible control.
    const items = focusableItems();
    if (items.length === 0) {
      return;
    }
    const first = items[0] as HTMLElement;
    const last = items[items.length - 1] as HTMLElement;
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === dialogRef.current) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const onTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const ids = categories.map((category) => category.id);
    if (ids.length < 2) {
      return;
    }
    const index = ids.indexOf(categoryId);
    let next = -1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = (index + 1) % ids.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      next = (index - 1 + ids.length) % ids.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = ids.length - 1;
    }
    if (next >= 0) {
      event.preventDefault();
      const nextId = ids[next];
      if (nextId !== undefined) {
        setCategoryId(nextId);
        dialogRef.current?.querySelector<HTMLElement>(`#set-tab-${nextId}`)?.focus();
      }
    }
  };

  return (
    <>
      <div className="set-scrim" data-testid="settings-scrim" aria-hidden="true" />
      <div className="set-modal">
        <div
          className="set-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-title"
          ref={dialogRef}
          tabIndex={-1}
          data-testid="settings-modal"
          onKeyDown={onDialogKeyDown}
        >
          <header className="set-head">
            <h2 className="set-title serif" id="settings-title">
              {t('settings')}
            </h2>
            {appVersion !== undefined && appVersion !== null && appVersion !== '' && (
              <span className="set-version" data-testid="settings-version">
                CAS {appVersion}
              </span>
            )}
            <button
              type="button"
              className="ib sm set-close"
              data-testid="settings-close"
              aria-label={t('closeSettings')}
              title={t('closeSettings')}
              onClick={onClose}
            >
              <Icon name="x" />
            </button>
          </header>
          <div className="set-body">
            <div
              className="set-nav"
              role="tablist"
              aria-orientation="vertical"
              aria-label={t('settingsNav')}
              onKeyDown={onTabListKeyDown}
            >
              {categories.map((category, index) => (
                <Fragment key={category.id}>
                {(index === 0 || categories[index - 1]?.group !== category.group) && (
                  <div className="set-group">{t(category.group === 'available' ? 'setAvailableGroup' : 'setProjectedGroup')}</div>
                )}
                <button
                  key={category.id}
                  type="button"
                  role="tab"
                  id={`set-tab-${category.id}`}
                  aria-selected={categoryId === category.id}
                  aria-controls={`set-panel-${category.id}`}
                  tabIndex={categoryId === category.id ? 0 : -1}
                  className="set-cat"
                  data-testid={`set-cat-${category.id}`}
                  onClick={() => setCategoryId(category.id)}
                >
                  <Icon name={category.icon} />
                  <span>{t(category.labelKey)}</span>
                </button>
                </Fragment>
              ))}
            </div>
            <div className="set-cat-select-row">
              <label className="set-row-name" htmlFor="settings-category-select">
                {t('settingsNav')}
              </label>
              <select
                className="sel"
                id="settings-category-select"
                data-testid="settings-category-select"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value as SettingsCategoryId)}
              >
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {t(category.labelKey)}
                  </option>
                ))}
              </select>
            </div>
            <div
              className="set-panel"
              role="tabpanel"
              id={`set-panel-${categoryId}`}
              aria-labelledby={`set-tab-${categoryId}`}
              tabIndex={0}
              data-testid="settings-panel"
            >
              {categoryId === 'providers' ? (
                <ProvidersCategory
                  initialProviderId={initialProviderId}
                  client={client}
                  selectedModelRef={selectedModelRef}
                  onSelectedModelChange={onSelectedModelChange}
                />
              ) : categoryId === 'profile' ? (
                <ProfileCategory client={client} value={profile} onChange={onProfileChange} />
              ) : categoryId === 'appearance' ? (
                <AppearanceCategory
                  themePreference={themePreference}
                  onThemeChange={onThemeChange}
                  appearance={appearance}
                  onAppearanceChange={onAppearanceChange}
                  onResetAppearance={onResetAppearance}
                />
              ) : (
                <>
                {categoryId === 'data' && <DataPrivacy client={client} />}
                <ProjectedSettings category={categoryId} language={language} onLanguage={onLanguage}
                  navigate={onNavigate} openDiagnostics={onOpenDiagnostics} />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
