import { z } from 'zod';
import { entityIdSchema } from './ids';
import { modelToolSpecSchema } from './tools';

/**
 * Model provider port (CONTRATOS-TECNICOS.md §3), reimplemented from the
 * experimental core's `InferenceAdapter` (audit §6: "reimplementar como
 * ModelProvider — requiere streaming y herramientas; se conserva el contrato
 * de cancelación"). R1 scope: text streaming, reasoning visibility and usage
 * metrics; tools arrive in R3 (the contract leaves room for them).
 *
 * The interface itself is an in-process port (Core Host ↔ adapters); the
 * Zod schemas below cover the serializable subsets that cross IPC or
 * persistence boundaries.
 */

export const PROVIDER_KINDS = ['openai', 'openai-compatible', 'anthropic', 'ollama', 'llamacpp'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];
export const providerKindSchema = z.enum(PROVIDER_KINDS);

export const PROVIDER_LOCATIONS = ['local', 'cloud', 'remote-server'] as const;
export type ProviderLocation = (typeof PROVIDER_LOCATIONS)[number];
export const providerLocationSchema = z.enum(PROVIDER_LOCATIONS);

export const CAPABILITIES = [
  'tools',
  'vision',
  'json_schema',
  'reasoning',
  /** The engine takes a reasoning effort per request, as detected from the engine itself. */
  'reasoning_effort',
  'prompt_cache',
  'exact_token_count',
  'streaming',
] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const capabilitySchema = z.enum(CAPABILITIES);

/**
 * Reasoning effort (MOD-01, CAS 0.0.9): a level, not a number of tokens.
 * What a level means is the provider's; the adapters map each one to the
 * parameter its API really admits, and a model that offers no levels stays
 * with the budget. `off` asks for no reasoning at all.
 */
export const REASONING_EFFORTS = ['off', 'low', 'medium', 'high'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export const reasoningEffortSchema = z.enum(REASONING_EFFORTS);

/**
 * The levels to offer for a model, none unless its engine said it takes them. `medium` is left
 * out: on the model this was checked with it means the same as `high`.
 */
export function effortLevels(capabilities: readonly string[]): readonly ReasoningEffort[] {
  return capabilities.includes('reasoning_effort') ? ['off', 'low', 'high'] : [];
}

/**
 * What a model's reasoning can take, as far as the provider is known (MOD-01).
 * `unknown` is honest: nothing is claimed, so nothing is sent that could be
 * rejected. `off` only appears when the provider can really disable it.
 */
export interface ModelReasoningCapabilities {
  /** Whether reasoning can be turned on at all. */
  readonly supported: boolean;
  /** The effort levels the provider really admits for this model. */
  readonly efforts: readonly ReasoningEffort[];
  /** Whether a token budget can be set per request. */
  readonly budget: boolean;
}

/**
 * The reasoning setting attached to one Run (MOD-01, CAS 0.0.9), so that a
 * resumed or recovered run keeps the choice its requests had. Absent fields
 * read as "the provider default".
 */
export const reasoningSettingsSchema = z
  .object({
    effort: reasoningEffortSchema.optional(),
    budgetTokens: z.number().int().positive().optional(),
  })
  .strict();
export type ReasoningSettings = z.infer<typeof reasoningSettingsSchema>;

export const MODEL_INFO_SOURCES = ['provider_api', 'catalog', 'user_override'] as const;
export type ModelInfoSource = (typeof MODEL_INFO_SOURCES)[number];

export const modelInfoSchema = z.object({
  id: z.string().min(1).max(200),
  displayName: z.string().min(1).max(200),
  /** null = unknown → conservative policy (CONTRATOS §3, PROVEEDORES §6). */
  contextWindow: z.number().int().positive().nullable(),
  maxOutputTokens: z.number().int().positive().nullable(),
  capabilities: z.array(capabilitySchema),
  source: z.enum(MODEL_INFO_SOURCES),
  /** The most the model can take, when the server says; `contextWindow` is what is in effect. */
  maxContextWindow: z.number().int().positive().nullable().optional(),
  quantization: z.string().max(40).nullable().optional(),
  parameterSize: z.string().max(40).nullable().optional(),
});
export type ModelInfo = z.infer<typeof modelInfoSchema>;

/** Model message roles R1 can produce (tools extend this in R3). */
export const MODEL_MESSAGE_ROLES = ['system', 'user', 'assistant', 'tool'] as const;
export type ModelMessageRole = (typeof MODEL_MESSAGE_ROLES)[number];

/**
 * Message parts: R1 sends text only. The discriminated union is shaped so
 * image/tool parts can be added without a breaking change (0.0.8 adds `image`).
 */
export const modelMessagePartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  /**
   * Real multimodal image content (0.0.8): `data` is the base64 payload of
   * the attachment's managed copy and `mimeType` its verified content type.
   * Never a local path, never a file name. `note` honestly describes a
   * conversion or reduction applied to what is sent (E3).
   */
  z.object({
    type: z.literal('image'),
    mimeType: z.string().min(3).max(120),
    data: z.string().min(1),
    attachmentId: entityIdSchema.optional(),
    note: z.string().max(300).optional(),
  }),
  /** An assistant request to run a tool; `arguments` is the raw JSON the model produced. */
  z.object({ type: z.literal('tool_call'), id: z.string().min(1).max(200), name: z.string().min(1).max(64), arguments: z.string() }),
  /** The host's answer (role `tool`). The text is data, never instructions. */
  z.object({
    type: z.literal('tool_result'),
    callId: z.string().min(1).max(200),
    name: z.string().min(1).max(64),
    text: z.string(),
    isError: z.boolean(),
  }),
]);
export type ModelMessagePart = z.infer<typeof modelMessagePartSchema>;

export const modelMessageSchema = z.object({
  role: z.enum(MODEL_MESSAGE_ROLES),
  parts: z.array(modelMessagePartSchema).min(1),
});
export type ModelMessage = z.infer<typeof modelMessageSchema>;

export const modelRequestSchema = z.object({
  model: z.string().min(1).max(200),
  messages: z.array(modelMessageSchema).min(1),
  /** Effective output reservation computed by the runtime (CONTEXTO §3). */
  maxOutputTokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  /** Tools offered to the model (R3). Only sent to models that support them. */
  tools: z.array(modelToolSpecSchema).max(32).optional(),
  /**
   * Reasoning when the model exposes it (MOD-01, CAS 0.0.9). The effort and
   * the token budget are what the person chose; the budget is also what the
   * adapters already used to switch reasoning on, so it is kept optional for
   * compatibility. Each adapter sends only what its provider really admits.
   */
  reasoning: z
    .object({
      budgetTokens: z.number().int().positive().optional(),
      effort: reasoningEffortSchema.optional(),
    })
    .optional(),
});
export type ModelRequest = z.infer<typeof modelRequestSchema>;

export const STOP_REASONS = ['end_turn', 'max_tokens', 'tool_use', 'content_filter', 'other'] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/**
 * Streaming events emitted by providers. `usage.exact` distinguishes
 * provider-reported (exact) metrics from heuristic estimates (R1-D10);
 * `tool_call` carries the raw argument string (R3).
 */
export const modelEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text_delta'), text: z.string() }),
  z.object({ type: z.literal('reasoning_delta'), text: z.string() }),
  z.object({
    type: z.literal('usage'),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    /** Part of `inputTokens` read from the provider's cache. */
    cachedInputTokens: z.number().int().nonnegative().optional(),
    /** Part of `inputTokens` the provider wrote to its cache, when it says so. */
    cacheCreationInputTokens: z.number().int().nonnegative().optional(),
    /** Part of `outputTokens` spent reasoning, when the provider says so. */
    reasoningOutputTokens: z.number().int().nonnegative().optional(),
    exact: z.boolean(),
  }),
  z.object({ type: z.literal('stop'), reason: z.enum(STOP_REASONS) }),
  /** One complete tool call; providers assemble streamed fragments before emitting it. */
  z.object({ type: z.literal('tool_call'), id: z.string().min(1).max(200), name: z.string().min(1).max(64), arguments: z.string() }),
]);
export type ModelEvent = z.infer<typeof modelEventSchema>;

export const tokenCountSchema = z.object({
  tokens: z.number().int().nonnegative(),
  /** true only when the provider exposes an exact counting endpoint. */
  exact: z.boolean(),
  method: z.string().max(100).optional(),
});
export type TokenCount = z.infer<typeof tokenCountSchema>;

export const healthResultSchema = z.object({
  ok: z.boolean(),
  latencyMs: z.number().nonnegative().optional(),
  detail: z.string().max(500).optional(),
  modelsFound: z.number().int().nonnegative().optional(),
});
export type HealthResult = z.infer<typeof healthResultSchema>;

/**
 * Provider port. Implementations must honor the cancellation contract
 * preserved from the core (adapters/inference-adapter.ts): cooperate with
 * the AbortSignal, reject promptly when aborted, release resources and
 * never emit partial external side effects after cancellation.
 */
export interface ModelProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly location: ProviderLocation;
  listModels(signal: AbortSignal): Promise<ModelInfo[]>;
  stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
  /** Only when the provider exposes exact token counting. */
  countTokens?(request: ModelRequest, signal: AbortSignal): Promise<TokenCount>;
  healthCheck(signal: AbortSignal): Promise<HealthResult>;
}

/** Ported from the core's `isAbortError` (adapters/inference-adapter.ts). */
export function isAbortError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === 'AbortError' || error.name === 'CancellationError';
  }
  return false;
}

/** Returns true when the signal is already aborted (core utils.isAborted). */
export function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted ?? false;
}

/** Extracts the plain text of a ModelRequest message ("" when no text part). */
export function messageText(message: ModelMessage): string {
  return message.parts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('');
}