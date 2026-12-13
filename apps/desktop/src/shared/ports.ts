export const BRIDGE_ATTACH_CHANNEL = 'cas:bridge-attach';
export const BRIDGE_PORT_CHANNEL = 'cas:bridge-port';
/**
 * Main→renderer disconnect notice (H03): sent when the Core Host dies, so the
 * preload can invalidate the bridge, reject a pending handshake and let the
 * UI show a recoverable error with an explicit reconnect action.
 */
export const BRIDGE_DISCONNECT_CHANNEL = 'cas:bridge-disconnected';
/**
 * Preload→main detach notice (H03 audit): fired when the renderer-side end of
 * a transport session closes (explicit close or invalidation). Carries the
 * session token received with the port; main releases the session slot only
 * when the token matches the current session, so a stale notice can never
 * dispose a newer one.
 */
export const BRIDGE_DETACH_CHANNEL = 'cas:bridge-detach';
export const WINDOW_SET_CHROME_CHANNEL = 'cas:window-set-chrome';
export const WINDOW_SET_ZOOM_CHANNEL = 'cas:window-set-zoom';

export const CORE_HOST_NAME = 'cas-core-host';
export const CORE_HOST_ATTACH_TYPE = 'attach';
/** Main asks the Core Host to store what it knows, stop what it started and exit. */
export const CORE_HOST_SHUTDOWN_TYPE = 'shutdown';
export const CORE_HOST_REPLAY_READY_TYPE = 'replay-ready';
/**
 * Core Host liveness probe (H03 audit): main pings a surviving child over the
 * control channel before reusing it for a new session; a blocked child never
 * answers and main restarts the process it owns. The pong travels on the same
 * control channel (utilityProcess message ↔ parentPort), never on the bridge.
 */
export const CORE_HOST_PING_TYPE = 'ping';
export const CORE_HOST_PONG_TYPE = 'pong';

/**
 * Folder dialog round trip (ADR-047): the Core Host asks main to open the
 * native picker and main answers with the chosen path, or null.
 */
export const CORE_HOST_PICK_FOLDER_TYPE = 'pick-folder';
export const CORE_HOST_FOLDER_PICKED_TYPE = 'folder-picked';

export interface CoreHostFolderPickedData {
  readonly type: typeof CORE_HOST_FOLDER_PICKED_TYPE;
  readonly id: number;
  readonly path: string | null;
}

/**
 * Write-access confirmation (R3, ADR-051): raising a folder to write access
 * needs the user's answer in a native dialog opened by main. The Core Host
 * asks; the renderer takes no part and cannot answer for the user.
 */
export const CORE_HOST_CONFIRM_WRITE_TYPE = 'confirm-write-access';
export const CORE_HOST_WRITE_CONFIRMED_TYPE = 'write-access-confirmed';
/** A change that widens permissions is confirmed the same way (UX-06); it answers with the same message. */
export const CORE_HOST_CONFIRM_PERMISSIONS_TYPE = 'confirm-permissions';
/** Trusting a folder as a workspace (ADR-104); it answers with the same message. */
export const CORE_HOST_CONFIRM_TRUST_TYPE = 'confirm-folder-trust';

export interface CoreHostWriteConfirmedData {
  readonly type: typeof CORE_HOST_WRITE_CONFIRMED_TYPE;
  readonly id: number;
  readonly confirmed: boolean;
}

export interface CoreHostAttachData {
  readonly type: typeof CORE_HOST_ATTACH_TYPE;
  readonly dbPath: string;
}

export interface CoreHostReplayReadyData {
  readonly type: typeof CORE_HOST_REPLAY_READY_TYPE;
}

export interface CoreHostPingData {
  readonly type: typeof CORE_HOST_PING_TYPE;
  readonly attempt: number;
}

export interface CoreHostPongData {
  readonly type: typeof CORE_HOST_PONG_TYPE;
  readonly attempt: number;
}

export interface CoreHostShutdownData {
  readonly type: typeof CORE_HOST_SHUTDOWN_TYPE;
}

export type CoreHostControlMessage =
  | CoreHostShutdownData
  | CoreHostAttachData
  | CoreHostReplayReadyData
  | CoreHostPingData
  | CoreHostPongData
  | CoreHostFolderPickedData
  | CoreHostWriteConfirmedData;

/** Avatar picker (V2.5 E10): main opens the dialog and answers with a small PNG, never a path. */
export const CORE_HOST_PICK_AVATAR_TYPE = 'pick-avatar';
export const CORE_HOST_AVATAR_PICKED_TYPE = 'avatar-picked';

/**
 * Attachment round trip (CAS 0.0.8, ADR-107): the Core Host asks main to open
 * the native file picker and main answers with the chosen files' metadata and
 * content over the control channel. The renderer never touches the filesystem.
 */
export const CORE_HOST_PICK_FILES_TYPE = 'pick-files';
export const CORE_HOST_FILES_PICKED_TYPE = 'files-picked';

export interface CoreHostFilesPickedData {
  readonly type: typeof CORE_HOST_FILES_PICKED_TYPE;
  readonly id: number;
  /** null = the person closed the dialog. */
  readonly files: ReadonlyArray<{ readonly name: string; readonly sizeBytes: number; readonly data: string }> | null;
}
