import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  MessageChannelMain,
  nativeTheme,
  protocol,
  safeStorage,
  session,
  utilityProcess,
  nativeImage,
} from 'electron';
import { acceptable, AVATAR_MAX_BYTES, AVATAR_SIZE } from './avatar';
import {
  ATTACHMENT_DIALOG_FILTERS,
  pickAttachmentFiles,
} from './attachments';
import { APP_INFO_METHOD, bridgeAttemptSchema, safeParseEnvelope, settingsValueSchemas } from '@cas/protocol';
import {
  BRIDGE_ATTACH_CHANNEL,
  BRIDGE_DETACH_CHANNEL,
  BRIDGE_DISCONNECT_CHANNEL,
  BRIDGE_PORT_CHANNEL,
  CORE_HOST_ATTACH_TYPE,
  CORE_HOST_CONFIRM_WRITE_TYPE,
  CORE_HOST_FOLDER_PICKED_TYPE,
  CORE_HOST_WRITE_CONFIRMED_TYPE,
  CORE_HOST_CONFIRM_PERMISSIONS_TYPE,
  CORE_HOST_CONFIRM_TRUST_TYPE,
  CORE_HOST_PICK_FOLDER_TYPE,
  CORE_HOST_PICK_AVATAR_TYPE,
  CORE_HOST_AVATAR_PICKED_TYPE,
  CORE_HOST_PICK_FILES_TYPE,
  CORE_HOST_FILES_PICKED_TYPE,
  CORE_HOST_NAME,
  CORE_HOST_PING_TYPE,
  CORE_HOST_PONG_TYPE,
  CORE_HOST_REPLAY_READY_TYPE,
  CORE_HOST_SHUTDOWN_TYPE,
  WINDOW_SET_CHROME_CHANNEL,
  WINDOW_SET_ZOOM_CHANNEL,
} from '../shared/ports';
import { askToConfirm } from './confirm-window';
import { PERMISSION_CONFIRM_TEXT, TRUST_CONFIRM_TEXT, permissionConfirmDetail, WRITE_CONFIRM_TEXT } from './permission-confirm';
import { CSP_DEV, CSP_PROD, mimeForPath, resolveRendererAsset } from './security';
import { APP_HOST, APP_SCHEME, DEV_ORIGIN_PREFIXES, validateIpcSender } from './ipc-auth';
import { CHROME_OVERLAY_HEIGHT, resolveChrome, type ThemePreference } from './chrome';
import { resolveZoomFactor } from './zoom';
import { profileError } from './profile.i18n';
import { preparePiProfile, resolveProfileDirectory } from './profile';
import { createSecretBroker, type SecretCrypto } from './secrets';
import {
  beginAttach,
  beginSession,
  createTransportSessionState,
  detachMatchesSession,
  isLatestAttach,
} from './transport-session';

const APP_NAME = 'Chris Agent Studio';
/** Official appId (electron-builder.yml), used as the Windows App User Model ID. */
const APP_USER_MODEL_ID = 'dev.chrisagentstudio.desktop';
/** Dev-only window icon: apps/desktop/build/icon.ico (next to out/). */
const DEV_WINDOW_ICON = join(__dirname, '..', '..', 'build', 'icon.ico');
const traceIpc = process.env['CAS_IPC_DIAGNOSTICS'] === '1';
let tracedAppInfo: { id: string; start: number } | undefined;

app.setName(APP_NAME);
// Windows taskbar identity: set before ready so grouping and notifications
// use the official app identity (HANDOFF-ICON-SYSTEM.md §8).
app.setAppUserModelId(APP_USER_MODEL_ID);

// DEV-01: set before anything reads or writes the profile. Only the installed
// application uses the installed profile.
app.setPath(
  'userData',
  resolveProfileDirectory({
    appData: app.getPath('appData'),
    isPackaged: app.isPackaged,
    switchValue: app.commandLine.hasSwitch('user-data-dir')
      ? app.commandLine.getSwitchValue('user-data-dir')
      : null,
    envValue: process.env['CAS_PROFILE_DIR'],
  }),
);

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
  // The child answers control messages with process.parentPort.postMessage();
  // the listener receives the message itself (Electron UtilityProcess API).
  on(event: 'message', listener: (message: unknown) => void): void;
  off(event: 'exit', listener: (code: number) => void): void;
  off(event: 'message', listener: (message: unknown) => void): void;
  pid: number | undefined;
}

/**
 * H03 liveness probe bound: a reattach pings a surviving Core Host before
 * reusing it; no pong within this window means the child is blocked and main
 * restarts the process it owns. Kept well under the preload attach timeout
 * (15 s) so every reconnect resolves inside the handshake.
 */
const CORE_HOST_PROBE_TIMEOUT_MS = 5_000;
/** How long quitting waits for the Core Host to store its work and stop what it started. */
const CORE_HOST_SHUTDOWN_TIMEOUT_MS = 5_000;

let mainWindow: BrowserWindow | null = null;
let coreHost: UtilityChild | null = null;
let coreHostExitListener: ((code: number) => void) | null = null;
let coreHostPort: MainPort | null = null;
let coreHostPortListener: ((event: { data: unknown; ports?: object[] }) => void) | null = null;
let rendererPort: MainPort | null = null;
let rendererPortListener: ((event: { data: unknown; ports?: object[] }) => void) | null = null;
let secretBrokerPort: MainPort | null = null;
let disposeSecretBrokerFn: (() => void) | null = null;
const transportSession = createTransportSessionState();
let chromeThemePreference: ThemePreference = 'light';
let quit: 'running' | 'stopping' | 'stopped' = 'running';

// R1-D7 / ADR-019: the SecretBroker is the only consumer of safeStorage, and
// only through the async API (the sync methods are deprecated, removed in
// Electron 46). Ciphertext is stored as base64 TEXT in SQLite.
function createSafeStorageCrypto(): SecretCrypto {
  return {
    async encrypt(plaintext: string): Promise<string> {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error('encryption is not available on this system');
      }
      const encrypted = await safeStorage.encryptStringAsync(plaintext);
      return encrypted.toString('base64');
    },
    async decrypt(ciphertext: string): Promise<string> {
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64'));
      if (decrypted.shouldReEncrypt) {
        // Key rotation: the stored blob should be re-encrypted, which needs
        // the plaintext. Reported without values; the user re-enters the key.
        console.warn('[secrets] credential key rotation detected; re-enter the API key to re-encrypt');
      }
      return decrypted.result;
    },
  };
}

function disposeSecretBroker(): void {
  disposeSecretBrokerFn?.();
  disposeSecretBrokerFn = null;
  secretBrokerPort?.close();
  secretBrokerPort = null;
}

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

// H01: every IPC boundary validates the sender against the current main
// window (webContents identity, main frame, authorized document URL).
ipcMain.handle(WINDOW_SET_CHROME_CHANNEL, (event, preference: unknown) => {
  if (!validateIpcSender(event, mainWindow, app.isPackaged)) {
    console.warn('[main] rejected cas:window-set-chrome from an unauthorized sender');
    return;
  }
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
ipcMain.handle(WINDOW_SET_ZOOM_CHANNEL, (event, percent: unknown) => {
  const factor = resolveZoomFactor(percent);
  if (factor === null || mainWindow === null || mainWindow.isDestroyed()) {
    return;
  }
  if (!validateIpcSender(event, mainWindow, app.isPackaged)) {
    console.warn('[main] rejected cas:window-set-zoom from an unauthorized sender');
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
  // Dev-only E2E seam (H03 audit): automated tests can point the fork at a
  // fixture script (e.g. a live-but-unresponsive child to exercise the
  // restart-on-reconnect path). Never honored in a packaged app.
  if (!app.isPackaged) {
    const override = process.env['CAS_CORE_HOST_ENTRY'];
    if (override !== undefined && override !== '') {
      return override;
    }
  }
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

async function pickFolder(): Promise<string | null> {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return null;
  }
  try {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  } catch {
    console.error('[main] folder dialog failed');
    return null;
  }
}

/** false = the file chosen is not a picture that can be used. */
async function pickAvatar(): Promise<string | null | false> {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return null;
  }
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'PNG, JPEG', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    const path = result.canceled ? undefined : result.filePaths[0];
    if (path === undefined) {
      return null;
    }
    if (statSync(path).size > AVATAR_MAX_BYTES) {
      return false;
    }
    const bytes = readFileSync(path);
    if (!acceptable(bytes)) {
      return false;
    }
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) {
      return false;
    }
    const { width, height } = image.getSize();
    const side = Math.min(width, height);
    return image
      .crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
      .resize({ width: AVATAR_SIZE, height: AVATAR_SIZE, quality: 'best' })
      .toPNG()
      .toString('base64');
  } catch {
    console.error('[main] avatar could not be read');
    return false;
  }
}

/** UX-06: the user, not the renderer, decides to widen what agents may do. */
async function confirmPermissions(scope: string, name: string, changes: readonly string[]): Promise<boolean> {
  if (mainWindow === null || mainWindow.isDestroyed() || changes.length === 0) {
    return false;
  }
  const lang = app.getLocale().toLowerCase().startsWith('es') ? 'es' : 'en';
  const text = PERMISSION_CONFIRM_TEXT[lang];
  try {
    return await askToConfirm(mainWindow, { ...text, lang, detail: permissionConfirmDetail(text, scope, name, changes) });
  } catch {
    console.error('[main] permission confirmation failed');
    return false;
  }
}

/** ADR-104: the user, not the renderer, decides to trust a folder. */
async function confirmFolderTrust(folderPath: string): Promise<boolean> {
  if (mainWindow === null || mainWindow.isDestroyed() || folderPath === '') {
    return false;
  }
  const lang = app.getLocale().toLowerCase().startsWith('es') ? 'es' : 'en';
  const { detail, ...text } = TRUST_CONFIRM_TEXT[lang];
  try {
    return await askToConfirm(mainWindow, { ...text, lang, detail: detail(folderPath) });
  } catch {
    console.error('[main] trust confirmation failed');
    return false;
  }
}

/** R3: the user, not the renderer, decides to raise a folder to write access. */
async function confirmWriteAccess(projectName: string, folderPath: string, writes: string): Promise<boolean> {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    return false;
  }
  const lang = app.getLocale().toLowerCase().startsWith('es') ? 'es' : 'en';
  const text = WRITE_CONFIRM_TEXT[lang];
  try {
    return await askToConfirm(mainWindow, { ...text, lang, detail: text.detail(projectName, folderPath, writes) });
  } catch {
    console.error('[main] write confirmation failed');
    return false;
  }
}

function startCoreHost(): void {
  if (coreHost !== null) {
    return;
  }
  const forked = utilityProcess.fork(coreHostEntry(), [], {
    serviceName: CORE_HOST_NAME,
    // The interface marks a development run; the installed app never does.
    env: { ...process.env, CAS_DEVELOPMENT: app.isPackaged ? '' : '1' },
    stdio: 'inherit',
  });
  coreHost = forked as unknown as UtilityChild;
  // ADR-047: the Core Host asks for the native folder dialog on the control
  // channel; the renderer takes no part in choosing the path.
  coreHost.on('message', (message: unknown) => {
    const data = message as { type?: unknown; id?: unknown; projectName?: unknown; folderPath?: unknown; writes?: unknown } | null;
    if (data?.type === CORE_HOST_CONFIRM_WRITE_TYPE && typeof data.id === 'number') {
      const confirmId = data.id;
      const projectName = typeof data.projectName === 'string' ? data.projectName.slice(0, 200) : '';
      const folderPath = typeof data.folderPath === 'string' ? data.folderPath.slice(0, 1_000) : '';
      void confirmWriteAccess(projectName, folderPath, String(data.writes)).then((confirmed) => {
        if (coreHost === (forked as unknown as UtilityChild)) {
          coreHost.postMessage({ type: CORE_HOST_WRITE_CONFIRMED_TYPE, id: confirmId, confirmed });
        }
      });
      return;
    }
    if (data?.type === CORE_HOST_CONFIRM_TRUST_TYPE && typeof data.id === 'number') {
      const confirmId = data.id;
      // The path is shown whole: what cannot be shown whole cannot be trusted.
      const folderPath = typeof data.folderPath === 'string' && data.folderPath.length <= 1_000 ? data.folderPath : '';
      void confirmFolderTrust(folderPath).then((confirmed) => {
        if (coreHost === (forked as unknown as UtilityChild)) {
          coreHost.postMessage({ type: CORE_HOST_WRITE_CONFIRMED_TYPE, id: confirmId, confirmed });
        }
      });
      return;
    }
    const permission = message as { scope?: unknown; name?: unknown; changes?: unknown } | null;
    if (data?.type === CORE_HOST_CONFIRM_PERMISSIONS_TYPE && typeof data.id === 'number') {
      const confirmId = data.id;
      const changes = Array.isArray(permission?.changes)
        ? permission.changes.filter((change): change is string => typeof change === 'string').slice(0, 10)
        : [];
      const name = typeof permission?.name === 'string' ? permission.name.slice(0, 200) : '';
      void confirmPermissions(String(permission?.scope), name, changes).then((confirmed) => {
        if (coreHost === (forked as unknown as UtilityChild)) {
          coreHost.postMessage({ type: CORE_HOST_WRITE_CONFIRMED_TYPE, id: confirmId, confirmed });
        }
      });
      return;
    }
    if (data?.type === CORE_HOST_PICK_FILES_TYPE && typeof data.id === 'number') {
      const fileId = data.id;
      void pickAttachmentFiles(() =>
        mainWindow === null || mainWindow.isDestroyed()
          ? Promise.resolve({ canceled: true, filePaths: [] })
          : dialog.showOpenDialog(mainWindow, {
              properties: ['openFile', 'multiSelections'],
              filters: [...ATTACHMENT_DIALOG_FILTERS],
            }),
      ).then((files) => {
        if (coreHost === (forked as unknown as UtilityChild)) {
          coreHost.postMessage({ type: CORE_HOST_FILES_PICKED_TYPE, id: fileId, files });
        }
      });
      return;
    }
    if (data?.type === CORE_HOST_PICK_AVATAR_TYPE && typeof data.id === 'number') {
      const avatarId = data.id;
      void pickAvatar().then((picture) => {
        if (coreHost === (forked as unknown as UtilityChild)) {
          coreHost.postMessage({
            type: CORE_HOST_AVATAR_PICKED_TYPE,
            id: avatarId,
            base64: typeof picture === 'string' ? picture : null,
            invalid: picture === false,
          });
        }
      });
      return;
    }
    if (data?.type !== CORE_HOST_PICK_FOLDER_TYPE || typeof data.id !== 'number') {
      return;
    }
    const id = data.id;
    void pickFolder().then((path) => {
      if (coreHost === (forked as unknown as UtilityChild)) {
        coreHost.postMessage({ type: CORE_HOST_FOLDER_PICKED_TYPE, id, path });
      }
    });
  });
  const channel = new MessageChannelMain();
  coreHostPort = asMainPort(channel.port1);
  coreHostPortListener = (event) => {
    if (traceIpc && tracedAppInfo) {
      const envelope = safeParseEnvelope(event.data);
      if (envelope?.kind === 'response' && envelope.id === tracedAppInfo.id) {
        const delivery = rendererPort ? 'relayed' : 'without a renderer port';
        console.info(`[main IPC] app.info reply ${delivery} after ${Date.now() - tracedAppInfo.start}ms`);
        tracedAppInfo = undefined;
      }
    }
    rendererPort?.postMessage(event.data);
  };
  coreHostPort.on('message', coreHostPortListener);
  coreHostPort.start();
  // R1-D7: private main↔Core Host secret channel — a second MessagePort sent
  // in the attach message, never relayed to the renderer.
  const secretsChannel = new MessageChannelMain();
  secretBrokerPort = asMainPort(secretsChannel.port1);
  secretBrokerPort.start();
  disposeSecretBrokerFn = createSecretBroker(secretBrokerPort, createSafeStorageCrypto(), {
    audit: (entry) => {
      console.log(`[secrets] ${entry.op} ${entry.ok ? 'ok' : 'failed'} (${entry.durationMs}ms)`);
    },
  });
  coreHost.postMessage({ type: CORE_HOST_ATTACH_TYPE, dbPath: databasePath() }, [
    channel.port2,
    secretsChannel.port2,
  ]);
  coreHostExitListener = (code) => {
    if (coreHost !== forked) {
      return;
    }
    console.error(`[main] core host exited with code ${code}`);
    coreHost = null;
    if (coreHostPort !== null && coreHostPortListener !== null) {
      coreHostPort.off('message', coreHostPortListener);
    }
    coreHostPort = null;
    coreHostPortListener = null;
    // H03: propagate the disconnect. The renderer-side bridge is revoked and
    // the preload invalidates the session (pending handshakes/requests are
    // rejected there); the UI shows a recoverable error with an explicit
    // reconnect. Reconnection never replays writes of unknown result.
    const sessionId = rendererPort === null ? null : transportSession.sessionId;
    disposeRendererPort();
    disposeSecretBroker();
    const reason = `core host exited (code ${code})`;
    if (sessionId !== null && mainWindow !== null && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(BRIDGE_DISCONNECT_CHANNEL, { sessionId, reason });
    }
  };
  forked.on('exit', coreHostExitListener);
}

function detachCoreHostExitListener(): void {
  if (coreHost !== null && coreHostExitListener !== null) {
    coreHost.off('exit', coreHostExitListener);
  }
  coreHostExitListener = null;
}

/**
 * Tears down the Core Host this app owns. The exit listener is detached
 * first: a planned teardown (restart during recovery, window close, quit)
 * must never announce a disconnect to the renderer — only an unexpected
 * death does.
 */
function killCoreHost(): void {
  detachCoreHostExitListener();
  const child = coreHost;
  coreHost = null;
  if (coreHostPort !== null && coreHostPortListener !== null) {
    coreHostPort.off('message', coreHostPortListener);
  }
  coreHostPort = null;
  coreHostPortListener = null;
  disposeRendererPort();
  disposeSecretBroker();
  child?.kill();
}

/**
 * Quitting: the Core Host stores what it knows, ends the processes it started and exits. One that
 * does not answer in time is killed, which is the same as a crash for the next start.
 */
async function stopCoreHost(): Promise<void> {
  const child = coreHost;
  if (child === null) return;
  detachCoreHostExitListener();
  let timer: NodeJS.Timeout | undefined;
  await new Promise<void>((resolve) => {
    timer = setTimeout(resolve, CORE_HOST_SHUTDOWN_TIMEOUT_MS);
    child.on('exit', () => resolve());
    child.postMessage({ type: CORE_HOST_SHUTDOWN_TYPE });
  });
  clearTimeout(timer);
  killCoreHost();
}

function disposeRendererPort(): void {
  if (rendererPort !== null) {
    if (rendererPortListener !== null) {
      rendererPort.off('message', rendererPortListener);
    }
    // H03: close the main-side end explicitly. Leaving it open made a stale
    // session look occupied forever: the next attach had nothing to replace
    // and the handshake timed out against a port nobody would ever use.
    rendererPort.close();
  }
  rendererPort = null;
  rendererPortListener = null;
}

/**
 * H03 liveness probe: pings the surviving Core Host over the control channel
 * and waits for the pong. Resolves false on timeout or on child exit; the
 * temporary listeners are always removed, and a death observed here is
 * handled by the reattach flow (the exit listener sees `reattachInFlight`
 * and skips the disconnect notice).
 */
function probeCoreHost(attempt: number): Promise<boolean> {
  const child = coreHost;
  if (child === null) {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (result: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
      resolve(result);
    };
    const onMessage = (message: unknown): void => {
      const data = message as { type?: unknown; attempt?: unknown } | null;
      if (data !== null && typeof data === 'object' && data.type === CORE_HOST_PONG_TYPE && data.attempt === attempt) {
        finish(true);
      }
    };
    const onExit = (): void => {
      finish(false);
    };
    const timer = setTimeout(() => {
      console.warn('[main IPC] Core Host control probe timed out');
      finish(false);
    }, CORE_HOST_PROBE_TIMEOUT_MS);
    child.on('message', onMessage);
    child.on('exit', onExit);
    child.postMessage({ type: CORE_HOST_PING_TYPE, attempt });
  });
}

async function attachRendererPort(event: Electron.IpcMainInvokeEvent, attempt: number): Promise<void> {
  const generation = beginAttach(transportSession);
  const senderFrame = event.senderFrame;
  const isCurrent = (): boolean =>
    isLatestAttach(transportSession, generation) &&
    event.senderFrame === senderFrame &&
    validateIpcSender(event, mainWindow, app.isPackaged);
  disposeRendererPort();
  const child = coreHost;
  if (child !== null) {
    const healthy = await probeCoreHost(generation);
    if (!isCurrent()) {
      throw new Error('bridge attach superseded');
    }
    if (!healthy && coreHost === child) {
      killCoreHost();
    }
  }
  if (!isCurrent()) {
    throw new Error('bridge attach superseded');
  }
  // Nothing is started again while the app is closing.
  if (quit !== 'running') {
    throw new Error('bridge attach rejected: the app is closing');
  }
  startCoreHost();
  const sessionId = beginSession(transportSession);
  const channel = new MessageChannelMain();
  rendererPort = asMainPort(channel.port2);
  rendererPortListener = (messageEvent) => {
    if (transportSession.sessionId === sessionId) {
      if (traceIpc) {
        const envelope = safeParseEnvelope(messageEvent.data);
        if (envelope?.kind === 'request' && envelope.method === APP_INFO_METHOD) {
          tracedAppInfo = { id: envelope.id, start: Date.now() };
          console.info(coreHostPort
            ? '[main IPC] app.info forwarded to Core Host'
            : '[main IPC] app.info received without a Core Host port');
        }
      }
      coreHostPort?.postMessage(messageEvent.data);
    }
  };
  rendererPort.on('message', rendererPortListener);
  rendererPort.start();
  senderFrame?.postMessage(BRIDGE_PORT_CHANNEL, { attempt, sessionId }, [channel.port1]);
  coreHost?.postMessage({ type: CORE_HOST_REPLAY_READY_TYPE });
}

ipcMain.handle(BRIDGE_ATTACH_CHANNEL, async (event, rawAttempt: unknown) => {
  // H01: only the authorized main-window document may attach the bridge;
  // the rejection travels back as an invoke error (preload rejects connect).
  if (!validateIpcSender(event, mainWindow, app.isPackaged)) {
    console.warn('[main] rejected bridge attach from an unauthorized sender');
    throw new Error('bridge attach rejected: unauthorized sender');
  }
  await attachRendererPort(event, bridgeAttemptSchema.parse(rawAttempt));
});

// H03: the preload announces that its end of the session closed (explicit
// close or invalidation). Main releases the session slot only when the
// carried token identifies the current session, so a stale or forged notice
// can never dispose a newer one. The Core Host itself is NOT killed here:
// it keeps serving until its own lifecycle decides otherwise (a healthy
// child must survive a renderer-side close for a fast reconnect).
ipcMain.on(BRIDGE_DETACH_CHANNEL, (event, token: unknown) => {
  if (!validateIpcSender(event, mainWindow, app.isPackaged)) {
    console.warn('[main] rejected bridge detach from an unauthorized sender');
    return;
  }
  if (!detachMatchesSession(transportSession, token)) {
    return; // stale token: the session it refers to is already gone/replaced
  }
  disposeRendererPort();
});

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    // R0-UX: the adaptive sidebar (overlay under ~945 px) plus the responsive
    // right panel / project rail keep the layout valid down to Claude
    // Desktop's minimum width (~500 px) without shrinking type or icons.
    minWidth: 500,
    minHeight: 600,
    show: false,
    // Official icon applied in development only; packaged builds take the
    // icon from the executable resources (electron-builder win.icon;
    // HANDOFF-ICON-SYSTEM.md §8).
    ...(!app.isPackaged && existsSync(DEV_WINDOW_ICON) ? { icon: DEV_WINDOW_ICON } : {}),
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
  // H01: the packaged renderer is pinned to the authorized app://local origin;
  // the Vite dev-server URL is honored exclusively in development.
  const devRendererUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
  if (devRendererUrl !== undefined && devRendererUrl !== '') {
    void mainWindow.loadURL(devRendererUrl);
  } else {
    void mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }
  // H01 lifecycle revocation: the bridge channel is dropped whenever the
  // authorized document goes away (navigation/reload or renderer death), so a
  // stale document can never keep using a revoked port.
  mainWindow.webContents.on('did-start-loading', () => {
    beginAttach(transportSession);
    disposeRendererPort();
  });
  mainWindow.webContents.on('render-process-gone', () => {
    beginAttach(transportSession);
    disposeRendererPort();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    // The Core Host stays: quitting, which follows, lets it close in order.
    disposeRendererPort();
  });
}

void app.whenReady().then(() => {
  let ready: boolean;
  try { ready = preparePiProfile(app.getPath('userData'), app.isPackaged); } catch { ready = false; }
  if (!ready) {
    dialog.showErrorBox(app.name, profileError[app.getLocale().startsWith('es') ? 'es' : 'en']);
    app.quit();
    return;
  }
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
  // SEGURIDAD.md §4 / ADR-041: deny every permission request by default. The
  // only exception is clipboard WRITE (the approved message "copy" action);
  // clipboard read and every other permission stay denied.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write');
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

app.on('before-quit', (event) => {
  if (quit === 'stopped') return;
  event.preventDefault();
  if (quit === 'stopping') return;
  quit = 'stopping';
  void stopCoreHost().finally(() => {
    quit = 'stopped';
    app.quit();
  });
});
