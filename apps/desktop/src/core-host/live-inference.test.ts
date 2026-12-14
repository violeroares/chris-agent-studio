import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSqlDriver, migrate } from '@cas/persistence';
import type { ModelEvent, ModelProvider, ProjectDTO, RunDTO, ThreadSummary } from '@cas/protocol';
import { createCoreHostServices, type CoreHostServices } from './composition';

/**
 * REAL inference against a live local server (Basalt), for Chris to run — the
 * agent-side suite scripts the model stream and never touches a provider.
 *
 * Skipped unless `CAS_LIVE=1`, so the default `pnpm test` / `pnpm check` never
 * reach a network. Run it by hand with the server up:
 *
 *   $env:CAS_LIVE=1
 *   $env:CAS_LIVE_BASE_URL='http://127.0.0.1:8080/v1'   # default
 *   $env:CAS_LIVE_MODEL='Qwen4-35B-A3B'                 # default
 *   corepack pnpm exec vitest run apps/desktop/src/core-host/live-inference.test.ts
 *
 * Sequential on purpose: Basalt admits ONE concurrent inference, so nothing
 * here fans out and no server is ever started by the test. The provider and its
 * model are written straight to SQLite (as discovery would leave them) so the
 * test does not depend on the server exposing a catalog endpoint.
 *
 * Caveat (ADR-111): an openai-compatible provider offers tools only when the
 * model reports the `tools` capability or the user overrides it; with the plain
 * row below (`capabilities: []`) the run is pure inference — no tool loadout.
 * Tool calling against Basalt is verified from the app (dev mode), not here.
 */

const LIVE = process.env['CAS_LIVE'] === '1';
const BASE_URL = process.env['CAS_LIVE_BASE_URL'] ?? 'http://127.0.0.1:8080/v1';
const MODEL_ID = process.env['CAS_LIVE_MODEL'] ?? 'Qwen4-35B-A3B';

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
    name: 'Basalt (live)',
    location: 'local',
    baseUrl: BASE_URL,
  });
  // The model row exactly as discovery would leave it: the run's modelRef
  // resolves against SQLite and the engine registers the model from it.
  driver.run(
    `INSERT INTO models (provider_id, model_id, info_json, source, discovered_at) VALUES (?, ?, ?, 'provider_api', 1)`,
    [provider.id, MODEL_ID, JSON.stringify({ id: MODEL_ID, displayName: MODEL_ID, contextWindow: 262_144, maxOutputTokens: 8_192, capabilities: [], source: 'provider_api' })],
  );
  const { project } = await call<{ project: ProjectDTO }>('projects.create', { name: 'live' });
  const { path } = await call<{ path: string }>('projects.pickFolder');
  await call('projects.addFolder', { projectId: project.id, path });
  const { thread } = await call<{ thread: ThreadSummary }>('threads.create', { projectId: project.id });
  const modelRef = { providerId: provider.id, modelId: MODEL_ID };

  async function runUntilSettled(threadId: string, text: string): Promise<RunDTO> {
    const { runId } = await call<{ runId: string }>('chat.send', { threadId, text, modelRef });
    for (let i = 0; i < 12_000; i += 1) {
      const { runs } = await call<{ runs: RunDTO[] }>('runs.list', { threadId });
      const run = runs.find((candidate) => candidate.id === runId);
      if (run !== undefined && !['queued', 'streaming'].includes(run.status)) return run;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the run did not settle');
  }
  return { call, runUntilSettled, threadId: thread.id, modelRef };
}

// The suite is skipped unless CAS_LIVE=1; the body only runs against a server.
const suite = LIVE ? describe : describe.skip;

suite('real inference against a live local server (Chris runs this)', () => {
  it(
    'answers a plain prompt end to end through the Pi engine',
    async () => {
      const { runUntilSettled, threadId } = await liveApp();
      const run = await runUntilSettled(threadId, 'Responde con una sola palabra: listo.');
      expect(run.status, `the run did not complete: ${run.error ? JSON.stringify(run.error) : 'no error recorded'}`).toBe('completed');
    },
    180_000,
  );

  it(
    'keeps the conversation going on the same thread',
    async () => {
      const { runUntilSettled, threadId } = await liveApp();
      const first = await runUntilSettled(threadId, 'Di hola.');
      expect(first.status).toBe('completed');
      const second = await runUntilSettled(threadId, 'Ahora di adiós.');
      expect(second.status).toBe('completed');
    },
    180_000,
  );
});
