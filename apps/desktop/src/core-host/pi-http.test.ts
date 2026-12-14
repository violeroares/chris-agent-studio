import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createSqlDriver, migrate } from '@cas/persistence';
import type { ModelEvent, ModelProvider, ProjectDTO, RunDTO, ThreadSummary } from '@cas/protocol';
import { createCoreHostServices, type CoreHostServices } from './composition';

const BASE_URL = 'http://127.0.0.1:8080/v1';
const MODEL_ID = 'fixture';
const open: Array<() => void> = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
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

async function liveApp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'cas-live-'));
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const services: CoreHostServices = createCoreHostServices({
    driver,
    secretChannel: { encrypt: async (v) => v, decrypt: async (v) => v, close: () => undefined },
    providerFactory: registryProvider,
    // No injected runtime: the composition builds the real Pi ModelRuntime and
    // registers the Basalt provider from SQLite on first use.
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
  const { provider } = await call<{ provider: { id: string } }>('providers.upsert', {
    kind: 'openai-compatible',
    name: 'Local HTTP fixture',
    settings:{temperature:0.35,maxOutputTokens:400},
    location: 'local',
    baseUrl: BASE_URL,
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
  const { project } = await call<{ project: ProjectDTO }>('projects.create', { name: 'live' });
  const { path } = await call<{ path: string }>('projects.pickFolder');
  await call('projects.addFolder', { projectId: project.id, path });
  const { thread } = await call<{ thread: ThreadSummary }>('threads.create', { projectId: project.id });
  const modelRef = { providerId: provider.id, modelId: MODEL_ID };

  async function runUntilSettled(threadId: string, text: string): Promise<RunDTO> {
    const { runId } = await call<{ runId: string }>('chat.send', { threadId, text, modelRef });
    for (let i = 0; i < 300; i += 1) {
      const { runs } = await call<{ runs: RunDTO[] }>('runs.list', { threadId });
      const run = runs.find((candidate) => candidate.id === runId);
      if (run !== undefined && !['queued', 'streaming'].includes(run.status)) return run;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the run did not settle');
  }
  return { call, runUntilSettled, threadId: thread.id, modelRef };
}

it('uses real Pi HTTP integration without sending a placeholder or following redirects', async () => {
  const requests: Request[] = [];
  const mock = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const req = new Request(input, init);
    requests.push(req);
    const data = {
      id: 'chatcmpl-test',
      object: 'chat.completion.chunk',
      created: 1,
      model: MODEL_ID,
      choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    };
    return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n', {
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
    const payload=await requests[0]?.json() as Record<string,unknown>;
    expect(payload['model']).toBe(MODEL_ID);
    expect(payload['temperature']).toBe(0.35);
    expect(payload['max_tokens']??payload['max_completion_tokens']).toBe(400);
    expect(requests[0]?.url).toBe(BASE_URL + '/chat/completions');
  } finally {
    vi.unstubAllGlobals();
  }
});
