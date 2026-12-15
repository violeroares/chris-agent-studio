import { usePendingApprovals } from './components/tools/data';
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
  ATTACHMENTS_RECOVER_QUEUE_METHOD,
  MESSAGES_LIST_METHOD,
  MODELS_LIST_METHOD,
  PROVIDERS_LIST_METHOD,
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  THREADS_ASSIGN_METHOD,
  THREADS_CREATE_METHOD,
  threadsAssignResultSchema,
  THREADS_DELETE_METHOD,
  PRIVACY_DELETE_PREVIEW_METHOD,
  privacyDeletePreviewSchema,
  type PrivacyDeletePreview,
  THREADS_FORK_METHOD,
  PROFILE_GET_METHOD,
  profileResultSchema,
  displayName,
  EMPTY_PROFILE,
  type ProfileResult,
  THREADS_ORGANIZE_METHOD,
  JOURNAL_LIST_METHOD,
  journalListResultSchema,
  THREADS_LIST_METHOD,
  THREADS_RENAME_METHOD,
  THREADS_SEARCH_METHOD,
  appInfoResultSchema,
  messagesListResultSchema,
  modelsListResultSchema,
  providersListResultSchema,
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
import { useProjects } from './components/workspace/data';
import { BottomPanel } from './components/BottomPanel';
import { clearQueue, reconcileQueues } from './components/message-queue';
import { ChatView, type DraftAssignment } from './components/ChatView';
import { ConnectionError } from './components/ConnectionError';
import { ConversationDialog, type DeleteChoices } from './components/ConversationDialog';
import { ContextPanel } from './components/ContextPanel';
import type { DetailKind } from './components/projected/ui';
import type { ThreadAction } from './components/ConversationList';
import { ProjectedPage } from './components/ProjectedPage';
import type { ToolsClient } from './components/tools/data';
import { SearchModal, type SearchPhase } from './components/SearchModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar, type ConversationHeader } from './components/TopBar';
import {
  backHistory,
  canGoBack,
  canGoForward,
  currentEntry,
  forwardHistory,
  initHistory,
  pushHistory,
  clearHistoryThread,
  type HistoryEntry,
  type NavHistory,
} from './history';
import { applyLiveRunEvent, liveRunMembershipDelta, type LiveRunState } from './live-runs';
import {
  canDockContextPanel,
  BP_DEFAULT_H,
  BP_MIN_H,
  bpHFromPointer,
  RP_CENTER_MIN,
  RP_DEFAULT_W,
  RP_MIN_W,
  RESIZE_STEP,
  rpWFromPointer,
  stepBpH,
  stepRpW,
  type BpTabId,
  type RpCodeTabId,
} from './panels';
import type { Mode, Route } from './routes';
import { classifyThreadMode } from './routes';
import { joinMessageText, lastAssistantModelRef, recentsOrder } from './search';
import type { SettingsCategoryId } from './settingsCategories';
import { clampSbw, computeNarrow, resolveSidebarState, SBW_MAX, SBW_MIN } from './sidebarState';
import { resolveEffectiveTheme, systemPrefersDark, watchSystemTheme, type ThemePreference } from './theme';

type Status = 'connecting' | 'ready' | 'error' | 'disconnected';
type LangPreference = 'es' | 'en' | 'auto';

/**
 * The screen a mode was last seen on (E1): each mode remembers its own view
 * so switching Chat/Code returns to what that mode showed, instead of
 * forcing a new conversation. Session-only memory: the conversations
 * themselves persist through the core host.
 */
interface ModeView {
  readonly route: Route;
  readonly threadId: string | null;
  readonly projectId: string | null;
}

interface InfoState {
  name: string;
  version: string;
  protocol: number;
  development?: true | undefined;
}

const THEME_CYCLE: readonly ThemePreference[] = ['light', 'dark', 'auto'];
const THEME_DEFAULT: ThemePreference = 'light';
const MODE_SHORTCUTS: ReadonlyMap<string, Mode> = new Map([
  ['1', 'chat'],
  ['2', 'code'],
]);

const SBW_DEFAULT = APPEARANCE_DEFAULTS.sidebarWidth;
// Dragging the handle left of this x collapses to the rail (prototype rule).
const SBW_COLLAPSE_X = 140;
// Bus topics feeding the live-run cache (R1-UX1-D9).
const LIVE_RUN_TOPICS = ['run.created', 'run.state', 'run.delta', 'run.retrying', 'run.completed', 'run.failed'] as const;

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

const NEW_DRAFT: DraftAssignment = { projectId: null, agentId: undefined };

export function App() {
  const [status, setStatus] = useState<Status>('connecting');
  const [langReady, setLangReady] = useState(false);
  const [info, setInfo] = useState<InfoState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persistError, setPersistError] = useState<string | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(THEME_DEFAULT);
  const [langPref, setLangPref] = useState<LangPreference>('auto');
  const [mode, setMode] = useState<Mode>('chat');
  // Last view per mode (E1), kept in a ref mirror so mode switches read the
  // current value synchronously (event handlers, keyboard shortcuts).
  const modeViewsRef = useRef<Record<Mode, ModeView>>({
    chat: { route: 'inicio', threadId: null, projectId: null },
    code: { route: 'inicio', threadId: null, projectId: null },
  });
  const rememberView = useCallback((source: Mode, view: ModeView): void => {
    modeViewsRef.current = { ...modeViewsRef.current, [source]: view };
  }, []);
  const [route, setRoute] = useState<Route>('inicio');
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  // In-app navigation history (NAVEGACION.md §7): back/forward buttons,
  // Alt+←/Alt+→ and the conversation title menu at the minimum header level.
  const [navHistory, setNavHistory] = useState<NavHistory>(() =>
    initHistory({ route: 'inicio', threadId: null }),
  );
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
  // `settingsCategory` carries the profile-menu deep link (V2.4: "Proveedores
  // y modelos" opens the modal on that category).
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategoryId | undefined>(undefined);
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
  // R1 conversation state. `allThreads` stays null until the first list
  // resolves (the sidebar renders nothing while loading, never a fake empty
  // list) and is the single identity source (R1-UX1-D9): since B.4 the
  // sidebar always shows the full list — search moved to the global modal.
  // `modelRef` persists across restarts through the `selectedModel` setting
  // key (R1-UX1-D8): the composer re-validates it against enabled providers
  // and listed models before any send.
  const [allThreads, setAllThreads] = useState<ThreadSummary[] | null>(null);
  // Live-run cache across thread switches (R1-UX1-D9): partial text of runs
  // still streaming; ChatView adopts it on mount. A ref, not state: reads
  // happen inside event handlers and mount effects, never during render.
  const liveRunsRef = useRef(new Map<string, LiveRunState>());
  // B.3: reactive membership of threads with a live run (V2.4 header tag and
  // sidebar dot). Copied from the cache only on membership transitions, so
  // streaming deltas never re-render the shell.
  const [liveThreadIds, setLiveThreadIds] = useState<ReadonlySet<string>>(new Set());
  // R3: permission requests waiting for the user, wherever they appear.
  const { count: pendingApprovals, threadIds: awaitingThreadIds } = usePendingApprovals(client);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [modelRef, setModelRef] = useState<ModelRef | null>(null);
  // R2: project and agent of the conversation being written.
  const [draftAssignment, setDraftAssignment] = useState<DraftAssignment>(NEW_DRAFT);
  // B.7 (§3.7): honest home-screen summary of usable models; refreshed when
  // the settings modal closes because providers may have changed.
  const draftRevisionRef = useRef(0);
  const [draftRevision, setDraftRevision] = useState(0);
  const [promotedDraft, setPromotedDraft] = useState<{ revision: number; threadId: string } | null>(null);
  // B.4 global search modal: query + debounced phase + results, plus session
  // caches that only enrich rows (recents, joined message text for snippets,
  // last assistant model ref, model display names). All caches are
  // best-effort: a failure keeps the title/date rendering.
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  // R2: projects offered by the search modal, and the one chosen there.
  const [agentDraftNonce, setAgentDraftNonce] = useState(0);
  const [projectRequest, setProjectRequest] = useState<{ id: string; nonce: number } | null>(null);
  const searchProjects = useProjects(searchModalOpen ? client : null).data?.projects;
  const [searchQuery, setSearchQuery] = useState('');
  const [searchPhase, setSearchPhase] = useState<SearchPhase>('idle');
  const [searchResults, setSearchResults] = useState<ThreadSummary[]>([]);
  const [searchRecentIds, setSearchRecentIds] = useState<string[]>([]);
  const [searchContents, setSearchContents] = useState<ReadonlyMap<string, string>>(new Map());
  const [searchModelRefs, setSearchModelRefs] = useState<ReadonlyMap<string, ModelRef | null>>(
    new Map(),
  );
  const [searchModelNames, setSearchModelNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [searchRetryNonce, setSearchRetryNonce] = useState(0);
  const modelNamesLoadedRef = useRef(false);
  // B.5 panels (V2.4 `.bp`/`.rp`): open tabs, maximize state and
  // session-only sizes. Persisting the sizes would need new settings keys
  // (contract change), registered as a future dependency in the B.5 log.
  const [bpOpen, setBpOpen] = useState(false);
  const [bpTab, setBpTab] = useState<BpTabId>('terminal');
  const [bpMax, setBpMax] = useState(false);
  const [bpH, setBpH] = useState(BP_DEFAULT_H);
  const [rpOpen, setRpOpen] = useState(false);
  const [rpMax, setRpMax] = useState(false);
  const [rpW, setRpW] = useState(RP_DEFAULT_W);
  const [dragResizer, setDragResizer] = useState<'rp' | 'bp' | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => window.innerWidth);
  const [rpDockable, setRpDockable] = useState(() => canDockContextPanel(window.innerWidth, true));
  const [rpExplicitCompact, setRpExplicitCompact] = useState(false);
  // Detail view opened from a projected page; it belongs to the route that opened it.
  const [rpDetail, setRpDetail] = useState<{ kind: DetailKind; route: Route; wasOpen: boolean } | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const rpFullscreen = !rpDockable && rpOpen && rpExplicitCompact;
  const rpVisible = rpOpen && (rpDockable || rpFullscreen);
  const centerRef = useRef<HTMLDivElement | null>(null);
  const [conversationDialog, setConversationDialog] = useState<'rename' | 'delete' | null>(null);
  const [deletePreview, setDeletePreview] = useState<(PrivacyDeletePreview & { threadId: string }) | undefined>(undefined);
  const [actionError, setActionError] = useState<string | null>(null);
  // Asked when deleting is offered: the warning must not disappear with the conversation.
  const [uncertainCount, setUncertainCount] = useState({ threadId: '', count: 0 });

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
          // A persisted 'work' preference is legacy (CAS 0.0.14): Work now
          // lives in Chat, so it restores Chat instead of failing to parse.
          setMode(classifyThreadMode(modeParsed.data));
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
      setLiveThreadIds(new Set());
      setClient(null);
      setError(reason);
      setStatus('disconnected');
    });
  }, []);

  const reconnect = useCallback(() => {
      clientRef.current?.dispose();
      liveRunsRef.current.clear();
      setLiveThreadIds(new Set());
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
      if (next === mode) {
        return;
      }
      // Each mode remembers its last view (E1): leaving stores the current
      // screen under the mode being left; entering restores what that mode
      // showed last. Switching modes never touches runs or sessions: the
      // live-run cache and the core host keep them alive either way.
      const current: ModeView = { route, threadId: activeThreadId, projectId: openProjectId };
      rememberView(mode, current);
      // Inside a project room the project space stays put (E1 fix): only the
      // sidebar follows the selected mode, so the header, the conversation,
      // the composer and the project's Hilos/Contexto panel survive the
      // switch. Per-mode view memory applies outside project rooms.
      if (openProjectId !== null) {
        modeViewsRef.current = { ...modeViewsRef.current, [next]: current };
        setMode(next);
        persist('mode', next);
        return;
      }
      const saved = modeViewsRef.current[next];
      setMode(next);
      setRoute(saved.route);
      setActiveThreadId(saved.threadId);
      setOpenProjectId(saved.projectId);
      persist('mode', next);
    },
    [activeThreadId, mode, openProjectId, persist, rememberView, route],
  );

  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => { root.dataset['inputModality'] = 'pointer'; };
    const keyboard = () => { root.dataset['inputModality'] = 'keyboard'; };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('keydown', keyboard, true);
      delete root.dataset['inputModality'];
    };
  }, []);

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

  // Conversation list (identity source for the sidebar and the active
  // conversation). B.4: the inline search filtering is gone — the modal
  // queries threads.search on its own. Runs the initial load (client flips
  // from null once the bridge connects). setState only happens after an
  // await inside the async IIFE, with a cancellation guard (react-hooks).
  const recoveredQueuedAttachments = useRef(false);
  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    let cancelled = false;
    const apply = async (): Promise<void> => {
      try {
        const list = await fetchThreads(client, '');
        if (!cancelled) {
          const ids = reconcileQueues(list.map((thread) => thread.id));
          if (!recoveredQueuedAttachments.current) {
            recoveredQueuedAttachments.current = true;
            void client.request(ATTACHMENTS_RECOVER_QUEUE_METHOD, { ids }).catch(() => undefined);
          }
          setAllThreads(list);
          setActionError(null);
        }
      } catch (cause) {
        if (!cancelled) {
          setActionError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [client, fetchThreads]);

  // Refresh after mutations and bus events: reload the identity source and
  // drop the active thread when it no longer exists (deleted elsewhere).
  const refreshThreads = useCallback(async (): Promise<void> => {
    if (client === null) {
      return;
    }
    try {
      const full = await fetchThreads(client, '');
      setAllThreads(full);
      setActiveThreadId((current) =>
        current !== null && !full.some((thread) => thread.id === current) ? null : current,
      );
    } catch {
      // Keep the current list; the next event or action refreshes again.
    }
  }, [client, fetchThreads]);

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
        // B.3: membership transitions feed the header tag and the sidebar
        // dot; the updater returns the same Set when nothing changes.
        const delta = liveRunMembershipDelta(topic, raw);
        if (delta !== null) {
          setLiveThreadIds((current) => {
            if (current.has(delta.threadId) === delta.live) {
              return current;
            }
            const next = new Set(current);
            if (delta.live) {
              next.add(delta.threadId);
            } else {
              next.delete(delta.threadId);
            }
            return next;
          });
        }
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

  // The sidebar shows the conversations of the current mode (E1): Chat keeps
  // the general ones (including the legacy Work threads, classified here so
  // they stay accessible), Code the development sessions. Projects are
  // shared: their own interface lists every conversation of the project.
  // The global search modal keeps searching the full list.
  const modeThreads = useMemo(
    () =>
      allThreads === null
        ? null
        : allThreads.filter((thread) => classifyThreadMode(thread.mode) === mode),
    [allThreads, mode],
  );

  const createAssignedThread = useCallback(async (
    assignment: DraftAssignment,
    onCreated: (thread: ThreadSummary) => void,
  ): Promise<ThreadSummary> => {
    if (client === null) throw new Error(i18n.t('noClient'));
    const { projectId, agentId } = assignment;
    let { thread } = threadsCreateResultSchema.parse(
      await client.request(THREADS_CREATE_METHOD, {
        title: i18n.t('newChat'),
        autoTitle: true,
        mode,
        ...(projectId !== null ? { projectId } : {}),
        ...(agentId ? { agentId } : {}),
      }),
    );
    // "No agent" in a project overrides the project's default agent.
    if (agentId === null && thread.agentId) {
      thread = threadsAssignResultSchema.parse(
        await client.request(THREADS_ASSIGN_METHOD, { threadId: thread.id, agentId: null }),
      ).thread;
    }
    setAllThreads((current) => [thread, ...(current ?? []).filter(({ id }) => id !== thread.id)]);
    onCreated(thread);
    void refreshThreads();
    return thread;
  }, [client, mode, refreshThreads]);

  const createThread = useCallback(() => createAssignedThread(draftAssignment, (thread) => {
    if (draftRevisionRef.current !== draftRevision) return;
    setPromotedDraft({ revision: draftRevision, threadId: thread.id });
    setActiveThreadId(thread.id);
    setNavHistory((current) => pushHistory(current, { route: 'inicio', threadId: thread.id }));
  }), [createAssignedThread, draftAssignment, draftRevision]);

  const advanceDraft = useCallback(() => {
    draftRevisionRef.current += 1;
    setDraftRevision(draftRevisionRef.current);
  }, []);

  const newConversation = useCallback(() => {
    advanceDraft();
    setDraftAssignment(NEW_DRAFT);
    setPromotedDraft(null);
    setActiveThreadId(null);
    setRoute('inicio');
    setConversationDialog(null);
    setNavHistory((current) => pushHistory(current, { route: 'inicio', threadId: null }));
    setActionError(null);
    setOverlayOpen(false);
  }, [advanceDraft]);

  const openThread = useCallback(
    (threadId: string): void => {
      advanceDraft();
      const thread = allThreads?.find((candidate) => candidate.id === threadId);
      // The mode selector mirrors the open conversation (R1-B5 decision),
      // classified into the two current modes: a legacy Work conversation
      // opens in Chat. Projects stay shared: opening one never switches mode.
      const target = thread === undefined ? mode : classifyThreadMode(thread.mode);
      if (target !== mode) {
        rememberView(mode, { route, threadId: activeThreadId, projectId: openProjectId });
        setMode(target);
        persist('mode', target);
      }
      rememberView(target, { route: 'inicio', threadId, projectId: null });
      setActiveThreadId(threadId);
      setRoute('inicio');
      setConversationDialog(null);
      setNavHistory((current) => pushHistory(current, { route: 'inicio', threadId }));
      if (overlayOpen) {
        setOverlayOpen(false);
      }
    },
    [activeThreadId, advanceDraft, mode, openProjectId, overlayOpen, persist, rememberView, route, allThreads],
  );

  const newProjectConversation = useCallback(
    (projectId: string): void => {
      newConversation();
      setDraftAssignment({ projectId, agentId: undefined });
    },
    [newConversation],
  );

  const openSearchModal = useCallback((): void => {
    setSearchModalOpen(true);
  }, []);

  const closeSearchModal = useCallback((): void => {
    setSearchModalOpen(false);
    setSearchQuery('');
    setSearchPhase('idle');
    setSearchResults([]);
  }, []);

  const toggleSearch = useCallback((): void => {
    if (searchModalOpen) {
      closeSearchModal();
    } else {
      setSearchModalOpen(true);
    }
  }, [closeSearchModal, searchModalOpen]);

  const handleSearchQueryChange = useCallback((query: string): void => {
    setSearchQuery(query);
    if (query.trim() === '') {
      setSearchPhase('idle');
      setSearchResults([]);
    }
  }, []);

  // Opening a conversation from the search records it as recent (HANDOFF §2.3:
  // the recents group keeps the five most recent ids, newest first).
  const openThreadFromSearch = useCallback(
    (threadId: string): void => {
      setSearchRecentIds((current) =>
        [threadId, ...current.filter((id) => id !== threadId)].slice(0, 5),
      );
      openThread(threadId);
    },
    [openThread],
  );

  // Debounced threads.search while the modal is open (HANDOFF §2.4: 120 ms).
  // The empty query resets synchronously in handleSearchQueryChange, so this
  // effect never calls setState in its body (react-hooks rules).
  useEffect(() => {
    if (!searchModalOpen || client === null) {
      return undefined;
    }
    const query = searchQuery.trim();
    if (query === '') {
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearchPhase('loading');
      void (async () => {
        try {
          const result = await fetchThreads(client, query);
          if (!cancelled) {
            setSearchResults(result);
            setSearchPhase('ready');
          }
        } catch {
          if (!cancelled) {
            setSearchPhase('error');
          }
        }
      })();
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, fetchThreads, searchModalOpen, searchQuery, searchRetryNonce]);

  // Best-effort enrichment for the rows the modal shows: joined message text
  // (content snippets) and the last assistant model ref (model subtitle).
  // Targets: search results while querying, recents otherwise. Failures keep
  // the row at title/date only.
  useEffect(() => {
    if (!searchModalOpen || client === null) {
      return undefined;
    }
    const targets =
      searchQuery.trim() === ''
        ? recentsOrder(searchRecentIds, allThreads ?? [], 20)
        : searchResults;
    const missing = targets.filter((thread) => !searchContents.has(thread.id));
    if (missing.length === 0) {
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      for (const thread of missing) {
        try {
          const result = messagesListResultSchema.parse(
            await client.request(MESSAGES_LIST_METHOD, { threadId: thread.id }),
          );
          if (cancelled) {
            return;
          }
          const text = joinMessageText(result.messages);
          const ref = lastAssistantModelRef(result.messages);
          setSearchContents((current) => new Map(current).set(thread.id, text));
          setSearchModelRefs((current) => new Map(current).set(thread.id, ref));
        } catch {
          // Best-effort cache: skip this thread's enrichment.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    allThreads,
    client,
    searchContents,
    searchModalOpen,
    searchQuery,
    searchRecentIds,
    searchResults,
  ]);

  // Model display names for the subtitle (`providerId:modelId` → name),
  // fetched once per session through the official providers/models lists.
  useEffect(() => {
    if (!searchModalOpen || client === null || modelNamesLoadedRef.current) {
      return undefined;
    }
    const refs = [...searchModelRefs.values()].filter((ref): ref is ModelRef => ref !== null);
    if (refs.length === 0) {
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const providers = providersListResultSchema.parse(
          await client.request(PROVIDERS_LIST_METHOD, {}),
        ).providers;
        const names = new Map<string, string>();
        for (const provider of providers) {
          const models = modelsListResultSchema.parse(
            await client.request(MODELS_LIST_METHOD, { providerId: provider.id }),
          ).models;
          for (const model of models) {
            names.set(`${provider.id}:${model.id}`, model.displayName);
          }
        }
        if (cancelled) {
          return;
        }
        modelNamesLoadedRef.current = true;
        setSearchModelNames((current) => {
          const next = new Map(current);
          for (const [key, value] of names) {
            next.set(key, value);
          }
          return next;
        });
      } catch {
        // Names stay unknown: rows fall back to title/date only.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, searchModalOpen, searchModelRefs]);

  const submitConversationAction = useCallback(async (title: string, choices?: DeleteChoices): Promise<void> => {
    if (client === null || activeThread === null || conversationDialog === null) {
      throw new Error('Conversation action is unavailable');
    }
    if (conversationDialog === 'rename') {
      threadsRenameResultSchema.parse(
        await client.request(THREADS_RENAME_METHOD, { threadId: activeThread.id, title }),
      );
    } else {
      threadsDeleteResultSchema.parse(
        await client.request(THREADS_DELETE_METHOD, { threadId: activeThread.id, ...choices }),
      );
      clearQueue(activeThread.id);
      setActiveThreadId(null);
      setNavHistory((current) => clearHistoryThread(current, activeThread.id));
    }
    setActionError(null);
    await refreshThreads();
  }, [activeThread, client, conversationDialog, refreshThreads]);

  useEffect(() => {
    if (client === null || conversationDialog !== 'delete' || activeThreadId === null) return undefined;
    const previewed = activeThreadId;
    void client.request(PRIVACY_DELETE_PREVIEW_METHOD, { threadId: previewed }).then(
      (result) => {
        const parsed = privacyDeletePreviewSchema.safeParse(result);
        if (parsed.success) setDeletePreview({ threadId: previewed, ...parsed.data });
      },
      // Without it everything is kept, which is the default.
      () => undefined,
    );
    return undefined;
  }, [client, conversationDialog, activeThreadId]);

  useEffect(() => {
    if (client === null || conversationDialog !== 'delete' || activeThread === null) return undefined;
    let cancelled = false;
    const threadId = activeThread.id;
    void client.request(JOURNAL_LIST_METHOD, { threadId, uncertainOnly: true, limit: 500 }).then(
      (result) => {
        const parsed = journalListResultSchema.safeParse(result);
        if (!cancelled && parsed.success) setUncertainCount({ threadId, count: parsed.data.entries.length });
      },
      // Without the count the dialog still says what deleting does; the operations stay listed.
      () => undefined,
    );
    return () => {
      cancelled = true;
      setUncertainCount({ threadId: '', count: 0 });
    };
  }, [activeThread, client, conversationDialog]);

  const [profile, setProfile] = useState<ProfileResult>({ profile: EMPTY_PROFILE, avatar: null });
  useEffect(() => {
    if (client === null) return;
    // Without it the interface simply shows no name.
    void client.request(PROFILE_GET_METHOD, {}).then(
      (result) => {
        const parsed = profileResultSchema.safeParse(result);
        if (parsed.success) setProfile(parsed.data);
      },
      () => undefined,
    );
  }, [client]);

  const [forkDraft, setForkDraft] = useState<{ threadId: string; text: string } | null>(null);

  /** UX: the actions of a conversation, from its row in the sidebar. */
  const runThreadAction = useCallback(
    (thread: ThreadSummary, action: ThreadAction): void => {
      if (client === null) return;
      if (action.kind === 'rename' || action.kind === 'delete') {
        // The dialogs act on the open conversation; deleting keeps its own confirmation.
        openThread(thread.id);
        setConversationDialog(action.kind);
        return;
      }
      const flag = action.kind === 'move' ? {} : action.kind === 'pin' ? { pinned: action.value } : { archived: action.value };
      const request =
        action.kind === 'move'
          ? client.request(THREADS_ASSIGN_METHOD, { threadId: thread.id, projectId: action.projectId })
          : client.request(THREADS_ORGANIZE_METHOD, {
              threadId: thread.id,
              ...flag,
            });
      void request.then(
        () => {
          setActionError(null);
          void refreshThreads();
        },
        (cause: unknown) => setActionError(cause instanceof Error ? cause.message : String(cause)),
      );
    },
    [client, openThread, refreshThreads],
  );

  /** From the artifacts library: a new conversation with the request already started. */
  const createFromLibrary = useCallback(
    (text: string): void => {
      if (client === null) return;
      void (async () => {
        const { thread } = threadsCreateResultSchema.parse(await client.request(THREADS_CREATE_METHOD, { title: i18n.t('newChat'), autoTitle: true }));
        await refreshThreads();
        setForkDraft({ threadId: thread.id, text });
        openThread(thread.id);
      })().catch((cause: unknown) => setActionError(cause instanceof Error ? cause.message : String(cause)));
    },
    [client, openThread, refreshThreads],
  );

  /** A new conversation from a message; the one it came from stays as it is. */
  const forkConversation = useCallback(
    (messageId: string, include: boolean, text: string): void => {
      if (client === null || activeThread === null) return;
      void (async () => {
        const { thread } = threadsCreateResultSchema.parse(
          await client.request(THREADS_FORK_METHOD, {
            threadId: activeThread.id,
            messageId,
            include,
            title: i18n.t('conv_forkTitle', { title: activeThread.title }).slice(0, 200),
          }),
        );
        await refreshThreads();
        advanceDraft();
        setForkDraft({ threadId: thread.id, text });
        setActiveThreadId(thread.id);
        setNavHistory((current) => pushHistory(current, { route: 'inicio', threadId: thread.id }));
      })().catch((cause: unknown) => setActionError(cause instanceof Error ? cause.message : String(cause)));
    },
    [activeThread, advanceDraft, client, refreshThreads],
  );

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

  // B.5 panel toggles (V2.4): closing a panel also restores its maximize.
  const toggleBp = useCallback(() => {
    const next = !bpOpen;
    setBpOpen(next);
    if (!next) {
      setBpMax(false);
    }
  }, [bpOpen]);

  const closeRp = useCallback(() => {
    setRpOpen(false);
    setRpDetail(null);
    setRpMax(false);
    setRpExplicitCompact(false);
    if (rpFullscreen) document.querySelector<HTMLElement>('[data-testid="rp-toggle"]')?.focus();
  }, [rpFullscreen]);

  const toggleRp = useCallback(() => {
    if (rpVisible) {
      closeRp();
    } else {
      setRpOpen(true);
      setRpExplicitCompact(!rpDockable);
    }
  }, [closeRp, rpDockable, rpVisible]);

  const openDetail = useCallback(
    (kind: DetailKind) => {
      setRpDetail((current) => ({ kind, route, wasOpen: current?.wasOpen ?? rpOpen }));
      setRpOpen(true);
      setRpExplicitCompact(!rpDockable);
    },
    [route, rpDockable, rpOpen],
  );

  const [codeTabRequest, setCodeTabRequest] = useState<{ tab: RpCodeTabId; nonce: number } | null>(null);
  // In a project the top «Context and usage» button opens the project's own usage
  // panel (which replaces the threads/context rail) instead of the global right panel.
  const [projectUsageNonce, setProjectUsageNonce] = useState(0);
  const openProjectUsage = useCallback(() => {
    closeRp();
    setProjectUsageNonce((current) => current + 1);
  }, [closeRp]);

  /** Opens the right panel on the mode content, optionally on a given Code tab. */
  const openWorkspacePanel = useCallback(
    (target: 'ctx' | 'files' | 'browser') => {
      setRpDetail(null);
      setRpOpen(true);
      setRpExplicitCompact(!rpDockable);
      setCodeTabRequest((current) => ({ tab: target, nonce: (current?.nonce ?? 0) + 1 }));
    },
    [rpDockable],
  );

  // Leaving the page drops its detail and restores the panel as the user had it.
  // Adjusted during render so the stale detail is never painted.
  if (rpDetail !== null && rpDetail.route !== route) {
    setRpDetail(null);
    setRpOpen(rpDetail.wasOpen);
    setRpMax(false);
    setRpExplicitCompact(false);
  }

  const navigate = useCallback(
    (next: Route): void => {
      advanceDraft();
      setRoute(next);
      if (next === 'projects') setOpenProjectId(null);
      setProjectRequest(null);
      setAgentDraftNonce(0);
      setConversationDialog(null);
      setNavHistory((current) => pushHistory(current, { route: next, threadId: activeThreadId }));
      if (overlayOpen) {
        setOverlayOpen(false);
      }
    },
    [activeThreadId, advanceDraft, overlayOpen],
  );

  // Monotonic: navigate() resets the requests, so a counter derived from the
  // previous value would repeat and the page would not remount (H1).
  const searchRequestSeq = useRef(0);
  const newAgentFromSearch = useCallback((): void => {
    navigate('agents');
    searchRequestSeq.current += 1;
    setAgentDraftNonce(searchRequestSeq.current);
  }, [navigate]);

  /** UX-02: the permissions of one project, not the list of pending approvals. */
  const openProjectPermissions = useCallback(
    (projectId: string): void => {
      navigate('approvals');
      setProjectRequest((current) => ({ id: projectId, nonce: (current?.nonce ?? 0) + 1 }));
    },
    [navigate],
  );

  const openProjectFromSearch = useCallback(
    (projectId: string): void => {
      navigate('projects');
      searchRequestSeq.current += 1;
      setProjectRequest({ id: projectId, nonce: searchRequestSeq.current });
      setOpenProjectId(projectId);
      setNavHistory((current) => pushHistory(current, { route: 'projects', threadId: null, projectId }));
    },
    [navigate],
  );
  // The catalog reports the open project so it becomes part of the history.
  const onOpenProjectChange = useCallback((id: string | null): void => {
    setOpenProjectId(id);
    setNavHistory((current) => pushHistory(current, { route: 'projects', threadId: null, projectId: id }));
  }, []);

  // ---- Navigation history (V2.4 B.2): apply an entry to the live state ----
  // Mirrors the prototype `restore()`: route and conversation identity come
  // from the entry; an open conversation mirrors its mode (openThread rule),
  // classified into the two current modes.
  const applyEntry = useCallback(
    (entry: HistoryEntry): void => {
      advanceDraft();
      const thread =
        entry.threadId === null ? undefined : allThreads?.find((candidate) => candidate.id === entry.threadId);
      const target = thread === undefined ? mode : classifyThreadMode(thread.mode);
      if (target !== mode) {
        rememberView(mode, { route, threadId: activeThreadId, projectId: openProjectId });
        setMode(target);
        persist('mode', target);
      }
      rememberView(target, {
        route: entry.route,
        threadId: entry.threadId,
        projectId: entry.projectId ?? null,
      });
      setRoute(entry.route);
      setActiveThreadId(entry.threadId);
      setOpenProjectId(entry.projectId ?? null);
      setConversationDialog(null);
    },
    [activeThreadId, advanceDraft, allThreads, mode, openProjectId, persist, rememberView, route],
  );

  const goBack = useCallback((): void => {
    if (!canGoBack(navHistory)) {
      return;
    }
    const next = backHistory(navHistory);
    setNavHistory(next);
    applyEntry(currentEntry(next));
    if (overlayOpen) {
      setOverlayOpen(false);
    }
  }, [applyEntry, navHistory, overlayOpen]);

  const goForward = useCallback((): void => {
    if (!canGoForward(navHistory)) {
      return;
    }
    const next = forwardHistory(navHistory);
    setNavHistory(next);
    applyEntry(currentEntry(next));
    if (overlayOpen) {
      setOverlayOpen(false);
    }
  }, [applyEntry, navHistory, overlayOpen]);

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

  const [initialProviderId, setInitialProviderId] = useState<string | undefined>();
  const openSettings = useCallback((initial?: SettingsCategoryId, providerId?: string): void => {
    setInitialProviderId(providerId);
    setSettingsCategory(initial);
    setSettingsOpen(true);
  }, []);

  const openProvidersSettings = useCallback(() => openSettings('providers'), [openSettings]);

  const openDiagnostics = useCallback(() => {
    setBpTab('diag');
    setBpOpen(true);
  }, []);

  const openTerminal = useCallback(() => {
    setBpTab('terminal');
    setBpOpen(true);
  }, []);

  const openProvider = useCallback((id: string) => openSettings('providers', id), [openSettings]);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  // Keyboard shortcuts (NAVEGACION.md §7 + R0-UX.2 + V2.4 B.2): Ctrl+B
  // sidebar, Ctrl+1/2 mode (Chat/Code, E1), Ctrl+Shift+L theme, Ctrl++/-/0 zoom presets,
  // Ctrl+N new conversation, Ctrl+K search, Ctrl+, settings, Ctrl+Shift+P/E
  // plugins/engines and Alt+←/→ navigation history. While the settings modal
  // is open they are inert: the modal owns Escape and the keyboard
  // (R0-UX.3), and no shortcut may act on the content behind it.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (settingsOpen || searchModalOpen || conversationDialog !== null) {
        return;
      }
      // A projected form is modal too: no shortcut acts on the content behind it.
      if (document.querySelector('dialog[open]') !== null) {
        return;
      }
      // Alt+←/→: navigation history (NAVEGACION.md §7).
      if (event.altKey) {
        // Ctrl+Alt+B toggles the context panel (V2.4, prototype keydown).
        if (event.ctrlKey && !event.metaKey && (event.key === 'b' || event.key === 'B')) {
          event.preventDefault();
          toggleRp();
          return;
        }
        if (event.ctrlKey || event.metaKey) {
          return;
        }
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          goBack();
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          goForward();
        }
        return;
      }
      if (!event.ctrlKey || event.metaKey) {
        return;
      }
      if (event.key === 'b' || event.key === 'B') {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      // Ctrl+J toggles the bottom panel (V2.4; Shift allowed, prototype).
      if (event.key === 'j' || event.key === 'J') {
        event.preventDefault();
        toggleBp();
        return;
      }
      if (event.shiftKey && (event.key === 'l' || event.key === 'L')) {
        event.preventDefault();
        cycleTheme();
        return;
      }
      // Ctrl+, opens settings (V2.3: the profile footer owns the entry).
      if (event.key === ',') {
        event.preventDefault();
        openSettings();
        return;
      }
      if (event.shiftKey && (event.key === 'p' || event.key === 'P')) {
        event.preventDefault();
        navigate('plugins');
        return;
      }
      if (event.shiftKey && (event.key === 'e' || event.key === 'E')) {
        event.preventDefault();
        navigate('engines');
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
        newConversation();
        return;
      }
      // Ctrl+K opens the conversation search (the global modal replaces the
      // inline box in B.4; the shortcut already matches the sidebar hint).
      if (event.key === 'k' || event.key === 'K') {
        event.preventDefault();
        toggleSearch();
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
  }, [
    appearance.zoom,
    changeMode,
    changeZoom,
    newConversation,
    conversationDialog,
    cycleTheme,
    goBack,
    goForward,
    navigate,
    openSettings,
    searchModalOpen,
    settingsOpen,
    toggleBp,
    toggleRp,
    toggleSearch,
    toggleSidebar,
  ]);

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

  // ---- B.5 panels: viewport tracking, toggles and resizers ----

  // B-36 measures the work area after sidebar and Electron zoom changes.
  useEffect(() => {
    const node = workspaceRef.current;
    if (node === null) return;
    let lastDockable = canDockContextPanel(node.clientWidth, true);
    const update = () => {
      const width = node.clientWidth;
      const dockable = canDockContextPanel(width, lastDockable);
      if (dockable !== lastDockable) {
        setRpMax(false);
        setRpExplicitCompact(false);
      }
      lastDockable = dockable;
      setWorkspaceWidth(width);
      setRpDockable(dockable);
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [langReady]);

  useEffect(() => {
    if (!rpFullscreen) return;
    document.querySelector<HTMLElement>('[data-testid="rp-close-btn"]')?.focus();
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || settingsOpen || searchModalOpen || conversationDialog !== null) return;
      event.preventDefault();
      event.stopPropagation();
      closeRp();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [closeRp, conversationDialog, rpFullscreen, searchModalOpen, settingsOpen]);

  const toggleRpMax = useCallback(() => setRpMax((current) => !current), []);

  const toggleBpMax = useCallback(() => setBpMax((current) => !current), []);

  const onRpResizerPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const el = event.currentTarget;
    el.setPointerCapture(event.pointerId);
    setDragResizer('rp');
    document.body.style.cursor = 'col-resize';
    const onMove = (moveEvent: globalThis.PointerEvent): void => {
      setRpW(rpWFromPointer(window.innerWidth, moveEvent.clientX));
    };
    const onUp = (): void => {
      setDragResizer(null);
      document.body.style.cursor = '';
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }, []);

  const onBpResizerPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const el = event.currentTarget;
    el.setPointerCapture(event.pointerId);
    setDragResizer('bp');
    document.body.style.cursor = 'row-resize';
    const onMove = (moveEvent: globalThis.PointerEvent): void => {
      const rect = centerRef.current?.getBoundingClientRect();
      if (rect === undefined) {
        return;
      }
      setBpH(bpHFromPointer(rect.bottom, moveEvent.clientY, rect.height));
    };
    const onUp = (): void => {
      setDragResizer(null);
      document.body.style.cursor = '';
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }, []);

  const onRpResizerKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    const deltas: Record<string, number> = {
      ArrowLeft: -RESIZE_STEP,
      ArrowRight: RESIZE_STEP,
      ArrowUp: -RESIZE_STEP,
      ArrowDown: RESIZE_STEP,
    };
    const delta = deltas[event.key];
    if (delta === undefined) {
      return;
    }
    event.preventDefault();
    setRpW((current) => stepRpW(current, delta));
  }, []);

  const onBpResizerKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    const deltas: Record<string, number> = {
      ArrowLeft: -RESIZE_STEP,
      ArrowRight: RESIZE_STEP,
      ArrowUp: -RESIZE_STEP,
      ArrowDown: RESIZE_STEP,
    };
    const delta = deltas[event.key];
    if (delta === undefined) {
      return;
    }
    event.preventDefault();
    setBpH((current) => stepBpH(current, delta));
  }, []);

  const resetRpWidth = useCallback(() => setRpW(RP_DEFAULT_W), []);

  const resetBpHeight = useCallback(() => setBpH(BP_DEFAULT_H), []);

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

  // «Generando» state of the open conversation (V2.4 h1 tag, B.3).
  const conversationAwaiting = activeThreadId !== null && awaitingThreadIds.has(activeThreadId);
  // A run blocked on a permission request is waiting for the user, not generating.
  const conversationGenerating = activeThreadId !== null && liveThreadIds.has(activeThreadId) && !conversationAwaiting;

  // Conversation header data (V2.4 R1 adaptive header): the top bar renders
  // the title, its menu and the rename/delete actions while a thread is open
  // on the home route; absent otherwise (integrated screen header).
  const conversationHeader: ConversationHeader | undefined =
    activeThread !== null && route === 'inicio'
      ? {
          title: activeThread.title,
          onStartRename: () => setConversationDialog('rename'),
          onDelete: () => setConversationDialog('delete'),
        }
      : undefined;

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
          onOpenSettingsProviders={openProvidersSettings}
          canBack={canGoBack(navHistory)}
          canForward={canGoForward(navHistory)}
          onBack={goBack}
          onForward={goForward}
          threads={modeThreads}
          activeThreadId={activeThreadId}
          liveThreadIds={liveThreadIds}
          onOpenThread={openThread}
          onCreateThread={newConversation}
          onOpenSearch={openSearchModal}
          pendingApprovals={pendingApprovals}
          awaitingThreadIds={awaitingThreadIds}
          client={client}
          profile={profile}
          onThreadAction={runThreadAction}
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
            development={info?.development === true}
            mode={mode}
            onModeChange={changeMode}
            sidebarState={sidebarState}
            onToggleSidebar={toggleSidebar}
            canBack={canGoBack(navHistory)}
            canForward={canGoForward(navHistory)}
            onBack={goBack}
            onForward={goForward}
            conversation={conversationHeader}
            generating={conversationGenerating}
            awaitingApproval={conversationAwaiting}
            bottomPanelOpen={bpOpen}
            contextPanelOpen={rpVisible}
            contextPanelAtEdge={rpVisible && !rpFullscreen}
            onToggleBottomPanel={toggleBp}
            onToggleContextPanel={route === 'projects' ? openProjectUsage : toggleRp}
            projectRoom={route === 'projects' && openProjectId !== null}
          />
          <div
            ref={workspaceRef}
            className={`body${rpMax && rpVisible ? ' rp-max' : ''}${rpFullscreen ? ' rp-full' : ''}`}
            style={
              {
                '--rpw': `${Math.max(RP_MIN_W, Math.min(rpW, workspaceWidth - RP_CENTER_MIN))}px`,
                '--bph': `${bpH}px`,
              } as CSSProperties
            }
          >
            <div className={`center${bpMax ? ' bp-max' : ''}`} ref={centerRef} inert={rpFullscreen}>
              <main className="main" id="main" tabIndex={-1} data-testid="main">
                {status === 'error' || status === 'disconnected' ? (
                  <ConnectionError
                    kind={status === 'disconnected' ? 'disconnected' : 'error'}
                    detail={error}
                    onReconnect={reconnect}
                  />
                ) : route === 'inicio' ? (
                  <ChatView
                    key={activeThread === null || (promotedDraft?.threadId === activeThread.id && promotedDraft.revision === draftRevision)
                      ? `draft-${draftRevision}`
                      : activeThread.id}
                    client={client}
                    thread={activeThread}
                    draftMode={mode}
                    focusDraft={draftRevision > 0}
                    onCreateThread={createThread}
                    settingsOpen={settingsOpen}
                    chatWidth={appearance.chatWidth}
                    initialDraft={forkDraft !== null && forkDraft.threadId === activeThread?.id ? forkDraft.text : ''}
                    onFork={forkConversation}
                    greetingName={profile.profile.greeting ? displayName(profile.profile) : null}
                    modelRef={modelRef}
                    onModelRefChange={changeModelRef}
                    getLiveRun={getLiveRun}
                    onOpenSettings={openSettings}
                    onOpenProvider={openProvider}
                    draftAssignment={draftAssignment}
                    onDraftAssignmentChange={setDraftAssignment}
                    interactive={!settingsOpen && !overlayOpen && !searchModalOpen && conversationDialog === null && !rpFullscreen}
                    toolActions={{
                      onOpenPanel: openWorkspacePanel,
                      onOpenTerminal: openTerminal,
                    }}
                  />
                ) : (
                  <ProjectedPage
                    key={`${route}-${projectRequest?.nonce ?? 0}-${agentDraftNonce}`}
                    initialProjectId={projectRequest?.id}
                    openProjectId={openProjectId}
                    onOpenProjectChange={onOpenProjectChange}
                    startNewAgent={agentDraftNonce > 0}
                    route={route}
                    openUsageNonce={projectUsageNonce}
                    openProviders={openProvidersSettings}
                    openSearch={openSearchModal}
                    client={client}
                    openDetail={openDetail}
                    navigate={navigate}
                    openSettings={openSettings}
                    onCreate={createFromLibrary}
                    openDiagnostics={openDiagnostics}
                    modelRef={modelRef}
                    onOpenThread={openThread}
                    onNewConversation={newProjectConversation}
                    renderProjectChat={({ project, thread, chatKey, onCreated, openContext, agentId, onAgentChange }) => (
                      <ChatView
                        key={chatKey}
                        embeddedProject
                        client={client}
                        thread={thread}
                        onCreateThread={() => createAssignedThread({ projectId: project.id, agentId }, onCreated)}
                        settingsOpen={settingsOpen}
                        chatWidth={appearance.chatWidth}
                        modelRef={modelRef ?? project.defaultModelRef}
                        onModelRefChange={changeModelRef}
                        getLiveRun={getLiveRun}
                        onFork={forkConversation}
                        onOpenSettings={openSettings}
                        onOpenProvider={openProvider}
                        draftAssignment={{ projectId: project.id, agentId }}
                        onDraftAssignmentChange={(assignment) => onAgentChange(assignment.agentId)}
                        interactive={!settingsOpen && !overlayOpen && !searchModalOpen && !rpFullscreen}
                        toolActions={{ onOpenPanel: (target) => target === 'ctx' ? openContext() : openWorkspacePanel(target), onOpenTerminal: openTerminal }}
                      />
                    )}
                    onOpenPermissions={openProjectPermissions}
                  />
                )}
              </main>
              <div
                className={`rz rz-h${dragResizer === 'bp' ? ' drag' : ''}`}
                role="separator"
                aria-orientation="horizontal"
                aria-label={i18n.t('resizeBottomPanel')}
                aria-valuenow={bpH}
                aria-valuemin={BP_MIN_H}
                tabIndex={0}
                hidden={!bpOpen}
                data-testid="bp-resizer"
                onPointerDown={onBpResizerPointerDown}
                onKeyDown={onBpResizerKeyDown}
                onDoubleClick={resetBpHeight}
              />
              <BottomPanel
                open={bpOpen}
                tab={bpTab}
                max={bpMax}
                onTabChange={setBpTab}
                onToggleMax={toggleBpMax}
                onClose={toggleBp}
                client={client as ToolsClient | null}
                threadId={activeThread?.id ?? null}
              />
            </div>
            <div
              className={`rz rz-v${dragResizer === 'rp' ? ' drag' : ''}`}
              role="separator"
              aria-orientation="vertical"
              aria-label={i18n.t('resizeContextPanel')}
              aria-valuenow={rpW}
              aria-valuemin={RP_MIN_W}
              tabIndex={0}
              hidden={!rpVisible || rpFullscreen}
              data-testid="rp-resizer"
              onPointerDown={onRpResizerPointerDown}
              onKeyDown={onRpResizerKeyDown}
              onDoubleClick={resetRpWidth}
            />
            <ContextPanel
              open={rpVisible}
              fullscreen={rpFullscreen}
              max={rpMax || rpFullscreen}
              hasConversation={activeThread !== null}
              variant={mode === 'code' ? 'code' : 'ctx'}
              detail={rpDetail?.route === route ? rpDetail.kind : null}
              codeTabRequest={codeTabRequest}
              onOpenMemory={() => navigate('memory')}
              client={client}
              threadId={activeThread?.id ?? null}
              modelRef={modelRef}
              onToggleMax={toggleRpMax}
              onClose={closeRp}
            />
          </div>
        </div>
        {narrow && overlayOpen && (
          <div className="sb-scrim" data-testid="sb-scrim" aria-hidden="true" onClick={closeOverlay} />
        )}
        {settingsOpen && (
          <SettingsModal
            profile={profile}
            onProfileChange={setProfile}
            themePreference={themePref}
            onThemeChange={changeTheme}
            appearance={appearance}
            onAppearanceChange={changeAppearance}
            onResetAppearance={resetAppearance}
            onClose={closeSettings}
            initialCategory={settingsCategory}
            initialProviderId={initialProviderId}
            appVersion={info?.version ?? null}
            language={langPref}
            onLanguage={(language) => {
              setLangPref(language);
              persist('lang', language);
            }}
            onNavigate={(next) => {
              closeSettings();
              navigate(next);
            }}
            onOpenDiagnostics={() => {
              closeSettings();
              openDiagnostics();
            }}
            client={client}
            selectedModelRef={modelRef}
            onSelectedModelChange={changeModelRef}
          />
        )}
        {conversationDialog !== null && activeThread !== null && (
          <ConversationDialog
            action={conversationDialog}
            title={activeThread.title}
            generating={conversationGenerating}
            uncertain={uncertainCount.threadId === activeThread.id ? uncertainCount.count : 0}
            preview={deletePreview?.threadId === activeThread.id ? deletePreview : undefined}
            onClose={() => setConversationDialog(null)}
            onSubmit={submitConversationAction}
          />
        )}
        {searchModalOpen && (
          <SearchModal
            projects={searchProjects ?? []}
            onOpenProject={openProjectFromSearch}
            threads={allThreads ?? []}
            recentIds={searchRecentIds}
            query={searchQuery}
            phase={searchPhase}
            results={searchResults}
            contents={searchContents}
            modelRefs={searchModelRefs}
            modelNames={searchModelNames}
            themeIsDark={resolveEffectiveTheme(themePref, systemPrefersDark()) === 'dark'}
            onQueryChange={handleSearchQueryChange}
            onOpenThread={openThreadFromSearch}
            onNewChat={newConversation}
            onNewAgent={newAgentFromSearch}
            onOpenSettings={() => openSettings()}
            onOpenProviders={() => openSettings('providers')}
            onCycleTheme={cycleTheme}
            onClose={closeSearchModal}
            onRetry={() => setSearchRetryNonce((nonce) => nonce + 1)}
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
