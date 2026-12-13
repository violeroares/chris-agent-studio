import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Note, SwitchSoon } from './projected/ui';
import {
  MODELS_LIST_METHOD,
  MODELS_REFRESH_METHOD,
  MODELS_SET_TOOL_CALLING_METHOD,
  PROVIDERS_DELETE_METHOD,
  PROVIDERS_LIST_METHOD,
  PROVIDERS_REMOVE_CREDENTIAL_METHOD,
  PROVIDERS_SET_CREDENTIAL_METHOD,
  PROVIDERS_TEST_METHOD,
  PROVIDERS_UPSERT_METHOD,
  modelsListResultSchema,
  modelsRefreshResultSchema,
  providerBaseUrlSchema,
  providersListResultSchema,
  providersSetCredentialResultSchema,
  providersTestResultSchema,
  providersUpsertResultSchema,
  type Capability,
  type ModelRef,
  type ProviderDTO,
  type ProviderKind,
  type ProviderLocation,
  type ProviderModel,
} from '@cas/protocol';
import { ModelSettings } from './ModelSettings';
import { formatContextWindow, formatCount } from '../chat-format';
import { Icon, type IconName } from './icons';
import { Illustration } from './Illustrations';
import { Menu, type MenuEntry } from './Menu';

/** Prototype rows for later stages: shown, never operable. */
const PROJECTED_PROVIDER_ROWS = [
  ['v24_preferLocal', 'v24_preferLocalHelp', 'toggle'],
  ['v24_concurrencyLimits', 'v24_concurrencyLimitsHelp', 'tag'],
  ['v24_managedEnginesRow', 'v24_managedEnginesRowHelp', 'tag'],
] as const;

/**
 * Providers & models category of the settings modal (R1 block 4, V2.4 B.7).
 *
 * Three-level navigation per HANDOFF §3.1: list → provider → model, plus the
 * add-provider flow. Escape climbs one level (§3.1); on the list it is not
 * intercepted so the dialog closes. Structural client: only
 * `request(method, params?)` is used. Every mutation goes through the core
 * host (providers.* / models.* methods); the API key travels once
 * renderer → core → main (SecretBroker) and is never read back — the list
 * only ever shows the last-4 hint (SEGURIDAD.md).
 *
 * Honest scope: only the three R1-wired kinds are configurable here
 * (openai-compatible / anthropic / openai); types without an adapter are not
 * offered (§3.6). Health states are session-only because the contract has no
 * persisted last-health field; per-model visibility and manual model
 * parameters are omitted because no R1 method writes them (§3.4/§3.5).
 */

export interface ProvidersClient {
  request(method: string, params?: unknown): Promise<unknown>;
}

interface ProvidersCategoryProps {
  readonly initialProviderId?: string | undefined;
  readonly client: ProvidersClient | null;
  /** Global default for new conversations (`selectedModel` setting). */
  readonly selectedModelRef: ModelRef | null;
  readonly onSelectedModelChange: (ref: ModelRef) => void;
}

/** Kinds with a working adapter in R1 (provider-registry IMPLEMENTED_KINDS).
 * `labelKey` is the §3.6 type-card name; `protocolLabelKey` is the protocol
 * shown in list subtitles (§3.2), the connection table (§3.4) and the form. */
interface KindCard {
  readonly value: ProviderKind;
  readonly labelKey: string;
  readonly protocolLabelKey: string;
  readonly icon: IconName;
  readonly location: ProviderLocation;
  /** §3.6.2: the base URL arrives pre-filled per type. */
  readonly defaultBaseUrl: string;
}

const CONFIGURABLE_KINDS: readonly KindCard[] = [
  {
    value: 'openai-compatible',
    labelKey: 'typeCardLocal',
    protocolLabelKey: 'kindOpenaiCompatible',
    icon: 'laptop',
    location: 'local',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
  },
  {
    value: 'anthropic',
    labelKey: 'kindAnthropic',
    protocolLabelKey: 'kindAnthropic',
    icon: 'cloud',
    location: 'cloud',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
  },
  {
    value: 'openai',
    labelKey: 'kindOpenai',
    protocolLabelKey: 'kindOpenai',
    icon: 'cloud',
    location: 'cloud',
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
];

const LOCATION_OPTIONS: readonly { value: ProviderLocation; labelKey: string }[] = [
  { value: 'local', labelKey: 'locLocal' },
  { value: 'cloud', labelKey: 'locCloud' },
  { value: 'remote-server', labelKey: 'locRemoteServer' },
];

const LOCATION_ICONS: Record<ProviderLocation, IconName> = {
  local: 'laptop',
  cloud: 'cloud',
  'remote-server': 'server',
};

const CAPABILITY_TAGS: readonly { cap: Capability; labelKey: string; icon: IconName | null }[] = [
  { cap: 'reasoning', labelKey: 'capReasoning', icon: 'bulb' },
  { cap: 'vision', labelKey: 'capVision', icon: 'eye' },
  { cap: 'tools', labelKey: 'capTools', icon: 'tools' },
  { cap: 'json_schema', labelKey: 'capJsonSchema', icon: null },
  { cap: 'prompt_cache', labelKey: 'capPromptCache', icon: null },
  { cap: 'exact_token_count', labelKey: 'capExactTokens', icon: null },
  { cap: 'streaming', labelKey: 'capStreaming', icon: null },
];

const SOURCE_LABEL_KEYS: Record<ProviderModel['source'], string> = {
  provider_api: 'sourceProviderApi',
  catalog: 'sourceCatalog',
  user_override: 'sourceUserOverride',
};

/** §3.1 navigation levels: list → provider → model, plus the add/edit form. */
type ProvLevel =
  | { kind: 'list' }
  | { kind: 'form'; providerId: string | null }
  | { kind: 'provider'; id: string }
  | { kind: 'model'; providerId: string; modelId: string };

interface ProviderForm {
  id: string | null;
  name: string;
  kind: ProviderKind;
  location: ProviderLocation;
  baseUrl: string;
  maxOutputTokens: string;
  temperature: string;
  reasoningBudget: string;
  responseTimeout: string;
  apiKey: string;
  enabled: boolean;
}

const EMPTY_FORM: ProviderForm = {
  id: null,
  name: '',
  kind: 'openai-compatible',
  location: 'local',
  baseUrl: '',
  maxOutputTokens: '',
  temperature: '',
  reasoningBudget: '',
  responseTimeout: '',
  apiKey: '',
  enabled: true,
};

interface StatusMessage {
  text: string;
  tone: 'ok' | 'err';
}

interface DetailNote {
  providerId: string;
  text: string;
  tone: 'ok' | 'err';
}

/** Session-only health per provider (§3.3): the contract has no persistence. */
interface ProvHealth {
  state: 'checking' | 'ok' | 'err' | 'unverified';
  at?: number;
}

type StatusTone = 'ok' | 'err' | 'warn' | 'checking' | 'off' | 'muted';

interface ProvStatusInfo {
  labelKey: string;
  tone: StatusTone;
}

interface SettingsResult {
  settings?: ProviderDTO['settings'];
  errorKey: string | null;
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (typeof cause === 'object' && cause !== null && 'message' in cause) {
    const message = (cause as { message: unknown }).message;
    if (typeof message === 'string') {
      return message;
    }
  }
  return String(cause);
}

function kindLabel(t: (key: string) => string, kind: ProviderKind): string {
  const entry = CONFIGURABLE_KINDS.find((candidate) => candidate.value === kind);
  return entry === undefined ? kind : t(entry.protocolLabelKey);
}

function locationLabelKey(location: ProviderLocation): string {
  const entry = LOCATION_OPTIONS.find((candidate) => candidate.value === location);
  return entry?.labelKey ?? 'locLocal';
}

/** §3.3 status precedence: disabled → checking → probed → missing key → unknown. */
function statusInfoFor(provider: ProviderDTO, health: ProvHealth | undefined): ProvStatusInfo {
  if (!provider.enabled) {
    return { labelKey: 'statusDisabled', tone: 'off' };
  }
  if (health?.state === 'checking') {
    return { labelKey: 'statusChecking', tone: 'checking' };
  }
  if (health?.state === 'ok') {
    return { labelKey: 'statusConnected', tone: 'ok' };
  }
  if (health?.state === 'err') {
    return { labelKey: 'statusOffline', tone: 'err' };
  }
  if (provider.credentialId === null && provider.location === 'cloud') {
    return { labelKey: 'statusMissingKey', tone: 'warn' };
  }
  return { labelKey: 'statusNeverChecked', tone: 'muted' };
}

function modelOptionValue(ref: ModelRef): string {
  return `${ref.providerId}|${ref.modelId}`;
}

function parseModelOptionValue(value: string): ModelRef | null {
  const sep = value.indexOf('|');
  if (sep <= 0 || sep === value.length - 1) {
    return null;
  }
  return { providerId: value.slice(0, sep), modelId: value.slice(sep + 1) };
}

function formFromProvider(provider: ProviderDTO): ProviderForm {
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    location: provider.location,
    baseUrl: provider.baseUrl,
    maxOutputTokens:
      provider.settings.maxOutputTokens === undefined ? '' : String(provider.settings.maxOutputTokens),
    temperature:
      provider.settings.temperature === undefined ? '' : String(provider.settings.temperature),
    reasoningBudget:
      provider.settings.reasoningBudgetTokens === undefined
        ? ''
        : String(provider.settings.reasoningBudgetTokens),
    responseTimeout:
      provider.settings.responseTimeoutSeconds === undefined ? '' : String(provider.settings.responseTimeoutSeconds),
    apiKey: '',
    enabled: provider.enabled,
  };
}

/** Parses the numeric settings fields; empty means "not set". */
function parseSettings(form: ProviderForm): SettingsResult {
  const settings: ProviderDTO['settings'] = {};

  const maxOut = form.maxOutputTokens.trim();
  if (maxOut !== '') {
    const value = Number(maxOut);
    if (!Number.isInteger(value) || value <= 0 || value > 200_000) {
      return { errorKey: 'invalidSettings' };
    }
    settings.maxOutputTokens = value;
  }

  const temp = form.temperature.trim();
  if (temp !== '') {
    const value = Number(temp);
    if (!Number.isFinite(value) || value < 0 || value > 2) {
      return { errorKey: 'invalidSettings' };
    }
    settings.temperature = value;
  }

  const reasoning = form.reasoningBudget.trim();
  if (reasoning !== '') {
    const value = Number(reasoning);
    if (!Number.isInteger(value) || value <= 0 || value > 200_000) {
      return { errorKey: 'invalidSettings' };
    }
    settings.reasoningBudgetTokens = value;
  }

  const timeout = form.responseTimeout.trim();
  if (timeout !== '') {
    const value = Number(timeout);
    if (!Number.isInteger(value) || value < 30 || value > 3_600) {
      return { errorKey: 'invalidSettings' };
    }
    settings.responseTimeoutSeconds = value;
  }

  return { settings, errorKey: null };
}

export function ProvidersCategory({
  client,
  initialProviderId,
  selectedModelRef = null,
  onSelectedModelChange,
}: ProvidersCategoryProps) {
  const { t, i18n } = useTranslation();
  // null = not loaded yet (drives the skeleton rows); an array = loaded.
  const [providers, setProviders] = useState<ProviderDTO[] | null>(null);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ProviderModel[]>>({});
  const [level, setLevel] = useState<ProvLevel>(() => initialProviderId === undefined ? { kind: 'list' } : { kind: 'provider', id: initialProviderId });
  const [health, setHealth] = useState<Record<string, ProvHealth>>({});
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [detailNote, setDetailNote] = useState<DetailNote | null>(null);
  const [form, setForm] = useState<ProviderForm | null>(null);
  const [formStage, setFormStage] = useState<'type' | 'fields'>('type');
  const [formError, setFormError] = useState<string | null>(null);
  const [keyVisible, setKeyVisible] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState('');
  const [newModelIds, setNewModelIds] = useState<Record<string, string[]>>({});
  const [menu, setMenu] = useState<{ anchor: HTMLElement; providerId: string } | null>(null);
  const levelRootRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(false);

  // Fetch-only helper (no setState): shared by the mount effect and the
  // post-mutation reload so every state update happens inside an async
  // callback, never synchronously in an effect body (react-hooks rules).
  const fetchProvidersData = useCallback(async (activeClient: ProvidersClient) => {
    const listResult = providersListResultSchema.parse(await activeClient.request(PROVIDERS_LIST_METHOD, {}));
    const next: Record<string, ProviderModel[]> = {};
    await Promise.all(
      listResult.providers.map(async (provider) => {
        try {
          const modelsResult = modelsListResultSchema.parse(
            await activeClient.request(MODELS_LIST_METHOD, { providerId: provider.id }),
          );
          next[provider.id] = modelsResult.models;
        } catch {
          next[provider.id] = [];
        }
      }),
    );
    return { providers: listResult.providers, models: next };
  }, []);

  // Reload after a mutation (event-handler context, so setState is fine here).
  const loadProviders = useCallback(async () => {
    if (client === null) {
      return;
    }
    try {
      const data = await fetchProvidersData(client);
      setProviders(data.providers);
      setModelsByProvider(data.models);
    } catch (cause) {
      setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
    }
  }, [client, fetchProvidersData, t]);

  // Initial load: the state updates live in an async IIFE (after await), the
  // pattern App.tsx uses for its boot fetch, with a cancellation guard.
  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchProvidersData(client);
        if (cancelled) {
          return;
        }
        if (initialProviderId !== undefined && !data.providers.some(({ id }) => id === initialProviderId)) {
          setLevel((current) => current.kind === 'provider' && current.id === initialProviderId ? { kind: 'list' } : current);
        }
        setProviders(data.providers);
        setModelsByProvider(data.models);
      } catch (cause) {
        if (!cancelled) {
          setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, fetchProvidersData, initialProviderId, t]);

  // §3.1: Escape climbs one level. On the list it is not intercepted (the
  // dialog's own handler closes the modal); while the anchored menu is open
  // the menu consumes Escape itself (NAVEGACION §12), so it is skipped too.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || level.kind === 'list' || menu !== null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (level.kind === 'model') {
        setLevel({ kind: 'provider', id: level.providerId });
      } else {
        setLevel({ kind: 'list' });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [level, menu]);

  // Keep the focus trap intact across level changes: move focus to the new
  // level root (skip the initial mount — the dialog focuses itself first).
  useEffect(() => {
    if (mountedRef.current) {
      levelRootRef.current?.focus();
    }
    mountedRef.current = true;
  }, [level]);

  const openProvider = useCallback((id: string): void => {
    setDetailNote(null);
    setDeleteConfirmId(null);
    setModelFilter('');
    setLevel({ kind: 'provider', id });
  }, []);

  const startCreate = useCallback(() => {
    setForm({ ...EMPTY_FORM });
    setFormStage('type');
    setFormError(null);
    setStatus(null);
    setKeyVisible(false);
    setLevel({ kind: 'form', providerId: null });
  }, []);

  const startEdit = useCallback(
    (provider: ProviderDTO) => {
      setMenu(null);
      setForm(formFromProvider(provider));
      setFormStage('fields');
      setFormError(null);
      setStatus(null);
      setKeyVisible(false);
      setLevel({ kind: 'form', providerId: provider.id });
    },
    [],
  );

  const pickType = useCallback((card: KindCard): void => {
    setForm((current) => {
      const base = current ?? EMPTY_FORM;
      // §3.6.2: pre-fill the base URL only while the user has not typed one.
      const baseUrl = base.baseUrl.trim() === '' ? card.defaultBaseUrl : base.baseUrl;
      return { ...base, kind: card.value, location: card.location, baseUrl };
    });
    setFormStage('fields');
  }, []);

  const cancelForm = useCallback(() => {
    setForm(null);
    setFormError(null);
    setKeyVisible(false);
    setLevel(
      level.kind === 'form' && level.providerId !== null
        ? { kind: 'provider', id: level.providerId }
        : { kind: 'list' },
    );
  }, [level]);

  const patchForm = useCallback((patch: Partial<ProviderForm>) => {
    setForm((current) => (current === null ? current : { ...current, ...patch }));
  }, []);

  const discoverModels = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setDiscoveringId(provider.id);
      setDetailNote(null);
      try {
        const previous = modelsByProvider[provider.id] ?? [];
        const previousIds = new Set(previous.map((model) => model.id));
        const refreshResult = modelsRefreshResultSchema.parse(
          await client.request(MODELS_REFRESH_METHOD, { providerId: provider.id }),
        );
        const fresh = refreshResult.models.filter((model) => !previousIds.has(model.id)).map((model) => model.id);
        setModelsByProvider((current) => ({ ...current, [provider.id]: refreshResult.models }));
        setNewModelIds((current) => ({ ...current, [provider.id]: fresh }));
        setDetailNote({
          providerId: provider.id,
          text:
            fresh.length === 0
              ? t('modelsUpdatedNone')
              : t('modelsUpdated', { total: t('provModelCount', { count: refreshResult.models.length }), fresh: t('providerNewModels', { count: fresh.length }) }),
          tone: 'ok',
        });
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setDiscoveringId(null);
      }
    },
    [client, modelsByProvider, t],
  );

  const testConnection = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) return false;
      setBusyId(provider.id);
      setDetailNote(null);
      setHealth((current) => ({ ...current, [provider.id]: { state: 'checking' } }));
      try {
        const probe = providersTestResultSchema.parse(
          await client.request(PROVIDERS_TEST_METHOD, { providerId: provider.id }),
        );
        const at = Date.now();
        if (probe.ok) {
          setHealth((current) => ({ ...current, [provider.id]: { state: 'ok', at } }));
          setDetailNote({
            providerId: provider.id,
            text: t('testOk', { ms: probe.latencyMs ?? 0, count: probe.modelsFound ?? 0 }),
            tone: 'ok',
          });
          return true;
        } else {
          setHealth((current) => ({ ...current, [provider.id]: { state: 'err', at } }));
          setDetailNote({
            providerId: provider.id,
            text: t('testFail'),
            tone: 'err',
          });
        }
      } catch {
        setHealth((current) => ({ ...current, [provider.id]: { state: 'err', at: Date.now() } }));
        setDetailNote({ providerId: provider.id, tone: 'err', text: t('testFail') });
      } finally {
        setBusyId(null);
      }
      return false;
    },
    [client, t],
  );

  const saveForm = useCallback(async () => {
    if (client === null || form === null || busyId !== null) {
      return;
    }
    if (form.name.trim() === '') {
      setFormError(t('nameRequired'));
      return;
    }
    const baseUrlParsed = providerBaseUrlSchema.safeParse(form.baseUrl.trim());
    if (!baseUrlParsed.success) {
      setFormError(t('invalidBaseUrl'));
      return;
    }
    const settingsResult = parseSettings(form);
    if (settingsResult.errorKey !== null) {
      setFormError(t(settingsResult.errorKey));
      return;
    }

    const params: Record<string, unknown> = {
      kind: form.kind,
      name: form.name.trim(),
      location: form.location,
      baseUrl: baseUrlParsed.data,
      settings: settingsResult.settings ?? {},
      enabled: form.enabled,
    };
    if (form.id !== null) {
      params['id'] = form.id;
    }

    const wasCreate = level.kind === 'form' && level.providerId === null;
    setBusyId(form.id ?? 'new');
    setFormError(null);
    try {
      const upsertResult = providersUpsertResultSchema.parse(
        await client.request(PROVIDERS_UPSERT_METHOD, params),
      );
      const saved = upsertResult.provider;
      patchForm({ id: saved.id });
      setHealth((current) => ({ ...current, [saved.id]: { state: 'unverified' } }));
      if (form.apiKey.trim() !== '') {
        const credentialResult = providersSetCredentialResultSchema.parse(
          await client.request(PROVIDERS_SET_CREDENTIAL_METHOD, {
            providerId: saved.id,
            apiKey: form.apiKey.trim(),
          }),
        );
        setStatus({ text: t('credentialStored', { hint: credentialResult.hint }), tone: 'ok' });
      } else {
        setStatus({ text: t('save'), tone: 'ok' });
      }
      setForm(null);
      setKeyVisible(false);
      setLevel({ kind: 'provider', id: saved.id });
      setModelFilter('');
      await loadProviders();
      // Save is independent of the probe. Only a verified connection can discover models.
      if (wasCreate && saved.enabled && await testConnection(saved)) {
        await discoverModels(saved);
      }
    } catch (cause) {
      setFormError(t('opFailed', { detail: errorMessage(cause) }));
      await loadProviders();
    } finally {
      setBusyId(null);
    }
  }, [busyId, client, discoverModels, form, level, loadProviders, patchForm, t, testConnection]);

  const toggleEnabled = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setMenu(null);
      setBusyId(provider.id);
      setStatus(null);
      setHealth((current) => ({ ...current, [provider.id]: { state: 'unverified' } }));
      try {
        // PATCH semantics: omit `settings` so the configured defaults survive.
        await client.request(PROVIDERS_UPSERT_METHOD, {
          id: provider.id,
          kind: provider.kind,
          name: provider.name,
          location: provider.location,
          baseUrl: provider.baseUrl,
          enabled: !provider.enabled,
        });
        await loadProviders();
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setBusyId(null);
      }
    },
    [client, loadProviders, t],
  );

  const removeCredential = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setMenu(null);
      setBusyId(provider.id);
      setStatus(null);
      try {
        await client.request(PROVIDERS_REMOVE_CREDENTIAL_METHOD, { providerId: provider.id });
        setHealth((current) => ({ ...current, [provider.id]: { state: 'unverified' } }));
        await loadProviders();
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setBusyId(null);
      }
    },
    [client, loadProviders, t],
  );

  const removeProvider = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setBusyId(provider.id);
      setStatus(null);
      try {
        await client.request(PROVIDERS_DELETE_METHOD, { providerId: provider.id });
        setDeleteConfirmId(null);
        setMenu(null);
        if (form?.id === provider.id) {
          setForm(null);
        }
        setLevel({ kind: 'list' });
        await loadProviders();
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setBusyId(null);
      }
    },
    [client, form, loadProviders, t],
  );

  const setDefaultModel = useCallback(
    (ref: ModelRef) => {
      onSelectedModelChange(ref);
      setStatus({ text: t('defaultSaved'), tone: 'ok' });
    },
    [onSelectedModelChange, t],
  );

  const levelProviderId =
    level.kind === 'provider'
      ? level.id
      : level.kind === 'form'
        ? level.providerId
        : level.kind === 'model'
          ? level.providerId
          : null;
  const levelProvider =
    levelProviderId === null ? null : (providers?.find((candidate) => candidate.id === levelProviderId) ?? null);
  const levelModel =
    level.kind === 'model'
      ? (modelsByProvider[level.providerId] ?? []).find((model) => model.id === level.modelId) ?? null
      : null;

  const hasAnyModel =
    providers !== null && providers.some((provider) => (modelsByProvider[provider.id] ?? []).length > 0);
  const defaultValid =
    selectedModelRef !== null &&
    (modelsByProvider[selectedModelRef.providerId] ?? []).some(
      (model) => model.id === selectedModelRef.modelId,
    );
  const defaultValue = defaultValid && selectedModelRef !== null ? modelOptionValue(selectedModelRef) : '';

  const onDefaultModelChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    const ref = parseModelOptionValue(event.target.value);
    if (ref !== null) {
      setDefaultModel(ref);
    }
  };

  const backLink = (label: string, onClick: () => void): ReactNode => (
    <button type="button" className="prov-back" data-testid="prov-back" onClick={onClick}>
      <Icon name="chevL" size="sm" />
      <span>{label}</span>
    </button>
  );

  const noteNode = (providerId: string): ReactNode =>
    detailNote !== null && detailNote.providerId === providerId ? (
      <p className={`pv-note ${detailNote.tone}`} role="status" data-testid={`prov-note-${providerId}`}>
        {detailNote.text}
      </p>
    ) : null;

  const renderList = (): ReactNode => (
    <>
      <h3 className="set-cat-title">{t('providersAndModels')}</h3>
      <p className="set-row-desc muted">{t('descProviders')}</p>

      <div className="prov-toolbar">
        <button type="button" className="btn sec" data-testid="prov-add" onClick={startCreate}>
          <Icon name="plus" />
          <span>{t('addProvider')}</span>
        </button>
      </div>

      {providers !== null && providers.length > 0 && (
        <div className="set-row" data-testid="prov-default-row">
          <div className="set-row-text">
            <label className="set-row-name" htmlFor="prov-default-model">
              {t('defaultModel')}
            </label>
            <span className="set-row-desc muted">{t('descDefaultModel')}</span>
          </div>
          <div className="set-row-control">
            <select
              className="sel"
              id="prov-default-model"
              data-testid="prov-default-model"
              value={defaultValue}
              disabled={!hasAnyModel}
              onChange={onDefaultModelChange}
            >
              {!hasAnyModel && <option value="">{t('defaultModelNone')}</option>}
              {providers.map((provider) => {
                const models = modelsByProvider[provider.id] ?? [];
                if (models.length === 0) {
                  return null;
                }
                return (
                  <optgroup key={provider.id} label={provider.name} data-testid={`prov-default-group-${provider.id}`}>
                    {models.map((model) => (
                      <option
                        key={model.id}
                        value={modelOptionValue({ providerId: provider.id, modelId: model.id })}
                        disabled={!provider.enabled}
                      >
                        {model.displayName}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </div>
        </div>
      )}

      {providers === null ? (
        <div className="prov-loading" data-testid="prov-loading" role="status">
          <span className="sr">{t('loadingProviders')}</span>
          <div className="prov-skel" />
          <div className="prov-skel" />
          <div className="prov-skel" />
        </div>
      ) : providers.length === 0 ? (
        <div className="prov-empty-state" data-testid="prov-empty-list">
          <div className="prov-empty-ill">
            <Illustration name="connectors" />
          </div>
          <b className="prov-empty-title">{t('providersEmpty')}</b>
          <p className="muted">{t('descProvidersEmpty')}</p>
          <button type="button" className="btn" data-testid="prov-add-empty" onClick={startCreate}>
            <Icon name="plus" />
            <span>{t('addProvider')}</span>
          </button>
        </div>
      ) : (
        <ul className="prov-list" data-testid="prov-list">
          {providers.map((provider) => {
            const models = modelsByProvider[provider.id] ?? [];
            const info = statusInfoFor(provider, health[provider.id]);
            return (
              <li key={provider.id}>
                <button
                  type="button"
                  className="prov-row"
                  data-testid={`prov-${provider.id}`}
                  onClick={() => openProvider(provider.id)}
                >
                  <span className="prov-tile">
                    <Icon name={LOCATION_ICONS[provider.location]} size="sm" />
                  </span>
                  <span className="prov-row-text">
                    <span className="prov-row-name">{provider.name}</span>
                    <span className="prov-row-sub muted">
                      {t(locationLabelKey(provider.location))} · {kindLabel(t, provider.kind)} ·{' '}
                      {t('provModelCount', { count: models.length })}
                    </span>
                  </span>
                  <span className={`pv-st ${info.tone}`}>
                    <i />
                    {t(info.labelKey)}
                  </span>
                  <Icon name="chevR" size="xs" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <section className="prov-projected" data-testid="prov-projected">
        <Note text="v24_projectedBlock" />
        {PROJECTED_PROVIDER_ROWS.map(([name, help, control]) => (
          <div className="set-row" key={name}>
            <div className="set-row-text">
              <span className="set-row-name">{t(name)}</span>
              <span className="set-row-desc muted">{t(help)}</span>
            </div>
            {control === 'toggle' ? <SwitchSoon label={name} /> : <span className="tag dash">{t('v24_notYet')}</span>}
          </div>
        ))}
      </section>
    </>
  );

  const renderForm = (): ReactNode => {
    if (form === null) {
      return null;
    }
    const isCreate = form.id === null;
    const showTypes = isCreate && formStage === 'type';
    return (
      <div className="prov-form-level" data-testid="prov-form-level">
        {backLink(
          isCreate ? t('providersAndModels') : (levelProvider?.name ?? t('providersAndModels')),
          cancelForm,
        )}
        <h3 className="set-cat-title">{isCreate ? t('newProviderTitle') : t('editProviderTitle')}</h3>
        {showTypes && (
          <div className="prov-types" data-testid="prov-types">
            {CONFIGURABLE_KINDS.map((card) => (
              <button
                key={card.value}
                type="button"
                className="prov-type-card"
                data-testid={`prov-type-${card.value}`}
                onClick={() => pickType(card)}
              >
                <Icon name={card.icon} />
                <span className="prov-type-name">{t(card.labelKey)}</span>
              </button>
            ))}
            <p className="prov-types-note muted">{t('descServiceNames')}</p>
          </div>
        )}
        {!showTypes && (
          <form
            className="prov-form"
            data-testid="prov-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveForm();
            }}
          >
            <div className="prov-field">
              <label className="prov-field-label" htmlFor="prov-name">
                {t('providerName')}
              </label>
              <input
                id="prov-name"
                className="txt"
                data-testid="prov-name"
                value={form.name}
                onChange={(event) => patchForm({ name: event.target.value })}
                autoComplete="off"
              />
            </div>

            <div className="prov-field">
              <label className="prov-field-label" htmlFor="prov-kind">
                {t('protocol')}
              </label>
              <select
                id="prov-kind"
                className="sel"
                data-testid="prov-kind"
                value={form.kind}
                onChange={(event) => patchForm({ kind: event.target.value as ProviderKind })}
              >
                {CONFIGURABLE_KINDS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.protocolLabelKey)}
                  </option>
                ))}
              </select>
            </div>

            <div className="prov-field">
              <label className="prov-field-label" htmlFor="prov-location">
                {t('providerLocation')}
              </label>
              <select
                id="prov-location"
                className="sel"
                data-testid="prov-location"
                value={form.location}
                onChange={(event) => patchForm({ location: event.target.value as ProviderLocation })}
              >
                {LOCATION_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </option>
                ))}
              </select>
            </div>

            <div className="prov-field">
              <label className="prov-field-label" htmlFor="prov-base-url">
                {t('providerBaseUrl')}
              </label>
              <input
                id="prov-base-url"
                className="txt mono"
                data-testid="prov-base-url"
                value={form.baseUrl}
                onChange={(event) => patchForm({ baseUrl: event.target.value })}
                placeholder="http://127.0.0.1:8080/v1"
                autoComplete="off"
              />
              <span className="prov-field-desc muted">{t('descProviderBaseUrl')}</span>
            </div>

            <div className="prov-field">
              <label className="prov-field-label" htmlFor="prov-api-key">
                {t('apiKey')}{' '}
                {form.location === 'cloud' ? t('apiKeyRequired') : t('apiKeyOptional')}
              </label>
              <div className="prov-key-row">
                <input
                  id="prov-api-key"
                  className="txt mono"
                  data-testid="prov-api-key"
                  type={keyVisible ? 'text' : 'password'}
                  value={form.apiKey}
                  onChange={(event) => patchForm({ apiKey: event.target.value })}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="ib sm"
                  data-testid="prov-key-eye"
                  aria-pressed={keyVisible}
                  aria-label={t(keyVisible ? 'hideKey' : 'showKey')}
                  title={t(keyVisible ? 'hideKey' : 'showKey')}
                  onClick={() => setKeyVisible((current) => !current)}
                >
                  <Icon name="eye" size="sm" />
                </button>
              </div>
              <span className="prov-field-desc muted">
                <Icon name="lock" size="xs" /> {t('descApiKey')}
              </span>
              {form.id !== null && (
                <span className="prov-field-desc muted">{t('keepCurrentKey')}</span>
              )}
            </div>

            <details className="prov-field prov-advanced" open={form.id !== null}>
              <summary className="prov-field-label">{t('providerAdvanced')}</summary>
              <p className="muted">{t('providerParamsNote')}</p>
              <div className="prov-settings-grid">
                <label className="prov-field-label" htmlFor="prov-max-output">
                  {t('maxOutputTokens')}
                </label>
                <input
                  id="prov-max-output"
                  className="txt"
                  data-testid="prov-max-output"
                  type="number"
                  min={1}
                  value={form.maxOutputTokens}
                  onChange={(event) => patchForm({ maxOutputTokens: event.target.value })}
                />
                <label className="prov-field-label" htmlFor="prov-temperature">
                  {t('temperature')}
                </label>
                <input
                  id="prov-temperature"
                  className="txt"
                  data-testid="prov-temperature"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={form.temperature}
                  onChange={(event) => patchForm({ temperature: event.target.value })}
                />
                <label className="prov-field-label" htmlFor="prov-reasoning">
                  {t('reasoningBudget')}
                </label>
                <input
                  id="prov-reasoning"
                  className="txt"
                  data-testid="prov-reasoning"
                  type="number"
                  min={1}
                  value={form.reasoningBudget}
                  onChange={(event) => patchForm({ reasoningBudget: event.target.value })}
                />
                <label className="prov-field-label" htmlFor="prov-response-timeout">
                  {t('responseTimeout')}
                </label>
                <input
                  id="prov-response-timeout"
                  className="txt"
                  data-testid="prov-response-timeout"
                  type="number"
                  min={30}
                  max={3600}
                  placeholder={form.location === 'cloud' ? '120' : '300'}
                  title={t('responseTimeoutHint')}
                  value={form.responseTimeout}
                  onChange={(event) => patchForm({ responseTimeout: event.target.value })}
                />
              </div>
            </details>

            <label className="prov-check" data-testid="prov-enabled-row">
              <input
                type="checkbox"
                className="set-switch"
                data-testid="prov-enabled"
                checked={form.enabled}
                onChange={(event) => patchForm({ enabled: event.target.checked })}
              />
              <span>{t('providerEnabled')}</span>
            </label>

            {formError !== null && (
              <p className="prov-status err" role="alert" data-testid="prov-form-error">
                {formError}
              </p>
            )}

            <div className="prov-form-actions">
              <button type="submit" className="btn pri" data-testid="prov-save" disabled={busyId !== null}>
                {t('saveProvider')}
              </button>
              <button type="button" className="btn sec" data-testid="prov-cancel" onClick={cancelForm}>
                {t('cancel')}
              </button>
            </div>
          </form>
        )}
      </div>
    );
  };

  const moreEntries = (provider: ProviderDTO | null): MenuEntry[] => {
    if (provider === null) {
      return [];
    }
    const entries: MenuEntry[] = [
      { kind: 'item', id: 'edit', label: t('edit'), icon: 'edit', onSelect: () => startEdit(provider) },
      {
        kind: 'item',
        id: 'toggle',
        label: provider.enabled ? t('disableProvider') : t('enableProvider'),
        onSelect: () => void toggleEnabled(provider),
      },
    ];
    if (provider.credentialId !== null) {
      entries.push({
        kind: 'item',
        id: 'rmcred',
        label: t('removeCredential'),
        icon: 'lock',
        onSelect: () => void removeCredential(provider),
      });
    }
    entries.push({ kind: 'divider', id: 'div-delete' });
    entries.push({
      kind: 'item',
      id: 'delete',
      label: t('delete'),
      icon: 'trash',
      danger: true,
      onSelect: () => {
        setMenu(null);
        setDeleteConfirmId(provider.id);
      },
    });
    return entries;
  };

  const renderProviderDetail = (provider: ProviderDTO): ReactNode => {
    const models = modelsByProvider[provider.id] ?? [];
    const info = statusInfoFor(provider, health[provider.id]);
    const probe = health[provider.id];
    const freshIds = newModelIds[provider.id] ?? [];
    const filter = modelFilter.trim().toLowerCase();
    const filtered =
      filter === ''
        ? models
        : models.filter(
            (model) =>
              model.displayName.toLowerCase().includes(filter) || model.id.toLowerCase().includes(filter),
          );

    return (
      <div className="prov-detail" data-testid={`prov-detail-${provider.id}`}>
        {backLink(t('providersAndModels'), () => setLevel({ kind: 'list' }))}

        <div className="prov-detail-head">
          <span className="prov-tile">
            <Icon name={LOCATION_ICONS[provider.location]} />
          </span>
          <div className="grow">
            <b className="prov-detail-name">{provider.name}</b>
            <span className={`pv-st ${info.tone}`} data-testid={`prov-status-${provider.id}`}>
              <i />
              {t(info.labelKey)}
            </span>
          </div>
          <button
            type="button"
            className="btn sec"
            data-testid={`prov-test-${provider.id}`}
            disabled={busyId === provider.id || probe?.state === 'checking'}
            onClick={() => void testConnection(provider)}
          >
            <Icon name="pulse" size="sm" />
            <span>{probe?.state === 'checking' ? t('testingConnection') : t('testConnection')}</span>
          </button>
          <button
            type="button"
            className="ib sm"
            data-testid={`prov-more-${provider.id}`}
            aria-haspopup="menu"
            aria-expanded={menu !== null && menu.providerId === provider.id}
            aria-label={t('moreActions')}
            title={t('moreActions')}
            onClick={(event) => setMenu({ anchor: event.currentTarget, providerId: provider.id })}
          >
            <Icon name="more" size="sm" />
          </button>
        </div>

        {noteNode(provider.id)}

        {deleteConfirmId === provider.id && (
          <div className="pv-confirm" role="alert" data-testid={`prov-delete-confirm-${provider.id}`}>
            <b>{t('deleteConfirmTitle')}</b>
            <p>{t('deleteConfirmText', { name: provider.name })}</p>
            <div className="row">
              <button
                type="button"
                className="btn sec sm danger"
                data-testid={`prov-delete-yes-${provider.id}`}
                disabled={busyId === provider.id}
                onClick={() => void removeProvider(provider)}
              >
                {t('deleteConfirmYes')}
              </button>
              <button
                type="button"
                className="btn sec sm"
                data-testid={`prov-delete-no-${provider.id}`}
                onClick={() => setDeleteConfirmId(null)}
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        )}

        <section className="set-section" aria-labelledby={`prov-conn-title-${provider.id}`} data-testid={`prov-conn-${provider.id}`}>
          <div className="set-section-head">
            <h4 className="set-section-title" id={`prov-conn-title-${provider.id}`}>
              {t('connectionSection')}
            </h4>
            <button type="button" className="btn ghost sm" data-testid={`prov-edit-${provider.id}`} onClick={() => startEdit(provider)}>
              <Icon name="edit" size="xs" />
              <span>{t('edit')}</span>
            </button>
          </div>
          <p className="set-row-desc muted">{t('providerParamsNote')}</p>
          <dl className="pv-table" data-testid={`prov-conn-table-${provider.id}`}>
            <div className="pv-tr">
              <dt>{t('providerLocation')}</dt>
              <dd>{t(locationLabelKey(provider.location))}</dd>
            </div>
            <div className="pv-tr">
              <dt>{t('protocol')}</dt>
              <dd>{kindLabel(t, provider.kind)}</dd>
            </div>
            <div className="pv-tr">
              <dt>{t('providerBaseUrl')}</dt>
              <dd className="mono">{provider.baseUrl}</dd>
            </div>
            <div className="pv-tr">
              <dt>{t('apiKey')}</dt>
              <dd data-testid={`prov-cred-${provider.id}`}>
                {provider.credentialId === null ? (
                  t('keyNotRequired')
                ) : (
                  <>
                    <span className="mono">····{provider.credentialHint ?? ''}</span>{' '}
                    <Icon name="lock" size="xs" /> {t('descApiKey')}
                  </>
                )}
              </dd>
            </div>
            <div className="pv-tr">
              <dt>{t('lastVerified')}</dt>
              <dd data-testid={`prov-verified-${provider.id}`}>
                {probe?.at === undefined
                  ? t('statusNeverChecked')
                  : new Date(probe.at).toLocaleTimeString(i18n.language)}
              </dd>
            </div>
          </dl>
        </section>

        <section className="set-section" aria-labelledby={`prov-models-title-${provider.id}`} data-testid={`prov-models-section-${provider.id}`}>
          <div className="set-section-head">
            <h4 className="set-section-title" id={`prov-models-title-${provider.id}`}>
              {t('modelsHeading')} ({models.length})
            </h4>
            <button
              type="button"
              className="btn ghost sm"
              data-testid={`prov-discover-${provider.id}`}
              disabled={discoveringId === provider.id || busyId !== null || health[provider.id]?.state !== 'ok'}
              onClick={() => void discoverModels(provider)}
            >
              <Icon name="refresh" size="xs" />
              <span>{discoveringId === provider.id ? t('discoveringModels') : t('discoverModels')}</span>
            </button>
          </div>
          <p className="set-row-desc muted">{t(health[provider.id]?.state === 'ok' ? 'descModelsNote' : 'providerVerifyToDiscover')}</p>
          {models.length > 6 && (
            <input
              className="txt prov-model-filter"
              data-testid={`prov-models-filter-${provider.id}`}
              placeholder={t('filterModels')}
              value={modelFilter}
              onChange={(event) => setModelFilter(event.target.value)}
            />
          )}
          {discoveringId === provider.id ? (
            <div className="prov-skel-wrap" role="status">
              <span className="sr">{t('discoveringModels')}</span>
              <div className="prov-skel" />
              <div className="prov-skel" />
              <div className="prov-skel" />
            </div>
          ) : models.length === 0 ? (
            <p className="muted" data-testid={`prov-no-models-${provider.id}`}>
              {t('noModels')}
            </p>
          ) : (
            <ul className="prov-models" data-testid={`prov-models-${provider.id}`}>
              {filtered.map((model) => {
                const isDefault =
                  selectedModelRef !== null &&
                  selectedModelRef.providerId === provider.id &&
                  selectedModelRef.modelId === model.id;
                const ctx = formatContextWindow(
                  model.contextWindowOverride ?? model.contextWindow,
                  i18n.language,
                );
                const outTokens = model.maxOutputTokensOverride ?? model.maxOutputTokens;
                const out = outTokens === null ? null : formatCount(outTokens, i18n.language);
                const subParts = [model.id];
                if (ctx !== null) {
                  subParts.push(t('contextMetric', { v: ctx }));
                }
                if (out !== null) {
                  subParts.push(t('outputMetric', { v: out }));
                }
                return (
                  <li key={model.id}>
                    <button
                      type="button"
                      className="prov-model-row"
                      data-testid={`prov-model-${provider.id}-${model.id}`}
                      onClick={() => {
                        setModelFilter('');
                        setLevel({ kind: 'model', providerId: provider.id, modelId: model.id });
                      }}
                    >
                      <span className="prov-model-main">
                        <span className="prov-model-name">
                          {model.displayName}
                          {isDefault && <span className="tag acc">{t('tagDefault')}</span>}
                          {freshIds.includes(model.id) && <span className="tag info">{t('tagNew')}</span>}
                          {CAPABILITY_TAGS.filter((entry) => model.capabilities.includes(entry.cap)).map((entry) => (
                            <span key={entry.cap} className="tag cap">
                              {entry.icon !== null && <Icon name={entry.icon} size="xs" />}
                              {t(entry.labelKey)}
                            </span>
                          ))}
                        </span>
                        <span className="prov-model-sub mono muted">{subParts.join(' · ')}</span>
                      </span>
                      <Icon name="chevR" size="xs" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    );
  };

  /** Tool calling is per model: the user decides where the provider cannot tell. */
  const setToolCalling = async (provider: ProviderDTO, model: ProviderModel, value: string) => {
    if (client === null) return;
    setStatus(null);
    try {
      await client.request(MODELS_SET_TOOL_CALLING_METHOD, {
        providerId: provider.id,
        modelId: model.id,
        enabled: value === 'on' ? true : value === 'off' ? false : null,
      });
      await loadProviders();
    } catch (cause) {
      setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
    }
  };

  const renderModelDetail = (provider: ProviderDTO, model: ProviderModel): ReactNode => {
    const isDefault =
      selectedModelRef !== null &&
      selectedModelRef.providerId === provider.id &&
      selectedModelRef.modelId === model.id;
    const caps = CAPABILITY_TAGS.filter((entry) => model.capabilities.includes(entry.cap));
    const hasOverrides = model.contextWindowOverride !== null || model.maxOutputTokensOverride !== null;

    return (
      <div className="prov-detail" data-testid={`prov-model-detail-${provider.id}-${model.id}`}>
        {backLink(provider.name, () => setLevel({ kind: 'provider', id: provider.id }))}

        <div className="prov-detail-head">
          <div className="grow">
            <b className="prov-detail-name">
              {model.displayName} {isDefault && <span className="tag acc">{t('tagDefault')}</span>}
            </b>
            <div className="prov-model-sub mono muted">
              {provider.name} / {model.id}
            </div>
          </div>
        </div>

        <section className="set-section" aria-labelledby={`prov-info-title-${provider.id}-${model.id}`}>
          <h4 className="set-section-title" id={`prov-info-title-${provider.id}-${model.id}`}>
            {t('discoveredInfo')}
          </h4>
          <dl className="pv-table" data-testid={`prov-model-info-${provider.id}-${model.id}`}>
            <div className="pv-tr">
              <dt>{t('contextWindowLabel')}</dt>
              <dd data-testid="prov-model-ctx" title={model.contextWindow === null ? undefined : formatCount(model.contextWindow, i18n.language)}>
                {formatContextWindow(model.contextWindow, i18n.language) ?? t('notInformed')}
              </dd>
            </div>
            <div className="pv-tr">
              <dt>{t('maxOutputLabel')}</dt>
              <dd data-testid="prov-model-out">
                {model.maxOutputTokens === null
                  ? t('notInformed')
                  : formatCount(model.maxOutputTokens, i18n.language)}
              </dd>
            </div>
            <div className="pv-tr">
              <dt>{t('capabilitiesLabel')}</dt>
              <dd data-testid="prov-model-caps">
                {caps.length === 0 ? (
                  t('capsNone')
                ) : (
                  <>
                    {caps.map((entry) => (
                      <span key={entry.cap} className="tag cap">
                        {entry.icon !== null && <Icon name={entry.icon} size="xs" />}
                        {t(entry.cap === 'vision' ? 'providerDeclaredVision' : entry.labelKey)}
                      </span>
                    ))}
                  </>
                )}
              </dd>
            </div>
            <div className="pv-tr">
              <dt>{t('sourceLabel')}</dt>
              <dd data-testid="prov-model-source">{t(SOURCE_LABEL_KEYS[model.source])}</dd>
            </div>
            {hasOverrides && (
              <div className="pv-tr">
                <dt>{t('manualOverride')}</dt>
                <dd data-testid="prov-model-overrides">
                  {model.contextWindowOverride !== null
                    ? formatContextWindow(model.contextWindowOverride, i18n.language)
                    : t('notInformed')}
                  {' · '}
                  {model.maxOutputTokensOverride !== null
                    ? formatCount(model.maxOutputTokensOverride, i18n.language)
                    : t('notInformed')}
                </dd>
              </div>
            )}
          </dl>
          {model.capabilities.includes('vision') && <p className="set-row-desc muted">{t('providerVisionClientHelp')}</p>}
        </section>

        <section className="set-section" data-testid="prov-model-tools">
          <h4 className="set-section-title">{t('r3_modelTools')}</h4>
          <p className="set-row-desc muted">{t('r3_modelToolsHelp')}</p>
          <select
            className="sel"
            data-testid="prov-model-tools-select"
            aria-label={t('r3_toolsModelLabel', { model: model.displayName })}
            value={model.toolCallingOverride === null ? 'auto' : model.toolCallingOverride ? 'on' : 'off'}
            onChange={(event) => void setToolCalling(provider, model, event.target.value)}
          >
            <option value="auto">{t('r3_toolsAuto')}</option>
            <option value="on">{t('r3_toolsOn')}</option>
            <option value="off">{t('r3_toolsOff')}</option>
          </select>
        </section>

        <ModelSettings key={`${provider.id}:${model.id}`} client={client!} providerId={provider.id} model={model} onSaved={() => void loadProviders()} />
        {!isDefault && (
          <div className="prov-form-actions">
          <button
            type="button"
            className="btn sec"
            data-testid="prov-use-default"
            disabled={busyId !== null}
            onClick={() => setDefaultModel({ providerId: provider.id, modelId: model.id })}
          >
            {t('useAsDefault')}
          </button>
          </div>
        )}
      </div>
    );
  };

  if (client === null) {
    return (
      <div className="prov-root" data-testid="providers-category">
        <h3 className="set-cat-title">{t('providersAndModels')}</h3>
        <p className="prov-empty muted" role="status">
          {t('noClient')}
        </p>
      </div>
    );
  }

  return (
    <div className="prov-root" data-testid="providers-category" ref={levelRootRef} tabIndex={-1}>
      {status !== null && (
        <p className={`prov-status ${status.tone}`} role="status" data-testid="prov-status">
          {status.text}
        </p>
      )}
      {level.kind === 'list' && renderList()}
      {level.kind === 'form' && renderForm()}
      {level.kind === 'provider' &&
        (levelProvider !== null ? renderProviderDetail(levelProvider) : renderList())}
      {level.kind === 'model' &&
        (levelProvider !== null && levelModel !== null
          ? renderModelDetail(levelProvider, levelModel)
          : renderList())}
      <Menu
        anchorEl={menu?.anchor ?? null}
        entries={moreEntries(menu === null ? null : (providers?.find((p) => p.id === menu.providerId) ?? null))}
        ariaLabel={t('moreActions')}
        onClose={() => setMenu(null)}
      />
    </div>
  );
}