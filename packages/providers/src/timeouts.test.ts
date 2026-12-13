import { describe, expect, it } from 'vitest';
import { DomainError } from '@cas/protocol';
import {
  DEFAULT_TRANSPORT_TIMEOUTS,
  createStreamWatchdog,
  resolveTimeouts,
} from './timeouts';

/**
 * R1-UX.1 audit P2: inference transports need connect/first-byte/inactivity
 * deadlines so a server that leaves the connection open cannot keep the
 * thread busy until manual cancellation. A fired deadline must classify as
 * TIMEOUT (the run fails, never succeeds); a caller abort always wins.
 */

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('resolveTimeouts', () => {
  it('falls back to the defaults for missing or invalid overrides', () => {
    expect(resolveTimeouts(undefined)).toEqual(DEFAULT_TRANSPORT_TIMEOUTS);
    expect(resolveTimeouts({})).toEqual(DEFAULT_TRANSPORT_TIMEOUTS);
    expect(resolveTimeouts({ connectMs: 0 }).connectMs).toBe(DEFAULT_TRANSPORT_TIMEOUTS.connectMs);
    expect(resolveTimeouts({ connectMs: -5 }).connectMs).toBe(DEFAULT_TRANSPORT_TIMEOUTS.connectMs);
    expect(resolveTimeouts({ firstByteMs: Number.NaN }).firstByteMs).toBe(
      DEFAULT_TRANSPORT_TIMEOUTS.firstByteMs,
    );
    expect(resolveTimeouts({ idleMs: Number.POSITIVE_INFINITY }).idleMs).toBe(
      DEFAULT_TRANSPORT_TIMEOUTS.idleMs,
    );
  });

  it('keeps valid positive overrides', () => {
    expect(resolveTimeouts({ connectMs: 10, firstByteMs: 20, idleMs: 30 })).toEqual({
      connectMs: 10,
      firstByteMs: 20,
      idleMs: 30,
    });
  });
});

describe('createStreamWatchdog', () => {
  it('fires the connect deadline when no response arrives', async () => {
    const watchdog = createStreamWatchdog(undefined, {
      connectMs: 20,
      firstByteMs: 5000,
      idleMs: 5000,
    });
    await delay(80);
    expect(watchdog.timedOut).toBe(true);
    expect(watchdog.signal.aborted).toBe(true);
    const error = watchdog.timeoutError();
    expect(error).toBeInstanceOf(DomainError);
    expect(error.code).toBe('TIMEOUT');
    expect(error.retryable).toBe(true);
    expect(error.message).toBe('provider did not start responding within the deadline (it may still be loading the model)');
    watchdog.dispose();
  });

  it('switches to the first-byte phase when the response arrives', async () => {
    const watchdog = createStreamWatchdog(undefined, {
      connectMs: 5000,
      firstByteMs: 20,
      idleMs: 5000,
    });
    watchdog.armFirstByte();
    await delay(80);
    expect(watchdog.timedOut).toBe(true);
    expect(watchdog.timeoutError().message).toBe(
      'provider did not emit the first event within the deadline',
    );
    watchdog.dispose();
  });

  it('re-arms the idle deadline per event and only fires on silence', async () => {
    const watchdog = createStreamWatchdog(undefined, {
      connectMs: 5000,
      firstByteMs: 5000,
      idleMs: 30,
    });
    watchdog.armFirstByte();
    await delay(10);
    watchdog.armIdle();
    await delay(10);
    watchdog.armIdle();
    await delay(10);
    expect(watchdog.timedOut).toBe(false);
    await delay(80);
    expect(watchdog.timedOut).toBe(true);
    expect(watchdog.timeoutError().message).toBe(
      'provider stopped making progress within the inactivity deadline',
    );
    watchdog.dispose();
  });

  it('propagates a caller abort and never classifies it as a timeout', async () => {
    const caller = new AbortController();
    const watchdog = createStreamWatchdog(caller.signal, {
      connectMs: 20,
      firstByteMs: 5000,
      idleMs: 5000,
    });
    caller.abort();
    await delay(80);
    expect(watchdog.signal.aborted).toBe(true);
    expect(watchdog.timedOut).toBe(false);
    watchdog.dispose();
  });

  it('an already-aborted caller signal aborts the combined signal immediately', () => {
    const caller = new AbortController();
    caller.abort();
    const watchdog = createStreamWatchdog(caller.signal, DEFAULT_TRANSPORT_TIMEOUTS);
    expect(watchdog.signal.aborted).toBe(true);
    expect(watchdog.timedOut).toBe(false);
    watchdog.dispose();
  });

  it('dispose clears the pending timer and later arms are no-ops', async () => {
    const watchdog = createStreamWatchdog(undefined, {
      connectMs: 5000,
      firstByteMs: 20,
      idleMs: 5000,
    });
    watchdog.dispose();
    watchdog.armFirstByte();
    await delay(80);
    expect(watchdog.timedOut).toBe(false);
    expect(watchdog.signal.aborted).toBe(true);
  });

  it('dispose is idempotent and detaches the caller listener', async () => {
    const caller = new AbortController();
    const watchdog = createStreamWatchdog(caller.signal, DEFAULT_TRANSPORT_TIMEOUTS);
    watchdog.dispose();
    watchdog.dispose();
    caller.abort();
    expect(watchdog.signal.aborted).toBe(true);
  });
});