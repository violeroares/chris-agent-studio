/**
 * Renderer/IPC authorization boundary (independent review H01).
 *
 * Pure module (no electron import) so the rules are unit-testable: the
 * packaged renderer is pinned to the private `app://local` origin; the Vite
 * dev server origins are accepted exclusively when the app is NOT packaged.
 * Every ipcMain handler that touches the window or the bridge must validate
 * the sender against the current main window: same webContents, main frame
 * (an iframe never owns the bridge) and an authorized URL.
 */

export const APP_SCHEME = 'app';
export const APP_HOST = 'local';
export const APP_RENDERER_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Origins of the Vite dev server; valid only in development (H01). */
export const DEV_ORIGIN_PREFIXES = ['http://127.0.0.1:', 'http://localhost:'] as const;

/**
 * True when `url` belongs to an origin allowed to host the renderer:
 * `app://local` always (packaged and dev), dev-server loopback origins only
 * when the app is not packaged. Anything else (file:, remote hosts, other
 * app:// hosts, malformed URLs) is rejected.
 */
export function isAuthorizedRendererUrl(url: string, isPackaged: boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === `${APP_SCHEME}:`) {
    return parsed.host === APP_HOST;
  }
  if (!isPackaged && DEV_ORIGIN_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return true;
  }
  return false;
}

/** Structural shape of an ipcMain event (testable without electron). */
export interface IpcSenderEventLike {
  readonly sender: unknown;
  readonly senderFrame?: { readonly url: string } | null;
}

/** Structural shape of the authorized window (testable without electron). */
export interface AuthorizedWindowLike {
  readonly webContents: {
    readonly mainFrame: unknown;
    isDestroyed(): boolean;
  };
}

/**
 * Validates that an IPC event comes from the main frame of the current main
 * window's webContents, serving an authorized URL. Returns false when the
 * window is missing/destroyed, the sender is another webContents, the frame
 * is not the main frame (iframe/subframe), or the document URL is not
 * authorized for the current packaging mode.
 */
export function validateIpcSender(
  event: IpcSenderEventLike,
  window: AuthorizedWindowLike | null,
  isPackaged: boolean,
): boolean {
  if (window === null || window.webContents.isDestroyed()) {
    return false;
  }
  if (event.sender !== window.webContents) {
    return false;
  }
  const frame = event.senderFrame;
  if (frame === null || frame === undefined) {
    return false;
  }
  // Main frame only: a subframe (even same-origin) never owns the bridge.
  if (frame !== window.webContents.mainFrame) {
    return false;
  }
  return isAuthorizedRendererUrl(frame.url, isPackaged);
}