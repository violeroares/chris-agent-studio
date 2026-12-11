import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import {
  MODELS_LIST_METHOD,
  MODELS_REFRESH_METHOD,
  PROVIDERS_DELETE_METHOD,
  PROVIDERS_LIST_METHOD,
  PROVIDERS_REMOVE_CREDENTIAL_METHOD,
  PROVIDERS_SET_CREDENTIAL_METHOD,
  PROVIDERS_TEST_METHOD,
  PROVIDERS_UPSERT_METHOD,
  type HealthResult,
  type ModelRef,
  type ProviderDTO,
  type ProviderModel,
} from '@cas/protocol';
import { ProvidersCategory, type ProvidersClient } from './ProvidersCategory';

const TIMESTAMP = '2026-01-01T00:00:00.000Z';

/**
 * Schema-valid provider ids: entityIdSchema is `prv_` + 26 Crockford base32
 * chars, and the component validates every list response with Zod, so the fake
 * must return real ULIDs, not readable placeholders. `tail` picks a
 * distinguishing valid char (never I/L/O/U).
 */
function provId(tail: string): string {
  return `prv_${'0'.repeat(25)}${tail}`;
}

const ID_A = provId('A');
const ID_B = provId('B');
const ID_E = provId('E');
const ID_T = provId('T');
const ID_H = provId('H');
const ID_C = provId('C');
const ID_D = provId('D');
const ID_X = provId('X');
const ID_K = provId('K');

/** Schema-valid credential ULID (cred_ prefix): credentialId is an entityId too. */
const CRED_1 = `cred_${'0'.repeat(25)}1`;

function makeProvider(overrides: Partial<ProviderDTO> = {}): ProviderDTO {
  return {
    id: ID_A,
    kind: 'openai-compatible',
    name: 'Basalt',
    location: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    credentialId: null,
    credentialHint: null,
    settings: {},
    enabled: true,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function makeModel(providerId: string, overrides: Partial<ProviderModel> = {}): ProviderModel {
  return {
    id: 'qwen4',
    displayName: 'Qwen4-35B-A3B',
    contextWindow: 196608,
    maxOutputTokens: 32000,
    capabilities: ['streaming'],
    source: 'provider_api',
    providerId,
    contextWindowOverride: null,
    maxOutputTokensOverride: null,
    toolCallingOverride: null,
    ...overrides,
  };
}

interface FakeCall {
  method: string;
  params?: unknown;
}

/**
 * Stateful fake implementing the structural ProvidersClient: it mutates an
 * in-memory provider/model store so the component's reload-after-mutation
 * flows behave like the real core host, and records every call for assertions.
 */
function createFakeClient(initial: {
  providers?: ProviderDTO[];
  models?: Record<string, ProviderModel[]>;
  health?: HealthResult;
  failCredentialOnce?: boolean;
} = {}) {
  const state = {
    providers: initial.providers ? initial.providers.map((provider) => ({ ...provider })) : [],
    models: initial.models ? { ...initial.models } : {},
    failCredentialOnce: initial.failCredentialOnce ?? false,
    health: initial.health ?? { ok: true, latencyMs: 42, modelsFound: 2 },
  };
  const calls: FakeCall[] = [];
  let counter = 0;

  const client: ProvidersClient = {
    request: async (method, params) => {
      calls.push({ method, params });
      switch (method) {
        case PROVIDERS_LIST_METHOD:
          return { providers: state.providers };
        case MODELS_LIST_METHOD: {
          const providerId = (params as { providerId?: string } | undefined)?.providerId;
          return { models: providerId === undefined ? [] : (state.models[providerId] ?? []) };
        }
        case PROVIDERS_UPSERT_METHOD: {
          const input = params as Record<string, unknown>;
          const id = typeof input['id'] === 'string' ? (input['id'] as string) : provId(String(++counter));
          const existing = state.providers.find((provider) => provider.id === id);
          const base = existing ?? makeProvider({ id });
          const merged: ProviderDTO = {
            ...base,
            kind: (input['kind'] as ProviderDTO['kind']) ?? base.kind,
            name: (input['name'] as string) ?? base.name,
            location: (input['location'] as ProviderDTO['location']) ?? base.location,
            baseUrl: (input['baseUrl'] as string) ?? base.baseUrl,
            enabled: typeof input['enabled'] === 'boolean' ? (input['enabled'] as boolean) : base.enabled,
            // PATCH semantics: an omitted `settings` keeps the stored value.
            settings: (input['settings'] as ProviderDTO['settings']) ?? base.settings,
            updatedAt: TIMESTAMP,
          };
          state.providers = existing
            ? state.providers.map((provider) => (provider.id === id ? merged : provider))
            : [...state.providers, merged];
          return { provider: merged };
        }
        case PROVIDERS_SET_CREDENTIAL_METHOD: {
          if (state.failCredentialOnce) {
            state.failCredentialOnce = false;
            throw new Error('credential store unavailable');
          }
          const providerId = (params as { providerId: string }).providerId;
          state.providers = state.providers.map((provider) =>
            provider.id === providerId
              ? { ...provider, credentialId: CRED_1, credentialHint: 'wxyz' }
              : provider,
          );
          return { credentialId: CRED_1, hint: 'wxyz' };
        }
        case PROVIDERS_REMOVE_CREDENTIAL_METHOD: {
          const providerId = (params as { providerId: string }).providerId;
          state.providers = state.providers.map((provider) =>
            provider.id === providerId ? { ...provider, credentialId: null, credentialHint: null } : provider,
          );
          return { ok: true };
        }
        case PROVIDERS_DELETE_METHOD: {
          const providerId = (params as { providerId: string }).providerId;
          state.providers = state.providers.filter((provider) => provider.id !== providerId);
          return { ok: true };
        }
        case PROVIDERS_TEST_METHOD:
          return state.health;
        case MODELS_REFRESH_METHOD: {
          const providerId = (params as { providerId: string }).providerId;
          const discovered = [makeModel(providerId, { id: 'llama3', displayName: 'Llama 3' })];
          state.models = { ...state.models, [providerId]: discovered };
          return { models: discovered };
        }
        default:
          throw new Error(`unexpected method ${method}`);
      }
    },
  };

  return { client, calls, state };
}

interface RenderOptions {
  selectedModelRef?: ModelRef | null;
  onSelectedModelChange?: (ref: ModelRef) => void;
}

function renderCategory(client: ProvidersClient | null, options: RenderOptions = {}) {
  const onSelectedModelChange = options.onSelectedModelChange ?? vi.fn<(ref: ModelRef) => void>();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <ProvidersCategory
        client={client}
        selectedModelRef={options.selectedModelRef ?? null}
        onSelectedModelChange={onSelectedModelChange}
      />
    </I18nextProvider>,
  );
  return { ...result, onSelectedModelChange };
}

function upsertCalls(calls: FakeCall[]): Record<string, unknown>[] {
  return calls
    .filter((call) => call.method === PROVIDERS_UPSERT_METHOD)
    .map((call) => call.params as Record<string, unknown>);
}

/** List level → provider detail (row click, §3.1). */
async function openDetail(id: string): Promise<void> {
  fireEvent.click(await screen.findByTestId(`prov-${id}`));
  await screen.findByTestId(`prov-detail-${id}`);
}

/** Provider detail → anchored more menu (§3.4). */
async function openMore(id: string): Promise<void> {
  fireEvent.click(screen.getByTestId(`prov-more-${id}`));
  await screen.findByTestId('menu-pop');
}

/** List level → add flow → type card → fields stage (§3.6). */
async function startCreateWithKind(kind: 'openai-compatible' | 'anthropic' | 'openai'): Promise<void> {
  fireEvent.click(await screen.findByTestId('prov-add'));
  fireEvent.click(screen.getByTestId(`prov-type-${kind}`));
  await screen.findByTestId('prov-form');
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ProvidersCategory (V2.4 B.7, HANDOFF §3)', () => {
  it('reports the missing core connection honestly when there is no client', () => {
    renderCategory(null);
    expect(screen.getByTestId('providers-category')).toBeTruthy();
    expect(screen.getByText('Sin conexión con el servicio principal.')).toBeTruthy();
  });

  it('shows skeleton rows while the first load is pending', () => {
    const pending: ProvidersClient = { request: () => new Promise(() => undefined) };
    const { container } = renderCategory(pending);
    expect(screen.getByTestId('prov-loading')).toBeTruthy();
    expect(container.querySelectorAll('.prov-skel')).toHaveLength(3);
  });

  it('announces the empty list with the §3.7 illustration state and the add action', async () => {
    const { client } = createFakeClient();
    renderCategory(client);
    await screen.findByTestId('prov-empty-list');
    expect(screen.getByTestId('prov-empty-list').textContent).toContain('Todavía no hay proveedores.');
    expect(screen.getByTestId('prov-empty-list').textContent).toContain('Conecta un servidor local');
    expect(screen.getByTestId('prov-add-empty').textContent).toContain('Agregar proveedor');
    expect(screen.getByTestId('prov-add').textContent).toContain('Agregar proveedor');
  });

  it('lists providers with tile, protocol, model count and honest status', async () => {
    const { client } = createFakeClient({
      providers: [
        makeProvider({
          id: ID_A,
          name: 'Basalt',
          kind: 'openai-compatible',
          location: 'local',
          credentialId: CRED_1,
          credentialHint: 'wxyz',
        }),
        makeProvider({ id: ID_B, name: 'Anthropic', kind: 'anthropic', location: 'cloud', enabled: false }),
      ],
      models: { [ID_A]: [makeModel(ID_A)] },
    });
    renderCategory(client);
    const row = await screen.findByTestId(`prov-${ID_A}`);
    expect(row.textContent).toContain('Basalt');
    expect(row.textContent).toContain('Local · OpenAI-compatible · 1 modelo');
    // Never-checked local provider: neutral status, not a fake "connected".
    expect(row.textContent).toContain('Sin verificar');
    expect(row.querySelector('.prov-tile')).toBeTruthy();
    // Disabled cloud provider without key: disabled wins over missing-key.
    expect(screen.getByTestId(`prov-${ID_B}`).textContent).toContain('Desactivado');
  });

  it('flags a cloud provider without a key as missing-key (§3.3)', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_B, name: 'Anthropic', kind: 'anthropic', location: 'cloud' })],
    });
    renderCategory(client);
    expect((await screen.findByTestId(`prov-${ID_B}`)).textContent).toContain('Falta la clave');
  });

  it('groups the default-model select by provider and disables unusable ones', async () => {
    const { client } = createFakeClient({
      providers: [
        makeProvider({ id: ID_A, name: 'Basalt' }),
        makeProvider({ id: ID_B, name: 'Anthropic', kind: 'anthropic', location: 'cloud', enabled: false }),
      ],
      models: { [ID_A]: [makeModel(ID_A)], [ID_B]: [makeModel(ID_B, { id: 'claude' })] },
    });
    const { onSelectedModelChange } = renderCategory(client);
    await screen.findByTestId('prov-default-model');
    const select = screen.getByTestId('prov-default-model') as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    const groups = Array.from(select.querySelectorAll('optgroup')).map((group) => group.label);
    expect(groups).toEqual(['Basalt', 'Anthropic']);
    const disabledOptions = Array.from(select.querySelectorAll('option')).filter((option) => option.disabled);
    expect(disabledOptions.map((option) => option.value)).toEqual([`${ID_B}|claude`]);
    // §3.2: choosing writes the global default through the settings prop.
    fireEvent.change(screen.getByTestId('prov-default-model'), { target: { value: `${ID_A}|qwen4` } });
    expect(onSelectedModelChange).toHaveBeenCalledWith({ providerId: ID_A, modelId: 'qwen4' });
  });

  it('restores the stored default selection and reflects it as current', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_A, name: 'Basalt' })],
      models: { [ID_A]: [makeModel(ID_A)] },
    });
    renderCategory(client, { selectedModelRef: { providerId: ID_A, modelId: 'qwen4' } });
    await screen.findByTestId('prov-default-model');
    expect((screen.getByTestId('prov-default-model') as HTMLSelectElement).value).toBe(`${ID_A}|qwen4`);
  });

  it('offers only the three R1-wired provider types as cards (§3.6)', async () => {
    const { client } = createFakeClient();
    renderCategory(client);
    fireEvent.click(await screen.findByTestId('prov-add'));
    const types = await screen.findByTestId('prov-types');
    expect(types.querySelectorAll('.prov-type-card')).toHaveLength(3);
    expect(screen.getByTestId('prov-type-openai-compatible').textContent).toContain('Servidor local compatible');
    expect(screen.getByTestId('prov-type-anthropic').textContent).toContain('Anthropic');
    expect(screen.getByTestId('prov-type-openai').textContent).toContain('OpenAI');
    // No third-party logos: service names are plain text.
    expect(types.textContent).toContain('la app no usa logotipos de terceros');
  });

  it('prefills kind, location and base URL from the chosen type card', async () => {
    const { client } = createFakeClient();
    renderCategory(client);
    await startCreateWithKind('anthropic');
    expect((screen.getByTestId('prov-kind') as HTMLSelectElement).value).toBe('anthropic');
    expect((screen.getByTestId('prov-location') as HTMLSelectElement).value).toBe('cloud');
    // §3.6.2: the base URL arrives pre-filled per type.
    expect((screen.getByTestId('prov-base-url') as HTMLInputElement).value).toBe('https://api.anthropic.com/v1');
    // The key field is marked required for cloud providers.
    expect(screen.getByText('Clave API (obligatoria)')).toBeTruthy();
  });

  it('requires a name before saving', async () => {
    const { client, calls } = createFakeClient();
    renderCategory(client);
    await startCreateWithKind('openai-compatible');
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'http://x.com/v1' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    expect(screen.getByTestId('prov-form-error').textContent).toBe('El nombre del proveedor es obligatorio.');
    expect(upsertCalls(calls)).toHaveLength(0);
  });

  it('rejects an invalid base URL', async () => {
    const { client, calls } = createFakeClient();
    renderCategory(client);
    await startCreateWithKind('openai-compatible');
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'not-a-url' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    expect(screen.getByTestId('prov-form-error').textContent).toBe(
      'Introduce una URL http(s) absoluta, sin usuario, query ni fragmento.',
    );
    expect(upsertCalls(calls)).toHaveLength(0);
  });

  it('rejects out-of-range settings', async () => {
    const { client, calls } = createFakeClient();
    renderCategory(client);
    await startCreateWithKind('openai-compatible');
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'http://x.com/v1' } });
    fireEvent.change(screen.getByTestId('prov-temperature'), { target: { value: '5' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    expect(screen.getByTestId('prov-form-error').textContent).toBe(
      'Revisa los valores: tokens enteros positivos y temperatura entre 0 y 2.',
    );
    expect(upsertCalls(calls)).toHaveLength(0);
  });

  it('creates a provider, opens its detail and auto-discovers models (§3.6)', async () => {
    const { client, calls, state } = createFakeClient();
    renderCategory(client);
    await startCreateWithKind('openai-compatible');
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'Ollama local' } });
    // The base URL is prefilled for the local kind; save without touching it.
    fireEvent.submit(screen.getByTestId('prov-form'));
    await waitFor(() => {
      expect(upsertCalls(calls)).toHaveLength(1);
    });
    const saved = upsertCalls(calls)[0] ?? ({} as Record<string, unknown>);
    expect(saved['name']).toBe('Ollama local');
    expect(saved['kind']).toBe('openai-compatible');
    expect(saved['location']).toBe('local');
    expect(saved['baseUrl']).toBe('http://127.0.0.1:11434/v1');
    // No key was typed for a local provider: the credential call never happens.
    expect(calls.filter((call) => call.method === PROVIDERS_SET_CREDENTIAL_METHOD)).toHaveLength(0);
    const newId = state.providers[0]?.id ?? '';
    await screen.findByTestId(`prov-detail-${newId}`);
    // §3.6: discovery runs right after creating; the result opens the list.
    await screen.findByText('Llama 3');
    expect(screen.getByTestId(`prov-note-${newId}`).textContent).toBe('Lista actualizada: 1 modelo, 1 nuevo.');
    expect(screen.getByText('Llama 3')).toBeTruthy();
    expect(screen.getByTestId(`prov-models-${newId}`).textContent).toContain('Nuevo');
  });

  it('retains a saved provider ID across a failed credential write and skips discovery on a failed probe', async () => {
    const { client, calls, state } = createFakeClient({
      failCredentialOnce: true,
      health: { ok: false, detail: 'offline' },
    });
    renderCategory(client);
    await startCreateWithKind('openai-compatible');
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'Proveedor de prueba' } });
    fireEvent.change(screen.getByTestId('prov-api-key'), { target: { value: 'fake-key' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    await screen.findByTestId('prov-form-error');
    expect(state.providers).toHaveLength(1);
    const id = state.providers[0]?.id ?? '';
    await waitFor(() => expect(screen.getByTestId('prov-save')).toHaveProperty('disabled', false));
    fireEvent.submit(screen.getByTestId('prov-form'));
    await screen.findByTestId(`prov-detail-${id}`);
    await screen.findByText('Falló la conexión. Revisa que el proveedor esté disponible y verifica la URL y la credencial.');
    expect(upsertCalls(calls)[1]?.['id']).toBe(id);
    expect(state.providers).toHaveLength(1);
    expect(calls.filter((entry) => entry.method === MODELS_REFRESH_METHOD)).toHaveLength(0);
  });

  it('keeps the key single-use in the DOM and stores it through setCred', async () => {
    const { client, calls } = createFakeClient({
      providers: [
        makeProvider({ id: ID_K, name: 'Basalt', credentialId: CRED_1, credentialHint: 'wxyz' }),
      ],
      models: { [ID_K]: [makeModel(ID_K)] },
    });
    renderCategory(client);
    await openDetail(ID_K);
    // Hint only in the detail: the masked value plus the lock icon.
    expect(screen.getByTestId(`prov-cred-${ID_K}`).textContent).toContain('····wxyz');
    // Editing prefills everything except the secret.
    await openMore(ID_K);
    fireEvent.click(screen.getByTestId('menu-item-edit'));
    await screen.findByTestId('prov-form');
    const keyField = screen.getByTestId('prov-api-key') as HTMLInputElement;
    expect(keyField.type).toBe('password');
    expect(keyField.value).toBe('');
    expect(screen.getByText('Deja el campo vacío para conservar la clave actual.')).toBeTruthy();
    // §3.6.2: the eye button toggles visibility with aria-pressed.
    const eye = screen.getByTestId('prov-key-eye');
    expect(eye.getAttribute('aria-pressed')).toBe('false');
    expect(eye.getAttribute('aria-label')).toBe('Mostrar la clave');
    fireEvent.click(eye);
    expect(screen.getByTestId('prov-key-eye').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('prov-key-eye').getAttribute('aria-label')).toBe('Ocultar la clave');
    expect((screen.getByTestId('prov-api-key') as HTMLInputElement).type).toBe('text');
    fireEvent.change(keyField, { target: { value: 'nueva-clave-secreta' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === PROVIDERS_SET_CREDENTIAL_METHOD)).toHaveLength(1);
    });
    // Contract field name (§5.1): the plaintext key travels as `apiKey`.
    expect(calls.find((call) => call.method === PROVIDERS_SET_CREDENTIAL_METHOD)?.params).toEqual({
      providerId: ID_K,
      apiKey: 'nueva-clave-secreta',
    });
    await screen.findByTestId('prov-status');
    expect(screen.getByTestId('prov-status').textContent).toBe('Clave guardada ····wxyz');
    // The secret text never appears in the rendered tree.
    expect(screen.queryByText('nueva-clave-secreta')).toBeNull();
  });

  it('prefills the edit form from the stored provider (§3.4)', async () => {
    const { client } = createFakeClient({
      providers: [
        makeProvider({
          id: ID_E,
          name: 'Basalt edit',
          kind: 'openai',
          location: 'cloud',
          baseUrl: 'https://api.openai.com/v1',
          settings: { temperature: 0.4, maxOutputTokens: 4096 },
        }),
      ],
      models: { [ID_E]: [makeModel(ID_E)] },
    });
    renderCategory(client);
    await openDetail(ID_E);
    await openMore(ID_E);
    fireEvent.click(screen.getByTestId('menu-item-edit'));
    await screen.findByTestId('prov-form');
    expect((screen.getByTestId('prov-name') as HTMLInputElement).value).toBe('Basalt edit');
    expect((screen.getByTestId('prov-kind') as HTMLSelectElement).value).toBe('openai');
    expect((screen.getByTestId('prov-location') as HTMLSelectElement).value).toBe('cloud');
    expect((screen.getByTestId('prov-base-url') as HTMLInputElement).value).toBe('https://api.openai.com/v1');
    expect((screen.getByTestId('prov-max-output') as HTMLInputElement).value).toBe('4096');
    expect((screen.getByTestId('prov-temperature') as HTMLInputElement).value).toBe('0.4');
    expect(screen.getByTestId('prov-save').textContent).toContain('Guardar proveedor');
  });

  it('toggles a provider from the more menu with PATCH semantics (§3.4)', async () => {
    const { client, calls } = createFakeClient({
      providers: [makeProvider({ id: ID_T, name: 'Basalt' })],
      models: { [ID_T]: [makeModel(ID_T)] },
    });
    renderCategory(client);
    await openDetail(ID_T);
    await openMore(ID_T);
    fireEvent.click(screen.getByTestId('menu-item-toggle'));
    await waitFor(() => {
      expect(upsertCalls(calls)).toHaveLength(1);
    });
    // PATCH semantics: `settings` never travels, configured defaults survive.
    const toggleParams = upsertCalls(calls)[0] ?? ({} as Record<string, unknown>);
    expect(toggleParams['id']).toBe(ID_T);
    expect(toggleParams['enabled']).toBe(false);
    expect(toggleParams['settings']).toBeUndefined();
    expect(screen.getByTestId(`prov-status-${ID_T}`).textContent).toBe('Desactivado');
    // Re-enable through the same menu.
    await openMore(ID_T);
    fireEvent.click(screen.getByTestId('menu-item-toggle'));
    await waitFor(() => {
      expect(upsertCalls(calls)).toHaveLength(2);
    });
    const reEnableParams = upsertCalls(calls)[1] ?? ({} as Record<string, unknown>);
    expect(reEnableParams['enabled']).toBe(true);
    expect(reEnableParams['settings']).toBeUndefined();
    expect(screen.getByTestId(`prov-status-${ID_T}`).textContent).toBe('Sin verificar');
  });

  it('probes the connection on demand and reports the result (§3.3)', async () => {
    const { client, calls } = createFakeClient({
      providers: [makeProvider({ id: ID_C })],
      models: { [ID_C]: [makeModel(ID_C)] },
      health: { ok: true, latencyMs: 42, modelsFound: 2 },
    });
    renderCategory(client);
    await openDetail(ID_C);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_C}`));
    await screen.findByTestId(`prov-note-${ID_C}`);
    expect(calls.filter((call) => call.method === PROVIDERS_TEST_METHOD)).toHaveLength(1);
    expect(screen.getByTestId(`prov-note-${ID_C}`).textContent).toBe(
      'Conexión correcta. Respondió en 42 ms y ofrece 2 modelos.',
    );
    expect(screen.getByTestId(`prov-note-${ID_C}`).getAttribute('class')).toContain('ok');
    expect(screen.getByTestId(`prov-status-${ID_C}`).textContent).toBe('Conectado');
    // Last-verified moves off "never checked".
    expect(screen.getByTestId(`prov-verified-${ID_C}`).textContent).not.toBe('Sin verificar');
  });

  it('marks the provider offline with the failure detail when the probe fails', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_H })],
      models: { [ID_H]: [makeModel(ID_H)] },
      health: { ok: false, detail: 'provider transport failed' },
    });
    renderCategory(client);
    await openDetail(ID_H);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_H}`));
    await screen.findByTestId(`prov-note-${ID_H}`);
    expect(screen.getByTestId(`prov-note-${ID_H}`).textContent).toBe('Falló la conexión. Revisa que el proveedor esté disponible y verifica la URL y la credencial.');
    expect(screen.getByTestId(`prov-note-${ID_H}`).getAttribute('class')).toContain('err');
    expect(screen.getByTestId(`prov-status-${ID_H}`).textContent).toBe('Sin conexión');
  });

  it('discovers models on demand and flags the new ones (§3.4)', async () => {
    const { client, calls } = createFakeClient({
      providers: [makeProvider({ id: ID_D })],
      models: { [ID_D]: [makeModel(ID_D)] },
    });
    renderCategory(client);
    await openDetail(ID_D);
    expect(screen.getByText('Qwen4-35B-A3B')).toBeTruthy();
    expect(screen.getByTestId(`prov-discover-${ID_D}`)).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_D}`));
    await screen.findByTestId(`prov-note-${ID_D}`);
    fireEvent.click(screen.getByTestId(`prov-discover-${ID_D}`));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === MODELS_REFRESH_METHOD)).toHaveLength(1);
    });
    await screen.findByText('Llama 3');
    expect(screen.getByTestId(`prov-note-${ID_D}`).textContent).toBe('Lista actualizada: 1 modelo, 1 nuevo.');
    // Nothing new the second time.
    fireEvent.click(screen.getByTestId(`prov-discover-${ID_D}`));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === MODELS_REFRESH_METHOD)).toHaveLength(2);
    });
    expect(screen.getByTestId(`prov-note-${ID_D}`).textContent).toBe('Lista actualizada: ningún modelo nuevo.');
  });

  it('removes the credential from the more menu (§3.4)', async () => {
    const { client, calls } = createFakeClient({
      providers: [
        makeProvider({ id: ID_X, credentialId: CRED_1, credentialHint: 'wxyz' }),
      ],
      models: { [ID_X]: [makeModel(ID_X)] },
    });
    renderCategory(client);
    await openDetail(ID_X);
    await openMore(ID_X);
    fireEvent.click(screen.getByTestId('menu-item-rmcred'));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === PROVIDERS_REMOVE_CREDENTIAL_METHOD)).toHaveLength(1);
    });
    expect(screen.getByTestId(`prov-cred-${ID_X}`).textContent).toBe('No requiere');
  });

  it('confirms deletion inline and returns to the empty list (§3.4)', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { client, calls } = createFakeClient({
      providers: [makeProvider({ id: ID_D, name: 'Basalt' })],
      models: { [ID_D]: [makeModel(ID_D)] },
    });
    renderCategory(client);
    await openDetail(ID_D);
    await openMore(ID_D);
    fireEvent.click(screen.getByTestId('menu-item-delete'));
    const confirm = await screen.findByTestId(`prov-delete-confirm-${ID_D}`);
    expect(confirm.getAttribute('role')).toBe('alert');
    expect(confirm.textContent).toContain('Se eliminará «Basalt» y sus modelos descubiertos.');
    // Cancel keeps the provider.
    fireEvent.click(screen.getByTestId(`prov-delete-no-${ID_D}`));
    expect(screen.queryByTestId(`prov-delete-confirm-${ID_D}`)).toBeNull();
    expect(calls.filter((call) => call.method === PROVIDERS_DELETE_METHOD)).toHaveLength(0);
    // Confirm deletes and the list shows the empty state again.
    await openMore(ID_D);
    fireEvent.click(screen.getByTestId('menu-item-delete'));
    fireEvent.click(await screen.findByTestId(`prov-delete-yes-${ID_D}`));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === PROVIDERS_DELETE_METHOD)).toHaveLength(1);
    });
    expect(calls.find((call) => call.method === PROVIDERS_DELETE_METHOD)?.params).toEqual({ providerId: ID_D });
    await screen.findByTestId('prov-empty-list');
    // Never through a browser dialog (§3.1: inline confirmation).
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('reports a failed connection probe without exposing transport details', async () => {
    const client: ProvidersClient = {
      request: async (method, params) => {
        if (method === PROVIDERS_LIST_METHOD) {
          return { providers: [makeProvider({ id: ID_T })] };
        }
        if (method === MODELS_LIST_METHOD) {
          return { models: [] };
        }
        if (method === PROVIDERS_TEST_METHOD) {
          throw Object.assign(new Error('socket hang up'), { code: 'ECONNREFUSED' });
        }
        throw new Error(`unexpected method ${method} ${JSON.stringify(params ?? null)}`);
      },
    };
    renderCategory(client);
    await openDetail(ID_T);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_T}`));
    const note = await screen.findByTestId(`prov-note-${ID_T}`);
    expect(note.textContent).toContain('Falló la conexión. Revisa que el proveedor esté disponible');
    expect(screen.queryByText(/socket hang up|ECONNREFUSED/)).toBeNull();
    expect(screen.getByTestId(`prov-status-${ID_T}`).textContent).toBe('Sin conexión');
  });

  it('steps one level up with Escape and closes the menu first (§3.1)', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_A })],
      models: { [ID_A]: [makeModel(ID_A)] },
    });
    renderCategory(client);
    await openDetail(ID_A);
    // Model level → provider level.
    fireEvent.click(screen.getByTestId(`prov-model-${ID_A}-qwen4`));
    await screen.findByTestId(`prov-model-detail-${ID_A}-qwen4`);
    fireEvent.keyDown(window, { key: 'Escape' });
    await screen.findByTestId(`prov-detail-${ID_A}`);
    // Menu open → Escape closes the menu, stays in the detail.
    await openMore(ID_A);
    fireEvent.keyDown(screen.getByTestId('menu-pop'), { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('menu-pop')).toBeNull();
    });
    expect(screen.getByTestId(`prov-detail-${ID_A}`)).toBeTruthy();
    // Detail level → list.
    fireEvent.keyDown(window, { key: 'Escape' });
    await screen.findByTestId(`prov-${ID_A}`);
    // List level → Escape belongs to the modal, the level does not change.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId(`prov-${ID_A}`)).toBeTruthy();
  });

  it('opens the model detail with discovered info and default selection (§3.5)', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_A })],
      models: {
        [ID_A]: [
          makeModel(ID_A, {
            id: 'gpt-x',
            displayName: 'GPT X',
            contextWindow: null,
            maxOutputTokens: null,
            capabilities: [],
          }),
        ],
      },
    });
    const { onSelectedModelChange } = renderCategory(client);
    await openDetail(ID_A);
    // Row sub-line omits null values (§3.4).
    expect(screen.getByTestId(`prov-model-${ID_A}-gpt-x`).textContent).toBe('GPT Xgpt-x');
    fireEvent.click(screen.getByTestId(`prov-model-${ID_A}-gpt-x`));
    await screen.findByTestId(`prov-model-detail-${ID_A}-gpt-x`);
    const detail = screen.getByTestId(`prov-model-detail-${ID_A}-gpt-x`);
    // Unknown values show the localized "not informed" text.
    expect(detail.textContent).toContain('Ventana de contexto');
    expect(detail.textContent).toContain('No informado');
    expect(detail.textContent).toContain('Fuente');
    expect(detail.textContent).toContain('API del proveedor');
    // Capability chips come from the discovered capabilities.
    expect(detail.querySelectorAll('.tag.cap')).toHaveLength(0);
    // §3.5: "use as default" writes the global default through the prop.
    fireEvent.click(screen.getByTestId('prov-use-default'));
    expect(onSelectedModelChange).toHaveBeenCalledWith({ providerId: ID_A, modelId: 'gpt-x' });
    await screen.findByTestId('prov-status');
    expect(screen.getByTestId('prov-status').textContent).toBe('Modelo predeterminado guardado.');
  });
});
