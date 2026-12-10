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
const ID_M = provId('M');
const ID_C = provId('C');
const ID_D = provId('D');
const ID_X = provId('X');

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
} = {}) {
  const state = {
    providers: initial.providers ? initial.providers.map((provider) => ({ ...provider })) : [],
    models: initial.models ? { ...initial.models } : {},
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

function renderCategory(client: ProvidersClient | null) {
  const result = render(
    <I18nextProvider i18n={i18n}>
      <ProvidersCategory client={client} />
    </I18nextProvider>,
  );
  return result;
}

function upsertCalls(calls: FakeCall[]): Record<string, unknown>[] {
  return calls
    .filter((call) => call.method === PROVIDERS_UPSERT_METHOD)
    .map((call) => call.params as Record<string, unknown>);
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ProvidersCategory', () => {
  it('reports the missing core connection honestly when there is no client', () => {
    renderCategory(null);
    expect(screen.getByTestId('providers-category')).toBeTruthy();
    expect(screen.getByText('Sin conexión con el servicio principal.')).toBeTruthy();
  });

  it('announces the empty list and offers the add action', async () => {
    const { client } = createFakeClient();
    renderCategory(client);
    await screen.findByTestId('prov-empty-list');
    expect(screen.getByTestId('prov-add').textContent).toContain('Añadir proveedor');
  });

  it('lists providers with kind, location, url and credential hint', async () => {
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
    });
    renderCategory(client);
    await screen.findByTestId(`prov-${ID_A}`);
    expect(screen.getByTestId(`prov-${ID_A}`).textContent).toContain('Basalt');
    expect(screen.getByTestId(`prov-${ID_A}`).textContent).toContain('OpenAI-compatible');
    expect(screen.getByTestId(`prov-${ID_A}`).textContent).toContain('····wxyz');
    // Disabled provider shows its badge and the "disabled" toggle state.
    expect(screen.getByTestId(`prov-badge-${ID_B}`).textContent).toBe('Inactivo');
    expect(screen.getByTestId(`prov-toggle-${ID_B}`).textContent).toBe('Inactivo');
  });

  it('offers only the three R1-configurable provider kinds', async () => {
    const { client } = createFakeClient();
    renderCategory(client);
    await screen.findByTestId('prov-add');
    fireEvent.click(screen.getByTestId('prov-add'));
    const kind = screen.getByTestId('prov-kind') as HTMLSelectElement;
    expect(Array.from(kind.options).map((option) => option.value)).toEqual([
      'openai-compatible',
      'anthropic',
      'openai',
    ]);
  });

  it('requires a name before saving', async () => {
    const { client, calls } = createFakeClient();
    renderCategory(client);
    await screen.findByTestId('prov-add');
    fireEvent.click(screen.getByTestId('prov-add'));
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'http://x.com/v1' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    expect(screen.getByTestId('prov-form-error').textContent).toBe('El nombre del proveedor es obligatorio.');
    expect(upsertCalls(calls)).toHaveLength(0);
  });

  it('rejects an invalid base URL', async () => {
    const { client, calls } = createFakeClient();
    renderCategory(client);
    await screen.findByTestId('prov-add');
    fireEvent.click(screen.getByTestId('prov-add'));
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
    await screen.findByTestId('prov-add');
    fireEvent.click(screen.getByTestId('prov-add'));
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'http://x.com/v1' } });
    fireEvent.change(screen.getByTestId('prov-temperature'), { target: { value: '5' } });
    fireEvent.submit(screen.getByTestId('prov-form'));
    expect(screen.getByTestId('prov-form-error').textContent).toBe(
      'Revisa los valores: tokens enteros positivos y temperatura entre 0 y 2.',
    );
    expect(upsertCalls(calls)).toHaveLength(0);
  });

  it('creates a provider and reloads the list', async () => {
    const { client, calls } = createFakeClient();
    renderCategory(client);
    await screen.findByTestId('prov-add');
    fireEvent.click(screen.getByTestId('prov-add'));
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'Mi proveedor' } });
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'http://localhost:1234/v1' } });
    fireEvent.change(screen.getByTestId('prov-max-output'), { target: { value: '4096' } });
    fireEvent.submit(screen.getByTestId('prov-form'));

    await screen.findByText('Mi proveedor');
    const upserts = upsertCalls(calls);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      kind: 'openai-compatible',
      name: 'Mi proveedor',
      location: 'local',
      baseUrl: 'http://localhost:1234/v1',
      enabled: true,
      settings: { maxOutputTokens: 4096 },
    });
    expect(calls.some((call) => call.method === PROVIDERS_SET_CREDENTIAL_METHOD)).toBe(false);
  });

  it('stores the API key once and never shows the secret again', async () => {
    const { client, calls } = createFakeClient();
    const { container } = renderCategory(client);
    await screen.findByTestId('prov-add');
    fireEvent.click(screen.getByTestId('prov-add'));
    const keyInput = screen.getByTestId('prov-api-key') as HTMLInputElement;
    expect(keyInput.type).toBe('password');
    fireEvent.change(screen.getByTestId('prov-name'), { target: { value: 'Secure' } });
    fireEvent.change(screen.getByTestId('prov-base-url'), { target: { value: 'https://api.example.com/v1' } });
    fireEvent.change(keyInput, { target: { value: 'sk-secret-123' } });
    fireEvent.submit(screen.getByTestId('prov-form'));

    await screen.findByText('Secure');
    const setCred = calls.find((call) => call.method === PROVIDERS_SET_CREDENTIAL_METHOD);
    expect(setCred).toBeDefined();
    expect((setCred?.params as { apiKey: string }).apiKey).toBe('sk-secret-123');
    expect(screen.getByTestId('prov-status').textContent).toBe('Clave guardada ····wxyz');
    // The plaintext key is gone from the DOM once the form closes.
    expect(container.textContent).not.toContain('sk-secret-123');
  });

  it('prefills the edit form from the provider DTO including settings', async () => {
    const { client } = createFakeClient({
      providers: [
        makeProvider({
          id: ID_E,
          name: 'Editor',
          baseUrl: 'https://api.openai.com/v1',
          settings: { maxOutputTokens: 8192, temperature: 0.7 },
        }),
      ],
    });
    renderCategory(client);
    await screen.findByTestId(`prov-edit-${ID_E}`);
    fireEvent.click(screen.getByTestId(`prov-edit-${ID_E}`));
    expect((screen.getByTestId('prov-name') as HTMLInputElement).value).toBe('Editor');
    expect((screen.getByTestId('prov-base-url') as HTMLInputElement).value).toBe('https://api.openai.com/v1');
    expect((screen.getByTestId('prov-max-output') as HTMLInputElement).value).toBe('8192');
    expect((screen.getByTestId('prov-temperature') as HTMLInputElement).value).toBe('0.7');
  });

  it('toggles enabled without touching the stored settings', async () => {
    const { client, calls } = createFakeClient({
      providers: [makeProvider({ id: ID_T, name: 'Toggle', settings: { maxOutputTokens: 2048 }, enabled: true })],
    });
    renderCategory(client);
    await screen.findByTestId(`prov-toggle-${ID_T}`);
    fireEvent.click(screen.getByTestId(`prov-toggle-${ID_T}`));

    await waitFor(() => {
      expect(screen.getByTestId(`prov-badge-${ID_T}`).textContent).toBe('Inactivo');
    });
    const toggleCalls = upsertCalls(calls);
    const toggleUpsert = toggleCalls[toggleCalls.length - 1];
    expect(toggleUpsert).toMatchObject({ id: ID_T, enabled: false });
    // PATCH semantics: the toggle omits settings so they survive.
    expect(toggleUpsert).not.toHaveProperty('settings');
  });

  it('reports a successful connection probe', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_H, name: 'Healthy' })],
      health: { ok: true, latencyMs: 42, modelsFound: 2 },
    });
    renderCategory(client);
    await screen.findByTestId(`prov-test-${ID_H}`);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_H}`));
    await screen.findByText('Conexión correcta · 42 ms · 2 modelos');
  });

  it('reports a failed connection probe with its detail', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_H, name: 'Sick' })],
      health: { ok: false, detail: 'auth failed' },
    });
    renderCategory(client);
    await screen.findByTestId(`prov-test-${ID_H}`);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_H}`));
    await screen.findByText('Falló la conexión: auth failed');
  });

  it('discovers and lists models for a provider', async () => {
    const { client } = createFakeClient({ providers: [makeProvider({ id: ID_M, name: 'Models' })] });
    renderCategory(client);
    await screen.findByTestId(`prov-discover-${ID_M}`);
    fireEvent.click(screen.getByTestId(`prov-discover-${ID_M}`));
    await screen.findByText('Llama 3');
  });

  it('removes a credential and reflects the empty hint', async () => {
    const { client } = createFakeClient({
      providers: [makeProvider({ id: ID_C, name: 'Cred', credentialId: CRED_1, credentialHint: 'wxyz' })],
    });
    renderCategory(client);
    await screen.findByTestId(`prov-rmcred-${ID_C}`);
    fireEvent.click(screen.getByTestId(`prov-rmcred-${ID_C}`));
    await waitFor(() => {
      expect(screen.getByTestId(`prov-cred-${ID_C}`).textContent).toBe('Sin credencial');
    });
  });

  it('deletes a provider only after confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    confirm.mockReturnValue(false);
    const { client, calls } = createFakeClient({ providers: [makeProvider({ id: ID_D, name: 'Doomed' })] });
    renderCategory(client);
    await screen.findByTestId(`prov-delete-${ID_D}`);
    fireEvent.click(screen.getByTestId(`prov-delete-${ID_D}`));
    expect(calls.some((call) => call.method === PROVIDERS_DELETE_METHOD)).toBe(false);

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByTestId(`prov-delete-${ID_D}`));
    await screen.findByTestId('prov-empty-list');
    expect(calls.some((call) => call.method === PROVIDERS_DELETE_METHOD)).toBe(true);
  });

  it('surfaces a core-host failure as an operation error', async () => {
    const { client } = createFakeClient({ providers: [makeProvider({ id: ID_X, name: 'Boom' })] });
    // Make the test probe reject to exercise the error path.
    const failing: ProvidersClient = {
      request: async (method, params) => {
        if (method === PROVIDERS_TEST_METHOD) {
          throw new Error('socket hang up');
        }
        return client.request(method, params);
      },
    };
    renderCategory(failing);
    await screen.findByTestId(`prov-test-${ID_X}`);
    fireEvent.click(screen.getByTestId(`prov-test-${ID_X}`));
    await screen.findByText('La operación falló: socket hang up');
  });
});