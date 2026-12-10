/**
 * Transport session identity guard (H03 audit).
 *
 * Pure module (no electron import) so the rules are unit-testable, like
 * ipc-auth. Every accepted bridge attach installs a new transport session
 * with its own identity:
 *
 * - the session token guards the preload detach notice: a stale token (an
 *   older document or a late close) never disposes a newer session;
 * - the attach generation supersedes overlapping attach handlers: a slow
 *   probe from an older attach never posts a port into a session the
 *   renderer already abandoned.
 */

export interface TransportSessionState {
  /** Identity of the current session; 0 means "no session installed". */
  sessionId: number;
  /** Generation of the latest attach handler; 0 means "no attach running". */
  attachGeneration: number;
}

export function createTransportSessionState(): TransportSessionState {
  return { sessionId: 0, attachGeneration: 0 };
}

/**
 * Installs a new session identity. Returns the fresh token; the caller posts
 * it to the renderer together with the bridge port.
 */
export function beginSession(state: TransportSessionState): number {
  const sessionId = state.sessionId + 1;
  state.sessionId = sessionId;
  return sessionId;
}

/**
 * True when the detach token identifies the current session. A mismatch (or
 * a non-number token coming from IPC) means the notice is stale: the session
 * it refers to is already gone or was replaced, and the newer one must stay
 * untouched.
 */
export function detachMatchesSession(state: TransportSessionState, token: unknown): boolean {
  if (state.sessionId === 0) {
    // No session installed: there is nothing to dispose, and token 0 is
    // never issued (sessions start at 1).
    return false;
  }
  return typeof token === 'number' && token === state.sessionId;
}

/**
 * Claims the latest-attach slot. Returns the generation of this attach; a
 * handler whose generation is no longer the latest was superseded by a newer
 * attach and must not post a port (the renderer already moved on).
 */
export function beginAttach(state: TransportSessionState): number {
  const generation = state.attachGeneration + 1;
  state.attachGeneration = generation;
  return generation;
}

/** True when `generation` is still the latest attach (not superseded). */
export function isLatestAttach(state: TransportSessionState, generation: number): boolean {
  if (state.attachGeneration === 0) {
    // No attach has been claimed yet; generation 0 is never issued.
    return false;
  }
  return generation === state.attachGeneration;
}