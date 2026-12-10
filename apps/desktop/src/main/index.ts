import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  ipcMain,
  MessageChannelMain,
  nativeTheme,
  protocol,
  session,
  utilityProcess,
} from 'electron';
import { settingsValueSchemas } from '@cas/protocol';
import {
  BRIDGE_ATTACH_CHANNEL,
  BRIDGE_PORT_CHANNEL,
  CORE_HOST_ATTACH_TYPE,
  CORE_HOST_NAME,
  CORE_HOST_REPLAY_READY_TYPE,
  WINDOW_SET_CHROME_CHANNEL,
  WINDOW_SET_ZOOM_CHANNEL,
} from '../shared/ports';
import { CSP_DEV, CSP_PROD, mimeForPath, resolveRendererAsset } from './security';
import { CHROME_OVERLAY_HEIGHT, resolveChrome, type ThemePreference } from './chrome';
import { resolveZoomFactor } from './zoom';

const APP_NAME = 'Chris Agent Studio';
const APP_SCHEME = 'app';
const APP_HOST = 'local';
const DEV_ORIGIN_PREFIXES = ['http://127.0.0.1:', 'http://localhost:'];

app.setName(APP_NAME);

// Bare-script runs (dev/E2E via electron.exe <entry>) keep the default app
// name "Electron" for userData regardless of setName. Pin userData to the
// product name, except when the --user-data-dir switch overrides it (E2E
// isolation). Packaged runs already resolve to the productName.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', join(app.getPath('appData'), APP_NAME));
}

// Dev-only CDP access for automated smoke tests; never available packaged.
const debugPort = process.env['CAS_DEBUG_PORT'];
if (!app.isPackaged && debugPort !== undefined && debugPort !== '') {
  app.commandLine.appendSwitch('remote-debugging-port', debugPort);
}

// Must run before app ready (SEGURIDAD.md §4: private protocol for the UI).
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

interface MainPort {
  postMessage(message: unknown, transfer?: object[]): void;
  start(): void;
  close(): void;
  on(event: 'message', listener: (event: { data: unknown; ports?: object[] }) => void): void;
  off(event: 'message', listener: (event: { data: unknown; ports?: object[] }) => void): void;
}

interface UtilityChild {
  postMessage(message: unknown, transfer?: object[]): void;
  kill(): void;
  on(event: 'exit', listener: (code: number) => void): void;
  pid: number | undefined;
}

let mainWindow: BrowserWindow | null = null;
let coreHost: UtilityChild | null = null;
let coreHostPort: MainPort | null = null;
let coreHostPortListener: ((event: { data: unknown; ports?: object[] }) => void) | null = null;
let rendererPort: MainPort | null = null;
let rendererPortListener: ((event: { data: unknown; ports?: object[] }) => void) | null = null;
let chromeThemePreference: ThemePreference = 'light';

// DESIGN-SYSTEM.md §14: frameless window with native Windows controls via
// titleBarOverlay; the renderer keeps the header draggable around them and
// syncs the chrome colors with the theme through casWindow.setTheme (ADR-038).
function applyChrome(): void {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  const chrome = resolveChrome(chromeThemePreference, nativeTheme.shouldUseDarkColors);
  mainWindow.setTitleBarOverlay({
    height: CHROME_OVERLAY_HEIGHT,
    color: chrome.color,
    symbolColor: chrome.symbolColor,
  });
  mainWindow.setBackgroundColor(chrome.backgroundColor);
}

ipcMain.handle(WINDOW_SET_CHROME_CHANNEL, (_event, preference: unknown) => {
  const parsed = settingsValueSchemas.theme.safeParse(preference);
  if (!parsed.success) {
    return;
  }
  chromeThemePreference = parsed.data;
  applyChrome();
});

// Application zoom (R0-UX.2): the renderer proposes a documented preset
// percent; main re-validates and applies the Chromium page zoom to the whole
// webContents (text, icons, controls and spacing scale together; the native
// titleBarOverlay controls are drawn by Windows and stay unaffected).
ipcMain.handle(WINDOW_SET_ZOOM_CHANNEL, (_event, percent: unknown) => {
  const factor = resolveZoomFactor(percent);
  if (factor === null || mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.setZoomFactor(factor);
});

// "auto" follows the OS theme while the app is running.
nativeTheme.on('updated', () => {
  if (chromeThemePreference === 'auto') {
    applyChrome();
  }
});

function asMainPort(port: unknown): MainPort {
  return port as MainPort;
}

function databasePath(): string {
  return join(app.getPath('userData'), 'studio.db');
}

function coreHostEntry(): string {
  return join(__dirname, 'core-host.js');
}

function rendererDirectory(): string {
  return join(__dirname, '../renderer');
}

function notFoundResponse(): Response {
  return new Response('Not Found', {
    status: 404,
    headers: { 'Content-Security-Policy': CSP_PROD },
  });
}

function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, (request) => {
    let requestUrl: URL;
    try {
      requestUrl = new URL(request.url);
    } catch {
      return notFoundResponse();
    }
    const pathname = requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname;
    const assetPath = resolveRendererAsset(rendererDirectory(), pathname);
    if (assetPath === null) {
      return notFoundResponse();
    }
    try {
      const body = readFileSync(assetPath);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': mimeForPath(assetPath),
          'Content-Security-Policy': CSP_PROD,
        },
      });
    } catch {
      return notFoundResponse();
    }
  });
}

function startCoreHost(): void {
  if (coreHost !== null) {
    return;
  }
  const forked = utilityProcess.fork(coreHostEntry(), [], {
    serviceName: CORE_HOST_NAME,
    stdio: 'inherit',
  });
  coreHost = forked as unknown as UtilityChild;
  const channel = new MessageChannelMain();
  coreHostPort = asMainPort(channel.port1);
  coreHostPort.start();
  coreHostPortListener = (event) => {
    rendererPort?.postMessage(event.data);
  };
  coreHostPort.on('message', coreHostPortListener);
  coreHost.postMessage({ type: CORE_HOST_ATTACH_TYPE, dbPath: databasePath() }, [channel.port2]);
  forked.on('exit', (code) => {
    console.error(`[main] core host exited with code ${code}`);
    coreHost = null;
    if (coreHostPort !== null && coreHostPortListener !== null) {
      coreHostPort.off('message', coreHostPortListener);
    }
    coreHostPort = null;
    coreHostPortListener = null;
  });
}

function stopCoreHost(): void {
  const child = coreHost;
  coreHost = null;
  if (coreHostPort !== null && coreHostPortListener !== null) {
    coreHostPort.off('message', coreHostPortListener);
  }
  coreHostPort = null;
  coreHostPortListener = null;
  disposeRendererPort();
  child?.kill();
}

function disposeRendererPort(): void {
  if (rendererPort !== null && rendererPortListener !== null) {
    rendererPort.off('message', rendererPortListener);
  }
  rendererPort = null;
  rendererPortListener = null;
}

function attachRendererPort(event: Electron.IpcMainInvokeEvent): void {
  if (rendererPort !== null) {
    return;
  }
  startCoreHost();
  const channel = new MessageChannelMain();
  rendererPort = asMainPort(channel.port2);
  rendererPort.start();
  rendererPortListener = (messageEvent) => {
    coreHostPort?.postMessage(messageEvent.data);
  };
  rendererPort.on('message', rendererPortListener);
  event.sender.postMessage(BRIDGE_PORT_CHANNEL, null, [channel.port1]);
  coreHost?.postMessage({ type: CORE_HOST_REPLAY_READY_TYPE });
}

ipcMain.handle(BRIDGE_ATTACH_CHANNEL, (event) => {
  attachRendererPort(event);
});

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    // R0-UX: 960 px blocked usable narrow windows; the adaptive sidebar
    // (overlay under ~945 px) keeps the layout valid down to 500 px.
    minWidth: 500,
    minHeight: 600,
    show: false,
    backgroundColor: resolveChrome(chromeThemePreference, nativeTheme.shouldUseDarkColors).backgroundColor,
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      height: CHROME_OVERLAY_HEIGHT,
      color: resolveChrome(chromeThemePreference, nativeTheme.shouldUseDarkColors).color,
      symbolColor: resolveChrome(chromeThemePreference, nativeTheme.shouldUseDarkColors).symbolColor,
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  // SEGURIDAD.md §4: deny popups and navigations by default (R0 has no
  // external links; validated https openExternal arrives with the UI).
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  if (rendererUrl !== undefined && rendererUrl !== '') {
    void mainWindow.loadURL(rendererUrl);
  } else {
    void mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }
  mainWindow.webContents.on('did-start-loading', () => {
    disposeRendererPort();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    stopCoreHost();
  });
}

void app.whenReady().then(() => {
  registerAppProtocol();
  // Dev-only CSP injection for the Vite server; packaged responses come from
  // the app:// handler with CSP_PROD already attached.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const isDevServer = DEV_ORIGIN_PREFIXES.some((prefix) => details.url.startsWith(prefix));
    if (!isDevServer) {
      callback({ responseHeaders: details.responseHeaders ?? {} });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [CSP_DEV],
      },
    });
  });
  // SEGURIDAD.md §4: deny every permission request by default.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  stopCoreHost();
});
