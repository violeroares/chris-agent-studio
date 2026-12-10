import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MODELS_LIST_METHOD,
  MODELS_REFRESH_METHOD,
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
  type ProviderDTO,
  type ProviderKind,
  type ProviderLocation,
  type ProviderModel,
} from '@cas/protocol';
import { Icon } from './icons';

/**
 * Providers & models category of the settings modal (R1 block 4).
 *
 * Structural client: only `request(method, params?)` is used, so the real
 * StudioClient (apps/desktop bridge) is assignable and tests can pass a fake
 * without importing @cas/protocol's client class. Every mutation goes through
 * the core host (providers.* / models.* methods); the API key travels once
 * renderer → core → main (SecretBroker) and is never read back — the list
 * only ever shows the last-4 hint (SEGURIDAD.md).
 *
 * Honest scope: only the three R1-wired kinds are configurable here
 * (openai-compatible / anthropic / openai). ollama and llamacpp exist in the
 * protocol but have no adapter yet, so they are not offered.
 */

export interface ProvidersClient {
  request(method: string, params?: unknown): Promise<unknown>;
}

interface ProvidersCategoryProps {
  readonly client: ProvidersClient | null;
}

/** Kinds with a working adapter in R1 (provider-registry IMPLEMENTED_KINDS). */
const CONFIGURABLE_KINDS: readonly { value: ProviderKind; labelKey: string }[] = [
  { value: 'openai-compatible', labelKey: 'kindOpenaiCompatible' },
  { value: 'anthropic', labelKey: 'kindAnthropic' },
 { value: 'openai', labelKey: 'kindOpenai' },
];

const LOCATION_OPTIONS: readonly { value: ProviderLocation; labelKey: string }[] = [
  { value: 'local', labelKey: 'locLocal' },
  { value: 'cloud', labelKey: 'locCloud' },
  { value: 'remote-server', labelKey: 'locRemoteServer' },
];

interface ProviderForm {
  id: string | null;
  name: string;
  kind: ProviderKind;
  location: ProviderLocation;
  baseUrl: string;
  maxOutputTokens: string;
  temperature: string;
  reasoningBudget: string;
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
  apiKey: '',
  enabled: true,
};

interface StatusMessage {
  text: string;
  tone: 'ok' | 'err';
}

interface SettingsResult {
  settings?: { maxOutputTokens?: number; temperature?: number; reasoningBudgetTokens?: number };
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
  return entry === undefined ? kind : t(entry.labelKey);
}

function locationLabelKey(location: ProviderLocation): string {
  const entry = LOCATION_OPTIONS.find((candidate) => candidate.value === location);
  return entry?.labelKey ?? 'locLocal';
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
    temperature: provider.settings.temperature === undefined ? '' : String(provider.settings.temperature),
    reasoningBudget:
      provider.settings.reasoningBudgetTokens === undefined
        ? ''
        : String(provider.settings.reasoningBudgetTokens),
    apiKey: '',
    enabled: provider.enabled,
  };
}

/** Parses the three numeric settings fields; empty means "not set". */
function parseSettings(form: ProviderForm): SettingsResult {
  const settings: { maxOutputTokens?: number; temperature?: number; reasoningBudgetTokens?: number } = {};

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

  return { settings, errorKey: null };
}

export function ProvidersCategory({ client }: ProvidersCategoryProps) {
  const { t } = useTranslation();
  // null = not loaded yet (drives the loading row); an array = loaded.
  const [providers, setProviders] = useState<ProviderDTO[] | null>(null);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ProviderModel[]>>({});
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [form, setForm] = useState<ProviderForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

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
  }, [client, fetchProvidersData, t]);

  const startCreate = useCallback(() => {
    setForm({ ...EMPTY_FORM });
    setFormError(null);
    setStatus(null);
  }, []);

  const startEdit = useCallback((provider: ProviderDTO) => {
    setForm(formFromProvider(provider));
    setFormError(null);
    setStatus(null);
  }, []);

  const cancelForm = useCallback(() => {
    setForm(null);
    setFormError(null);
  }, []);

  const patchForm = useCallback((patch: Partial<ProviderForm>) => {
    setForm((current) => (current === null ? current : { ...current, ...patch }));
  }, []);

  const saveForm = useCallback(async () => {
    if (client === null || form === null) {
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

    setBusyId(form.id ?? 'new');
    setFormError(null);
    try {
      const upsertResult = providersUpsertResultSchema.parse(
        await client.request(PROVIDERS_UPSERT_METHOD, params),
      );
      const saved = upsertResult.provider;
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
      await loadProviders();
    } catch (cause) {
      setFormError(t('opFailed', { detail: errorMessage(cause) }));
    } finally {
      setBusyId(null);
    }
  }, [client, form, loadProviders, t]);

  const toggleEnabled = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setBusyId(provider.id);
      setStatus(null);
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

  const testConnection = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setBusyId(provider.id);
      setStatus(null);
      try {
        const health = providersTestResultSchema.parse(
          await client.request(PROVIDERS_TEST_METHOD, { providerId: provider.id }),
        );
        if (health.ok) {
          setStatus({
            text: t('testOk', { ms: health.latencyMs ?? 0, count: health.modelsFound ?? 0 }),
            tone: 'ok',
          });
        } else {
          setStatus({ text: t('testFail', { detail: health.detail ?? '' }), tone: 'err' });
        }
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setBusyId(null);
      }
    },
    [client, t],
  );

  const discoverModels = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setBusyId(provider.id);
      setStatus(null);
      try {
        const refreshResult = modelsRefreshResultSchema.parse(
          await client.request(MODELS_REFRESH_METHOD, { providerId: provider.id }),
        );
        setModelsByProvider((current) => ({ ...current, [provider.id]: refreshResult.models }));
        setStatus(null);
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setBusyId(null);
      }
    },
    [client, t],
  );

  const removeCredential = useCallback(
    async (provider: ProviderDTO) => {
      if (client === null) {
        return;
      }
      setBusyId(provider.id);
      setStatus(null);
      try {
        await client.request(PROVIDERS_REMOVE_CREDENTIAL_METHOD, { providerId: provider.id });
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
      const confirmed = window.confirm(t('confirmDeleteProvider', { name: provider.name }));
      if (!confirmed) {
        return;
      }
      setBusyId(provider.id);
      setStatus(null);
      try {
        await client.request(PROVIDERS_DELETE_METHOD, { providerId: provider.id });
        if (form?.id === provider.id) {
          setForm(null);
        }
        await loadProviders();
      } catch (cause) {
        setStatus({ text: t('opFailed', { detail: errorMessage(cause) }), tone: 'err' });
      } finally {
        setBusyId(null);
      }
    },
    [client, form, loadProviders, t],
  );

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
    <div className="prov-root" data-testid="providers-category">
      <h3 className="set-cat-title">{t('providersAndModels')}</h3>
      <p className="set-row-desc muted">{t('descProviders')}</p>

      <div className="prov-toolbar">
        <button type="button" className="btn sec" data-testid="prov-add" onClick={startCreate}>
          <Icon name="plus" />
          <span>{t('addProvider')}</span>
        </button>
      </div>

      {status !== null && (
        <p className={`prov-status ${status.tone}`} role="status" data-testid="prov-status">
          {status.text}
        </p>
      )}

      {form !== null && (
        <form
          className="prov-form"
          data-testid="prov-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveForm();
          }}
        >
          <h4 className="prov-section-title">{form.id === null ? t('newProviderTitle') : t('editProviderTitle')}</h4>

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
              {t('providerKind')}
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
                  {t(option.labelKey)}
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
              className="txt"
              data-testid="prov-base-url"
              value={form.baseUrl}
              onChange={(event) => patchForm({ baseUrl: event.target.value })}
              placeholder="http://127.0.0.1:8080/v1"
              autoComplete="off"
            />
            <span className="prov-field-desc muted">{t('descProviderBaseUrl')}</span>
          </div>

          <div className="prov-field">
            <span className="prov-field-label">{t('descProviderSettings')}</span>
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
            </div>
          </div>

          <div className="prov-field">
            <label className="prov-field-label" htmlFor="prov-api-key">
              {t('apiKey')}
            </label>
            <input
              id="prov-api-key"
              className="txt"
              data-testid="prov-api-key"
              type="password"
              value={form.apiKey}
              onChange={(event) => patchForm({ apiKey: event.target.value })}
              autoComplete="off"
            />
            <span className="prov-field-desc muted">
              {form.id === null ? t('descApiKey') : t('keepCurrentKey')}
            </span>
          </div>

          <label className="prov-check" data-testid="prov-enabled-row">
            <input
              type="checkbox"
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
            <button type="submit" className="btn sec" data-testid="prov-save" disabled={busyId !== null}>
              {t('save')}
            </button>
            <button type="button" className="btn sec" data-testid="prov-cancel" onClick={cancelForm}>
              {t('cancel')}
            </button>
          </div>
        </form>
      )}

      {providers === null ? (
        <p className="prov-empty muted" role="status" data-testid="prov-loading">
          {t('loadingProviders')}
        </p>
      ) : providers.length === 0 ? (
        <p className="prov-empty muted" data-testid="prov-empty-list">
          {t('providersEmpty')}
        </p>
      ) : (
        <ul className="prov-list" data-testid="prov-list">
          {providers.map((provider) => {
            const models = modelsByProvider[provider.id] ?? [];
            const busy = busyId === provider.id;
            return (
              <li className="prov-item" key={provider.id} data-testid={`prov-${provider.id}`}>
                <div className="prov-head">
                  <div className="prov-title">
                    <span className="prov-name">{provider.name}</span>
                    {!provider.enabled && (
                      <span className="prov-badge muted" data-testid={`prov-badge-${provider.id}`}>
                        {t('disabled')}
                      </span>
                    )}
                  </div>
                  <div className="prov-meta muted">
                    <span>{kindLabel(t, provider.kind)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t(locationLabelKey(provider.location))}</span>
                    <span aria-hidden="true">·</span>
                    <span className="prov-url">{provider.baseUrl}</span>
                  </div>
                  <div className="prov-meta muted">
                    <span data-testid={`prov-cred-${provider.id}`}>
                      {provider.credentialId === null
                        ? t('noCredential')
                        : `····${provider.credentialHint ?? ''}`}
                    </span>
                  </div>
                </div>

                <div className="prov-actions">
                  <button
                    type="button"
                    className="btn sec sm"
                    data-testid={`prov-edit-${provider.id}`}
                    onClick={() => startEdit(provider)}
                  >
                    {t('edit')}
                  </button>
                  <button
                    type="button"
                    className="btn sec sm"
                    data-testid={`prov-test-${provider.id}`}
                    disabled={busy}
                    onClick={() => void testConnection(provider)}
                  >
                    {busy ? t('testingConnection') : t('testConnection')}
                  </button>
                  <button
                    type="button"
                    className="btn sec sm"
                    data-testid={`prov-discover-${provider.id}`}
                    disabled={busy}
                    onClick={() => void discoverModels(provider)}
                  >
                    {busy ? t('discoveringModels') : t('discoverModels')}
                  </button>
                  {provider.credentialId !== null && (
                    <button
                      type="button"
                      className="btn sec sm"
                      data-testid={`prov-rmcred-${provider.id}`}
                      disabled={busy}
                      onClick={() => void removeCredential(provider)}
                    >
                      {t('removeCredential')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="prov-toggle"
                    aria-pressed={provider.enabled}
                    data-testid={`prov-toggle-${provider.id}`}
                    disabled={busy}
                    title={t('descProviderEnabled')}
                    onClick={() => void toggleEnabled(provider)}
                  >
                    {provider.enabled ? t('providerEnabled') : t('disabled')}
                  </button>
                  <button
                    type="button"
                    className="btn sec sm danger"
                    data-testid={`prov-delete-${provider.id}`}
                    disabled={busy}
                    onClick={() => void removeProvider(provider)}
                  >
                    {t('delete')}
                  </button>
                </div>

                {models.length > 0 && (
                  <div className="prov-models-wrap">
                    <span className="prov-field-label">{t('modelsHeading')}</span>
                    <ul className="prov-models" data-testid={`prov-models-${provider.id}`}>
                      {models.map((model) => (
                        <li className="prov-model" key={model.id}>
                          {model.displayName}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}