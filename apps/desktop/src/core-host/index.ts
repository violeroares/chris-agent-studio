import { createSqlDriver, migrateWithBackup, type SqlDriver } from '@cas/persistence';
import {
  APP_READY_EVENT,
  APP_INFO_METHOD,
  CasError,
  ENVELOPE_VERSION,
  safeParseEnvelope,
  toCasErrorPayload,
} from '@cas/protocol';
import {
  CORE_HOST_ATTACH_TYPE,
  CORE_HOST_PING_TYPE,
  CORE_HOST_PONG_TYPE,
  CORE_HOST_REPLAY_READY_TYPE,
  CORE_HOST_SHUTDOWN_TYPE,
  type CoreHostControlMessage,
} from '../shared/ports';
import { createSecretChannel } from './secrets';
import { createFolderPicker, type FolderPicker } from './folders';
import { createAttachmentService } from './attachments-service';
import { createAvatarPicker, type AvatarPicker } from './profile';
import { createConfirmers } from './write-confirm';
import { dirname, join } from 'node:path';
import {
  createCoreHostServices,
  forwardBusEvents,
  resolveHandler,
  type CoreHostServices,
  type RequestHandler,
} from './composition';
import { createPerfLog, type PerfLog } from './perf-log';
import { createFilePicker, type FilePicker } from './file-picker';
import { afterBridgeReady, createBridgeEventSender } from './bridge-events';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

/**
 * Core Host entry point (utilityProcess): a thin script around the pure
 * composition. It owns the process lifecycle (parentPort, attach message with
 * the bridge port + the private secret port, exit on fatal errors) and wires
 * the Studio Protocol bridge: requests → composition handlers, bus events →
 * event envelopes with their per-topic `seq` (R1-D2).
 */

const APP_NAME = 'Chris Agent Studio';

interface ChildPort {
  postMessage(message: unknown, transfer?: object[]): void;
  start(): void;
  close(): void;
  on(event: 'message', listener: (event: { data: unknown; ports?: unknown[] }) => void): void;
  off(event: 'message', listener: (event: { data: unknown; ports?: unknown[] }) => void): void;
}

interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown; ports?: unknown[] }) => void): void;
  off(event: 'message', listener: (event: { data: unknown; ports?: unknown[] }) => void): void;
  postMessage(message: unknown): void;
}

let bridgePort: ChildPort | null = null;
let driver: SqlDriver | null = null;
let services: CoreHostServices | null = null;
let measurements: PerfLog | null = null;
let handlers: Record<string, RequestHandler> = {};
let ready = false;
const traceIpc = process.env['CAS_IPC_DIAGNOSTICS'] === '1';

function emitReady(): void {
  if (!ready) return;
  bridgePort?.postMessage({
    v: ENVELOPE_VERSION,
    kind: 'event',
    event: APP_READY_EVENT,
    payload: { startedAt: new Date().toISOString() },
  });
}

function respondOk(id: string, result: unknown): void {
  bridgePort?.postMessage({
    v: ENVELOPE_VERSION,
    kind: 'response',
    id,
    ok: true,
    result,
  });
}

function respondError(id: string, error: unknown): void {
  bridgePort?.postMessage({
    v: ENVELOPE_VERSION,
    kind: 'response',
    id,
    ok: false,
    error: toCasErrorPayload(error),
  });
}

function handleRequest(data: unknown): void {
  const envelope = safeParseEnvelope(data);
  if (envelope === null || envelope.kind !== 'request') {
    return;
  }
  // H04: own-property dispatch only — inherited Object.prototype properties
  // never resolve to handlers; everything undeclared is rejected.
  const handler = resolveHandler(handlers, envelope.method);
  if (handler === undefined) {
    respondError(envelope.id, new CasError('E_METHOD_NOT_FOUND', `unknown method: ${envelope.method}`));
    return;
  }
  const start = performance.now();
  const isAppInfo = envelope.method === APP_INFO_METHOD;
  if (isAppInfo && traceIpc) console.info('[core-host IPC] app.info received');
  void Promise.resolve()
    .then(() => handler(envelope.params))
    .then((result) => respondOk(envelope.id, result))
    .catch((error: unknown) => respondError(envelope.id, error))
    .finally(() => {
      const elapsed = Math.round(performance.now() - start);
      if (isAppInfo && (traceIpc || elapsed >= 250)) console.info(`[core-host IPC] app.info handled in ${elapsed}ms`);
    });
}

/**
 * Support/verification seam (H05 audit): `CAS_SQL_BACKEND` forces the SQLite
 * backend ('better-sqlite3' | 'node-sqlite'). It exists to verify node:sqlite
 * inside the packaged Electron, where 'auto' would otherwise always prefer
 * the native addon. Absent or invalid values keep the documented 'auto'
 * behavior (ADR-003). The child inherits main's environment.
 */
function resolveBackend(): 'better-sqlite3' | 'node-sqlite' | 'auto' {
  const raw = process.env['CAS_SQL_BACKEND'];
  if (raw === 'better-sqlite3' || raw === 'node-sqlite') {
    return raw;
  }
  return 'auto';
}

async function initialize(
  dbPath: string,
  bridge: ChildPort,
  secretsPort: ChildPort,
  pickFolder: FolderPicker,
  confirmers: ReturnType<typeof createConfirmers>,
  pickAvatar: AvatarPicker,
  pickFiles: FilePicker,
): Promise<void> {
  driver = await createSqlDriver({ path: dbPath, backend: resolveBackend() });
  const migration = await migrateWithBackup(driver, dbPath);
  if (migration.backupPath !== null) {
    console.log('[core-host] database copied before migrating');
  }
  const secretChannel = createSecretChannel(secretsPort);
  // 0.0.8: the attachment service lives next to the profile database; its
  // blobs go to <data>/blobs, validated and extracted inside this process.
  const attachments = createAttachmentService({
    driver,
    blobsDir: join(dirname(dbPath), 'blobs'),
  });
  // Opt-in measurements of the engine (numbers only), one JSON line each, for performance work.
  const perfLog = createPerfLog(process.env['CAS_PERF_LOG']);
  measurements = perfLog;
  services = createCoreHostServices({
    ...(perfLog === null ? {} : { metrics: perfLog.sink }),
    driver,
    secretChannel,
    pickFolder,
    confirmFolderTrust: confirmers.folderTrust,
    dbPath,
    pickFiles,
    attachments,
    profile: { dir: join(dirname(dbPath), 'profile'), pickAvatar },
    tools: {
      checkpointsDir: join(dirname(dbPath), 'checkpoints'),
      // The app's own data (database, secrets, snapshots) is never reachable by tools.
      protectedRoots: [dirname(dbPath)],
      confirmWriteAccess: confirmers.writeAccess,
      confirmPermissions: confirmers.permissions,
    },
    appName: APP_NAME,
    development: process.env['CAS_DEVELOPMENT'] === '1',
  });
  handlers = services.handlers;
  // Process-lifetime subscription: the utility process is killed by main, so
  // there is no graceful unsubscribe path (in-flight runs are recovered as
  // `interrupted` on the next start, MODELO-DATOS §5).
  forwardBusEvents(services.bus, createBridgeEventSender((envelope) => {
    bridge.postMessage(envelope);
  }));
  // MODELO-DATOS §5: runs left in flight by a previous shutdown become
  // interrupted so the UI can offer resume/discard.
  // Tool calls first: completing the transcripts needs to know how each one ended.
  await services.recoverTools();
  services.runtime.recoverInterruptedRuns();
  // 0.0.8: staged attachments that never reached a message are dropped.
  await services.recoverAttachments();
}

function start(): void {
  const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
  if (parentPort === undefined) {
    console.error('[core-host] process.parentPort is not available');
    process.exit(1);
    return;
  }
  const pickFolder = createFolderPicker(parentPort);
  const pickAvatar = createAvatarPicker(parentPort);
  const pickFiles = createFilePicker(parentPort);
  const confirmers = createConfirmers(parentPort);
  const delay = monitorEventLoopDelay({ resolution: 50 });
  delay.enable();
  setInterval(() => {
    const max = Math.round(delay.max / 1e6);
    if (max >= 300) console.warn(`[core-host IPC] event loop delayed ${max}ms (max over sample)`);
    delay.reset();
  }, 5000).unref();
  parentPort.on('message', async (event) => {
    const data = event.data as CoreHostControlMessage | null | undefined;
    if (data === null || typeof data !== 'object') {
      return;
    }
    if (data.type === CORE_HOST_ATTACH_TYPE) {
      if (bridgePort !== null) {
        return;
      }
      if (typeof data.dbPath !== 'string' || data.dbPath === '') {
        console.error('[core-host] attach message without dbPath');
        process.exit(1);
        return;
      }
      const port = event.ports?.[0] as ChildPort | undefined;
      const secretsPort = event.ports?.[1] as ChildPort | undefined;
      if (port === undefined) {
        console.error('[core-host] attach message without port');
        process.exit(1);
        return;
      }
      if (secretsPort === undefined) {
        // R1-D7: main always attaches the private secret port alongside the
        // bridge port; without it the credential path cannot work.
        console.error('[core-host] attach message without the secret port');
        process.exit(1);
        return;
      }
      bridgePort = port;
      const initialized = initialize(data.dbPath, port, secretsPort, pickFolder, confirmers, pickAvatar, pickFiles);
      const receive = afterBridgeReady(initialized, handleRequest);
      port.on('message', (bridgeEvent) => receive(bridgeEvent.data));
      bridgePort.start();
      try {
        await initialized;
      } catch (error) {
        // Only the app's own fixed texts are logged; a driver error may quote file content.
        const backup = error instanceof Error && error.message.startsWith('database backup failed');
        console.error(backup ? `[core-host] ${error.message}` : '[core-host] initialization failed');
        process.exit(1);
        return;
      }
      ready = true;
      console.log(`[core-host] ready (sqlite backend: ${driver?.backend ?? 'none'})`);
      emitReady();
    } else if (data.type === CORE_HOST_REPLAY_READY_TYPE) {
      emitReady();
    } else if (data.type === CORE_HOST_SHUTDOWN_TYPE) {
      try {
        await services?.shutdown(() => driver?.close());
        await measurements?.flush();
      } finally {
        process.exit(0);
      }
    } else if (data.type === CORE_HOST_PING_TYPE) {
      // H03 liveness probe: answer on the control channel (never on the
      // bridge). A blocked event loop cannot answer; main then restarts this
      // owned process during the next reconnect.
      parentPort.postMessage({ type: CORE_HOST_PONG_TYPE, attempt: data.attempt });
    }
  });
}

start();
