export const BRIDGE_ATTACH_CHANNEL = 'cas:bridge-attach';
export const BRIDGE_PORT_CHANNEL = 'cas:bridge-port';
export const WINDOW_SET_CHROME_CHANNEL = 'cas:window-set-chrome';
export const WINDOW_SET_ZOOM_CHANNEL = 'cas:window-set-zoom';

export const CORE_HOST_NAME = 'cas-core-host';
export const CORE_HOST_ATTACH_TYPE = 'attach';
export const CORE_HOST_REPLAY_READY_TYPE = 'replay-ready';

export interface CoreHostAttachData {
  readonly type: typeof CORE_HOST_ATTACH_TYPE;
  readonly dbPath: string;
}

export interface CoreHostReplayReadyData {
  readonly type: typeof CORE_HOST_REPLAY_READY_TYPE;
}

export type CoreHostControlMessage = CoreHostAttachData | CoreHostReplayReadyData;
