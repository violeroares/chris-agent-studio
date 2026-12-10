import { describe, expect, it } from 'vitest';
import {
  providerBaseUrlSchema,
  providerDtoSchema,
  providerModelSchema,
  providerSettingsObjectSchema,
  providerSettingsSchema,
  providersSetCredentialParamsSchema,
  providersUpsertParamsSchema,
} from './providers';

const PROVIDER_ID = `prv_${'0'.repeat(25)}1`;
const CREDENTIAL_ID = `cred_${'0'.repeat(25)}1`;

function providerRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: PROVIDER_ID,
    kind: 'openai-compatible',
    name: 'Basalt',
    location: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    credentialId: null,
    credentialHint: null,
    settings: {},
    enabled: true,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('providerDtoSchema', () => {
  it('requires the settings object and accepts the empty one', () => {
    const parsed = providerDtoSchema.parse(providerRow());
    expect(parsed.settings).toEqual({});
    const withoutSettings = providerRow() as Record<string, unknown>;
    delete withoutSettings['settings'];
    expect(providerDtoSchema.safeParse(withoutSettings).success).toBe(false);
  });

  it('validates configured settings values', () => {
    const parsed = providerDtoSchema.parse(
      providerRow({
        settings: { maxOutputTokens: 32_000, temperature: 0.7, reasoningBudgetTokens: 4_096 },
      }),
    );
    expect(parsed.settings).toEqual({
      maxOutputTokens: 32_000,
      temperature: 0.7,
      reasoningBudgetTokens: 4_096,
    });
  });

  it('rejects invalid settings inside the DTO', () => {
    const parsed = providerDtoSchema.safeParse(providerRow({ settings: { temperature: 3 } }));
    expect(parsed.success).toBe(false);
  });
});

describe('providerSettingsSchema', () => {
  it('stays optional for upsert params (absent = unchanged)', () => {
    expect(providerSettingsSchema.safeParse(undefined).success).toBe(true);
    expect(providerSettingsSchema.safeParse({}).success).toBe(true);
    expect(providerSettingsSchema.safeParse({ maxOutputTokens: 1 }).success).toBe(true);
  });

  it('rejects out-of-range values and unknown keys', () => {
    expect(providerSettingsObjectSchema.safeParse({ temperature: -0.1 }).success).toBe(false);
    expect(providerSettingsObjectSchema.safeParse({ temperature: 2.1 }).success).toBe(false);
    expect(providerSettingsObjectSchema.safeParse({ maxOutputTokens: 0 }).success).toBe(false);
    expect(providerSettingsObjectSchema.safeParse({ maxOutputTokens: 200_001 }).success).toBe(false);
    expect(providerSettingsObjectSchema.safeParse({ reasoningBudgetTokens: 1.5 }).success).toBe(false);
    expect(providerSettingsObjectSchema.safeParse({ nope: 1 }).success).toBe(false);
  });
});

describe('providerBaseUrlSchema', () => {
  it('accepts absolute http(s) URLs including localhost with port and path', () => {
    expect(providerBaseUrlSchema.safeParse('http://127.0.0.1:8080/v1').success).toBe(true);
    expect(providerBaseUrlSchema.safeParse('https://api.anthropic.com/v1').success).toBe(true);
    expect(providerBaseUrlSchema.safeParse('http://localhost:1234').success).toBe(true);
  });

  it('rejects non-http protocols, relative URLs and empty strings', () => {
    expect(providerBaseUrlSchema.safeParse('ftp://host/v1').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('file:///etc/passwd').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('/v1').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('').success).toBe(false);
  });

  it('rejects embedded credentials, query and fragment', () => {
    expect(providerBaseUrlSchema.safeParse('http://user:pass@host/v1').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('http://host/v1?key=1').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('http://host/v1#frag').success).toBe(false);
  });
});

describe('providersUpsertParamsSchema', () => {
  const valid = {
    kind: 'anthropic',
    name: 'Claude',
    location: 'cloud',
    baseUrl: 'https://api.anthropic.com/v1',
  };

  it('accepts a minimal create and a full update', () => {
    expect(providersUpsertParamsSchema.safeParse(valid).success).toBe(true);
    expect(
      providersUpsertParamsSchema.safeParse({
        ...valid,
        id: PROVIDER_ID,
        settings: { temperature: 1 },
        enabled: false,
      }).success,
    ).toBe(true);
  });

  it('rejects unknown keys and missing required fields', () => {
    expect(providersUpsertParamsSchema.safeParse({ ...valid, credentialId: CREDENTIAL_ID }).success).toBe(false);
    const { name: _name, ...withoutName } = valid;
    expect(providersUpsertParamsSchema.safeParse(withoutName).success).toBe(false);
    expect(providersUpsertParamsSchema.safeParse({ ...valid, kind: 'gemini' }).success).toBe(false);
  });
});

describe('providersSetCredentialParamsSchema', () => {
  it('requires a non-empty api key bounded at 512 chars', () => {
    expect(providersSetCredentialParamsSchema.safeParse({ providerId: PROVIDER_ID, apiKey: 'sk-x' }).success).toBe(true);
    expect(providersSetCredentialParamsSchema.safeParse({ providerId: PROVIDER_ID, apiKey: '' }).success).toBe(false);
    expect(
      providersSetCredentialParamsSchema.safeParse({ providerId: PROVIDER_ID, apiKey: 'k'.repeat(513) }).success,
    ).toBe(false);
    expect(
      providersSetCredentialParamsSchema.safeParse({ providerId: PROVIDER_ID, apiKey: 'sk-x', label: 'main' }).success,
    ).toBe(true);
    expect(providersSetCredentialParamsSchema.safeParse({ providerId: PROVIDER_ID }).success).toBe(false);
  });
});

describe('providerModelSchema', () => {
  it('extends model info with providerId and nullable user overrides', () => {
    const parsed = providerModelSchema.parse({
      providerId: PROVIDER_ID,
      id: 'model-a',
      displayName: 'Model A',
      contextWindow: 32_000,
      maxOutputTokens: null,
      capabilities: ['streaming'],
      source: 'provider_api',
      contextWindowOverride: 64_000,
      maxOutputTokensOverride: null,
    });
    expect(parsed.contextWindowOverride).toBe(64_000);
    expect(providerModelSchema.safeParse({ providerId: PROVIDER_ID, id: 'x' }).success).toBe(false);
  });
});