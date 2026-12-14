import { describe, expect, it } from 'vitest';
import { version as desktopVersion } from '../../package.json';
import {
  createSqlDriver,
  MessageRepository,
  migrate,
  ModelRepository,
  RunRepository,
  type SqlDriver,
} from '@cas/persistence';
import {
  APP_INFO_METHOD,
  CHAT_SEND_METHOD,
  DomainError,
  ENVELOPE_VERSION,
  MESSAGES_LIST_METHOD,
  MODELS_LIST_METHOD,
  MODELS_REFRESH_METHOD,
  PROVIDERS_DELETE_METHOD,
  PROVIDERS_LIST_METHOD,
  PROVIDERS_REMOVE_CREDENTIAL_METHOD,
  PROVIDERS_SET_CREDENTIAL_METHOD,
  PROVIDERS_TEST_METHOD,
  PROVIDERS_UPSERT_METHOD,
  RUN_CANCEL_METHOD,
  RUN_DISCARD_METHOD,
  RUN_RESUME_METHOD,
  RUNS_LIST_METHOD,
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  THREADS_CREATE_METHOD,
  THREADS_DELETE_METHOD,
  THREADS_GET_METHOD,
  THREADS_LIST_METHOD,
  THREADS_RENAME_METHOD,
  THREADS_SEARCH_METHOD,
  type ChatSendResult,
  type EventEnvelope,
  type MessageDTO,
  type ModelInfo,
  type ProviderDTO,
  type ProviderModel,
  type RunDTO,
  type ThreadSummary,
} from '@cas/protocol';
import { FakeProvider, type FakeProviderOptions } from '@cas/testing';
import type { SecretChannel } from '../shared/secrets';
import { buildProviderRuntime } from './scripted-model';
import type { ProviderFactoryOptions } from './provider-registry';
import {
  createCoreHostServices,
  forwardBusEvents,
  resolveHandler,
  type CoreHostServices,
  type RequestHandler,
} from './composition';

const FAKE_REPLY = 'Streamed reply from fake.';

type FakeSecretChannel = SecretChannel & {
  readonly encryptCalls: string[];
  readonly decryptCalls: string[];
};

function createFakeSecretChannel(): FakeSecretChannel {
  const store = new Map<string, string>();
  const encryptCalls: string[] = [];
  const decryptCalls: string[] = [];
  return {
    encryptCalls,
    decryptCalls,
    async encrypt(plaintext: string): Promise<string> {
      encryptCalls.push(plaintext);
      const ref = `enc-${String(store.size + 1)}`;
      store.set(ref, plaintext);
      return ref;
    },
    async decrypt(ciphertext: string): Promise<string> {
      decryptCalls.push(ciphertext);
      const value = store.get(ciphertext);
      if (value === undefined) {
        throw new Error('secret decryption failed');
      }
      return value;
    },
    close(): void {},
  };
}

interface Harness {
  driver: SqlDriver;
  services: CoreHostServices;
  fake: FakeProvider;
  factoryOptions: ProviderFactoryOptions[];
  channel: FakeSecretChannel;
  models: ModelRepository;
  runs: RunRepository;
  messages: MessageRepository;
}

async function createHarness(
  providerOptions: FakeProviderOptions = {},
  extra: { shutdownSignal?: AbortSignal } = {},
): Promise<Harness> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const channel = createFakeSecretChannel();
  const fake = new FakeProvider({ responseFor: () => FAKE_REPLY, ...providerOptions });
  const factoryOptions: ProviderFactoryOptions[] = [];
  const services = createCoreHostServices({
    driver,
    secretChannel: channel,
    // Inference runs through the Pi engine; the fake provider's stream (latency,
    // chunking, failures, usage, reasoning) drives it, so these tests keep
    // scripting the model the way the old engine's provider did.
    modelRuntime: await buildProviderRuntime(fake),
    providerFactory: (options: ProviderFactoryOptions) => {
      factoryOptions.push(options);
      return fake;
    },
    ...(extra.shutdownSignal !== undefined ? { shutdownSignal: extra.shutdownSignal } : {}),
  });
  return {
    driver,
    services,
    fake,
    factoryOptions,
    channel,
    models: new ModelRepository(driver),
    runs: new RunRepository(driver),
    messages: new MessageRepository(driver),
  };
}

function call<T>(services: CoreHostServices, method: string, params: unknown = {}): T {
  const handler = services.handlers[method];
  if (handler === undefined) {
    throw new Error(`handler "${method}" is not registered`);
  }
  return handler(params) as T;
}

async function callAsync<T>(services: CoreHostServices, method: string, params: unknown = {}): Promise<T> {
  const handler = services.handlers[method];
  if (handler === undefined) {
    throw new Error(`handler "${method}" is not registered`);
  }
  return (await handler(params)) as T;
}

interface EventLog {
  readonly envelopes: EventEnvelope[];
  stop: () => void;
}

function logEvents(services: CoreHostServices): EventLog {
  const envelopes: EventEnvelope[] = [];
  const stop = forwardBusEvents(services.bus, (envelope: EventEnvelope) => {
    envelopes.push(envelope);
  });
  return { envelopes, stop };
}

function eventsOf(log: EventLog, topic: string): EventEnvelope[] {
  return log.envelopes.filter((envelope) => envelope.event === topic);
}

function payloadOf<T>(envelope: EventEnvelope | undefined): T {
  if (envelope === undefined) {
    throw new Error('expected event envelope is missing');
  }
  return envelope.payload as T;
}

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('timed out waiting for the expected state');
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

function addProvider(harness: Harness): string {
  const result = call<{ provider: ProviderDTO }>(harness.services, PROVIDERS_UPSERT_METHOD, {
    kind: 'openai-compatible',
    name: 'Basalt',
    location: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
  });
  return result.provider.id;
}

function addModel(harness: Harness, providerId: string, modelId = 'm1'): void {
  const model: ModelInfo = {
    id: modelId,
    displayName: modelId,
    contextWindow: 8_192,
    maxOutputTokens: 2_048,
    capabilities: ['streaming'],
    source: 'user_override',
  };
  harness.models.upsert({ providerId, model });
}

function createThread(harness: Harness, title = 'Conversation'): string {
  const result = call<{ thread: ThreadSummary }>(harness.services, THREADS_CREATE_METHOD, { title });
  return result.thread.id;
}

function listMessages(harness: Harness, threadId: string): MessageDTO[] {
  return call<{ messages: MessageDTO[] }>(harness.services, MESSAGES_LIST_METHOD, { threadId }).messages;
}

/** Well-formed but unregistered ids (the protocol schema requires ULID shape). */
const UNKNOWN_PROVIDER_ID = `prv_${'0'.repeat(25)}1`;
const UNKNOWN_RUN_ID = `run_${'0'.repeat(25)}1`;

describe('core host composition', () => {
  it('answers app.info and persists settings (R0 regression)', async () => {
    const harness = await createHarness();
    try {
      const info = call<{ name: string; version: string; protocol: number }>(harness.services, APP_INFO_METHOD);
      expect(info).toEqual({ name: 'Chris Agent Studio', version: desktopVersion, protocol: ENVELOPE_VERSION });
      call(harness.services, SETTINGS_SET_METHOD, { key: 'theme', value: 'dark' });
      const got = call<{ key: string; value: unknown }>(harness.services, SETTINGS_GET_METHOD, { key: 'theme' });
      expect(got).toEqual({ key: 'theme', value: 'dark' });
      expect(() => call(harness.services, SETTINGS_SET_METHOD, { key: 'theme', value: 'neon' })).toThrow();
      const missing = call<{ key: string; value: unknown }>(harness.services, SETTINGS_GET_METHOD, {
        key: 'responseFont',
      });
      expect(missing.value).toBeNull();
    } finally {
      harness.driver.close();
    }
  });

  it('performs thread CRUD through the handlers', async () => {
    const harness = await createHarness();
    try {
      const created = call<{ thread: ThreadSummary }>(harness.services, THREADS_CREATE_METHOD, { title: 'First' });
      expect(created.thread.id).toMatch(/^thr_/);
      expect(created.thread.title).toBe('First');
      expect(call<{ threads: ThreadSummary[] }>(harness.services, THREADS_LIST_METHOD).threads).toHaveLength(1);
      call(harness.services, THREADS_RENAME_METHOD, { threadId: created.thread.id, title: 'Second' });
      const got = call<{ thread: ThreadSummary }>(harness.services, THREADS_GET_METHOD, {
        threadId: created.thread.id,
      });
      expect(got.thread.title).toBe('Second');
      expect(
        call<{ threads: ThreadSummary[] }>(harness.services, THREADS_SEARCH_METHOD, { query: 'Sec' }).threads,
      ).toHaveLength(1);
      expect(
        call<{ threads: ThreadSummary[] }>(harness.services, THREADS_SEARCH_METHOD, { query: 'zzz' }).threads,
      ).toHaveLength(0);
      expect(listMessages(harness, created.thread.id)).toEqual([]);
      call(harness.services, THREADS_DELETE_METHOD, { threadId: created.thread.id });
      expect(() => call(harness.services, THREADS_GET_METHOD, { threadId: created.thread.id })).toThrow(
        /not found/,
      );
      expect(() =>
        call(harness.services, THREADS_CREATE_METHOD, { title: 'x', bogus: true }),
      ).toThrow();
    } finally {
      harness.driver.close();
    }
  });

  it('streams a chat reply as sequenced events and persists the conversation', async () => {
    const harness = await createHarness({
      chunkSize: 6,
      usageFor: () => ({ inputTokens: 12, outputTokens: 5 }),
      reasoningFor: () => 'thinking hard',
    });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId);
      const threadId = createThread(harness);
      const log = logEvents(harness.services);
      const sent = await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'Hello there',
        modelRef: { providerId, modelId: 'm1' },
      });
      expect(sent.threadId).toBe(threadId);
      expect(sent.userMessageId).toMatch(/^msg_/);
      await waitFor(() => eventsOf(log, 'run.completed').length > 0);
      const completed = payloadOf<{
        status: string;
        assistantMessageId: string | null;
        usage: { exact: boolean } | null;
      }>(eventsOf(log, 'run.completed')[0]);
      expect(completed.status).toBe('completed');
      expect(completed.assistantMessageId).toMatch(/^msg_/);
      expect(completed.usage?.exact).toBe(true);
      const deltas = eventsOf(log, 'run.delta');
      expect(deltas.length).toBeGreaterThan(2);
      const text = deltas
        .filter((envelope) => payloadOf<{ part: string }>(envelope).part === 'text')
        .map((envelope) => payloadOf<{ text: string }>(envelope).text)
        .join('');
      expect(text).toBe(FAKE_REPLY);
      const reasoning = deltas
        .filter((envelope) => payloadOf<{ part: string }>(envelope).part === 'reasoning')
        .map((envelope) => payloadOf<{ text: string }>(envelope).text)
        .join('');
      expect(reasoning).toBe('thinking hard');
      const seqs = deltas.map((envelope) => envelope.seq);
      expect(seqs.every((seq, index) => seq === index + 1)).toBe(true);
      const states = eventsOf(log, 'run.state').map((envelope) => payloadOf<{ status: string }>(envelope).status);
      expect(states).toEqual(['streaming', 'completed']);
      const messages = listMessages(harness, threadId);
      expect(messages).toHaveLength(2);
      expect(messages[0]).toMatchObject({ role: 'user', text: 'Hello there' });
      expect(messages[1]).toMatchObject({
        role: 'assistant',
        text: FAKE_REPLY,
        reasoning: 'thinking hard',
        runId: sent.runId,
        modelRef: { providerId, modelId: 'm1' },
      });
      expect(messages[1]?.tokenCount).toBe(5);
      expect(messages[1]?.tokenCountKind).toBe('exact');
      log.stop();
    } finally {
      harness.driver.close();
    }
  });

  it('gates concurrent runs, cancels in under 500 ms and keeps the thread usable', async () => {
    const harness = await createHarness({ latencyMs: 400, chunkSize: 4 });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId);
      const threadId = createThread(harness);
      const log = logEvents(harness.services);
      const first = await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'first',
        modelRef: { providerId, modelId: 'm1' },
      });
      await expect(
        callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
          threadId,
          text: 'second',
          modelRef: { providerId, modelId: 'm1' },
        }),
      ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
      const cancelStartedAt = Date.now();
      const cancelled = call<{ runId: string; status: string }>(harness.services, RUN_CANCEL_METHOD, {
        runId: first.runId,
      });
      const cancelMs = Date.now() - cancelStartedAt;
      expect(cancelMs).toBeLessThan(500);
      expect(cancelled).toMatchObject({ runId: first.runId, status: 'cancelled' });
      await waitFor(() =>
        eventsOf(log, 'run.completed').some((envelope) => payloadOf<{ status: string }>(envelope).status === 'cancelled'),
      );
      expect(listMessages(harness, threadId)).toHaveLength(1);
      const again = await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'again',
        modelRef: { providerId, modelId: 'm1' },
      });
      await waitFor(() =>
        eventsOf(log, 'run.completed').some((envelope) => payloadOf<{ runId: string }>(envelope).runId === again.runId),
      );
      const messages = listMessages(harness, threadId);
      expect(messages).toHaveLength(3);
      expect(messages[2]?.role).toBe('assistant');
      log.stop();
    } finally {
      harness.driver.close();
    }
  });

  it('isolates a provider failure and keeps the thread usable', async () => {
    let failFirst = true;
    const harness = await createHarness({
      failureFor: () => (failFirst ? new DomainError('AUTH_INVALID', 'invalid api key') : undefined),
    });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId);
      const threadId = createThread(harness);
      const log = logEvents(harness.services);
      const first = await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'boom',
        modelRef: { providerId, modelId: 'm1' },
      });
      await waitFor(() => eventsOf(log, 'run.failed').length > 0);
      const failed = payloadOf<{ error: { code: string; message: string } }>(eventsOf(log, 'run.failed')[0]);
      expect(failed.error.code).toBe('AUTH_INVALID');
      const run = harness.runs.get(first.runId);
      expect(run?.status).toBe('failed');
      expect(run?.error?.code).toBe('AUTH_INVALID');
      expect(listMessages(harness, threadId)).toHaveLength(1);
      failFirst = false;
      const second = await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'retry',
        modelRef: { providerId, modelId: 'm1' },
      });
      await waitFor(() =>
        eventsOf(log, 'run.completed').some((envelope) => payloadOf<{ runId: string }>(envelope).runId === second.runId),
      );
      expect(listMessages(harness, threadId)).toHaveLength(3);
      log.stop();
    } finally {
      harness.driver.close();
    }
  });

  it('encrypts credentials through the channel and never stores plaintext', async () => {
    const harness = await createHarness();
    try {
      const providerId = addProvider(harness);
      const result = await callAsync<{ credentialId: string; hint: string }>(
        harness.services,
        PROVIDERS_SET_CREDENTIAL_METHOD,
        { providerId, apiKey: 'sk-secret-9876', label: 'basalt' },
      );
      expect(result.hint).toBe('9876');
      expect(harness.channel.encryptCalls).toEqual(['sk-secret-9876']);
      const blob = harness.driver.get<{ ciphertext: string }>(
        `SELECT ciphertext FROM secrets WHERE ref = (SELECT secret_ref FROM credentials WHERE id = ?)`,
        [result.credentialId],
      );
      expect(blob?.ciphertext).toMatch(/^enc-/);
      expect(blob?.ciphertext).not.toContain('sk-secret-9876');
      const listed = call<{ providers: ProviderDTO[] }>(harness.services, PROVIDERS_LIST_METHOD);
      expect(listed.providers[0]).toMatchObject({ id: providerId, credentialId: result.credentialId, credentialHint: '9876' });
      expect(JSON.stringify(listed.providers)).not.toContain('sk-secret-9876');

      // The app decrypts through the same channel when it resolves the provider
      // for an adapter call (inference runs through the scripted Pi runtime, so
      // providers.test — the adapter path discovery and the health probe use —
      // is what decrypts here). The key never leaves the channel as ciphertext.
      addModel(harness, providerId);
      const threadId = createThread(harness);
      await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'hi',
        modelRef: { providerId, modelId: 'm1' },
      });
      await waitFor(() => listMessages(harness, threadId).length === 2);
      const health = await callAsync<{ ok: boolean }>(harness.services, PROVIDERS_TEST_METHOD, { providerId });
      expect(health.ok).toBe(true);
      expect(harness.channel.decryptCalls.length).toBeGreaterThan(0);
      expect(harness.factoryOptions[0]?.apiKey).toBe('sk-secret-9876');
      expect(JSON.stringify(harness.factoryOptions)).not.toContain('enc-');

      call(harness.services, PROVIDERS_REMOVE_CREDENTIAL_METHOD, { providerId });
      const afterRemove = call<{ providers: ProviderDTO[] }>(harness.services, PROVIDERS_LIST_METHOD);
      expect(afterRemove.providers[0]?.credentialId).toBeNull();
      const orphan = harness.driver.get<{ ref: string }>(
        'SELECT ref FROM secrets WHERE ref = (SELECT secret_ref FROM credentials WHERE id = ?) LIMIT 1',
        [result.credentialId],
      );
      expect(orphan).toBeUndefined();
    } finally {
      harness.driver.close();
    }
  });

  it('removes the stored key and blob when deleting a provider with credential', async () => {
    const harness = await createHarness();
    try {
      const providerId = addProvider(harness);
      const credential = await callAsync<{ credentialId: string }>(harness.services, PROVIDERS_SET_CREDENTIAL_METHOD, {
        providerId,
        apiKey: 'sk-secret-5678',
      });
      call(harness.services, PROVIDERS_DELETE_METHOD, { providerId });
      expect(call<{ providers: ProviderDTO[] }>(harness.services, PROVIDERS_LIST_METHOD).providers).toHaveLength(0);
      const credentialRow = harness.driver.get<{ id: string }>('SELECT id FROM credentials WHERE id = ?', [
        credential.credentialId,
      ]);
      expect(credentialRow).toBeUndefined();
      const blobRow = harness.driver.get<{ ref: string }>(
        'SELECT ref FROM secrets WHERE ref = (SELECT secret_ref FROM credentials WHERE id = ?)',
        [credential.credentialId],
      );
      expect(blobRow).toBeUndefined();
    } finally {
      harness.driver.close();
    }
  });

  it('probes provider connectivity through providers.test', async () => {
    const harness = await createHarness({ latencyMs: 0 });
    try {
      const providerId = addProvider(harness);
      const health = await callAsync<{ ok: boolean }>(harness.services, PROVIDERS_TEST_METHOD, { providerId });
      expect(health.ok).toBe(true);
      await expect(
        callAsync(harness.services, PROVIDERS_TEST_METHOD, { providerId: UNKNOWN_PROVIDER_ID }),
      ).rejects.toMatchObject({ code: 'VALIDATION' });
      await expect(
        callAsync(harness.services, PROVIDERS_REMOVE_CREDENTIAL_METHOD, { providerId }),
      ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    } finally {
      harness.driver.close();
    }
  });

  it('discovers models and prunes stale entries', async () => {
    const harness = await createHarness({
      models: [
        {
          id: 'm1',
          displayName: 'M1',
          contextWindow: 8_192,
          maxOutputTokens: 2_048,
          capabilities: ['streaming'],
          source: 'provider_api',
        },
        {
          id: 'm2',
          displayName: 'M2',
          contextWindow: 4_096,
          maxOutputTokens: 1_024,
          capabilities: [],
          source: 'provider_api',
        },
      ],
    });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId, 'm0');
      const refreshed = await callAsync<{ models: ProviderModel[] }>(harness.services, MODELS_REFRESH_METHOD, {
        providerId,
      });
      expect(refreshed.models.map((model) => model.id)).toEqual(['m1', 'm2']);
      expect(harness.models.list(providerId).map((model) => model.id)).toEqual(['m1', 'm2']);
      const listed = await callAsync<{ models: ProviderModel[] }>(harness.services, MODELS_LIST_METHOD, {
        providerId,
      });
      expect(listed.models).toHaveLength(2);
      const all = await callAsync<{ models: ProviderModel[] }>(harness.services, MODELS_LIST_METHOD);
      expect(all.models).toHaveLength(2);
      await expect(callAsync(harness.services, MODELS_LIST_METHOD, { refresh: true })).rejects.toMatchObject({
        code: 'INVALID_REQUEST',
      });
      await expect(
        callAsync(harness.services, MODELS_REFRESH_METHOD, { providerId: UNKNOWN_PROVIDER_ID }),
      ).rejects.toMatchObject({ code: 'VALIDATION' });
    } finally {
      harness.driver.close();
    }
  });

  it('recovers interrupted runs after a restart without duplicating messages', async () => {
    const harness = await createHarness({ latencyMs: 50_000 });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId);
      const threadId = createThread(harness);
      const placement = {
        runtime: { location: 'local' as const },
        inference: { kind: 'model' as const, location: 'local-engine' as const, providerId, modelId: 'm1' },
      };
      const userMessage = harness.messages.append({ threadId, role: 'user', text: 'stuck request' });
      const stuck = harness.runs.create({
        threadId,
        triggerMessageId: userMessage.id,
        modelRef: { providerId, modelId: 'm1' },
        placement,
      });
      harness.runs.markStreaming(stuck.id);

      // Simulated restart: a fresh composition over the same database. The
      // resumed run infers through the Pi engine, so the second composition
      // scripts its model the same way the first one does.
      const services2 = createCoreHostServices({
        driver: harness.driver,
        secretChannel: createFakeSecretChannel(),
        modelRuntime: await buildProviderRuntime(new FakeProvider({ responseFor: () => FAKE_REPLY })),
        providerFactory: () => new FakeProvider({ responseFor: () => FAKE_REPLY }),
      });
      try {
        expect(services2.runtime.recoverInterruptedRuns()).toEqual([stuck.id]);
        expect(harness.runs.get(stuck.id)?.status).toBe('interrupted');
        const resumed = await callAsync<{ runId: string; status: string }>(services2, RUN_RESUME_METHOD, {
          runId: stuck.id,
        });
        expect(resumed.status).toBe('streaming');
        await waitFor(() => listMessages(harness, threadId).length === 2);
        const messages = listMessages(harness, threadId);
        expect(messages.filter((message) => message.role === 'user')).toHaveLength(1);
        expect(messages[1]).toMatchObject({ role: 'assistant', text: FAKE_REPLY, runId: stuck.id });

        const userMessage2 = harness.messages.append({ threadId, role: 'user', text: 'second' });
        const stuck2 = harness.runs.create({
          threadId,
          triggerMessageId: userMessage2.id,
          modelRef: { providerId, modelId: 'm1' },
          placement,
        });
        harness.runs.markStreaming(stuck2.id);
        expect(services2.runtime.recoverInterruptedRuns()).toEqual([stuck2.id]);
        call(services2, RUN_DISCARD_METHOD, { runId: stuck2.id });
        expect(harness.runs.get(stuck2.id)?.status).toBe('discarded');
        await expect(
          callAsync(services2, RUN_RESUME_METHOD, { runId: stuck2.id }),
        ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
        await expect(
          callAsync(services2, RUN_RESUME_METHOD, { runId: UNKNOWN_RUN_ID }),
        ).rejects.toMatchObject({ code: 'VALIDATION' });
      } finally {
        services2.dispose();
      }
    } finally {
      harness.driver.close();
    }
  });

  it('discovers runs by thread and status through runs.list (recovery UI)', async () => {
    const harness = await createHarness({ latencyMs: 50_000 });
    try {
      const providerId = addProvider(harness);
      const threadId = createThread(harness, 'A');
      const otherThreadId = createThread(harness, 'B');
      const placement = {
        runtime: { location: 'local' as const },
        inference: { kind: 'model' as const, location: 'local-engine' as const, providerId, modelId: 'm1' },
      };
      const userMessage = harness.messages.append({ threadId, role: 'user', text: 'stuck' });
      const stuck = harness.runs.create({
        threadId,
        triggerMessageId: userMessage.id,
        modelRef: { providerId, modelId: 'm1' },
        placement,
      });
      harness.runs.markStreaming(stuck.id);
      const otherUser = harness.messages.append({ threadId: otherThreadId, role: 'user', text: 'elsewhere' });
      harness.runs.create({
        threadId: otherThreadId,
        triggerMessageId: otherUser.id,
        modelRef: { providerId, modelId: 'm1' },
        placement,
      });

      // Recovery marks every in-flight run interrupted; discovery finds them
      // filtered by thread and status (the resume/discard UI input).
      harness.services.runtime.recoverInterruptedRuns();
      const interrupted = call<{ runs: RunDTO[] }>(harness.services, RUNS_LIST_METHOD, {
        threadId,
        status: 'interrupted',
      });
      expect(interrupted.runs.map((run) => run.id)).toEqual([stuck.id]);
      const elsewhere = call<{ runs: RunDTO[] }>(harness.services, RUNS_LIST_METHOD, {
        threadId: otherThreadId,
      });
      expect(elsewhere.runs).toHaveLength(1);
      expect(elsewhere.runs[0]?.threadId).toBe(otherThreadId);
      // Unfiltered discovery returns both threads' runs, newest first.
      const all = call<{ runs: RunDTO[] }>(harness.services, RUNS_LIST_METHOD, {});
      expect(all.runs).toHaveLength(2);
      // Bounds and unknown keys are validated by the protocol schema.
      expect(() => call(harness.services, RUNS_LIST_METHOD, { limit: 0 })).toThrow();
      expect(() => call(harness.services, RUNS_LIST_METHOD, { unexpected: true })).toThrow();
    } finally {
      harness.driver.close();
    }
  });

  it('dispose cancels in-flight runs and refuses further use', async () => {
    const harness = await createHarness({ latencyMs: 1_200, chunkSize: 4 });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId);
      const threadId = createThread(harness);
      const log = logEvents(harness.services);
      const sent = await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'slow',
        modelRef: { providerId, modelId: 'm1' },
      });
      expect(sent.runId).toMatch(/^run_/);
      // The fake streams chunks in microtasks right after its latency, so
      // dispose while the run is still waiting (deterministically in flight).
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      harness.services.dispose();
      await waitFor(() =>
        eventsOf(log, 'run.completed').some((envelope) => payloadOf<{ status: string }>(envelope).status === 'cancelled'),
      );
      expect(listMessages(harness, threadId)).toHaveLength(1);
      await expect(
        callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
          threadId,
          text: 'more',
          modelRef: { providerId, modelId: 'm1' },
        }),
      ).rejects.toMatchObject({ code: 'INTERNAL' });
      const before = log.envelopes.length;
      call(harness.services, THREADS_CREATE_METHOD, { title: 'after' });
      expect(log.envelopes.length).toBe(before);
      log.stop();
    } finally {
      harness.driver.close();
    }
  });

  it('cancels in-flight runs when the shutdown signal aborts', async () => {
    const controller = new AbortController();
    const harness = await createHarness({ latencyMs: 150, chunkSize: 4 }, { shutdownSignal: controller.signal });
    try {
      const providerId = addProvider(harness);
      addModel(harness, providerId);
      const threadId = createThread(harness);
      const log = logEvents(harness.services);
      await callAsync<ChatSendResult>(harness.services, CHAT_SEND_METHOD, {
        threadId,
        text: 'shutdown me',
        modelRef: { providerId, modelId: 'm1' },
      });
      controller.abort();
      await waitFor(() =>
        eventsOf(log, 'run.completed').some((envelope) => payloadOf<{ status: string }>(envelope).status === 'cancelled'),
      );
      expect(listMessages(harness, threadId)).toHaveLength(1);
      log.stop();
    } finally {
      harness.driver.close();
    }
  });

  it('forwards bus events as protocol envelopes and stops on unsubscribe', async () => {
    const harness = await createHarness();
    try {
      const log = logEvents(harness.services);
      const created = call<{ thread: ThreadSummary }>(harness.services, THREADS_CREATE_METHOD, { title: 'Fwd' });
      expect(log.envelopes).toHaveLength(1);
      const envelope = log.envelopes[0];
      expect(envelope?.v).toBe(ENVELOPE_VERSION);
      expect(envelope?.kind).toBe('event');
      expect(envelope?.event).toBe('thread.updated');
      expect(envelope?.seq).toBe(1);
      expect(payloadOf<{ threadId: string; reason: string }>(envelope)).toMatchObject({
        threadId: created.thread.id,
        reason: 'created',
      });
      log.stop();
      call(harness.services, THREADS_RENAME_METHOD, { threadId: created.thread.id, title: 'Fwd2' });
      expect(log.envelopes).toHaveLength(1);
      call(harness.services, THREADS_DELETE_METHOD, { threadId: created.thread.id });
      expect(log.envelopes).toHaveLength(1);
    } finally {
      harness.driver.close();
    }
  });
});

describe('resolveHandler (H04: own-property dispatch)', () => {
  const handler: RequestHandler = () => undefined;
  const registry: Record<string, RequestHandler> = {
    [APP_INFO_METHOD]: handler,
    [THREADS_LIST_METHOD]: handler,
  };

  it('resolves declared methods', () => {
    expect(resolveHandler(registry, APP_INFO_METHOD)).toBe(handler);
    expect(resolveHandler(registry, THREADS_LIST_METHOD)).toBe(handler);
  });

  it('rejects undeclared methods', () => {
    expect(resolveHandler(registry, 'nope.nope')).toBeUndefined();
    expect(resolveHandler(registry, 'threads')).toBeUndefined();
    expect(resolveHandler(registry, '')).toBeUndefined();
  });

  it('never resolves inherited Object.prototype properties as handlers', () => {
    const inherited = [
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
      'isPrototypeOf',
      'propertyIsEnumerable',
      '__defineGetter__',
      '__defineSetter__',
      '__lookupGetter__',
      '__lookupSetter__',
      '__proto__',
    ];
    for (const method of inherited) {
      expect(resolveHandler(registry, method)).toBeUndefined();
    }
  });

  it('the services registry rejects inherited dispatch through the real handlers', async () => {
    // End-to-end shape of H04: the production registry is a plain object
    // literal; dispatch must not reach Object.prototype through it.
    const driver = await createSqlDriver({ path: ':memory:' });
    migrate(driver);
    const services = createCoreHostServices({
      driver,
      secretChannel: createFakeSecretChannel(),
    });
    try {
      expect(resolveHandler(services.handlers, 'constructor')).toBeUndefined();
      expect(resolveHandler(services.handlers, '__proto__')).toBeUndefined();
      expect(resolveHandler(services.handlers, APP_INFO_METHOD)).toBeTypeOf('function');
    } finally {
      services.dispose();
      driver.close();
    }
  });
});