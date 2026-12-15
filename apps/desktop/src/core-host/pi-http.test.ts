import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createSqlDriver, migrate } from '@cas/persistence';
import type { ModelEvent, ModelProvider, ProjectDTO, RunDTO, ThreadSummary } from '@cas/protocol';
import { createCoreHostServices, type CoreHostServices } from './composition';
import { InferenceAdmission } from './inference-admission';

const BASE_URL = 'http://127.0.0.1:8080/v1';
const MODEL_ID = 'fixture';
const open: Array<() => void> = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A registry-side provider that never infers: discovery and health only. The
// run below streams through the real Pi ModelRuntime built from SQLite.
const registryProvider = (): ModelProvider => ({
  id: 'live-registry',
  kind: 'openai-compatible',
  location: 'local',
  listModels: async () => [],
  healthCheck: async () => ({ ok: true }),
  stream(): AsyncIterable<ModelEvent> {
    throw new Error('inference runs through the Pi model runtime, not the registry provider');
  },
});

async function liveApp(capacity?: number, maxOutputTokens = 400) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cas-live-'));
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const services: CoreHostServices = createCoreHostServices({
    driver,
    secretChannel: { encrypt: async (v) => v, decrypt: async (v) => v, close: () => undefined },
    providerFactory: registryProvider,
    // No injected runtime: the composition builds the real Pi ModelRuntime and
    // registers the fixture provider from SQLite on first use.
    retry: { maxRetries: 1, baseDelayMs: 20 },
    ...(capacity === undefined
      ? {}
      : {
          inferenceBackends: [{ endpoints: [BASE_URL], maxConcurrent: capacity }],
        }),
    dataDir,
    dbPath: join(dataDir, 'studio.db'),
    pickFolder: async () => dataDir,
    confirmFolderTrust: async () => true,
    tools: {
      checkpointsDir: join(dataDir, 'checkpoints'),
      // The profile itself is protected; the test never writes into the folder.
      protectedRoots: [dataDir],
      confirmWriteAccess: async () => true,
    },
  });
  open.push(() => {
    services.dispose();
    driver.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
    const handler = services.handlers[method];
    if (handler === undefined) throw new Error(`missing handler ${method}`);
    return (await handler(params)) as T;
  };
  async function addProvider(baseUrl = BASE_URL, name = 'Local HTTP fixture') {
    const { provider } = await call<{ provider: { id: string } }>('providers.upsert', {
      kind: 'openai-compatible',
      name,
      settings: { temperature: 0.35, maxOutputTokens },
      location: 'local',
      baseUrl,
    });
    // The model row exactly as discovery would leave it: the run's modelRef
    // resolves against SQLite and the engine registers the model from it.
    driver.run(
      `INSERT INTO models (provider_id, model_id, info_json, source, discovered_at) VALUES (?, ?, ?, 'provider_api', 1)`,
      [
        provider.id,
        MODEL_ID,
        JSON.stringify({
          id: MODEL_ID,
          displayName: MODEL_ID,
          contextWindow: 262_144,
          maxOutputTokens: 8_192,
          capabilities: [],
          source: 'provider_api',
        }),
      ],
    );
    return { providerId: provider.id, modelId: MODEL_ID };
  }
  const modelRef = await addProvider();
  const { project } = await call<{ project: ProjectDTO }>('projects.create', { name: 'live' });
  const { path } = await call<{ path: string }>('projects.pickFolder');
  const { project: trusted } = await call<{ project: ProjectDTO }>('projects.addFolder', {
    projectId: project.id,
    path,
  });
  const addThread = async () =>
    (await call<{ thread: ThreadSummary }>('threads.create', { projectId: project.id })).thread.id;

  async function runUntilSettled(threadId: string, text: string, model = modelRef): Promise<RunDTO> {
    const { runId } = await call<{ runId: string }>('chat.send', { threadId, text, modelRef: model });
    for (let i = 0; i < 300; i += 1) {
      const { runs } = await call<{ runs: RunDTO[] }>('runs.list', { threadId });
      const run = runs.find((candidate) => candidate.id === runId);
      if (run !== undefined && !['queued', 'streaming'].includes(run.status)) return run;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the run did not settle');
  }
  return {
    addProvider,
    addThread,
    call,
    runUntilSettled,
    threadId: await addThread(),
    modelRef,
    runtime: services.runtime,
    bus: services.bus,
    project: trusted,
    driver,
  };
}

it.each([1, 2])('runs a delegation batch with backend capacity %i', async (capacity) => {
  const headers = { 'Content-Type': 'text/event-stream' };
  let first!: ReadableStreamDefaultController<Uint8Array>;
  let second!: ReadableStreamDefaultController<Uint8Array>;
  const firstBody = new ReadableStream<Uint8Array>({
    start(controller) {
      first = controller;
    },
  });
  const secondBody = new ReadableStream<Uint8Array>({
    start(controller) {
      second = controller;
    },
  });
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(sse('', { name: 'delegate', arguments: '{"tasks":["First","Second"]}' }), { headers }),
    )
    .mockResolvedValueOnce(new Response(firstBody, { headers }))
    .mockResolvedValueOnce(new Response(secondBody, { headers }))
    .mockResolvedValueOnce(new Response(sse('Batch complete'), { headers }));
  vi.stubGlobal('fetch', fetchMock);
  const app = await liveApp(capacity);
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  const result = app.runUntilSettled(app.threadId, 'Delegate independently');
  const statuses = async () =>
    (
      await app.call<{ delegations: Array<{ status: string }> }>('delegations.list', {
        threadId: app.threadId,
      })
    ).delegations
      .map(({ status }) => status)
      .sort();
  await vi.waitFor(async () =>
    expect(await statuses()).toEqual(capacity === 1 ? ['queued', 'running'] : ['running', 'running']),
  );
  expect(fetchMock).toHaveBeenCalledTimes(capacity + 1);
  await expect(app.call('app.info')).resolves.toBeDefined();
  await expect(app.call('runs.list', { threadId: app.threadId })).resolves.toMatchObject({
    runs: [expect.objectContaining({ status: 'streaming' })],
  });
  first.enqueue(sse('First finding'));
  first.close();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  second.enqueue(sse('Second finding'));
  second.close();
  await expect(result).resolves.toMatchObject({ status: 'completed' });
  expect(await statuses()).toEqual(['completed', 'completed']);
  const payload = await new Request(fetchMock.mock.calls[3]![0]).text();
  expect(payload).toContain('First finding');
  expect(payload).toContain('Second finding');
});

function sse(text: string, tool?: { name: string; arguments: string; id?: string }, finish = 'stop', output = 20): Uint8Array {
  const data = {
    id: 'chatcmpl-test',
    object: 'chat.completion.chunk',
    created: 1,
    model: MODEL_ID,
    choices: [
      {
        index: 0,
        delta: tool
          ? {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: tool.id ?? 'call_fixture',
                  type: 'function',
                  function: { name: tool.name, arguments: tool.arguments },
                },
              ],
            }
          : { role: 'assistant', content: text },
        finish_reason: tool ? 'tool_calls' : finish,
      },
    ],
    usage: { prompt_tokens: 100, completion_tokens: output, total_tokens: 100 + output },
  };
  return new TextEncoder().encode('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n');
}

it('lets Pi use the model configuration across a long delegation without accumulated token caps', async () => {
  const respond = (body: Uint8Array) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  const fetchMock = vi.fn<typeof fetch>();
  fetchMock.mockResolvedValueOnce(respond(sse('', { name: 'delegate', arguments: '{"task":"Long investigation"}' })));
  const steps = 10;
  for (let index = 0; index < steps; index++) {
    fetchMock.mockResolvedValueOnce(respond(sse('', {
      name: 'delegate', arguments: '{"task":"Forbidden recursion"}', id: `explore_${index}`,
    }, 'stop', 2600)));
  }
  fetchMock.mockResolvedValueOnce(respond(sse('Synthesized result')));
  fetchMock.mockResolvedValueOnce(respond(sse('Parent answer')));
  vi.stubGlobal('fetch', fetchMock);
  const app = await liveApp(1, 4096);
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  expect((await app.runUntilSettled(app.threadId, 'Investigate')).status).toBe('completed');
  const payloads = await Promise.all(fetchMock.mock.calls.map(async ([request]) => await new Request(request).json() as {
    max_tokens?: number; max_completion_tokens?: number; tools?: unknown[]; messages: unknown[];
  }));
  expect(payloads).toHaveLength(steps + 3);
  const exploration = payloads[1]!;
  const synthesis = payloads[steps + 1]!;
  expect(exploration.max_tokens ?? exploration.max_completion_tokens).toBe(4096);
  expect(synthesis.max_tokens ?? synthesis.max_completion_tokens).toBe(4096);
  expect(synthesis.tools?.length).toBeGreaterThan(0);
  expect(JSON.stringify(payloads[steps + 2]?.messages)).toContain('Synthesized result');
});

it.each([20, 4096])('preserves a Pi length stop with %i output tokens as a partial result', async (output) => {
  const respond = (body: Uint8Array) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(respond(sse('', { name: 'delegate', arguments: '{"task":"Investigate bounded work"}' })))
    .mockResolvedValueOnce(respond(sse('Incomplete opening sentence', undefined, 'length', output)))
    .mockResolvedValueOnce(respond(sse('Parent answer')));
  vi.stubGlobal('fetch', fetchMock);
  const app = await liveApp(1, 4096);
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  expect((await app.runUntilSettled(app.threadId, 'Investigate')).status).toBe('completed');
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(app.runtime.listDelegations(app.threadId)[0]).toMatchObject({
    status: 'partial', result: 'Incomplete opening sentence',
  });
  expect(await new Request(fetchMock.mock.calls[2]![0]).text()).toContain('Incomplete opening sentence');
});

it('publishes explicitly linked plan attempts, including a partial result and a retry', async () => {
  const app = await liveApp(1);
  const respond = (body: Uint8Array) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  const attempt = (id: string) => {
    const plan = app.driver.get<{ id: string }>('SELECT id FROM plans')!;
    return respond(sse('', { name: 'delegate', id,
      arguments: JSON.stringify({ task: 'Inspect the same areas', planTask: { planId: plan.id, taskKey: 't1' } }),
    }));
  };
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(respond(sse('', { name: 'plan__create', arguments: '{"replaces":0,"title":"Research","tasks":[{"title":"Inspect the areas"}]}' })))
    .mockImplementationOnce(async () => attempt('first_attempt'))
    .mockResolvedValueOnce(respond(sse('Cut short', undefined, 'length')))
    .mockImplementationOnce(async () => attempt('second_attempt'))
    .mockResolvedValueOnce(respond(sse('Additional evidence')))
    .mockResolvedValueOnce(respond(sse('Review remains outstanding')))
    .mockResolvedValueOnce(respond(sse('')));
  vi.stubGlobal('fetch', fetchMock);
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  const states: string[] = [];
  const unsubscribe = app.bus.on('delegation.updated', ({ payload }) => {
    expect(payload.threadId).toBe(app.threadId);
    const row = app.runtime.listDelegations(app.threadId).find(({ id }) => id === payload.delegationId);
    if (row) states.push(row.status);
  });
  try {
    expect((await app.runUntilSettled(app.threadId, 'Inspect the areas')).status).toBe('completed');
    const rows = app.runtime.listDelegations(app.threadId);
    expect(rows.map(({ status }) => status)).toEqual(['partial', 'completed']);
    expect(rows[0]?.planTask).toMatchObject({ taskKey: 't1' });
    expect(rows[1]?.planTask).toEqual(rows[0]?.planTask);
    expect(states).toEqual(expect.arrayContaining(['queued', 'running', 'partial', 'completed']));
    const { plans } = await app.call<{ plans: Array<{ tasks: Array<{ status: string }> }> }>('plan.list', { threadId: app.threadId });
    expect(plans[0]?.tasks[0]?.status).toBe('pending');
  } finally {
    unsubscribe();
  }
});

it('delegates through a single inference slot with isolated history, read-only tools and recorded usage', async () => {
  const respond = (body: Uint8Array) =>
    new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      respond(sse('', { name: 'delegate', arguments: '{"task":"Check the supplied fact"}' })),
    )
    .mockResolvedValueOnce(
      respond(sse('', { name: 'delegate', arguments: '{"task":"Forbidden recursive task"}' })),
    )
    .mockResolvedValueOnce(respond(sse('Independent finding')))
    .mockResolvedValueOnce(respond(sse('Parent final answer')));
  vi.stubGlobal('fetch', fetchMock);
  const app = await liveApp();
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  const run = await app.runUntilSettled(app.threadId, 'Private parent history');
  expect(run.status).toBe('completed');
  expect(run.usage).toMatchObject({ inputTokens: 200, outputTokens: 40 });
  const payloads = await Promise.all(fetchMock.mock.calls.map(([request]) => new Request(request).text()));
  expect(payloads).toHaveLength(4);
  expect(payloads[1]).toContain('Check the supplied fact');
  expect(payloads[1]).not.toContain('Private parent history');
  for (const name of ['delegate', 'write', 'edit', 'bash', 'powershell']) {
    expect(payloads[1]).not.toContain(`"name":"${name}"`);
  }
  expect(payloads[3]).toContain('Independent finding');
  expect(
    app.driver.all(
      'SELECT parent_thread_id, parent_run_id, parent_call_id, status, usage_json FROM delegations',
    ),
  ).toEqual([
    expect.objectContaining({
      parent_thread_id: app.threadId,
      parent_run_id: run.id,
      parent_call_id: 'call_fixture',
      status: 'completed',
      usage_json: expect.stringContaining('"output":40'),
    }),
  ]);
  app.driver.run(
    "INSERT INTO delegations (id, parent_thread_id, parent_run_id, parent_call_id, status) VALUES (?, ?, ?, ?, 'running')",
    ['simulated-crash', app.threadId, run.id, 'another_call'],
  );
  app.runtime.recoverInterruptedRuns();
  expect(app.driver.get("SELECT status FROM delegations WHERE id = 'simulated-crash'")).toEqual({
    status: 'interrupted',
  });
  expect(fetchMock).toHaveBeenCalledTimes(4);
  const restored = await app.call<{ delegations: Array<{ task: string; result: string }> }>(
    'delegations.list',
    { threadId: app.threadId },
  );
  expect(restored.delegations[0]).toMatchObject({
    task: 'Check the supplied fact',
    result: 'Independent finding',
    status: 'completed',
  });
  app.driver.run("UPDATE delegations SET activity_json = NULL WHERE status = 'completed'");
  const legacy = await app.call<{ delegations: Array<{ task: string; result: string }> }>(
    'delegations.list',
    { threadId: app.threadId },
  );
  expect(legacy.delegations[0]).toMatchObject({
    task: 'Check the supplied fact',
    result: 'Independent finding',
    status: 'completed',
  });
});

it('cancels delegation with the parent and frees the slot for another conversation', async () => {
  const cancel = vi.fn();
  const headers = { 'Content-Type': 'text/event-stream' };
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response(sse('', { name: 'delegate', arguments: '{"task":"Wait"}' }), { headers }),
    )
    .mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { headers }))
    .mockResolvedValueOnce(new Response(sse('Next conversation'), { headers }));
  vi.stubGlobal('fetch', fetchMock);
  const app = await liveApp();
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  const second = await app.addThread();
  const { runId } = await app.call<{ runId: string }>('chat.send', {
    threadId: app.threadId,
    text: 'Delegate',
    modelRef: app.modelRef,
  });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  await app.call('run.cancel', { runId });
  await vi.waitFor(() =>
    expect(app.driver.get('SELECT status FROM delegations')).toEqual({ status: 'cancelled' }),
  );
  expect(cancel).toHaveBeenCalledOnce();
  expect((await app.runUntilSettled(second, 'Continue')).status).toBe('completed');
});

it('allows more than three delegations in one parent run', async () => {
  const headers = { 'Content-Type': 'text/event-stream' };
  const respond = (body: Uint8Array) => new Response(body, { headers });
  const fetchMock = vi.fn<typeof fetch>();
  const app = await liveApp();
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  for (let count = 1; count <= 4; count++) {
    fetchMock.mockResolvedValueOnce(
      respond(
        sse('', {
          name: 'delegate',
          arguments: JSON.stringify({ task: `Task ${count}` }),
          id: `call_${count}`,
        }),
      ),
    );
    fetchMock.mockResolvedValueOnce(respond(sse(`Result ${count}`)));
  }
  fetchMock.mockResolvedValueOnce(respond(sse('Parent finished')));
  vi.stubGlobal('fetch', fetchMock);
  expect((await app.runUntilSettled(app.threadId, 'Delegate multiple tasks')).status).toBe('completed');
  expect(fetchMock).toHaveBeenCalledTimes(9);
  expect(app.driver.all('SELECT status FROM delegations')).toEqual(
    Array.from({ length: 4 }, () => ({ status: 'completed' })),
  );
  expect(await new Request(fetchMock.mock.calls[8]![0]).text()).toContain('Result 4');
});

it('returns the complete Pi report without clipping it in CAS', async () => {
  const headers = { 'Content-Type': 'text/event-stream' };
  const respond = (body: Uint8Array) => new Response(body, { headers });
  const report = 'Findings. '.repeat(2400) + 'End of report.';
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(respond(sse('', { name: 'delegate', arguments: '{"task":"Inspect"}' })))
    .mockResolvedValueOnce(respond(sse(report)))
    .mockResolvedValueOnce(respond(sse('Parent received the report')));
  vi.stubGlobal('fetch', fetchMock);
  const app = await liveApp();
  await app.call('models.setToolCalling', { ...app.modelRef, enabled: true });
  expect((await app.runUntilSettled(app.threadId, 'Delegate')).status).toBe('completed');
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const [child] = app.runtime.listDelegations(app.threadId);
  expect(child).toMatchObject({
    status: 'completed',
    result: report,
    usage: { input: 100, output: 20, measured: 1, unknown: 0 },
  });
  expect(await new Request(fetchMock.mock.calls[2]![0]).text()).toContain('End of report.');
});

it('uses real Pi HTTP integration without sending a placeholder or following redirects', async () => {
  const requests: Request[] = [];
  const mock = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const req = new Request(input, init);
    requests.push(req);
    return new Response(sse('ok'), {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  vi.stubGlobal('fetch', mock);
  try {
    const app = await liveApp();
    const run = await app.runUntilSettled(app.threadId, 'hello');
    expect(run.error).toBeNull();
    expect(run.status).toBe('completed');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.has('authorization')).toBe(false);
    expect(requests[0]?.redirect).toBe('error');
    const payload = (await requests[0]?.json()) as Record<string, unknown>;
    expect(payload['model']).toBe(MODEL_ID);
    expect(payload['temperature']).toBe(0.35);
    expect(payload['max_tokens'] ?? payload['max_completion_tokens']).toBe(400);
    expect(requests[0]?.url).toBe(BASE_URL + '/chat/completions');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('queues Pi compaction and a chat through an alias behind an open chat stream', async () => {
  const headers = { 'Content-Type': 'text/event-stream' };
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(sse('first'), { headers }))
    .mockResolvedValueOnce(new Response(sse('x'.repeat(92_000)), { headers }))
    .mockResolvedValueOnce(new Response(sse('last'), { headers }))
    .mockResolvedValueOnce(new Response(body, { headers }))
    .mockResolvedValueOnce(new Response(sse('summary'), { headers }))
    .mockResolvedValueOnce(new Response(sse('alias'), { headers }));
  vi.stubGlobal('fetch', fetchMock);
  const requests = vi.spyOn(InferenceAdmission.prototype, 'request');
  const app = await liveApp();
  const alias = await app.addProvider('http://localhost:8080/v1', 'Alias');
  const streamThread = await app.addThread();
  const aliasThread = await app.addThread();
  for (const text of ['first', 'large result', 'next']) {
    expect((await app.runUntilSettled(app.threadId, text)).status).toBe('completed');
  }

  const stream = app.runUntilSettled(streamThread, 'hold the stream');
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  const compact = app.runtime.compactThread(app.threadId, app.modelRef);
  await vi.waitFor(() => expect(requests).toHaveBeenCalledTimes(5));
  const aliased = app.runUntilSettled(aliasThread, 'use the alias', alias);
  await vi.waitFor(() => expect(requests).toHaveBeenCalledTimes(6));
  expect(fetchMock).toHaveBeenCalledTimes(4);

  controller.enqueue(sse('finished'));
  controller.close();
  await expect(stream).resolves.toMatchObject({ status: 'completed' });
  await expect(compact).resolves.toMatchObject({ summary: { narrative: 'summary' } });
  await expect(aliased).resolves.toMatchObject({ status: 'completed' });
  expect(fetchMock.mock.calls.slice(4).map(([request]) => new Request(request).url)).toEqual([
    BASE_URL + '/chat/completions',
    'http://localhost:8080/v1/chat/completions',
  ]);
});

it('releases a retryable HTTP error before retrying so another session can run', async () => {
  let fail!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    fail = resolve;
  });
  const headers = { 'Content-Type': 'text/event-stream' };
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce(new Response(sse('other session'), { headers }))
    .mockResolvedValueOnce(new Response(sse('retried'), { headers }));
  vi.stubGlobal('fetch', fetchMock);
  const requests = vi.spyOn(InferenceAdmission.prototype, 'request');
  const app = await liveApp();
  const secondThread = await app.addThread();
  const retrying = app.runUntilSettled(app.threadId, 'retry this');
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const other = app.runUntilSettled(secondThread, 'other session');
  await vi.waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  fail(new Response('remote error', { status: 503 }));

  await expect(other).resolves.toMatchObject({ status: 'completed' });
  await expect(retrying).resolves.toMatchObject({ status: 'completed' });
  const payloads = await Promise.all(fetchMock.mock.calls.map(([request]) => new Request(request).text()));
  expect(payloads).toHaveLength(3);
  expect(payloads[0]).toContain('retry this');
  expect(payloads[1]).toContain('other session');
  expect(payloads[2]).toContain('retry this');
});

it('rechecks the conversation scope after waiting for a backend slot', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
  vi.stubGlobal('fetch', fetchMock);
  const requests = vi.spyOn(InferenceAdmission.prototype, 'request');
  const app = await liveApp();
  const secondThread = await app.addThread();
  const active = app.runUntilSettled(app.threadId, 'already sent');
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const queued = app.runUntilSettled(secondThread, 'still private');
  await vi.waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  await app.call('projects.removeFolder', {
    projectId: app.project.id,
    folderId: app.project.folders[0]?.id,
  });
  controller.enqueue(sse('finished'));
  controller.close();

  await active;
  await expect(queued).resolves.toMatchObject({ status: 'interrupted' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
