import { describe, expect, it } from 'vitest';
import { METHOD_PARAMS_SCHEMAS, CHAT_SEND_METHOD, THREADS_CREATE_METHOD, PROVIDERS_UPSERT_METHOD, MODELS_LIST_METHOD } from './methods';
import { chatSendParamsSchema, runDtoSchema, RUN_STATUSES } from './runs';
import { providerBaseUrlSchema, providerModelSchema, providersSetCredentialParamsSchema } from './providers';
import { messageDtoSchema, threadSummarySchema } from './threads';
import { newEntityId } from './ids';

const threadId = newEntityId('thr');
const messageId = newEntityId('msg');
const runId = newEntityId('run');
const providerId = newEntityId('prv');

describe('R1 conversation contracts', () => {
  it('validates thread summaries and messages', () => {
    const thread = threadSummarySchema.parse({
      id: threadId,
      title: 'Hola',
      mode: 'chat',
      status: 'active',
      createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
      lastMessageAt: null,
    });
    expect(thread.id).toBe(threadId);
    const message = messageDtoSchema.parse({
      id: messageId,
      threadId,
      role: 'assistant',
      text: 'respuesta',
      reasoning: null,
      modelRef: { providerId, modelId: 'qwen4' },
      runId,
      tokenCount: 12,
      tokenCountKind: 'exact',
      status: 'complete',
      createdAt: '2026-12-10T12:00:00.000Z',
    });
    expect(message.reasoning).toBeNull();
    expect(message.status).toBe('complete');
    expect(messageDtoSchema.safeParse({ ...message, status: 'cancelled' }).success).toBe(true);
    expect(messageDtoSchema.safeParse({ ...message, status: 'bogus' }).success).toBe(false);
    expect(messageDtoSchema.safeParse({ ...message, role: 'agent' }).success).toBe(false);
  });

  it('validates chat.send params and rejects empty text', () => {
    const parsed = chatSendParamsSchema.parse({ threadId, text: 'hola', modelRef: { providerId, modelId: 'qwen4' } });
    expect(parsed.text).toBe('hola');
    expect(chatSendParamsSchema.safeParse({ threadId, text: '', modelRef: { providerId, modelId: 'qwen4' } }).success).toBe(false);
    expect(chatSendParamsSchema.safeParse({ threadId, text: 'x', modelRef: { providerId } }).success).toBe(false);
    expect(chatSendParamsSchema.safeParse({ threadId, text: 'x', modelRef: { providerId, modelId: 'm' }, extra: 1 }).success).toBe(false);
  });

  it('covers every documented run status', () => {
    for (const status of RUN_STATUSES) {
      const run = runDtoSchema.parse({
        id: runId,
        threadId,
        triggerMessageId: messageId,
        modelRef: { providerId, modelId: 'qwen4' },
        placement: {
          runtime: { location: 'local' },
          inference: { kind: 'model', location: 'cloud', providerId, modelId: 'qwen4' },
        },
        status,
        startedAt: null,
        endedAt: null,
        error: null,
        usage: null,
        durationMs: null,
      });
      expect(run.status).toBe(status);
    }
  });

  it('validates provider base URLs (http/https, no credentials/query/fragment)', () => {
    expect(providerBaseUrlSchema.safeParse('http://127.0.0.1:8080/v1').success).toBe(true);
    expect(providerBaseUrlSchema.safeParse('https://api.deepseek.com').success).toBe(true);
    expect(providerBaseUrlSchema.safeParse('ftp://host').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('http://user:pass@host/v1').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('http://host/v1?x=1').success).toBe(false);
    expect(providerBaseUrlSchema.safeParse('not a url').success).toBe(false);
  });

  it('validates credential params and model rows', () => {
    expect(providersSetCredentialParamsSchema.safeParse({ providerId, apiKey: 'sk-test' }).success).toBe(true);
    expect(providersSetCredentialParamsSchema.safeParse({ providerId, apiKey: '' }).success).toBe(false);
    const model = providerModelSchema.parse({
      providerId,
      id: 'qwen4',
      displayName: 'Qwen4',
      contextWindow: 196608,
      maxOutputTokens: 32000,
      capabilities: ['streaming', 'reasoning'],
      source: 'provider_api',
      contextWindowOverride: null,
      maxOutputTokensOverride: null,
    });
    expect(model.contextWindow).toBe(196608);
    expect(providerModelSchema.safeParse({ ...model, capabilities: ['nope'] }).success).toBe(false);
  });

  it('registers schemas for every R1 method', () => {
    expect(METHOD_PARAMS_SCHEMAS[THREADS_CREATE_METHOD].safeParse({}).success).toBe(true);
    expect(METHOD_PARAMS_SCHEMAS[CHAT_SEND_METHOD].safeParse({ threadId, text: 'h', modelRef: { providerId, modelId: 'm' } }).success).toBe(true);
    expect(
      METHOD_PARAMS_SCHEMAS[PROVIDERS_UPSERT_METHOD].safeParse({ kind: 'openai-compatible', name: 'Basalt', location: 'local', baseUrl: 'http://127.0.0.1:8080/v1' }).success,
    ).toBe(true);
    expect(METHOD_PARAMS_SCHEMAS[MODELS_LIST_METHOD].safeParse({}).success).toBe(true);
  });
});