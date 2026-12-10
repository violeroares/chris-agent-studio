import { CREDENTIAL_TRANSPORT_MESSAGE, DomainError, isSecureEndpoint } from '@cas/protocol';

/**
 * Transport guard for authenticated adapters (R1-UX.1 audit P1). An adapter
 * configured with an API key must never send it over plaintext HTTP to a
 * non-loopback endpoint. Enforced at construction (defense in depth on top
 * of the registry/composition checks): a hostile or misconfigured binding
 * fails fast with a typed, CAS-generated message instead of leaking the key.
 *
 * Loopback HTTP stays allowed (local engines such as Basalt on 127.0.0.1 —
 * R1 manual validation compatibility). Unauthenticated adapters are not
 * restricted: there is no credential to protect.
 */
export function assertCredentialTransport(baseUrl: string, hasApiKey: boolean): void {
  if (!hasApiKey) {
    return;
  }
  if (!isSecureEndpoint(baseUrl)) {
    throw new DomainError('PERMISSION_DENIED', CREDENTIAL_TRANSPORT_MESSAGE, {
      retryable: false,
    });
  }
}