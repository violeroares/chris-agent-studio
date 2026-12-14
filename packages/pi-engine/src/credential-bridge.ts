import type { CredentialStoreLike, CredentialStoreOptions, PiCredential, PiCredentialInfo } from './types';

/**
 * CAS-backed Pi credential store (ADR-111 §6). Pi resolves a provider's API key
 * on demand through this store; the plaintext comes from CAS's
 * SecretStore/SecretBroker and is handed straight to the provider request. No
 * key is ever written to disk by Pi, logged, or returned across IPC (SEGURIDAD).
 *
 * CAS owns credential writes (providers.setCredential / removeCredential), so
 * `modify` is a read-through that never persists and `delete` is a no-op: Pi's
 * login/logout flows are not used by CAS.
 */
export function createCredentialStore(options: CredentialStoreOptions): CredentialStoreLike {
  const { resolveSecret, lookupCredential, providerIds } = options;

  async function readCredential(providerId: string, signal?: AbortSignal): Promise<PiCredential | undefined> {
    const credentialId = lookupCredential(providerId);
    if (credentialId === null)
      return options.anonymous?.(providerId) && !signal?.aborted
        ? { type: 'api_key', key: 'cas-anonymous-local' }
        : undefined;
    if (signal?.aborted === true) return undefined;
    const key = await resolveSecret(credentialId);
    if (key === undefined || key === '') return undefined;
    return { type: 'api_key', key };
  }

  const store: CredentialStoreLike = {
    async read(providerId, opts) {
      return readCredential(providerId, opts?.signal);
    },
    async list(opts) {
      // Metadata only: which providers carry a credential. Never the key.
      const result: PiCredentialInfo[] = [];
      for (const providerId of providerIds()) {
        if (opts?.signal?.aborted === true) break;
        if (lookupCredential(providerId) !== null) {
          result.push({ providerId, type: 'api_key' });
        }
      }
      return result;
    },
    async modify(providerId, fn, opts) {
      // CAS is the source of truth for credentials; Pi never persists here. Run
      // the caller's function against the current value and return its result
      // without storing it, so any transient Pi-side change is inert.
      const current = await readCredential(providerId, opts?.signal);
      return fn(current);
    },
    async delete() {
      // CAS removes credentials through its own repository; nothing to do here.
    },
  };
  return store;
}
