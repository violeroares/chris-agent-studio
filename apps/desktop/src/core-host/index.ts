import { createSqlDriver, migrate, SettingsRepository, type SqlDriver } from '@cas/persistence';
import {
  APP_INFO_METHOD,
  APP_READY_EVENT,
  CasError,
  ENVELOPE_VERSION,
  safeParseEnvelope,
  SETTINGS_GET_METHOD,
  SETTINGS_SET_METHOD,
  settingsGetParamsSchema,
  settingsSetParamsSchema,
  toCasError,
} from '@cas/protocol';
import {
  CORE_HOST_ATTACH_TYPE,
  CORE_HOST_REPLAY_READY_TYPE,
  type CoreHostControlMessage,
} from '../shared/ports';

const APP_NAME = 'Chris Agent Studio';
const APP_VERSION = '0.0.1';

interface ChildPort {
  postMessage(message: unknown, transfer?: object[]): void;
  start(): void;
  close(): void;
  on(event: 'message', listener: (event: { data: unknown; ports?: unknown[] }) => void): void;
}

interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown; ports?: unknown[] }) => void): void;
}

type RequestHandler = (params: unknown) => unknown;

let bridgePort: ChildPort | null = null;
let driver: SqlDriver | null = null;
let handlers: Record<string, RequestHandler> = {};

function buildHandlers(repository: SettingsRepository): Record<string, RequestHandler> {
  return {
    [APP_INFO_METHOD]: () => ({
      name: APP_NAME,
      version: APP_VERSION,
      protocol: ENVELOPE_VERSION,
    }),
    [SETTINGS_GET_METHOD]: (params) => {
      const parsed = settingsGetParamsSchema.parse(params ?? {});
      return { key: parsed.key, value: repository.get(parsed.key) };
    },
    [SETTINGS_SET_METHOD]: (params) => {
      const parsed = settingsSetParamsSchema.parse(params ?? {});
      repository.set(parsed.key, parsed.value);
      return { ok: true };
    },
  };
}

function emitReady(): void {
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
    error: toCasError(error).toJSON(),
  });
}

function handleRequest(data: unknown): void {
  const envelope = safeParseEnvelope(data);
  if (envelope === null || envelope.kind !== 'request') {
    return;
  }
  const handler = handlers[envelope.method];
  if (handler === undefined) {
    respondError(envelope.id, new CasError('E_METHOD_NOT_FOUND', `unknown method: ${envelope.method}`));
    return;
  }
  try {
    respondOk(envelope.id, handler(envelope.params));
  } catch (error) {
    respondError(envelope.id, error);
  }
}

function start(): void {
  const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
  if (parentPort === undefined) {
    console.error('[core-host] process.parentPort is not available');
    process.exit(1);
    return;
  }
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
      if (port === undefined) {
        console.error('[core-host] attach message without port');
        process.exit(1);
        return;
      }
      bridgePort = port;
      bridgePort.start();
      try {
        driver = await createSqlDriver({ path: data.dbPath });
        migrate(driver);
        handlers = buildHandlers(new SettingsRepository(driver));
      } catch (error) {
        console.error('[core-host] SQLite initialization failed:', toCasError(error));
        process.exit(1);
        return;
      }
      bridgePort.on('message', (bridgeEvent) => {
        handleRequest(bridgeEvent.data);
      });
      console.log(`[core-host] ready (sqlite backend: ${driver?.backend ?? 'none'})`);
      emitReady();
    } else if (data.type === CORE_HOST_REPLAY_READY_TYPE) {
      emitReady();
    }
  });
}

start();
