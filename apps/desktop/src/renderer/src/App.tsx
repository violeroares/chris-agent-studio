import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { I18nextProvider } from 'react-i18next';
import {
  APP_INFO_METHOD,
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  appInfoResultSchema,
  settingsGetResultSchema,
  settingsValueSchemas,
  type SettingsKey,
  type SettingsValue,
  type StudioClient,
  type ZoomLevel,
} from '@cas/protocol';
import { APPEARANCE_DEFAULTS, LAYOUT, i18n, initI18n } from '@cas/ui';
import { APPEARANCE_PREFS_DEFAULTS, applyAppearance, stepZoom, type AppearancePrefs } from './appearance';
import { connectBridge } from './bridge';
import { Home } from './components/Home';
import { PlaceholderPage } from './components/PlaceholderPage';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import type { Mode, Route } from './routes';
import { clampSbw, computeNarrow, resolveSidebarState, SBW_MAX, SBW_MIN } from './sidebarState';
import { watchSystemTheme, type ThemePreference } from './theme';

type Status = 'connecting' | 'ready' | 'error';
type LangPreference = 'es' | 'en' | 'auto';

interface InfoState {
  name: string;
  version: string;
  protocol: number;
}

const THEME_CYCLE: readonly ThemePreference[] = ['light', 'dark', 'auto'];
const THEME_DEFAULT: ThemePreference = 'light';
const MODE_SHORTCUTS: ReadonlyMap<string, Mode> = new Map([
  ['1', 'chat'],
  ['2', 'work'],
  ['3', 'code'],
]);

const SBW_DEFAULT = APPEARANCE_DEFAULTS.sidebarWidth;
// Dragging the handle left of this x collapses to the rail (prototype rule).
const SBW_COLLAPSE_X = 140;

/**
 * Every persisted setting loaded at boot and written on change (R0-UX.2).
 * The settings table is key-generic, so the legacy keys (theme/lang/mode)
 * and the new appearance/sidebar keys coexist without a SQL migration.
 */
const SETTING_KEYS: readonly SettingsKey[] = [
  'theme',
  'lang',
  'mode',
  'uiFont',
  'responseFont',
  'zoom',
  'chatWidth',
  'motion',
  'contrast',
  'codeFont',
  'codeFontSize',
  'sidebarWidth',
  'sidebarCollapsed',
];

export function App() {
  const [status, setStatus] = useState<Status>('connecting');
  const [langReady, setLangReady] = useState(false);
  const [info, setInfo] = useState<InfoState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persistError, setPersistError] = useState<string | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(THEME_DEFAULT);
  const [langPref, setLangPref] = useState<LangPreference>('auto');
  const [mode, setMode] = useState<Mode>('chat');
  const [route, setRoute] = useState<Route>('inicio');
  // Manual sidebar preferences persist since R0-UX.2 (defaults documented in
  // @cas/ui APPEARANCE_DEFAULTS); the automatic hidden state never writes them.
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(APPEARANCE_DEFAULTS.sidebarCollapsed);
  const [sbWidth, setSbWidth] = useState<number>(SBW_DEFAULT);
  const [appearance, setAppearance] = useState<AppearancePrefs>(APPEARANCE_PREFS_DEFAULTS);
  const [narrow, setNarrow] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [resizing, setResizing] = useState(false);
  // Settings is a modal over the current screen since R0-UX.3 (no dedicated
  // route): the open screen, mode and state stay untouched underneath.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const clientRef = useRef<StudioClient | null>(null);

  // Language preference drives i18n (default: auto, follows Windows).
  useEffect(() => {
    let cancelled = false;
    void initI18n(langPref).then((resolved) => {
      if (cancelled) {
        return;
      }
      document.documentElement.lang = resolved;
      setLangReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [langPref]);

  // Boot: connect the bridge, load app info and every persisted setting.
  // A pre-R0-UX.2 database holds theme/lang/mode only; each key is parsed
  // with its own schema so a missing or invalid value falls back to the
  // documented default without failing the boot.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const client = await connectBridge();
        if (cancelled) {
          return;
        }
        clientRef.current = client;
        const infoResult = await client.request(APP_INFO_METHOD, {});
        const infoParsed = appInfoResultSchema.parse(infoResult);
        const values = new Map<SettingsKey, SettingsValue | null>();
        await Promise.all(
          SETTING_KEYS.map(async (key) => {
            const result = await client.request(SETTINGS_GET_METHOD, { key });
            values.set(key, settingsGetResultSchema.parse(result).value);
          }),
        );
        if (cancelled) {
          return;
        }
        setInfo(infoParsed);
        const themeParsed = settingsValueSchemas.theme.safeParse(values.get('theme'));
        if (themeParsed.success) {
          setThemePref(themeParsed.data);
        }
        const langParsed = settingsValueSchemas.lang.safeParse(values.get('lang'));
        if (langParsed.success) {
          setLangPref(langParsed.data);
        }
        const modeParsed = settingsValueSchemas.mode.safeParse(values.get('mode'));
        if (modeParsed.success) {
          setMode(modeParsed.data);
        }
        const uiFontParsed = settingsValueSchemas.uiFont.safeParse(values.get('uiFont'));
        const responseFontParsed = settingsValueSchemas.responseFont.safeParse(values.get('responseFont'));
        const zoomParsed = settingsValueSchemas.zoom.safeParse(values.get('zoom'));
        const chatWidthParsed = settingsValueSchemas.chatWidth.safeParse(values.get('chatWidth'));
        const motionParsed = settingsValueSchemas.motion.safeParse(values.get('motion'));
        const contrastParsed = settingsValueSchemas.contrast.safeParse(values.get('contrast'));
        const codeFontParsed = settingsValueSchemas.codeFont.safeParse(values.get('codeFont'));
        const codeFontSizeParsed = settingsValueSchemas.codeFontSize.safeParse(values.get('codeFontSize'));
        setAppearance({
          uiFont: uiFontParsed.success ? uiFontParsed.data : APPEARANCE_DEFAULTS.uiFont,
          responseFont: responseFontParsed.success
            ? responseFontParsed.data
            : APPEARANCE_DEFAULTS.responseFont,
          zoom: zoomParsed.success ? zoomParsed.data : APPEARANCE_DEFAULTS.zoom,
          chatWidth: chatWidthParsed.success ? chatWidthParsed.data : APPEARANCE_DEFAULTS.chatWidth,
          motion: motionParsed.success ? motionParsed.data : APPEARANCE_DEFAULTS.motion,
          contrast: contrastParsed.success ? contrastParsed.data : APPEARANCE_DEFAULTS.contrast,
          codeFont: codeFontParsed.success ? codeFontParsed.data : APPEARANCE_DEFAULTS.codeFont,
          codeFontSize: codeFontSizeParsed.success
            ? codeFontSizeParsed.data
            : APPEARANCE_DEFAULTS.codeFontSize,
        });
        const sidebarWidthParsed = settingsValueSchemas.sidebarWidth.safeParse(values.get('sidebarWidth'));
        if (sidebarWidthParsed.success) {
          setSbWidth(sidebarWidthParsed.data);
        }
        const sidebarCollapsedParsed = settingsValueSchemas.sidebarCollapsed.safeParse(
          values.get('sidebarCollapsed'),
        );
        if (sidebarCollapsedParsed.success) {
          setSidebarCollapsed(sidebarCollapsedParsed.data);
        }
        setStatus('ready');
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause));
          setStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      clientRef.current = null;
    };
  }, []);

  // Appearance application (R0-UX.2): applyAppearance is the single writer of
  // the document appearance inside the shell (palette with the contrast
  // overrides, font variables, motion/contrast attributes, native chrome
  // sync). "auto" theme re-applies on OS changes; the motion/contrast system
  // options resolve through CSS (data attributes + media queries).
  const applyDocument = useCallback(() => {
    applyAppearance(themePref, appearance);
  }, [themePref, appearance]);

  useEffect(() => {
    applyDocument();
  }, [applyDocument]);

  useEffect(() => {
    if (themePref !== 'auto') {
      return undefined;
    }
    // Re-apply on OS theme changes: applyAppearance resolves "auto" against
    // the live system preference (palette classes + native window chrome).
    return watchSystemTheme(applyDocument);
  }, [applyDocument, themePref]);

  // Page zoom: the main process owns webContents.setZoomFactor; the renderer
  // only asks for it when the persisted preference is loaded or changes.
  useEffect(() => {
    void window.casWindow?.setZoom(appearance.zoom)?.catch(() => undefined);
  }, [appearance.zoom]);

  // Adaptive sidebar (DESIGN-SYSTEM.md §12, R0-UX revision): the sidebar hides
  // itself when the main area would drop below LAYOUT.sidebarMinMain (with
  // hysteresis) and becomes a floating overlay while narrow. The manual
  // preferences (collapsed, width) are never modified by the automatic state;
  // leaving the narrow range always closes the temporary overlay.
  useEffect(() => {
    const compute = (): void => {
      const need = sidebarCollapsed ? LAYOUT.sidebarRailWidth : sbWidth;
      const free = window.innerWidth - need;
      const isNarrow = computeNarrow(free, narrow, LAYOUT.sidebarMinMain, LAYOUT.sidebarHysteresis);
      if (isNarrow !== narrow) {
        setNarrow(isNarrow);
      }
      if (!isNarrow && overlayOpen) {
        setOverlayOpen(false);
      }
    };
    compute();
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, [sbWidth, sidebarCollapsed, narrow, overlayOpen]);

  // Settings bridge writer: every persisted key goes through here; failures
  // surface in the status region instead of breaking the interaction.
  const persist = useCallback((key: SettingsKey, value: SettingsValue) => {
    const client = clientRef.current;
    if (client === null) {
      return;
    }
    client
      .request(SETTINGS_SET_METHOD, { key, value })
      .then(() => {
        setPersistError(null);
      })
      .catch((cause: unknown) => {
        setPersistError(cause instanceof Error ? cause.message : String(cause));
      });
  }, []);

  const sidebarState = resolveSidebarState(narrow, overlayOpen, sidebarCollapsed);

  // Returning focus to the header fold control after the overlay closes.
  const focusHeaderToggle = useCallback(() => {
    window.setTimeout(() => {
      document.querySelector<HTMLElement>('[data-testid="sb-toggle-header"]')?.focus();
    }, 0);
  }, []);

  const closeOverlay = useCallback(() => {
    setOverlayOpen(false);
    focusHeaderToggle();
  }, [focusHeaderToggle]);

  const toggleSidebar = useCallback(() => {
    if (narrow) {
      const next = !overlayOpen;
      setOverlayOpen(next);
      if (next) {
        // Move focus into the floating panel, like the approved prototype.
        window.setTimeout(() => {
          document.querySelector<HTMLElement>('[data-testid="sidebar"] .ni:not([disabled])')?.focus();
        }, 60);
      }
      return;
    }
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    persist('sidebarCollapsed', next);
  }, [narrow, overlayOpen, persist, sidebarCollapsed]);

  const navigate = useCallback(
    (next: Route) => {
      setRoute(next);
      if (overlayOpen) {
        setOverlayOpen(false);
      }
    },
    [overlayOpen],
  );

  // Esc closes the floating sidebar (prototype rule).
  useEffect(() => {
    if (!overlayOpen) {
      return undefined;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlayOpen, closeOverlay]);

  const changeTheme = useCallback(
    (next: ThemePreference) => {
      setThemePref(next);
      persist('theme', next);
    },
    [persist],
  );

  const changeMode = useCallback(
    (next: Mode) => {
      setMode(next);
      persist('mode', next);
    },
    [persist],
  );

  const changeAppearance = useCallback(
    (patch: Partial<AppearancePrefs>) => {
      setAppearance((current) => ({ ...current, ...patch }));
      for (const [key, value] of Object.entries(patch) as [SettingsKey, SettingsValue][]) {
        persist(key, value);
      }
    },
    [persist],
  );

  // Reset restores the documented appearance defaults (theme included);
  // language, mode and the sidebar state are not appearance settings.
  const resetAppearance = useCallback(() => {
    changeTheme('light');
    changeAppearance({ ...APPEARANCE_PREFS_DEFAULTS });
  }, [changeAppearance, changeTheme]);

  const changeZoom = useCallback(
    (zoom: ZoomLevel) => {
      changeAppearance({ zoom });
    },
    [changeAppearance],
  );

  const cycleTheme = useCallback(() => {
    const index = THEME_CYCLE.indexOf(themePref);
    changeTheme(THEME_CYCLE[(index + 1) % THEME_CYCLE.length] ?? 'light');
  }, [changeTheme, themePref]);

  const openSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  // Keyboard shortcuts (NAVEGACION.md §7 + R0-UX.2): Ctrl+B sidebar,
  // Ctrl+1/2/3 mode, Ctrl+Shift+L theme, Ctrl++/-/0 zoom presets. While the
  // settings modal is open they are inert: the modal owns Escape and the
  // keyboard (R0-UX.3), and no shortcut may act on the content behind it.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (settingsOpen) {
        return;
      }
      if (!event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }
      if (event.key === 'b' || event.key === 'B') {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (event.shiftKey && (event.key === 'l' || event.key === 'L')) {
        event.preventDefault();
        cycleTheme();
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        changeZoom(stepZoom(appearance.zoom, 1));
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        changeZoom(stepZoom(appearance.zoom, -1));
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        changeZoom(100);
        return;
      }
      if (!event.shiftKey) {
        const target = MODE_SHORTCUTS.get(event.key);
        if (target !== undefined) {
          event.preventDefault();
          changeMode(target);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appearance.zoom, changeMode, changeZoom, cycleTheme, settingsOpen, toggleSidebar]);

  // Sidebar resize handle (prototype rule): pointer drag between 200 and
  // 420 px, drag left of 140 px collapses to the rail, keyboard arrows step
  // by 16 px, double-click resets. Since R0-UX.2 the resulting width and
  // collapsed state persist through the settings bridge — written once per
  // gesture (pointerup / key step / reset), never per pointermove.
  const onResizerPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (narrow) {
        return;
      }
      event.preventDefault();
      const el = event.currentTarget;
      el.setPointerCapture(event.pointerId);
      setResizing(true);
      document.body.style.cursor = 'col-resize';
      let lastCollapsed = sidebarCollapsed;
      let lastWidth = sbWidth;
      const onMove = (moveEvent: globalThis.PointerEvent): void => {
        const x = moveEvent.clientX;
        if (x < SBW_COLLAPSE_X) {
          lastCollapsed = true;
          setSidebarCollapsed(true);
        } else {
          lastCollapsed = false;
          lastWidth = clampSbw(x);
          setSidebarCollapsed(false);
          setSbWidth(lastWidth);
        }
      };
      const onUp = (): void => {
        setResizing(false);
        document.body.style.cursor = '';
        if (lastCollapsed !== sidebarCollapsed) {
          persist('sidebarCollapsed', lastCollapsed);
        }
        if (!lastCollapsed && lastWidth !== sbWidth) {
          persist('sidebarWidth', lastWidth);
        }
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    },
    [narrow, persist, sbWidth, sidebarCollapsed],
  );

  const onResizerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const delta: Record<string, number> = {
        ArrowLeft: -16,
        ArrowRight: 16,
        ArrowUp: -16,
        ArrowDown: 16,
      };
      const step = delta[event.key];
      if (step === undefined) {
        return;
      }
      event.preventDefault();
      const next = clampSbw(sbWidth + step);
      setSbWidth(next);
      if (sidebarCollapsed) {
        setSidebarCollapsed(false);
        persist('sidebarCollapsed', false);
      }
      persist('sidebarWidth', next);
    },
    [persist, sbWidth, sidebarCollapsed],
  );

  const resetSidebarWidth = useCallback(() => {
    setSbWidth(SBW_DEFAULT);
    setSidebarCollapsed(false);
    persist('sidebarWidth', SBW_DEFAULT);
    persist('sidebarCollapsed', false);
  }, [persist]);

  if (!langReady) {
    return null;
  }

  const statusText =
    status === 'ready' && info !== null
      ? `${info.name} v${info.version} · protocol ${info.protocol}`
      : status === 'error'
        ? (error ?? '')
        : '';

  const appStyle = { '--sbw': `${sbWidth}px` } as CSSProperties;

  return (
    <I18nextProvider i18n={i18n}>
      <div className={`app${settingsOpen ? ' set-open' : ''}`} data-testid="shell" style={appStyle}>
        <a className="sr" href="#main" data-testid="skip-link">
          {i18n.t('skipToContent')}
        </a>
        <Sidebar
          route={route}
          mode={mode}
          onModeChange={changeMode}
          state={sidebarState}
          onToggleCollapsed={toggleSidebar}
          onNavigate={navigate}
          onOpenSettings={openSettings}
        />
        <div
          className={`rz rz-v${resizing ? ' drag' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={i18n.t('resizeSidebar')}
          aria-valuenow={sbWidth}
          aria-valuemin={SBW_MIN}
          aria-valuemax={SBW_MAX}
          tabIndex={narrow ? -1 : 0}
          hidden={narrow}
          data-testid="sidebar-resizer"
          onPointerDown={onResizerPointerDown}
          onKeyDown={onResizerKeyDown}
          onDoubleClick={resetSidebarWidth}
        />
        <div className="win-main">
          <TopBar
            mode={mode}
            onModeChange={changeMode}
            sidebarState={sidebarState}
            onToggleSidebar={toggleSidebar}
          />
          <div className="body">
            <div className="center">
              <main className="main" id="main" tabIndex={-1} data-testid="main">
                {route === 'inicio' ? <Home mode={mode} /> : <PlaceholderPage route={route} />}
              </main>
            </div>
          </div>
        </div>
        {narrow && overlayOpen && (
          <div className="sb-scrim" data-testid="sb-scrim" aria-hidden="true" onClick={closeOverlay} />
        )}
        {settingsOpen && (
          <SettingsModal
            themePreference={themePref}
            onThemeChange={changeTheme}
            appearance={appearance}
            onAppearanceChange={changeAppearance}
            onResetAppearance={resetAppearance}
            onClose={closeSettings}
          />
        )}
        <p className="sr" role="status" data-testid="status" data-status={status}>
          {statusText}
          {persistError !== null ? ` · ${persistError}` : ''}
        </p>
      </div>
    </I18nextProvider>
  );
}
