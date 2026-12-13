import { DomainError } from '@cas/protocol';

/**
 * Transport deadlines for inference calls (R1-UX.1 audit P2: "el Run solo
 * suministra al proveedor su señal de cancelación, sin un plazo de espera
 * inicial o de inactividad. Un servidor que deja la conexión abierta puede
 * mantener ocupado el hilo hasta que se cancele manualmente").
 *
 * The defaults are deliberately generous for local models: prefill with long
 * contexts can take minutes before the first token (audit: "los modelos
 * locales pueden tener tiempos de prefill elevados con contextos extensos").
 * The deadlines bound pathological silence, not slow-but-healthy generation.
 */
export interface TransportTimeouts {
  /**
   * From request start until the response headers arrive. A local engine sends them only once the
   * model is loaded and the prompt processed, so this is not a connection deadline: an unreachable
   * server fails at once with a connection error.
   */
  readonly connectMs: number;
  /** From response headers until the first output fragment (prefill window). */
  readonly firstByteMs: number;
  /** Between consecutive output fragments. */
  readonly idleMs: number;
}

export const DEFAULT_TRANSPORT_TIMEOUTS: TransportTimeouts = {
  // Node's fetch gives up on headers at 300 s by itself; a shorter default here cut cold loads off.
  connectMs: 300_000,
  firstByteMs: 300_000,
  idleMs: 180_000,
};

/** Cloud APIs answer with headers at once; waiting longer only delays reporting a stuck one. */
export const CLOUD_CONNECT_MS = 120_000;
/** The longest wait for headers Node's fetch allows. */
export const MAX_HEADERS_WAIT_MS = 300_000;

/** The deadlines of a provider: its location, or what the user set for it. */
export function providerTimeouts(location: 'local' | 'cloud' | string, responseTimeoutSeconds?: number): TransportTimeouts {
  if (responseTimeoutSeconds === undefined) {
    return { ...DEFAULT_TRANSPORT_TIMEOUTS, connectMs: location === 'cloud' ? CLOUD_CONNECT_MS : DEFAULT_TRANSPORT_TIMEOUTS.connectMs };
  }
  const wait = responseTimeoutSeconds * 1000;
  return { connectMs: Math.min(wait, MAX_HEADERS_WAIT_MS), firstByteMs: wait, idleMs: wait };
}

/** Phase whose deadline fired; drives the CAS-generated timeout message. */
export type TimeoutPhase = 'connect' | 'first-byte' | 'idle' | 'total' | 'terminal';

const MAX_GENERATION_MS = 6 * 60 * 60 * 1000;
const TERMINAL_GRACE_MS = 2_000;
export const MAX_GENERATED_CHARS = 8 * 1024 * 1024;

const TIMEOUT_MESSAGES: Record<TimeoutPhase, string> = {
  connect: 'provider did not start responding within the deadline (it may still be loading the model)',
  'first-byte': 'provider did not emit the first event within the deadline',
  idle: 'provider stopped making progress within the inactivity deadline',
  total: 'provider exceeded the total generation deadline',
  terminal: 'provider did not close after completion',
};

/** Merges caller overrides over the defaults; non-positive/invalid → default. */
export function resolveTimeouts(
  overrides: Partial<TransportTimeouts> | undefined,
): TransportTimeouts {
  const pick = (value: number | undefined, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
  return {
    connectMs: pick(overrides?.connectMs, DEFAULT_TRANSPORT_TIMEOUTS.connectMs),
    firstByteMs: pick(overrides?.firstByteMs, DEFAULT_TRANSPORT_TIMEOUTS.firstByteMs),
    idleMs: pick(overrides?.idleMs, DEFAULT_TRANSPORT_TIMEOUTS.idleMs),
  };
}

export interface StreamWatchdog {
  /**
   * Combined abort signal handed to the transport: the caller's abort
   * propagates into it, and a fired deadline aborts it as well.
   */
  readonly signal: AbortSignal;
  /** True once an internal deadline fired (a caller abort leaves it false). */
  readonly timedOut: boolean;
  /** Arms the first-byte deadline; call when the response headers arrive. */
  armFirstByte(): void;
  /** Re-arms the inactivity deadline; call on each text or reasoning fragment. */
  armIdle(): void;
  armTerminal(): void;
  readonly terminalGraceElapsed: boolean;
  /** Typed TIMEOUT DomainError for the phase that fired; message is CAS-generated. */
  timeoutError(): DomainError;
  /** Clears the pending timer and the caller listener; idempotent. */
  dispose(): void;
}

/**
 * Creates the stream watchdog. The caller signal (when given) is linked: its
 * abort propagates to the combined signal and cancels any pending deadline,
 * so a user cancellation always wins the TIMEOUT classification.
 */
export function createStreamWatchdog(
  callerSignal: AbortSignal | undefined,
  timeouts: TransportTimeouts = DEFAULT_TRANSPORT_TIMEOUTS,
): StreamWatchdog {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | null = null;
  let firedPhase: TimeoutPhase | null = null;
  let disposed = false;
  const totalTimer = setTimeout(() => {
    if (!controller.signal.aborted) {
      firedPhase = 'total';
      controller.abort();
    }
  }, MAX_GENERATION_MS);
  totalTimer.unref?.();

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const onCallerAbort = (): void => {
    clearTimer();
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };

  if (callerSignal !== undefined) {
    if (callerSignal.aborted) {
      onCallerAbort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const arm = (ms: number, phase: TimeoutPhase): void => {
    if (disposed || controller.signal.aborted) {
      return;
    }
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      if (disposed || controller.signal.aborted) {
        return;
      }
      firedPhase = phase;
      controller.abort();
    }, ms);
    // A pending deadline must never keep the event loop alive on its own
    // (abandoned generators, shutdown); transport activity does that.
    timer.unref?.();
  };

  const watchdog: StreamWatchdog = {
    get signal(): AbortSignal {
      return controller.signal;
    },
    get timedOut(): boolean {
      return firedPhase !== null;
    },
    armFirstByte(): void {
      arm(timeouts.firstByteMs, 'first-byte');
    },
    get terminalGraceElapsed(): boolean {
      return firedPhase === 'terminal';
    },
    armTerminal(): void {
      arm(TERMINAL_GRACE_MS, 'terminal');
    },
    armIdle(): void {
      arm(timeouts.idleMs, 'idle');
    },
    timeoutError(): DomainError {
      return new DomainError('TIMEOUT', TIMEOUT_MESSAGES[firedPhase ?? 'connect'], {
        retryable: true,
      });
    },
    dispose(): void {
      disposed = true;
      clearTimeout(totalTimer);
      clearTimer();
      controller.abort();
      if (callerSignal !== undefined) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };

  arm(timeouts.connectMs, 'connect');
  return watchdog;
}