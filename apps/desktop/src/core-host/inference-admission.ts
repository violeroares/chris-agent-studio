import { DomainError, parseHttpUrl } from '@cas/protocol';

export interface InferenceBackend {
  /** Origins or base URLs that reach the same inference server. */
  readonly endpoints: readonly string[];
  readonly maxConcurrent: number;
}

type Release = () => void;

interface Pool {
  readonly limit: number;
  readonly waiting: Set<() => void>;
  active: number;
}

function backendOrigin(endpoint: string): string {
  const url = parseHttpUrl(endpoint);
  if (!url) throw new DomainError('VALIDATION', 'Invalid inference backend endpoint');
  url.hostname = url.hostname.replace(/\.$/, '');
  if (['127.0.0.1', '[::1]'].includes(url.hostname)) url.hostname = 'localhost';
  return url.origin;
}

/** One FIFO per backend, shared by every Pi session in the Core Host. */
export class InferenceAdmission {
  private readonly configured = new Map<string, Pool>();
  private readonly defaults = new Map<string, Pool>();

  constructor(backends: readonly InferenceBackend[] = []) {
    for (const { endpoints, maxConcurrent } of backends) {
      if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || endpoints.length === 0) {
        throw new DomainError('VALIDATION', 'Invalid inference backend limit');
      }
      const pool: Pool = { limit: maxConcurrent, active: 0, waiting: new Set() };
      for (const endpoint of endpoints) {
        const origin = backendOrigin(endpoint);
        const previous = this.configured.get(origin);
        if (previous && previous !== pool) {
          throw new DomainError('VALIDATION', 'Inference origin belongs to multiple backends');
        }
        this.configured.set(origin, pool);
      }
    }
  }

  async request(baseUrl: string, signal: AbortSignal, send: () => Promise<Response>): Promise<Response> {
    const release = await this.acquire(backendOrigin(baseUrl), signal);
    try {
      signal.throwIfAborted();
      const response = await send();
      if (response.body) return holdBody(response, response.body, signal, release);
      release();
      return response;
    } catch (error) {
      release();
      throw error;
    }
  }

  private acquire(origin: string, signal: AbortSignal): Promise<Release> {
    signal.throwIfAborted();
    let pool = this.configured.get(origin) ?? this.defaults.get(origin);
    if (!pool) {
      // Basalt and other endpoints with unknown capacity start at one stream.
      pool = { limit: 1, active: 0, waiting: new Set() };
      this.defaults.set(origin, pool);
    }
    const { waiting } = pool;
    const release = () => {
      pool.active -= 1;
      waiting.values().next().value?.();
      if (pool.active === 0) this.defaults.delete(origin);
    };
    return new Promise((resolve, reject) => {
      const admit = () => {
        waiting.delete(admit);
        signal.removeEventListener('abort', abort);
        pool.active += 1;
        resolve(release);
      };
      const abort = () => {
        waiting.delete(admit);
        reject(signal.reason);
      };
      if (pool.active < pool.limit) {
        admit();
      } else {
        waiting.add(admit);
        signal.addEventListener('abort', abort, { once: true });
      }
    });
  }
}

function holdBody(
  response: Response,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  release: Release,
): Response {
  const reader = body.getReader();
  let finished = false;
  let cancelling: Promise<void> | undefined;
  const finish = () => {
    if (finished) return;
    finished = true;
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
    release();
  };
  const cancel = (reason: unknown) => {
    cancelling ??= reader.cancel(reason).finally(finish);
    return cancelling;
  };
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const abort = () => {
    controller.error(signal.reason);
    void cancel(signal.reason).catch(() => undefined);
  };
  const fail = (error: unknown) => {
    if (finished || cancelling) return;
    controller.error(error);
    finish();
  };
  const stream = new ReadableStream<Uint8Array>(
    {
      start(value) {
        controller = value;
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      },
      async pull(value) {
        try {
          const { done, value: chunk } = await reader.read();
          if (cancelling) return;
          if (done) {
            value.close();
            finish();
          } else {
            value.enqueue(chunk);
          }
        } catch (error) {
          fail(error);
        }
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
  // Fetch can fail between reads, including before the SDK starts consuming.
  void reader.closed.catch(fail);
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
