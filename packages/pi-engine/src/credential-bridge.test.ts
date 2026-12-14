import { describe, expect, it, vi } from 'vitest';
import { createCredentialStore } from './credential-bridge';
import type { CredentialStoreOptions } from './types';

function makeOptions(overrides: Partial<CredentialStoreOptions> = {}): CredentialStoreOptions {
  return {
    resolveSecret: async () => undefined,
    lookupCredential: () => null,
    providerIds: () => [],
    ...overrides,
  };
}

describe('credential store read', () => {
  it('resolves the plaintext key from the CAS secret store on demand', async () => {
    const resolveSecret = vi.fn(async () => 'sk-secret');
    const store = createCredentialStore(
      makeOptions({ resolveSecret, lookupCredential: () => 'cred_1' }),
    );
    const credential = await store.read('prov_1');
    expect(credential).toEqual({ type: 'api_key', key: 'sk-secret' });
    expect(resolveSecret).toHaveBeenCalledWith('cred_1');
  });

  it('returns undefined when the provider carries no credential', async () => {
    const resolveSecret = vi.fn(async () => 'sk-secret');
    const store = createCredentialStore(makeOptions({ resolveSecret, lookupCredential: () => null }));
    expect(await store.read('prov_1')).toBeUndefined();
    expect(resolveSecret).not.toHaveBeenCalled();
  });

  it('returns undefined when the stored secret is empty', async () => {
    const store = createCredentialStore(
      makeOptions({ resolveSecret: async () => '', lookupCredential: () => 'cred_1' }),
    );
    expect(await store.read('prov_1')).toBeUndefined();
  });

  it('returns undefined when the signal is already aborted (no secret read)', async () => {
    const resolveSecret = vi.fn(async () => 'sk-secret');
    const store = createCredentialStore(
      makeOptions({ resolveSecret, lookupCredential: () => 'cred_1' }),
    );
    const controller = new AbortController();
    controller.abort();
    expect(await store.read('prov_1', { signal: controller.signal })).toBeUndefined();
    expect(resolveSecret).not.toHaveBeenCalled();
  });
});

describe('credential store list', () => {
  it('lists metadata only for providers that carry a credential, never the key', async () => {
    const store = createCredentialStore(
      makeOptions({
        resolveSecret: async () => 'sk-secret',
        lookupCredential: (id) => (id === 'prov_2' ? 'cred_2' : null),
        providerIds: () => ['prov_1', 'prov_2', 'prov_3'],
      }),
    );
    const listed = await store.list();
    expect(listed).toEqual([{ providerId: 'prov_2', type: 'api_key' }]);
  });

  it('stops early when the signal is aborted', async () => {
    const controller = new AbortController();
    const store = createCredentialStore(
      makeOptions({
        lookupCredential: (id) => (id === 'prov_1' ? 'cred_1' : null),
        providerIds: () => ['prov_1', 'prov_2'],
      }),
    );
    controller.abort();
    expect(await store.list({ signal: controller.signal })).toEqual([]);
  });
});

describe('credential store modify', () => {
  it('runs the caller function against the current value and never persists', async () => {
    const store = createCredentialStore(
      makeOptions({ resolveSecret: async () => 'sk-current', lookupCredential: () => 'cred_1' }),
    );
    const result = await store.modify('prov_1', async (current) => ({
      type: 'api_key' as const,
      key: current?.key === 'sk-current' ? 'sk-changed' : 'sk-none',
    }));
    // The change is returned but inert: a subsequent read still gives the CAS value.
    expect(result).toEqual({ type: 'api_key', key: 'sk-changed' });
    expect(await store.read('prov_1')).toEqual({ type: 'api_key', key: 'sk-current' });
  });

  it('passes undefined when there is no current credential', async () => {
    const store = createCredentialStore(makeOptions({ lookupCredential: () => null }));
    let seen: unknown = 'not-called';
    await store.modify('prov_1', async (current) => {
      seen = current;
      return undefined;
    });
    expect(seen).toBeUndefined();
  });
});

describe('credential store delete', () => {
  it('is a no-op: CAS removes credentials through its own repository', async () => {
    const store = createCredentialStore(makeOptions());
    await expect(store.delete('prov_1')).resolves.toBeUndefined();
  });
});
