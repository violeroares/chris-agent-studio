import { describe, expect, it } from 'vitest';
import {
  beginAttach,
  beginSession,
  createTransportSessionState,
  detachMatchesSession,
  isLatestAttach,
} from './transport-session';

describe('transport session guard (H03 audit)', () => {
  it('starts without a session and without a running attach', () => {
    const state = createTransportSessionState();
    expect(state.sessionId).toBe(0);
    expect(state.attachGeneration).toBe(0);
    expect(detachMatchesSession(state, 0)).toBe(false);
    expect(isLatestAttach(state, 0)).toBe(false);
  });

  it('every session gets a fresh monotonically increasing identity', () => {
    const state = createTransportSessionState();
    const first = beginSession(state);
    const second = beginSession(state);
    expect(first).not.toBe(second);
    expect(second).toBeGreaterThan(first);
    expect(detachMatchesSession(state, first)).toBe(false);
    expect(detachMatchesSession(state, second)).toBe(true);
  });

  it('a detach carrying the current token disposes the session slot', () => {
    const state = createTransportSessionState();
    const token = beginSession(state);
    expect(detachMatchesSession(state, token)).toBe(true);
  });

  it('a stale detach token never matches the current session', () => {
    const state = createTransportSessionState();
    const stale = beginSession(state);
    beginSession(state);
    expect(detachMatchesSession(state, stale)).toBe(false);
  });

  it('a non-number IPC token never matches (malformed detach is ignored)', () => {
    const state = createTransportSessionState();
    beginSession(state);
    expect(detachMatchesSession(state, '1')).toBe(false);
    expect(detachMatchesSession(state, null)).toBe(false);
    expect(detachMatchesSession(state, undefined)).toBe(false);
    expect(detachMatchesSession(state, {})).toBe(false);
  });

  it('each attach claims the latest generation', () => {
    const state = createTransportSessionState();
    const first = beginAttach(state);
    expect(isLatestAttach(state, first)).toBe(true);
    const second = beginAttach(state);
    expect(second).toBeGreaterThan(first);
    expect(isLatestAttach(state, second)).toBe(true);
  });

  it('an attach superseded by a newer one is no longer latest', () => {
    const state = createTransportSessionState();
    const slow = beginAttach(state);
    beginAttach(state);
    expect(isLatestAttach(state, slow)).toBe(false);
  });
});