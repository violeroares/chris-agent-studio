import { z } from 'zod';
import { entityIdSchema } from './ids';
import { modelInfoSchema, providerKindSchema, providerLocationSchema, reasoningEffortSchema } from './models';

/**
 * Provider configuration contracts (MODELO-DATOS.md §3 "Agentes, equipos,
 * modelos"; PROVEEDORES-Y-MOTORES.md §7 credentials). The renderer only
 * ever sees `credentialId` + a last-4 hint — never secret material
 * (SEGURIDAD.md; acceptance: "clave guardada cifrada y no visible desde el
 * renderer").
 */

/**
 * Per-provider defaults used when building a ModelRequest (R1 subset).
 * The object schema is exported because the settings UI edits these values
 * (block 4): ProviderDTO carries them so the form can prefill honestly.
 */
export const providerSettingsObjectSchema = z
  .object({
    maxOutputTokens: z.number().int().positive().max(200_000).optional(),
    temperature: z.number().min(0).max(2).optional(),
    reasoningBudgetTokens: z.number().int().positive().max(200_000).optional(),
    /** The provider's default reasoning effort, for models that admit levels (MOD-01). */
    reasoningEffort: reasoningEffortSchema.optional(),
    /** How long to wait for a model that is silent: loading, reading the prompt or between fragments. */
    responseTimeoutSeconds: z.number().int().min(30).max(3_600).optional(),
  })
  .strict();

/** Upsert params variant: absent means "leave unchanged" (PATCH semantics). */
export const providerSettingsSchema = providerSettingsObjectSchema.optional();

export const providerDtoSchema = z.object({
  id: entityIdSchema,
  kind: providerKindSchema,
  name: z.string().min(1).max(100),
  location: providerLocationSchema,
  baseUrl: z.string().min(1).max(500),
  credentialId: entityIdSchema.nullable(),
  /** Last 4 characters of the stored key, for identification only. */
  credentialHint: z.string().length(4).nullable(),
  /** Per-provider defaults; {} when none were configured (block 4 addition). */
  settings: providerSettingsObjectSchema,
  enabled: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProviderDTO = z.infer<typeof providerDtoSchema>;

/**
 * Base URL validation: absolute http(s) URL, no embedded credentials, no
 * query/fragment. Local and remote endpoints are both allowed (the app must
 * work with cloud providers only, PROVEEDORES §0).
 */
export const providerBaseUrlSchema = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'base URL must be an absolute http(s) URL')
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.username === '' && url.password === '' && url.search === '' && url.hash === '';
    } catch {
      return false;
    }
  }, 'base URL must not carry credentials, query or fragment');

export const providersListResultSchema = z.object({
  providers: z.array(providerDtoSchema),
});

export const providersUpsertParamsSchema = z
  .object({
    id: entityIdSchema.optional(),
    kind: providerKindSchema,
    name: z.string().min(1).max(100),
    location: providerLocationSchema,
    baseUrl: providerBaseUrlSchema,
    settings: providerSettingsSchema,
    enabled: z.boolean().optional(),
  })
  .strict();

export const providersUpsertResultSchema = z.object({ provider: providerDtoSchema });

export const providersDeleteParamsSchema = z.object({ providerId: entityIdSchema }).strict();

export const providersSetCredentialParamsSchema = z
  .object({
    providerId: entityIdSchema,
    /** Plaintext key: travels renderer → core host → SecretBroker (main)
     *  once, is encrypted (DPAPI) and discarded; never returned or logged. */
    apiKey: z.string().min(1).max(512),
    label: z.string().min(1).max(100).optional(),
  })
  .strict();

export const providersSetCredentialResultSchema = z.object({
  credentialId: entityIdSchema,
  hint: z.string().length(4),
});

export const providersRemoveCredentialParamsSchema = z
  .object({ providerId: entityIdSchema })
  .strict();

export const providersTestParamsSchema = z.object({ providerId: entityIdSchema }).strict();

export const modelsListParamsSchema = z
  .object({
    providerId: entityIdSchema.optional(),
    /** true = force discovery via provider.listModels before returning. */
    refresh: z.boolean().optional(),
  })
  .strict();

export const providerModelSchema = modelInfoSchema.extend({
  providerId: entityIdSchema,
  /** User overrides of contextWindow/maxOutputTokens (MODELO-DATOS). */
  contextWindowOverride: z.number().int().positive().nullable(),
  maxOutputTokensOverride: z.number().int().positive().nullable(),
  /** User decision on tool calling (R3); null = use what the provider kind implies. */
  toolCallingOverride: z.boolean().nullable().default(null),
  temperatureOverride: z.number().min(0).max(2).nullable().optional(),
  topPOverride: z.number().min(0).max(1).nullable().optional(),
  keepAliveSecondsOverride: z.number().int().min(-1).max(86_400).nullable().optional(),
  /** The person's default reasoning effort for this model (MOD-01); null = none. */
  reasoningEffortOverride: reasoningEffortSchema.nullable().optional(),
});
export type ProviderModel = z.infer<typeof providerModelSchema>;

/** Whether a model may be offered tools; local and compatible models do not all support them. */
export const modelsSetToolCallingParamsSchema = z
  .object({ providerId: entityIdSchema, modelId: z.string().min(1).max(200), enabled: z.boolean().nullable() })
  .strict();

/** The person's own values for one model; null clears a value and leaves the default. */
export const modelsSetParametersParamsSchema = z
  .object({
    providerId: entityIdSchema,
    modelId: z.string().min(1).max(200),
    contextWindow: z.number().int().min(512).max(10_000_000).nullable(),
    maxOutputTokens: z.number().int().positive().max(200_000).nullable(),
    temperature: z.number().min(0).max(2).nullable(),
    topP: z.number().min(0).max(1).nullable(),
    /** How long a local engine keeps the model loaded; -1 = until unloaded. */
    keepAliveSeconds: z.number().int().min(-1).max(86_400).nullable(),
    /** The person's default reasoning effort for the model (MOD-01). */
    reasoningEffort: reasoningEffortSchema.nullable(),
  })
  .strict();

export const loadedModelSchema = z.object({
  modelId: z.string().min(1).max(200),
  sizeBytes: z.number().int().nonnegative().nullable(),
  vramBytes: z.number().int().nonnegative().nullable(),
  contextLength: z.number().int().positive().nullable(),
  expiresAt: z.string().datetime().nullable(),
  quantization: z.string().max(40).nullable(),
});
export type LoadedModel = z.infer<typeof loadedModelSchema>;

export interface ModelRuntimeDetails {
  readonly maxContextWindow: number | null;
  readonly configuredContextWindow: number | null;
  readonly quantization: string | null;
  readonly parameterSize: string | null;
  readonly tools: boolean;
  readonly vision: boolean;
  readonly reasoning: boolean;
}

/** What a local engine has loaded. `supported` false = it cannot be asked or told. */
export const modelsRuntimeParamsSchema = z.object({ providerId: entityIdSchema }).strict();
export const modelsRuntimeResultSchema = z.object({
  supported: z.boolean(),
  loaded: z.array(loadedModelSchema),
});
export type ModelsRuntime = z.infer<typeof modelsRuntimeResultSchema>;
export const modelsLoadParamsSchema = z.object({ providerId: entityIdSchema, modelId: z.string().min(1).max(200) }).strict();

export const modelsListResultSchema = z.object({ models: z.array(providerModelSchema) });
export const modelsRefreshParamsSchema = z.object({ providerId: entityIdSchema }).strict();