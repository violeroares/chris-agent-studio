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

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: CasError) => void;
  timer?: ReturnType<typeof setTimeout>;
}

function newRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export class StudioClient {
  private readonly pending = new Map<string, PendingRequest>();
  private readonly eventHandlers = new Map<string, Set<(payload: unknown) => void>>();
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
      const pending: PendingRequest = { resolve, reject };
      const timeoutMs = options?.timeoutMs;
      if (timeoutMs !== undefined && timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new CasError('E_TIMEOUT', `request to ${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }
      this.pending.set(id, pending);
      if (options?.signal) {
        const onAbort = (): void => {
          const current = this.pending.get(id);
          this.pending.delete(id);
          if (current?.timer !== undefined) {
            clearTimeout(current.timer);
          }
          reject(new CasError('E_ABORTED', `request to ${method} aborted`));
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        this.transport.send(envelope);
      } catch (error) {
        this.pending.delete(id);
        if (pending.timer !== undefined) {
          clearTimeout(pending.timer);
        }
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

  onEvent(event: string, handler: (payload: unknown) => void): () => void {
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

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribe();
    for (const pending of this.pending.values()) {
      if (pending.timer !== undefined) {
        clearTimeout(pending.timer);
      }
      pending.reject(new CasError('E_TRANSPORT', 'client disposed'));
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
    this.pending.delete(envelope.id);
    if (pending.timer !== undefined) {
      clearTimeout(pending.timer);
    }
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
      handler(envelope.payload);
    }
  }
}
