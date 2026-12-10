import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';

/**
 * Core Host recovery E2E (H03, R1 block 6): a dead Core Host must never leave
 * the renderer waiting forever. Scenarios:
 *
 *  A. crash during boot (the SQLite file cannot be opened) → recoverable
 *     panel + explicit reconnect that stays honest (fails again, no fake ready);
 *  B. crash with an in-flight request → the disconnect notice reaches the
 *     renderer promptly (no endless wait), the dead request never receives a
 *     zombie answer, the panel appears and reconnect recovers the bridge.
 *     Pending client requests are rejected with E_TRANSPORT by
 *     StudioClient.dispose on disconnect (unit-tested in @cas/protocol); the
 *     raw send here proves notice propagation and channel invalidation at
 *     E2E level;
 *  C. crash with active runs → after reconnect the runs are `interrupted`
 *     (startup recovery) and the conversation UI offers resume/discard,
 *     integrated with the interrupted-run treatment of R1 (MODELO-DATOS §5).
 *
 * H03 audit additions (transport session recovery):
 *
 *  D. the renderer-side end closes while the Core Host stays alive (the
 *     stranded session the audit found: main kept the slot occupied and the
 *     next attach timed out) → the reconnect replaces the channel and never
 *     replays writes;
 *  E. a live-but-unresponsive Core Host (fixture fork #1, dev-only entry
 *     seam) → the reconnect probes it, restarts the owned process and
 *     recovers the bridge; the fork counter proves the restart and the call
 *     log proves no write was replayed.
 *
 * The Core Host is killed from the test process (taskkill on the Electron
 * utility child) — a process the app itself launched, never an external one.
 */

test.setTimeout(240_000);

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');

interface CasBridgeLike {
  connect(): Promise<void>;
  send(data: unknown): void;
  onMessage(handler: (data: unknown) => void): () => void;
  onDisconnected(handler: (reason: string) => void): () => void;
  close(): void;
}

interface ResponseLike {
  kind: string;
  id?: string;
  ok?: boolean;
  result?: unknown;
  error?: { code?: string; message?: string } | null;
}

interface RunLike {
  id: string;
  threadId: string;
  status: string;
}

async function launchApp(userDataDir: string, env?: Record<string, string>): Promise<ElectronApplication> {
  // Playwright replaces the environment when `env` is given: copy the
  // inherited one so the app keeps a valid base (PATH, temp dirs, ...).
  const fullEnv: { [key: string]: string } = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      fullEnv[key] = value;
    }
  }
  return electron.launch({
    args: [APP_ENTRY, `--user-data-dir=${userDataDir}`],
    ...(env === undefined ? {} : { env: { ...fullEnv, ...env } }),
  });
}

async function callViaBridge(page: Page, method: string, params: unknown): Promise<unknown> {
  const args: [string, unknown] = [method, params];
  return page.evaluate(async ([m, p]) => {
    const bridge = (window as unknown as { casBridge: CasBridgeLike }).casBridge;
    await bridge.connect();
    const id = `e2e-${m}-${Date.now()}`;
    const envelope = await new Promise<ResponseLike>((resolve, reject) => {
      let off: (() => void) | null = null;
      const timer = setTimeout(() => {
        off?.();
        reject(new Error(`timed out waiting for response to ${m}`));
      }, 15_000);
      off = bridge.onMessage((data: unknown) => {
        const candidate = data as ResponseLike | null;
        if (candidate !== null && candidate.kind === 'response' && candidate.id === id) {
          clearTimeout(timer);
          off?.();
          resolve(candidate);
        }
      });
      bridge.send({ v: 1, kind: 'request', id, method: m, params: p });
    });
    if (envelope.ok !== true) {
      throw new Error(`method ${m} failed: ${JSON.stringify(envelope.error)}`);
    }
    return envelope.result;
  }, args);
}

async function waitForReady(page: Page): Promise<void> {
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
}

/**
 * Kills the Core Host utility process of the running app.
 *
 * Playwright may launch Electron through a shell wrapper on Windows (the
 * reported pid is `cmd.exe`, and the real Electron main — with the Core Host
 * one level deeper — is its child), so the whole descendant tree is walked
 * instead of direct children only. Within the tree, only the Node.js utility
 * service matches (`--type=utility` plus `node.mojom.NodeService`, what
 * `utilityProcess.fork` spawns): GPU, renderer and Chromium's own
 * NetworkService utility are never touched.
 */
function killUtilityProcesses(parentPid: number): number[] {
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { ' +
    '"{0}|{1}|{2}" -f $_.ProcessId, $_.ParentProcessId, $_.CommandLine }';
  const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  const childrenOf = new Map<number, number[]>();
  const commandOf = new Map<number, string>();
  for (const line of out.split(/\r?\n/)) {
    const first = line.indexOf('|');
    const second = line.indexOf('|', first + 1);
    if (first < 0 || second < 0) {
      continue;
    }
    const pid = Number(line.slice(0, first));
    const parent = Number(line.slice(first + 1, second));
    if (!Number.isInteger(pid) || !Number.isInteger(parent) || pid <= 0 || parent <= 0) {
      continue;
    }
    commandOf.set(pid, line.slice(second + 1));
    const siblings = childrenOf.get(parent);
    if (siblings === undefined) {
      childrenOf.set(parent, [pid]);
    } else {
      siblings.push(pid);
    }
  }
  const pids: number[] = [];
  const queue: number[] = [parentPid];
  const seen = new Set<number>(queue);
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      continue;
    }
    for (const child of childrenOf.get(current) ?? []) {
      if (seen.has(child)) {
        continue;
      }
      seen.add(child);
      const command = commandOf.get(child) ?? '';
      if (command.includes('--type=utility') && command.includes('node.mojom.NodeService')) {
        pids.push(child);
      }
      queue.push(child);
    }
  }
  for (const pid of pids) {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/F'], { timeout: 10_000 });
  }
  return pids;
}

/** Accepts connections and never answers: requests stay in flight. */
async function startHangingServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server: Server = createServer((req) => {
    req.resume();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('unexpected hanging server address');
  }
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      });
    },
  };
}

/**
 * E2E fixture Core Host (H03 audit), forked through the dev-only
 * `CAS_CORE_HOST_ENTRY` seam. Fork #1 stays alive but never answers (the
 * live-but-unresponsive child); later forks are a minimal healthy mini-host.
 * The fork counter file lets the test assert main restarted the owned
 * process; the call log proves which methods the sessions requested.
 */
const FIXTURE_CORE_HOST_SOURCE = `
'use strict';
const fs = require('node:fs');

const forkLogPath = process.env['CAS_E2E_FORK_LOG'];
const callLogPath = process.env['CAS_E2E_CALL_LOG'];

let forkCount = 0;
try {
  forkCount = Number.parseInt(fs.readFileSync(forkLogPath, 'utf8'), 10) || 0;
} catch (error) {
  forkCount = 0;
}
forkCount += 1;
fs.writeFileSync(forkLogPath, String(forkCount), 'utf8');

const parentPort = process.parentPort;

if (forkCount === 1) {
  // Live but unresponsive: every control message (attach, ping) and every
  // bridge request falls into the void. The keep-alive interval keeps the
  // process alive so main must detect the silence with its liveness probe.
  setInterval(() => undefined, 1000000);
} else {
  // Minimal healthy mini-host: answers the liveness probe and the read-only
  // methods the boot flow uses; logs every requested method for the audit.
  let bridgePort = null;

  parentPort.on('message', (event) => {
    const data = event.data;
    if (data === null || typeof data !== 'object') {
      return;
    }
    if (data.type === 'ping') {
      parentPort.postMessage({ type: 'pong', attempt: data.attempt });
      return;
    }
    if (data.type !== 'attach') {
      return;
    }
    const port = event.ports && event.ports[0];
    if (port === undefined) {
      process.exit(1);
      return;
    }
    // The attach carries the private secret port too (R1-D7); the mini-host
    // never uses it and simply drops the reference.
    bridgePort = port;
    bridgePort.start();
    bridgePort.on('message', (bridgeEvent) => {
      const envelope = bridgeEvent.data;
      if (envelope === null || typeof envelope !== 'object' || envelope.kind !== 'request') {
        return;
      }
      const method = String(envelope.method);
      try {
        fs.appendFileSync(callLogPath, method + '\\n', 'utf8');
      } catch (error) {
        // The call log is best-effort; the test reads it after the response.
      }
      const respond = (ok, result, error) => {
        bridgePort.postMessage({
          v: 1,
          kind: 'response',
          id: envelope.id,
          ok,
          ...(ok ? { result } : { error }),
        });
      };
      if (method === 'app.info') {
        respond(true, { name: 'Chris Agent Studio', version: '0.0.1', protocol: 1 }, undefined);
      } else if (method === 'settings.get') {
        const params = envelope.params;
        const key = params !== null && typeof params === 'object' ? params.key : null;
        respond(true, { key, value: null }, undefined);
      } else if (method === 'threads.list') {
        respond(true, { threads: [] }, undefined);
      } else {
        respond(false, undefined, { code: 'E_METHOD_NOT_FOUND', message: 'unknown method: ' + method });
      }
    });
  });
  setInterval(() => undefined, 1000000);
}
`;

/**
 * Closes the renderer-side bridge end and reconnects within a budget. The
 * close-while-alive sequence is the audited stranded state: without the
 * session-replacement fix the attach finds the slot occupied and the
 * handshake can only end in the preload timeout.
 */
async function reconnectViaBridge(
  page: Page,
  budgetMs: number,
): Promise<{ connected: boolean; elapsedMs: number; error?: string }> {
  return page.evaluate(async (budget: number) => {
    const bridge = (window as unknown as { casBridge: CasBridgeLike }).casBridge;
    bridge.close();
    const started = Date.now();
    try {
      await Promise.race([
        bridge.connect(),
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error('reconnect exceeded the budget')), budget);
        }),
      ]);
      return { connected: true, elapsedMs: Date.now() - started };
    } catch (error) {
      return {
        connected: false,
        elapsedMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }, budgetMs);
}

test.describe('Core Host recovery (H03)', () => {
  test('a Core Host that dies during boot shows a recoverable error and an honest retry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-recovery-boot-'));
    // studio.db as a directory: the SQLite backend cannot open it and the
    // Core Host dies during initialization (H05 propagates the init error).
    mkdirSync(join(dir, 'studio.db'));
    let app: ElectronApplication | null = null;
    try {
      app = await launchApp(dir);
      const page = await app.firstWindow();
      await expect(page.getByTestId('shell')).toBeVisible({ timeout: 30_000 });
      const panel = page.getByTestId('connection-error');
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('connection-reconnect')).toBeVisible();
      await expect(page.getByTestId('status')).toHaveAttribute('data-status', /error|disconnected/);

      // Explicit reconnect: the same failure happens again — the UI never
      // fakes a ready state after a failed reconnect.
      await page.getByTestId('connection-reconnect').click();
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('status')).toHaveAttribute('data-status', /error|disconnected/);
    } finally {
      await app?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.describe('crash with work in flight', () => {
    let dir = '';
    let app: ElectronApplication | null = null;
    let page: Page | null = null;
    let hang: { baseUrl: string; close: () => Promise<void> } | null = null;

    test.beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'cas-recovery-flight-'));
      hang = await startHangingServer();
      app = await launchApp(dir);
      page = await app.firstWindow();
      await waitForReady(page);
    });

    test.afterAll(async () => {
      await app?.close();
      app = null;
      page = null;
      await hang?.close();
      hang = null;
      rmSync(dir, { recursive: true, force: true });
    });

    test('a crash with work in flight surfaces the disconnect promptly and reconnect recovers the bridge', async () => {
      if (app === null || page === null || hang === null) {
        throw new Error('recovery fixture is not ready');
      }
      // Const captures: the null narrowing does not survive async callbacks.
      const activeApp = app;
      const activePage = page;
      const activeHang = hang;
      const created = (await callViaBridge(activePage, 'providers.upsert', {
        kind: 'openai-compatible',
        name: 'Hanging',
        location: 'local',
        baseUrl: activeHang.baseUrl,
      })) as { provider: { id: string } };

      // In-flight RPC against the hanging server: providers.test stays
      // pending (the handler's own timeout is 15 s; we kill sooner). The
      // disconnect notice is captured alongside: it must arrive while the
      // request is still outstanding. Pending client requests are rejected
      // with E_TRANSPORT by StudioClient.dispose on disconnect (unit-tested
      // in @cas/protocol); this raw send proves notice propagation and
      // channel invalidation at E2E level.
      await activePage.evaluate(async (providerId: string) => {
        const bridge = (window as unknown as { casBridge: CasBridgeLike }).casBridge;
        await bridge.connect();
        const world = window as unknown as {
          __hangResult?: { state: string };
          __disconnect?: { reason: string };
        };
        world.__hangResult = { state: 'pending' };
        const id = `e2e-hang-${Date.now()}`;
        const off = bridge.onMessage((data: unknown) => {
          const message = data as ResponseLike | null;
          if (message !== null && message.kind === 'response' && message.id === id) {
            off();
            world.__hangResult = { state: message.ok === true ? 'ok' : 'error' };
          }
        });
        bridge.onDisconnected((reason: string) => {
          world.__disconnect = { reason };
        });
        bridge.send({ v: 1, kind: 'request', id, method: 'providers.test', params: { providerId } });
      }, created.provider.id);

      // The request is in flight now; kill the Core Host utility process.
      await activePage.waitForTimeout(1_000);
      const pids = killUtilityProcesses(activeApp.process()?.pid ?? -1);
      expect(pids.length).toBeGreaterThan(0);

      // The disconnect notice arrives promptly — the renderer never waits
      // forever on a dead host.
      await expect
        .poll(
          () =>
            activePage.evaluate(
              () =>
                (window as unknown as { __disconnect?: { reason: string } }).__disconnect !==
                undefined,
            ),
          { timeout: 15_000 },
        )
        .toBe(true);
      const reason = await activePage.evaluate(
        () => (window as unknown as { __disconnect?: { reason: string } }).__disconnect?.reason,
      );
      expect(reason).toBeTruthy();

      // The dead request never receives a zombie answer: its channel was
      // invalidated together with the session.
      const hangState = await activePage.evaluate(
        () => (window as unknown as { __hangResult?: { state: string } }).__hangResult?.state,
      );
      expect(hangState).toBe('pending');

      // Recoverable panel, then explicit reconnect.
      await expect(activePage.getByTestId('connection-error')).toBeVisible({ timeout: 15_000 });
      await expect(activePage.getByTestId('status')).toHaveAttribute('data-status', 'disconnected');
      await activePage.getByTestId('connection-reconnect').click();
      await waitForReady(activePage);

      // The bridge answers again over the fresh session.
      const info = (await callViaBridge(activePage, 'app.info', {})) as { name: string };
      expect(info.name).toBe('Chris Agent Studio');
    });

    test('interrupted runs surface the recovery banner and resume/discard act on them', async () => {
      if (app === null || page === null || hang === null) {
        throw new Error('recovery fixture is not ready');
      }
      // Const captures: the null narrowing does not survive async callbacks.
      const activeApp = app;
      const activePage = page;
      const activeHang = hang;
      const created = (await callViaBridge(activePage, 'providers.upsert', {
        kind: 'openai-compatible',
        name: 'Hanging 2',
        location: 'local',
        baseUrl: activeHang.baseUrl,
      })) as { provider: { id: string } };
      const providerId = created.provider.id;
      const threadA = ((await callViaBridge(activePage, 'threads.create', {
        title: 'Crash A',
        mode: 'chat',
      })) as { thread: { id: string } }).thread.id;
      const threadB = ((await callViaBridge(activePage, 'threads.create', {
        title: 'Crash B',
        mode: 'chat',
      })) as { thread: { id: string } }).thread.id;

      // One active run per thread, kept in flight by the hanging server.
      const sendA = (await callViaBridge(activePage, 'chat.send', {
        threadId: threadA,
        text: 'run A',
        modelRef: { providerId, modelId: 'm1' },
      })) as { runId: string };
      const sendB = (await callViaBridge(activePage, 'chat.send', {
        threadId: threadB,
        text: 'run B',
        modelRef: { providerId, modelId: 'm1' },
      })) as { runId: string };

      // Both runs must reach `streaming` and stay there across two consecutive
      // observations before the crash: the hanging server keeps them in
      // flight. The bounded loop fails with the full observed state (run
      // labels, statuses, error codes) so any regression is self-diagnosing
      // instead of an opaque poll timeout.
      const observe = async (): Promise<{
        summary: string;
        streamingA: RunLike | undefined;
        streamingB: RunLike | undefined;
      }> => {
        const all = (await callViaBridge(activePage, 'runs.list', {})) as {
          runs: (RunLike & { error?: { code?: string } | null })[];
        };
        const summary = all.runs
          .map(
            (run) =>
              `${run.id === sendA.runId ? 'A' : run.id === sendB.runId ? 'B' : '?'}=${run.status}${
                run.error?.code === undefined ? '' : `(${run.error.code})`
              }`,
          )
          .join(',');
        const streaming = all.runs.filter((run) => run.status === 'streaming');
        return {
          summary,
          streamingA: streaming.find((run) => run.threadId === threadA),
          streamingB: streaming.find((run) => run.threadId === threadB),
        };
      };
      let stuckA = '';
      let stuckB = '';
      let lastSummary: string | undefined;
      let stableRounds = 0;
      const gateDeadline = Date.now() + 15_000;
      for (;;) {
        const observation = await observe();
        lastSummary = observation.summary;
        if (observation.streamingA !== undefined && observation.streamingB !== undefined) {
          stuckA = observation.streamingA.id;
          stuckB = observation.streamingB.id;
          stableRounds += 1;
          if (stableRounds >= 2) {
            break;
          }
        } else {
          stableRounds = 0;
        }
        if (Date.now() >= gateDeadline) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (stuckA === '' || stuckB === '') {
        throw new Error(
          `both runs must stay streaming before the crash; ` +
            `last observed state: ${lastSummary ?? '(none)'}`,
        );
      }

      // Crash with both runs in flight.
      const killed = killUtilityProcesses(activeApp.process()?.pid ?? -1);
      expect(killed.length).toBeGreaterThan(0);
      await expect(activePage.getByTestId('connection-error')).toBeVisible({ timeout: 15_000 });
      await activePage.getByTestId('connection-reconnect').click();
      await waitForReady(activePage);

      // Thread A: the interrupted run offers resume; resuming re-streams the
      // same run id (the hang keeps it active) and Stop cancels it.
      await activePage.getByTestId(`thread-${threadA}`).click();
      await expect(activePage.getByTestId(`resume-run-${stuckA}`)).toBeVisible({ timeout: 15_000 });
      await activePage.getByTestId(`resume-run-${stuckA}`).click();
      await expect(activePage.getByTestId('chat-streaming')).toBeVisible({ timeout: 15_000 });
      await activePage.getByTestId('cmp-stop').click();
      await expect(activePage.getByTestId('chat-cancelled')).toBeVisible({ timeout: 15_000 });

      // Thread B: discard removes the run from the recovery banner.
      await activePage.getByTestId(`thread-${threadB}`).click();
      await expect(activePage.getByTestId(`discard-run-${stuckB}`)).toBeVisible({ timeout: 15_000 });
      await activePage.getByTestId(`discard-run-${stuckB}`).click();
      await expect(activePage.getByTestId('chat-interrupted')).toHaveCount(0, { timeout: 15_000 });

      // Persisted truth: A's run ended cancelled, B's run is discarded.
      const runsA = (await callViaBridge(activePage, 'runs.list', { threadId: threadA })) as {
        runs: RunLike[];
      };
      expect(runsA.runs.find((run) => run.id === stuckA)?.status).toBe('cancelled');
      const runsB = (await callViaBridge(activePage, 'runs.list', { threadId: threadB })) as {
        runs: RunLike[];
      };
      expect(runsB.runs.find((run) => run.id === stuckB)?.status).toBe('discarded');
    });
  });

  test.describe('transport session recovery (H03 audit)', () => {
    test('a superseded attach cannot replace the port for the next attempt', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'cas-recovery-overlap-'));
      let app: ElectronApplication | null = null;
      try {
        app = await launchApp(dir);
        const page = await app.firstWindow();
        await waitForReady(page);
        const result = await page.evaluate(async () => {
          const bridge = (window as unknown as { casBridge: { close(): void; connect(): Promise<void> } }).casBridge;
          bridge.close();
          const stale = bridge.connect().then(() => false, () => true);
          bridge.close();
          await bridge.connect();
          return stale;
        });
        expect(result).toBe(true);
        const info = (await callViaBridge(page, 'app.info', {})) as { name: string };
        expect(info.name).toBe('Chris Agent Studio');
      } finally {
        await app?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    test('a renderer-side close does not strand the session: the reconnect replaces the channel', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'cas-recovery-stale-'));
      let app: ElectronApplication | null = null;
      try {
        app = await launchApp(dir);
        const page = await app.firstWindow();
        await waitForReady(page);

        // A write before the surgery: its result must never be duplicated.
        const created = (await callViaBridge(page, 'threads.create', {
          title: 'Stale D',
          mode: 'chat',
        })) as { thread: { id: string } };
        expect(created.thread.id).toBeTruthy();

        // The renderer-side end closes while the Core Host stays alive: the
        // audited stranded state (main kept the slot occupied, the next
        // attach returned without a port and the handshake timed out).
        const outcome = await reconnectViaBridge(page, 10_000);
        expect(outcome.error ?? '').toBe('');
        expect(outcome.connected).toBe(true);

        // The fresh session serves requests again...
        const info = (await callViaBridge(page, 'app.info', {})) as { name: string };
        expect(info.name).toBe('Chris Agent Studio');
        // ...and the reconnect never replayed writes: exactly one thread.
        const listed = (await callViaBridge(page, 'threads.list', {})) as {
          threads: { id: string; title: string }[];
        };
        expect(listed.threads).toHaveLength(1);
        expect(listed.threads[0]?.title).toBe('Stale D');
      } finally {
        await app?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    test('a live-but-unresponsive Core Host is restarted on reconnect without replaying writes', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'cas-recovery-blocked-'));
      const userDataDir = join(dir, 'userData');
      mkdirSync(userDataDir, { recursive: true });
      const fixturePath = join(dir, 'fixture-core-host.cjs');
      const forkLogPath = join(dir, 'fork-count.log');
      const callLogPath = join(dir, 'call-log.txt');
      writeFileSync(fixturePath, FIXTURE_CORE_HOST_SOURCE, 'utf8');
      let app: ElectronApplication | null = null;
      try {
        // Dev-only seam: main forks the fixture instead of the real Core
        // Host (never honored packaged). Fork #1 is live but blocked.
        app = await launchApp(userDataDir, {
          CAS_CORE_HOST_ENTRY: fixturePath,
          CAS_E2E_FORK_LOG: forkLogPath,
          CAS_E2E_CALL_LOG: callLogPath,
        });
        const page = await app.firstWindow();
        await expect(page.getByTestId('shell')).toBeVisible({ timeout: 30_000 });

        // The handshake delivered a port, yet no RPC can complete against
        // the blocked child. The reconnect must probe it, find it silent,
        // restart the process main owns and install a fresh session —
        // inside the handshake budget.
        const outcome = await reconnectViaBridge(page, 20_000);
        expect(outcome.error ?? '').toBe('');
        expect(outcome.connected).toBe(true);
        // Probe bound (5 s) + restart; a regression waiting on the full
        // preload timeout (15 s) is caught by this bound.
        expect(outcome.elapsedMs).toBeLessThan(14_000);

        // The restarted mini-host (fork #2) answers again.
        const info = (await callViaBridge(page, 'app.info', {})) as { name: string };
        expect(info.name).toBe('Chris Agent Studio');

        // Main restarted the owned child: the fixture counted two forks.
        await expect
          .poll(
            () => {
              try {
                return readFileSync(forkLogPath, 'utf8');
              } catch {
                return '';
              }
            },
            { timeout: 5_000 },
          )
          .toBe('2');

        // No write was replayed: only read-only methods reached the host.
        const calls = readFileSync(callLogPath, 'utf8')
          .split('\n')
          .filter((line) => line !== '');
        const readOnlyMethods = new Set([
          'app.info',
          'settings.get',
          'threads.list',
          'models.list',
          'providers.list',
          'runs.list',
        ]);
        for (const call of calls) {
          expect(readOnlyMethods.has(call), `unexpected replayed write: ${call}`).toBe(true);
        }
        expect(calls).toContain('app.info');
      } finally {
        await app?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});