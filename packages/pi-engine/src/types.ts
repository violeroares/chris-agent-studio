import type { ProviderKind } from '@cas/protocol';

/**
 * Plain-data bridge types shared by the `@cas/pi-engine` modules. Everything
 * CAS-specific arrives through these shapes; nothing here imports a Pi runtime
 * value, so each mapping is unit-testable offline.
 */

/** The Pi API kinds CAS maps its provider kinds onto (ADR-111 §6). */
export type PiApiKind = 'openai-completions' | 'openai-responses' | 'anthropic-messages';

/** Per-million-token cost rates. CAS does not track prices; local engines are 0. */
export interface PiModelCost {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

/** One model as Pi's provider configuration describes it (plain mirror). */
export interface PiModelConfigData {
  id: string;
  name: string;
  reasoning: boolean;
  input: ('text' | 'image')[];
  contextWindow: number;
  maxTokens: number;
  cost: PiModelCost;
}

/** One provider as Pi's provider configuration describes it (plain mirror). */
export interface PiProviderConfigData {
  name: string;
  baseUrl: string;
  api: PiApiKind;
  models: PiModelConfigData[];
  /**
   * Whether the resolved API key travels as `Authorization: Bearer`. Set for
   * cloud APIs that expect it; local endpoints (Basalt, Ollama) usually do not.
   */
  readonly authHeader?: boolean;
}

/** The slice of Pi's `ModelRuntime` that CAS drives (injected, so tests fake it). */
export interface ModelRuntimeLike {
  registerProvider(providerId: string, config: PiProviderConfigData): void;
  unregisterProvider(providerId: string): void;
  getModel(providerId: string, modelId: string): unknown;
  getModels(providerId?: string): readonly unknown[];
}

/** A stored credential as Pi's auth layer reads it. */
export interface PiCredential {
  readonly type: 'api_key';
  readonly key?: string;
}

/** Non-secret metadata about a stored credential. */
export interface PiCredentialInfo {
  readonly providerId: string;
  readonly type: 'api_key';
}

/**
 * The slice of Pi's `CredentialStore` that CAS provides. Backed by CAS's
 * SecretStore/SecretBroker: `read` resolves the plaintext on demand, and no key
 * is ever written to disk by Pi (SEGURIDAD: secretos solo por SecretStore).
 */
export interface CredentialStoreLike {
  read(providerId: string, options?: { readonly signal?: AbortSignal }): Promise<PiCredential | undefined>;
  list(options?: { readonly signal?: AbortSignal }): Promise<readonly PiCredentialInfo[]>;
  /** CAS owns credential writes (providers.setCredential); Pi never persists through here. */
  modify(
    providerId: string,
    fn: (current: PiCredential | undefined) => Promise<PiCredential | undefined>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<PiCredential | undefined>;
  delete(providerId: string, options?: { readonly signal?: AbortSignal }): Promise<void>;
}

/** Resolves a CAS credential id to its plaintext key inside the Core Host. */
export type SecretResolver = (credentialId: string) => Promise<string | undefined>;

/** Maps a CAS provider id to its stored credential id (null = no credential). */
export type CredentialLookup = (providerId: string) => string | null;

/** Builds the CAS-backed Pi credential store. */
export interface CredentialStoreOptions {
  readonly resolveSecret: SecretResolver;
  readonly anonymous?: (providerId: string) => boolean;
  readonly lookupCredential: CredentialLookup;
  /** Every CAS provider id that may carry a credential (for `list`). */
  readonly providerIds: () => readonly string[];
}

/**
 * Maps a CAS provider kind onto the Pi API that really serves it. `null` means
 * the kind is not wired for inference in this build (honest failure, never a
 * simulated provider — R1-B1e parity).
 */
export function mapKindToApi(kind: ProviderKind): PiApiKind | null {
  switch (kind) {
    case 'openai':
      // CAS's `openai` kind speaks the Responses API (ADR-109).
      return 'openai-responses';
    case 'openai-compatible':
      return 'openai-completions';
    case 'anthropic':
      return 'anthropic-messages';
    case 'ollama':
    case 'llamacpp':
      // Local engines expose an OpenAI-compatible endpoint, but CAS wires only a
      // side client for them in this build; inference is not claimed.
      return null;
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}
