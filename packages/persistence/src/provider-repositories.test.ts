import { describe, expect, it } from 'vitest';
import {
  createSqlDriver,
  CredentialRepository,
  migrate,
  ModelRepository,
  ProviderRepository,
  SecretRepository,
  type SqlDriver,
} from './index';
import type { ModelInfo } from '@cas/protocol';

interface Ctx {
  driver: SqlDriver;
  providers: ProviderRepository;
  models: ModelRepository;
  credentials: CredentialRepository;
  secrets: SecretRepository;
}

async function setup(): Promise<Ctx> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  return {
    driver,
    providers: new ProviderRepository(driver),
    models: new ModelRepository(driver),
    credentials: new CredentialRepository(driver),
    secrets: new SecretRepository(driver),
  };
}

function modelInfo(id: string, overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    displayName: id.toUpperCase(),
    contextWindow: 32_000,
    maxOutputTokens: 4_096,
    capabilities: ['streaming', 'reasoning'],
    source: 'provider_api',
    ...overrides,
  };
}

describe('ProviderRepository', () => {
  it('creates a provider with defaults and no credential', async () => {
    const { driver, providers } = await setup();
    try {
      const provider = providers.create({
        kind: 'openai-compatible',
        name: 'Basalt',
        location: 'local',
        baseUrl: 'http://127.0.0.1:8080/v1',
      });
      expect(provider.id).toMatch(/^prv_/);
      expect(provider.kind).toBe('openai-compatible');
      expect(provider.enabled).toBe(true);
      expect(provider.credentialId).toBeNull();
      expect(provider.credentialHint).toBeNull();
      expect(provider.settings).toEqual({});
      expect(providers.list()).toHaveLength(1);
    } finally {
      driver.close();
    }
  });

  it('round-trips settings via getSettings', async () => {
    const { driver, providers } = await setup();
    try {
      const provider = providers.create({
        kind: 'anthropic',
        name: 'Anthropic',
        location: 'cloud',
        baseUrl: 'https://api.anthropic.com',
        settings: { maxOutputTokens: 8_192, temperature: 0.7 },
      });
      expect(providers.getSettings(provider.id)).toEqual({ maxOutputTokens: 8_192, temperature: 0.7 });
      // The DTO carries the settings so the settings UI can prefill honestly.
      expect(provider.settings).toEqual({ maxOutputTokens: 8_192, temperature: 0.7 });
    } finally {
      driver.close();
    }
  });

  it('rejects invalid base URLs (relative, non-http, embedded creds, query, fragment)', async () => {
    const { driver, providers } = await setup();
    try {
      const invalid = ['not-a-url', 'ftp://example.com', 'http://user:pass@example.com', 'https://x.com?v=1', 'https://x.com#f'];
      for (const baseUrl of invalid) {
        let caught: unknown;
        try {
          providers.create({ kind: 'openai', name: 'X', location: 'cloud', baseUrl });
        } catch (error) {
          caught = error;
        }
        expect(caught, `expected rejection for ${baseUrl}`).toBeDefined();
      }
      expect(providers.list()).toHaveLength(0);
    } finally {
      driver.close();
    }
  });

  it('updates fields and toggles enabled', async () => {
    const { driver, providers } = await setup();
    try {
      const provider = providers.create({ kind: 'openai', name: 'Old', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      const updated = providers.update(provider.id, { name: 'New', enabled: false, baseUrl: 'https://api.openai.com/v2' });
      expect(updated.name).toBe('New');
      expect(updated.enabled).toBe(false);
      expect(updated.baseUrl).toBe('https://api.openai.com/v2');
    } finally {
      driver.close();
    }
  });

  it('joins the credential hint onto the provider DTO', async () => {
    const { driver, providers, credentials, secrets } = await setup();
    try {
      const cred = credentials.create({ kind: 'api_key', providerKind: 'openai', hint: 'abcd', secretRef: 'secret_1' });
      secrets.put('secret_1', 'CIPHERTEXT');
      const provider = providers.create({
        kind: 'openai',
        name: 'OpenAI',
        location: 'cloud',
        baseUrl: 'https://api.openai.com/v1',
        credentialId: cred.id,
      });
      expect(provider.credentialId).toBe(cred.id);
      expect(provider.credentialHint).toBe('abcd');
    } finally {
      driver.close();
    }
  });

  it('deletes a provider and cascades its models', async () => {
    const { driver, providers, models } = await setup();
    try {
      const provider = providers.create({ kind: 'openai', name: 'X', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      models.upsert({ providerId: provider.id, model: modelInfo('gpt') });
      expect(models.list(provider.id)).toHaveLength(1);
      providers.delete(provider.id);
      expect(providers.get(provider.id)).toBeNull();
      expect(models.list(provider.id)).toHaveLength(0);
    } finally {
      driver.close();
    }
  });
});

describe('ModelRepository', () => {
  it('upserts, lists and gets models', async () => {
    const { driver, providers, models } = await setup();
    try {
      const provider = providers.create({ kind: 'openai-compatible', name: 'B', location: 'local', baseUrl: 'http://127.0.0.1:8080/v1' });
      models.upsert({ providerId: provider.id, model: modelInfo('qwen4') });
      models.upsert({ providerId: provider.id, model: modelInfo('llama3') });
      expect(models.list(provider.id).map((m) => m.id)).toEqual(['llama3', 'qwen4']);
      const got = models.get(provider.id, 'qwen4');
      expect(got?.displayName).toBe('QWEN4');
      expect(got?.contextWindowOverride).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('preserves overrides on a re-upsert without new overrides', async () => {
    const { driver, providers, models } = await setup();
    try {
      const provider = providers.create({ kind: 'openai', name: 'X', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      models.upsert({ providerId: provider.id, model: modelInfo('gpt'), overrides: { contextWindow: 128_000 } });
      expect(models.get(provider.id, 'gpt')?.contextWindowOverride).toBe(128_000);
      // Re-discovery without overrides keeps the user override.
      models.upsert({ providerId: provider.id, model: modelInfo('gpt', { contextWindow: 200_000 }) });
      const got = models.get(provider.id, 'gpt');
      expect(got?.contextWindow).toBe(200_000);
      expect(got?.contextWindowOverride).toBe(128_000);
    } finally {
      driver.close();
    }
  });

  it('deletes stale models on refresh', async () => {
    const { driver, providers, models } = await setup();
    try {
      const provider = providers.create({ kind: 'openai', name: 'X', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      models.upsert({ providerId: provider.id, model: modelInfo('keep') });
      models.upsert({ providerId: provider.id, model: modelInfo('drop') });
      models.deleteStale(provider.id, ['keep']);
      expect(models.list(provider.id).map((m) => m.id)).toEqual(['keep']);
    } finally {
      driver.close();
    }
  });

  it('sets and clears user overrides', async () => {
    const { driver, providers, models } = await setup();
    try {
      const provider = providers.create({ kind: 'openai', name: 'X', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      models.upsert({ providerId: provider.id, model: modelInfo('gpt') });
      models.setOverrides(provider.id, 'gpt', { maxOutputTokens: 1_024 });
      expect(models.get(provider.id, 'gpt')?.maxOutputTokensOverride).toBe(1_024);
      models.setOverrides(provider.id, 'gpt', null);
      expect(models.get(provider.id, 'gpt')?.maxOutputTokensOverride).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('round-trips the reasoning effort override (MOD-01)', async () => {
    const { driver, providers, models } = await setup();
    try {
      const provider = providers.create({ kind: 'openai', name: 'X', location: 'cloud', baseUrl: 'https://api.openai.com/v1' });
      models.upsert({ providerId: provider.id, model: modelInfo('gpt') });
      models.setOverrides(provider.id, 'gpt', { reasoningEffort: 'medium' });
      expect(models.get(provider.id, 'gpt')?.reasoningEffortOverride).toBe('medium');
      // An unknown level is dropped rather than persisted.
      models.setOverrides(provider.id, 'gpt', { reasoningEffort: 'turbo' as never });
      expect(models.get(provider.id, 'gpt')?.reasoningEffortOverride).toBeNull();
      models.setOverrides(provider.id, 'gpt', null);
      expect(models.get(provider.id, 'gpt')?.reasoningEffortOverride).toBeNull();
    } finally {
      driver.close();
    }
  });
});

describe('CredentialRepository + SecretRepository', () => {
  it('round-trips an encrypted secret and never stores plaintext', async () => {
    const { driver, secrets } = await setup();
    try {
      secrets.put('secret_1', 'DPAPI_CIPHERTEXT_BLOB');
      expect(secrets.get('secret_1')).toBe('DPAPI_CIPHERTEXT_BLOB');
      const row = driver.get<{ ciphertext: string }>('SELECT ciphertext FROM secrets WHERE ref = ?', ['secret_1']);
      expect(row?.ciphertext).toBe('DPAPI_CIPHERTEXT_BLOB');
    } finally {
      driver.close();
    }
  });

  it('deletes a credential together with its secret blob', async () => {
    const { driver, credentials, secrets } = await setup();
    try {
      const cred = credentials.create({ kind: 'api_key', providerKind: 'openai', hint: 'wxyz', secretRef: 'secret_2' });
      secrets.put('secret_2', 'BLOB');
      expect(secrets.get('secret_2')).toBe('BLOB');
      credentials.delete(cred.id);
      expect(credentials.get(cred.id)).toBeNull();
      expect(secrets.get('secret_2')).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('rejects a hint that is not exactly 4 characters', async () => {
    const { driver, credentials } = await setup();
    try {
      let caught: unknown;
      try {
        credentials.create({ kind: 'api_key', providerKind: 'openai', hint: 'abc', secretRef: 's' });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeDefined();
    } finally {
      driver.close();
    }
  });

  it('tracks last-used timestamp', async () => {
    const { driver, credentials } = await setup();
    try {
      const cred = credentials.create({ kind: 'api_key', providerKind: 'openai', hint: '1234', secretRef: 's3' });
      expect(credentials.get(cred.id)?.lastUsedAt).toBeNull();
      credentials.touchLastUsed(cred.id, Date.now());
      expect(credentials.get(cred.id)?.lastUsedAt).not.toBeNull();
    } finally {
      driver.close();
    }
  });
});