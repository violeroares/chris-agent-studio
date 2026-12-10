import {
  useCallback,
  useEffect,
  useMemo,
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
  THREADS_CREATE_METHOD,
  THREADS_DELETE_METHOD,
  THREADS_LIST_METHOD,
  THREADS_RENAME_METHOD,
  THREADS_SEARCH_METHOD,
  appInfoResultSchema,
  settingsGetResultSchema,
  settingsValueSchemas,
  threadUpdatedPayloadSchema,
  threadsCreateResultSchema,
  threadsDeleteResultSchema,
  threadsListResultSchema,
  threadsRenameResultSchema,
  type ModelRef,
  type SettingsKey,
  type SettingsValue,
  type StudioClient,
  type ThreadSummary,
  type ZoomLevel,
} from '@cas/protocol';
import { APPEARANCE_DEFAULTS, LAYOUT, i18n, initI18n } from '@cas/ui';
import { APPEARANCE_PREFS_DEFAULTS, applyAppearance, stepZoom, type AppearancePrefs } from './appearance';
import { connectBridge } from './bridge';
import { ChatView } from './components/ChatView';
import { ConnectionError } from './components/ConnectionError';
import { Home } from './components/Home';
import { Icon } from './components/icons';
import { PlaceholderPage } from './components/PlaceholderPage';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { applyLiveRunEvent, type LiveRunState } from './live-runs';
import type { Mode, Route } from './routes';
import { clampSbw, computeNarrow, resolveSidebarState, SBW_MAX, SBW_MIN } from './sidebarState';
import { watchSystemTheme, type ThemePreference } from './theme';

type Status = 'connecting' | 'ready' | 'error' | 'disconnected';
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
// Bus topics feeding the live-run cache (R1-UX1-D9).
const LIVE_RUN_TOPICS = ['run.created', 'run.state', 'run.delta', 'run.completed', 'run.failed'] as const;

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
  'selectedModel',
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
  // The core-host bridge lives in state (not a ref) so the settings modal can
  // read it during render for its providers category (react-hooks/refs).
  const [client, setClient] = useState<StudioClient | null>(null);
  // Mirror of `client` for event handlers that must not capture a stale
  // closure: the disconnect notice (H03) disposes the live client.
  const clientRef = useRef<StudioClient | null>(null);
  useEffect(() => {
    clientRef.current = client;
  }, [client]);
  // Bumping this re-runs the boot effect for an explicit reconnect (H03).
  const [bootNonce, setBootNonce] = useState(0);
  // R1 conversation state. `threads` stays null until the first list resolves
  // (the sidebar renders nothing while loading, never a fake empty list).
  // `modelRef` persists across restarts through the `selectedModel` setting
  // key (R1-UX.1 audit, R1-UX1-D8): the composer re-validates it against
  // enabled providers and listed models before any send.
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null);
  // Identity of the active conversation (R1-UX1-D9 / audit §5): the full
  // list, never search-filtered. The sidebar shows `threads` (search results
  // while searching) while `activeThread` derives from this list, so an open
  // conversation survives opening the search and stays mounted while a run
  // streams in another thread.
  const [allThreads, setAllThreads] = useState<ThreadSummary[] | null>(null);
  // Live-run cache across thread switches (R1-UX1-D9): partial text of runs
  // still streaming; ChatView adopts it on mount. A ref, not state: reads
  // happen inside event handlers and mount effects, never during render.
  const liveRunsRef = useRef(new Map<string, LiveRunState>());
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [modelRef, setModelRef] = useState<ModelRef | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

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
        const bridge = await connectBridge();
        if (cancelled) {
          return;
        }
        setClient(bridge);
        const infoResult = await bridge.request(APP_INFO_METHOD, {});
        const infoParsed = appInfoResultSchema.parse(infoResult);
        const values = new Map<SettingsKey, SettingsValue | null>();
        await Promise.all(
          SETTING_KEYS.map(async (key) => {
            const result = await bridge.request(SETTINGS_GET_METHOD, { key });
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
        // R1-UX1-D8: restore the last globally valid model selection; an
        // invalid/missing value simply leaves the composer unselected.
        const selectedModelParsed = settingsValueSchemas.selectedModel.safeParse(
          values.get('selectedModel'),
        );
        if (selectedModelParsed.success) {
          setModelRef(selectedModelParsed.data);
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
    };
    // H03: bootNonce re-runs the boot for an explicit reconnect. The effect
    // only performs reads (app.info, settings.get): writes whose result was
    // unknown when the session died are never replayed automatically.
  }, [bootNonce]);

  // H03: a disconnect notice invalidates the live client (pending requests
  // reject with the notice as reason), keeps the conversation state for
  // inspection and shows the recoverable panel. Reconnection is explicit.
  useEffect(() => {
    return window.casBridge.onDisconnected((reason) => {
      clientRef.current?.dispose(reason);
      // Live runs died with the session: no adoption after a disconnect.
      liveRunsRef.current.clear();
      setClient(null);
      setError(reason);
      setStatus('disconnected');
    });
  }, []);

  const reconnect = useCallback(() => {
    clientRef.current?.dispose();
    liveRunsRef.current.clear();
    setClient(null);
    setError(null);
    setStatus('connecting');
    setBootNonce((nonce) => nonce + 1);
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
  }, [client]);

  // R1-UX1-D8: every model selection is persisted; the composer re-validates
  // the restored value (enabled provider + listed model), so no stale-ref
  // cleanup is needed here.
  const changeModelRef = useCallback(
    (next: ModelRef): void => {
      setModelRef(next);
      persist('selectedModel', next);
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

  // ---- R1 conversations (threads, search, rename, delete) ----

  // Fetch-only helper (no setState), shared by the list effect and the
  // refresh callback; the same result shape serves list and search (R1-D7).
  const fetchThreads = useCallback(
    async (activeClient: StudioClient, query: string): Promise<ThreadSummary[]> => {
      const result =
        query === ''
          ? await activeClient.request(THREADS_LIST_METHOD, {})
          : await activeClient.request(THREADS_SEARCH_METHOD, { query });
      return threadsListResultSchema.parse(result).threads;
    },
    [],
  );

  // Conversation list: full list when search is closed or empty, debounced
  // search results while typing. Runs the initial load too (client flips from
  // null once the bridge connects). setState only happens after an await
  // inside the async IIFE, with a cancellation guard (react-hooks rules).
  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    const query = searchOpen ? searchQuery : '';
    let cancelled = false;
    const apply = async (): Promise<void> => {
      try {
        const list = await fetchThreads(client, query);
        if (!cancelled) {
          setThreads(list);
          if (query === '') {
            setAllThreads(list);
          }
          setActionError(null);
        }
      } catch (cause) {
        if (!cancelled) {
          setActionError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    };
    if (query === '') {
      void apply();
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setTimeout(() => void apply(), 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, fetchThreads, searchOpen, searchQuery]);

  // Refresh after mutations and bus events: reload the current view and drop
  // the active thread when it no longer exists (deleted elsewhere).
  const refreshThreads = useCallback(async (): Promise<void> => {
    if (client === null) {
      return;
    }
    const query = searchOpen ? searchQuery : '';
    try {
      // The full list always refreshes the identity source (R1-UX1-D9); the
      // search view refreshes on top of it when a query is active.
      const full = await fetchThreads(client, '');
      setAllThreads(full);
      setActiveThreadId((current) =>
        current !== null && !full.some((thread) => thread.id === current) ? null : current,
      );
      if (query === '') {
        setThreads(full);
      } else {
        setThreads(await fetchThreads(client, query));
      }
    } catch {
      // Keep the current list; the next event or action refreshes again.
    }
  }, [client, fetchThreads, searchOpen, searchQuery]);

  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    // The handler runs asynchronously (bus event), never in the effect body.
    return client.onEvent('thread.updated', (raw) => {
      const parsed = threadUpdatedPayloadSchema.safeParse(raw);
      if (!parsed.success) {
        return;
      }
      void refreshThreads();
    });
  }, [client, refreshThreads]);

  // Live-run cache subscription (R1-UX1-D9): global, one per client; the
  // reducer is the pure module live-runs.ts, covered by its own tests.
  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    const offs = LIVE_RUN_TOPICS.map((topic) =>
      client.onEvent(topic, (raw) => {
        applyLiveRunEvent(liveRunsRef.current, topic, raw);
      }),
    );
    return () => {
      for (const off of offs) {
        off();
      }
    };
  }, [client]);

  const getLiveRun = useCallback(
    (threadId: string): LiveRunState | null => liveRunsRef.current.get(threadId) ?? null,
    [],
  );

  // Identity comes from the full list, never from search results (R1-UX1-D9).
  const activeThread = useMemo(
    () => allThreads?.find((thread) => thread.id === activeThreadId) ?? null,
    [allThreads, activeThreadId],
  );

  const createThread = useCallback(async (): Promise<void> => {
    if (client === null) {
      return;
    }
    try {
      const result = threadsCreateResultSchema.parse(
        await client.request(THREADS_CREATE_METHOD, { title: i18n.t('newChat'), mode }),
      );
      setActiveThreadId(result.thread.id);
      setRoute('inicio');
      setActionError(null);
      await refreshThreads();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [client, mode, refreshThreads]);

  const openThread = useCallback(
    (threadId: string): void => {
      const thread = threads?.find((candidate) => candidate.id === threadId);
      setActiveThreadId(threadId);
      setRoute('inicio');
      if (overlayOpen) {
        setOverlayOpen(false);
      }
      // The mode selector mirrors the open conversation (R1-B5 decision).
      if (thread !== undefined && thread.mode !== mode) {
        changeMode(thread.mode);
      }
    },
    [changeMode, mode, overlayOpen, threads],
  );

  const toggleSearch = useCallback((): void => {
    if (searchOpen) {
      setSearchOpen(false);
      setSearchQuery('');
    } else {
      setSearchOpen(true);
    }
  }, [searchOpen]);

  const startRename = useCallback((): void => {
    if (activeThread === null) {
      return;
    }
    setRenameValue(activeThread.title);
    setRenaming(true);
  }, [activeThread]);

  const submitRename = useCallback(async (): Promise<void> => {
    if (client === null || activeThread === null) {
      return;
    }
    const title = renameValue.trim();
    setRenaming(false);
    if (title === '' || title === activeThread.title) {
      return;
    }
    try {
      threadsRenameResultSchema.parse(
        await client.request(THREADS_RENAME_METHOD, { threadId: activeThread.id, title }),
      );
      setActionError(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      await refreshThreads();
    }
  }, [activeThread, client, refreshThreads, renameValue]);

  const deleteThread = useCallback(async (): Promise<void> => {
    if (client === null || activeThread === null) {
      return;
    }
    const confirmed = window.confirm(
      i18n.t('confirmDeleteConversation', { title: activeThread.title }),
    );
    if (!confirmed) {
      return;
    }
    try {
      threadsDeleteResultSchema.parse(
        await client.request(THREADS_DELETE_METHOD, { threadId: activeThread.id }),
      );
      setActiveThreadId(null);
      setActionError(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      await refreshThreads();
    }
  }, [activeThread, client, refreshThreads]);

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
      // Ctrl+N starts a new conversation (NAVEGACION.md, R1).
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        void createThread();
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
  }, [appearance.zoom, changeMode, changeZoom, createThread, cycleTheme, settingsOpen, toggleSidebar]);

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
      : status === 'error' || status === 'disconnected'
        ? (error ?? '')
        : '';

  const appStyle = { '--sbw': `${sbWidth}px` } as CSSProperties;

  // Conversation context for the top bar (R0-UX.2 §3): title with rename and
  // delete actions while a thread is open on the home route.
  const conversationContext =
    activeThread !== null && route === 'inicio' ? (
      <div className="tb-conv" data-testid="tb-conv">
        {renaming ? (
          <form
            className="tb-rename"
            data-testid="tb-rename"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRename();
            }}
          >
            <input
              className="txt tb-rename-input"
              data-testid="tb-rename-input"
              aria-label={i18n.t('renameTitle')}
              value={renameValue}
              maxLength={200}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setRenaming(false);
                }
              }}
            />
          </form>
        ) : (
          <>
            <span className="tb-conv-title" data-testid="tb-conv-title">
              {activeThread.title}
            </span>
            <button
              type="button"
              className="ib sm"
              data-testid="tb-rename-btn"
              aria-label={i18n.t('renameConversation')}
              title={i18n.t('renameConversation')}
              onClick={startRename}
            >
              <Icon name="edit" size="sm" />
            </button>
            <button
              type="button"
              className="ib sm"
              data-testid="tb-delete-btn"
              aria-label={i18n.t('deleteConversation')}
              title={i18n.t('deleteConversation')}
              onClick={() => void deleteThread()}
            >
              <Icon name="trash" size="sm" />
            </button>
          </>
        )}
      </div>
    ) : undefined;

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
          threads={threads}
          activeThreadId={activeThreadId}
          onOpenThread={openThread}
          onCreateThread={() => void createThread()}
          searchOpen={searchOpen}
          searchQuery={searchQuery}
          onToggleSearch={toggleSearch}
          onSearchQueryChange={setSearchQuery}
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
            context={conversationContext}
          />
          <div className="body">
            <div className="center">
              <main className="main" id="main" tabIndex={-1} data-testid="main">
                {status === 'error' || status === 'disconnected' ? (
                  <ConnectionError
                    kind={status === 'disconnected' ? 'disconnected' : 'error'}
                    detail={error}
                    onReconnect={reconnect}
                  />
                ) : route === 'inicio' && activeThread !== null ? (
                  <ChatView
                    key={activeThread.id}
                    client={client}
                    thread={activeThread}
                    chatWidth={appearance.chatWidth}
                    modelRef={modelRef}
                    onModelRefChange={changeModelRef}
                    getLiveRun={getLiveRun}
                    onOpenSettings={openSettings}
                    interactive={!settingsOpen && !overlayOpen}
                  />
                ) : route === 'inicio' ? (
                  <Home mode={mode} />
                ) : (
                  <PlaceholderPage route={route} />
                )}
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
            client={client}
          />
        )}
        <p className="sr" role="status" data-testid="status" data-status={status}>
          {statusText}
          {persistError !== null ? ` · ${persistError}` : ''}
          {actionError !== null ? ` · ${actionError}` : ''}
        </p>
      </div>
    </I18nextProvider>
  );
}
