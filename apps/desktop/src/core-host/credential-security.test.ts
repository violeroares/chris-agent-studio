import { describe, expect, it } from 'vitest';
import { createSqlDriver, migrate, type SqlDriver } from '@cas/persistence';
import {
  PROVIDERS_LIST_METHOD,
  PROVIDERS_SET_CREDENTIAL_METHOD,
  PROVIDERS_UPSERT_METHOD,
  type ProviderDTO,
} from '@cas/protocol';
import type { SecretChannel } from '../shared/secrets';
import { createCoreHostServices, type CoreHostServices } from './composition';

/**
 * R1-UX.1 audit P1 (credential transport): composition-level guards.
 * - setCredential refuses plaintext non-loopback endpoints (HTTPS anywhere,
 *   loopback HTTP for local engines such as Basalt).
 * - providers.upsert never reuses a stored credential when the adapter kind
 *   or the endpoint origin changes: the credential is unlinked and deleted
 *   in the same transaction; the user must re-link it for the new destination.
 * All keys in this file are fictitious; the fake channel never leaves the
 * process and no real credential or personal database is touched.
 */

interface Harness {
  driver: SqlDriver;
  services: CoreHostServices;
  encryptCalls: string[];
}

function createFakeChannel(): SecretChannel & { encryptCalls: string[] } {
  const store = new Map<string, string>();
  const encryptCalls: string[] = [];
  return {
    encryptCalls,
    async encrypt(plaintext: string): Promise<string> {
      encryptCalls.push(plaintext);
      const ref = `enc-${String(store.size + 1)}`;
      store.set(ref, plaintext);
      return ref;
    },
    async decrypt(ciphertext: string): Promise<string> {
      const value = store.get(ciphertext);
      if (value === undefined) {
        throw new Error('secret decryption failed');
      }
      return value;
    },
    close(): void {},
  };
}

async function createHarness(waitForEncryption?: () => Promise<void>): Promise<Harness> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const channel = createFakeChannel();
  const services = createCoreHostServices({ driver, secretChannel: {
    ...channel,
    encrypt: async (key) => {
      await waitForEncryption?.();
      return channel.encrypt(key);
    },
  } });
  return { driver, services, encryptCalls: channel.encryptCalls };
}

function call<T>(services: CoreHostServices, method: string, params: unknown = {}): T {
  const handler = services.handlers[method];
  if (handler === undefined) {
    throw new Error(`handler "${method}" is not registered`);
  }
  return handler(params) as T;
}

async function callAsync<T>(
  services: CoreHostServices,
  method: string,
  params: unknown = {},
): Promise<T> {
  const handler = services.handlers[method];
  if (handler === undefined) {
    throw new Error(`handler "${method}" is not registered`);
  }
  return (await handler(params)) as T;
}

const UPSERT_DEFAULTS = {
  kind: 'openai-compatible',
  name: 'Basalt',
  location: 'local',
  baseUrl: 'http://127.0.0.1:8080/v1',
};

type UpsertOverrides = Partial<typeof UPSERT_DEFAULTS> & { id?: string; enabled?: boolean };

function upsert(services: CoreHostServices, overrides: UpsertOverrides = {}): ProviderDTO {
  const result = call<{ provider: ProviderDTO }>(services, PROVIDERS_UPSERT_METHOD, {
    ...UPSERT_DEFAULTS,
    ...overrides,
  });
  return result.provider;
}

async function withCredential(
  harness: Harness,
  providerId: string,
  apiKey = 'sk-fake-credential-1234',
): Promise<string> {
  const result = await callAsync<{ credentialId: string }>(
    harness.services,
    PROVIDERS_SET_CREDENTIAL_METHOD,
    { providerId, apiKey },
  );
  return result.credentialId;
}

function credentialRow(harness: Harness, credentialId: string): unknown {
  return harness.driver.get('SELECT id FROM credentials WHERE id = ?', [credentialId]);
}

function secretBlob(harness: Harness, credentialId: string): unknown {
  return harness.driver.get(
    'SELECT ref FROM secrets WHERE ref = (SELECT secret_ref FROM credentials WHERE id = ?)',
    [credentialId],
  );
}

function listedProvider(harness: Harness, providerId: string): ProviderDTO {
  const result = call<{ providers: ProviderDTO[] }>(harness.services, PROVIDERS_LIST_METHOD);
  const found = result.providers.find((provider) => provider.id === providerId);
  if (found === undefined) {
    throw new Error(`provider "${providerId}" is not listed`);
  }
  return found;
}

describe('setCredential transport guard (R1-UX.1 audit P1)', () => {
  it('refuses a credential for a plaintext non-loopback endpoint', async () => {
    const harness = await createHarness();
    try {
      const provider = upsert(harness.services, {
        baseUrl: 'http://10.0.0.5:8080/v1',
        location: 'remote-server',
      });
      await expect(
        callAsync(harness.services, PROVIDERS_SET_CREDENTIAL_METHOD, {
          providerId: provider.id,
          apiKey: 'sk-fake-should-not-store',
        }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      // Nothing was encrypted, stored or linked.
      expect(harness.encryptCalls).toHaveLength(0);
      expect(listedProvider(harness, provider.id).credentialId).toBeNull();
      expect(harness.driver.all('SELECT id FROM credentials')).toHaveLength(0);
    } finally {
      harness.driver.close();
    }
  });

  it('accepts HTTPS endpoints and plaintext loopback endpoints', async () => {
    const harness = await createHarness();
    try {
      const cloud = upsert(harness.services, {
        kind: 'anthropic',
        name: 'Cloud',
        location: 'cloud',
        baseUrl: 'https://api.anthropic.com/v1',
      });
      const cloudCredential = await withCredential(harness, cloud.id, 'sk-fake-cloud');
      expect(listedProvider(harness, cloud.id).credentialId).toBe(cloudCredential);

      const local = upsert(harness.services, {});
      const localCredential = await withCredential(harness, local.id, 'sk-fake-local');
      expect(listedProvider(harness, local.id).credentialId).toBe(localCredential);
      expect(harness.encryptCalls).toEqual(['sk-fake-cloud', 'sk-fake-local']);
    } finally {
      harness.driver.close();
    }
  });
});

describe('upsert credential relinking (R1-UX.1 audit P1)', () => {
  it('unlinks and deletes the credential when the endpoint origin changes', async () => {
    const harness = await createHarness();
    try {
      const provider = upsert(harness.services, {});
      const credentialId = await withCredential(harness, provider.id);
      const updated = upsert(harness.services, {
        id: provider.id,
        baseUrl: 'http://127.0.0.1:9090/v1',
      });
      expect(updated.credentialId).toBeNull();
      expect(credentialRow(harness, credentialId)).toBeUndefined();
      expect(secretBlob(harness, credentialId)).toBeUndefined();
    } finally {
      harness.driver.close();
    }
  });

  it('unlinks and deletes the credential when the adapter kind changes', async () => {
    const harness = await createHarness();
    try {
      const provider = upsert(harness.services, {});
      const credentialId = await withCredential(harness, provider.id);
      const updated = upsert(harness.services, {
        id: provider.id,
        kind: 'anthropic',
        location: 'cloud',
      });
      expect(updated.credentialId).toBeNull();
      expect(credentialRow(harness, credentialId)).toBeUndefined();
      expect(secretBlob(harness, credentialId)).toBeUndefined();
    } finally {
      harness.driver.close();
    }
  });

  it('unlinks when only the scheme changes (the origin includes the scheme)', async () => {
    const harness = await createHarness();
    try {
      const provider = upsert(harness.services, {});
      const credentialId = await withCredential(harness, provider.id);
      const updated = upsert(harness.services, {
        id: provider.id,
        baseUrl: 'https://127.0.0.1:8080/v1',
      });
      expect(updated.credentialId).toBeNull();
      expect(credentialRow(harness, credentialId)).toBeUndefined();
    } finally {
      harness.driver.close();
    }
  });

  it('keeps the credential for name, enabled and same-origin path edits', async () => {
    const harness = await createHarness();
    try {
      const provider = upsert(harness.services, {});
      const credentialId = await withCredential(harness, provider.id);
      const renamed = upsert(harness.services, { id: provider.id, name: 'Renamed' });
      expect(renamed.credentialId).toBe(credentialId);
      const disabled = upsert(harness.services, { id: provider.id, enabled: false });
      expect(disabled.credentialId).toBe(credentialId);
      const repathed = upsert(harness.services, {
        id: provider.id,
        baseUrl: 'http://127.0.0.1:8080/v2/chat',
      });
      expect(repathed.credentialId).toBe(credentialId);
      expect(credentialRow(harness, credentialId)).toBeDefined();
    } finally {
      harness.driver.close();
    }
  });
});
describe('credential revision races', () => {
  it.each(['origin', 'kind', 'parallel'] as const)('rejects an obsolete link after %s changes', async (change) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let pause = true;
    const harness = await createHarness(() => pause ? gate : Promise.resolve());
    try {
      const provider = upsert(harness.services);
      const stale = withCredential(harness, provider.id);
      const rejected = expect(stale).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      pause = false;
      if (change === 'parallel') {
        await withCredential(harness, provider.id, 'sk-fake-replacement-4321');
      } else {
        upsert(harness.services, { id: provider.id, ...(change === 'kind' ? { kind: 'anthropic' } : { baseUrl: 'https://example.invalid/v1' }) });
      }
      release();
      await rejected;
      const rows = change === 'parallel' ? 1 : 0;
      expect(harness.driver.all('SELECT id FROM credentials')).toHaveLength(rows);
      expect(harness.driver.all('SELECT ref FROM secrets')).toHaveLength(rows);
    } finally {
      harness.services.dispose();
      harness.driver.close();
    }
  });
});
