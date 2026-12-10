import { bridgeDisconnectDataSchema, bridgePortDataSchema } from '@cas/protocol';
import { contextBridge, ipcRenderer } from 'electron';
import {
  BRIDGE_ATTACH_CHANNEL,
  BRIDGE_DETACH_CHANNEL,
  BRIDGE_DISCONNECT_CHANNEL,
  BRIDGE_PORT_CHANNEL,
  WINDOW_SET_CHROME_CHANNEL,
  WINDOW_SET_ZOOM_CHANNEL,
} from '../shared/ports';

/**
 * Handshake bound (H03): attach must deliver the bridge port within this
 * window or the renderer's connect() rejects instead of waiting forever.
 */
const CONNECT_TIMEOUT_MS = 15_000;

let port: MessagePort | null = null;
let portListener: ((event: MessageEvent) => void) | null = null;
// H03 transport session identity: received with the bridge port, echoed back
// on detach so main releases exactly this session — never a newer one.
let sessionId: number | null = null;
interface PendingConnect {
  readonly attempt: number;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly promise: Promise<void>;
}
let nextAttempt = 0;
let pending: PendingConnect | null = null;
const handlers = new Set<(data: unknown) => void>();
const disconnectHandlers = new Set<(reason: string) => void>();

/**
 * H03: announces to main that this end of the session closed, carrying the
 * session token. Main releases the matching session slot (closing its end of
 * the channel) so the next attach can install a fresh session instead of
 * finding the slot occupied and letting the handshake time out.
 * Fire-and-forget: the reconnect flow never waits on the notice.
 */
function notifyDetach(): void {
  if (sessionId === null) {
    return;
  }
  const token = sessionId;
  sessionId = null;
  try {
    ipcRenderer.send(BRIDGE_DETACH_CHANNEL, token);
  } catch {
    // The channel may be gone with a dying document; main's attach path
    // replaces stale sessions anyway, so this release is best-effort.
  }
}

function finishAttempt(attempt: number, error?: Error): void {
  if (pending === null || pending.attempt !== attempt) {
    return;
  }
  const current = pending;
  pending = null;
  clearTimeout(current.timer);
  if (error === undefined) {
    current.resolve();
  } else {
    current.reject(error);
  }
}

function closeBridge(reason: string): void {
  if (pending !== null) {
    finishAttempt(pending.attempt, new Error(reason));
  }
  if (port !== null && portListener !== null) {
    port.removeEventListener('message', portListener);
  }
  port?.close();
  port = null;
  portListener = null;
  notifyDetach();
  handlers.clear();
}

ipcRenderer.on(BRIDGE_PORT_CHANNEL, (event, payload: unknown) => {
  const parsed = bridgePortDataSchema.safeParse(payload);
  const incoming = event.ports[0];
  if (!parsed.success || parsed.data.attempt !== pending?.attempt || incoming === undefined) {
    incoming?.close();
    if (parsed.success) {
      ipcRenderer.send(BRIDGE_DETACH_CHANNEL, parsed.data.sessionId);
    }
    return;
  }
  sessionId = parsed.data.sessionId;
  port = incoming;
  portListener = (messageEvent) => {
    for (const handler of [...handlers]) {
      handler(messageEvent.data);
    }
  };
  incoming.addEventListener('message', portListener);
  incoming.start();
  finishAttempt(parsed.data.attempt);
});

ipcRenderer.on(BRIDGE_DISCONNECT_CHANNEL, (_event, payload: unknown) => {
  const parsed = bridgeDisconnectDataSchema.safeParse(payload);
  if (!parsed.success || parsed.data.sessionId !== sessionId) {
    return;
  }
  closeBridge(parsed.data.reason);
  for (const handler of [...disconnectHandlers]) {
    handler(parsed.data.reason);
  }
});

contextBridge.exposeInMainWorld('casBridge', {
  connect(): Promise<void> {
    if (port !== null) {
      return Promise.resolve();
    }
    if (pending !== null) {
      return pending.promise;
    }
    const attempt = ++nextAttempt;
    let callbacks!: Pick<PendingConnect, 'resolve' | 'reject'>;
    const promise = new Promise<void>((resolve, reject) => {
      callbacks = { resolve, reject };
    });
    const timer = setTimeout(() => {
      finishAttempt(attempt, new Error('bridge attach timed out'));
    }, CONNECT_TIMEOUT_MS);
    pending = { attempt, promise, timer, ...callbacks };
    ipcRenderer.invoke(BRIDGE_ATTACH_CHANNEL, attempt).catch(() => {
      finishAttempt(attempt, new Error('bridge attach rejected'));
    });
    return promise;
  },
  send(data: unknown): void {
    if (port === null) {
      throw new Error('bridge port is not connected');
    }
    port.postMessage(data);
  },
  onMessage(handler: (data: unknown) => void): () => void {
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
  /**
   * Disconnect notices (H03): fired when the Core Host dies. The renderer
   * uses them to reject pending work, show a recoverable error and offer an
   * explicit reconnect — writes with unknown results are never replayed
   * automatically.
   */
  onDisconnected(handler: (reason: string) => void): () => void {
    disconnectHandlers.add(handler);
    return () => {
      disconnectHandlers.delete(handler);
    };
  },
  close(): void {
    closeBridge('bridge closed');
  },
});

// Window chrome (ADR-038): a single validated function keeps the frameless
// window's native titleBarOverlay colors in sync with the theme. The main
// process re-validates the payload; the renderer never gets ipcRenderer.
type ThemePreference = 'light' | 'dark' | 'auto';

contextBridge.exposeInMainWorld('casWindow', {
  setTheme(preference: ThemePreference): Promise<void> {
    return ipcRenderer.invoke(WINDOW_SET_CHROME_CHANNEL, preference).then(() => undefined);
  },
  // Application zoom (R0-UX.2): preset percent; main re-validates against
  // the protocol schema before touching webContents.setZoomFactor.
  setZoom(percent: number): Promise<void> {
    return ipcRenderer.invoke(WINDOW_SET_ZOOM_CHANNEL, percent).then(() => undefined);
  },
});