import { CasError } from './errors';
import {
  errorPayloadSchema,
  parseEnvelope,
  requestIdSchema,
  type EventEnvelope,
  type RequestEnvelope,
  type ResponseEnvelope,
} from './envelope';

export interface StudioTransport {
  send(data: unknown): void;
  onMessage(handler: (data: unknown) => void): () => void;
  close(): void;
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Event handler; `seq` is the optional per-topic monotonic sequence (R1). */
export type EventHandler = (payload: unknown, seq?: number) => void;

/**
 * Default bound for RPC waits (independent review H03): a request without an
 * explicit `timeoutMs` must never hang indefinitely when the core host dies
 * silently. The pending entry is rejected with E_TIMEOUT and fully cleaned up
 * (timer + abort listener, H06).
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: CasError) => void;
  /** Required-but-optional: `finish()` clears it (exactOptionalPropertyTypes). */
  timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Single terminal cleanup (H06): clears the timer, detaches the abort
   * listener and removes the entry from the pending map. Called on every
   * terminal path (response, timeout, abort, send failure, dispose) so no
   * listener outlives its request.
   */
  finish: () => void;
}

function newRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export class StudioClient {
  private readonly pending = new Map<string, PendingRequest>();
  private readonly eventHandlers = new Map<string, Set<EventHandler>>();
  private readonly unsubscribe: () => void;
  private disposed = false;

  constructor(private readonly transport: StudioTransport) {
    this.unsubscribe = transport.onMessage((data) => this.handleMessage(data));
  }

  async request(method: string, params?: unknown, options?: RequestOptions): Promise<unknown> {
    if (this.disposed) {
      throw new CasError('E_TRANSPORT', 'client is disposed');
    }
    if (options?.signal?.aborted === true) {
      throw new CasError('E_ABORTED', `request to ${method} aborted before send`);
    }
    const id = newRequestId();
    requestIdSchema.parse(id);
    const envelope: RequestEnvelope = {
      v: 1,
      kind: 'request',
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };
    return new Promise<unknown>((resolve, reject) => {
      const signal = options?.signal;
      let onAbort: (() => void) | undefined;
      const pending: PendingRequest = {
        resolve,
        reject,
        timer: undefined,
        finish: () => {
          if (pending.timer !== undefined) {
            clearTimeout(pending.timer);
            pending.timer = undefined;
          }
          if (signal !== undefined && onAbort !== undefined) {
            signal.removeEventListener('abort', onAbort);
          }
          this.pending.delete(id);
        },
      };
      // Bounded RPC wait (H03): explicit timeoutMs, otherwise the documented
      // default; a silent core host can no longer hang the caller forever.
      const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
      if (timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          pending.finish();
          reject(new CasError('E_TIMEOUT', `request to ${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }
      if (signal !== undefined) {
        const abort = (): void => {
          pending.finish();
          reject(new CasError('E_ABORTED', `request to ${method} aborted`));
        };
        onAbort = abort;
        signal.addEventListener('abort', abort, { once: true });
        // Race guard (H06): the signal may abort between the pre-send check
        // above and this subscription; 'abort' never replays past events, so
        // settle synchronously instead of leaking the listener.
        if (signal.aborted) {
          abort();
          return;
        }
      }
      this.pending.set(id, pending);
      try {
        this.transport.send(envelope);
      } catch (error) {
        pending.finish();
        reject(
          new CasError(
            'E_TRANSPORT',
            `failed to send request to ${method}`,
            error instanceof Error ? error.message : String(error),
          ),
        );
      }
    });
  }

  onEvent(event: string, handler: EventHandler): () => void {
    let handlers = this.eventHandlers.get(event);
    if (handlers === undefined) {
      handlers = new Set();
      this.eventHandlers.set(event, handlers);
    }
    handlers.add(handler);
    return () => {
      handlers?.delete(handler);
    };
  }

  /**
   * Terminates the client: every pending request is rejected (with an
   * optional reason, e.g. the core-host disconnect notice of H03), the
   * transport subscription is dropped and the transport closed. All abort
   * listeners attached to in-flight requests are detached (H06).
   */
  dispose(reason = 'client disposed'): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribe();
    for (const pending of [...this.pending.values()]) {
      pending.finish();
      pending.reject(new CasError('E_TRANSPORT', reason));
    }
    this.pending.clear();
    this.eventHandlers.clear();
    this.transport.close();
  }

  private handleMessage(data: unknown): void {
    let envelope;
    try {
      envelope = parseEnvelope(data);
    } catch {
      return;
    }
    if (envelope.kind === 'response') {
      this.handleResponse(envelope);
    } else if (envelope.kind === 'event') {
      this.handleEvent(envelope);
    }
  }

  private handleResponse(envelope: ResponseEnvelope): void {
    const pending = this.pending.get(envelope.id);
    if (pending === undefined) {
      return;
    }
    // finish() detaches the abort listener and clears the timer (H06).
    pending.finish();
    if (envelope.ok) {
      pending.resolve(envelope.result);
      return;
    }
    const parsed = errorPayloadSchema.safeParse(envelope.error);
    if (!parsed.success) {
      pending.reject(new CasError('E_INTERNAL', 'malformed error payload', envelope.error));
      return;
    }
    pending.reject(new CasError(parsed.data.code, parsed.data.message, parsed.data.details));
  }

  private handleEvent(envelope: EventEnvelope): void {
    const handlers = this.eventHandlers.get(envelope.event);
    if (handlers === undefined || handlers.size === 0) {
      return;
    }
    for (const handler of [...handlers]) {
      handler(envelope.payload, envelope.seq);
    }
  }
}
