import { contextBridge, ipcRenderer } from 'electron';
import {
  BRIDGE_ATTACH_CHANNEL,
  BRIDGE_PORT_CHANNEL,
  WINDOW_SET_CHROME_CHANNEL,
  WINDOW_SET_ZOOM_CHANNEL,
} from '../shared/ports';

let port: MessagePort | null = null;
let portListener: ((event: MessageEvent) => void) | null = null;
let resolveConnect: (() => void) | null = null;
let rejectConnect: ((error: Error) => void) | null = null;
let connectPromise: Promise<void> | null = null;
const handlers = new Set<(data: unknown) => void>();

ipcRenderer.on(BRIDGE_PORT_CHANNEL, (event) => {
  const incoming = event.ports[0];
  if (incoming === undefined) {
    rejectConnect?.(new Error('bridge attach response carried no port'));
    connectPromise = null;
    resolveConnect = null;
    rejectConnect = null;
    return;
  }
  port = incoming;
  port.start();
  portListener = (messageEvent) => {
    for (const handler of [...handlers]) {
      handler(messageEvent.data);
    }
  };
  port.addEventListener('message', portListener);
  resolveConnect?.();
  resolveConnect = null;
  rejectConnect = null;
});

contextBridge.exposeInMainWorld('casBridge', {
  connect(): Promise<void> {
    if (port !== null) {
      return Promise.resolve();
    }
    if (connectPromise !== null) {
      return connectPromise;
    }
    connectPromise = new Promise<void>((resolve, reject) => {
      resolveConnect = resolve;
      rejectConnect = reject;
      ipcRenderer.invoke(BRIDGE_ATTACH_CHANNEL).catch((error: unknown) => {
        connectPromise = null;
        resolveConnect = null;
        rejectConnect = null;
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
    return connectPromise;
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
  close(): void {
    if (port !== null && portListener !== null) {
      port.removeEventListener('message', portListener);
    }
    port?.close();
    port = null;
    portListener = null;
    handlers.clear();
    connectPromise = null;
    resolveConnect = null;
    rejectConnect = null;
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
