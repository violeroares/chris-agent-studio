import { spawn, type ChildProcess } from 'node:child_process';
import { DomainError } from '@cas/protocol';

/**
 * ProcessSupervisor (SEGURIDAD §7), R3 "básico". Every N2 process is launched
 * here, never directly: it enforces the concurrency limit, the timeout and the
 * output cap, and terminates the whole tree on cancel, timeout or shutdown.
 *
 * Residual (PV-16): termination uses `taskkill /T /F`, not a Windows Job
 * Object. A grandchild that detaches or is spawned between the tree walk and
 * the kill can survive, and a crash of the app leaves the tree running because
 * nothing owns it. SEGURIDAD §13 allows this for the internal MVP and
 * requires Job Objects before distributing to third parties (R14).
 * The supervisor only ever terminates processes it launched.
 */

export const DEFAULT_MAX_CONCURRENT = 4;
export const MAX_CAPTURED_BYTES = 1024 * 1024;
const DRAIN_GRACE_MS = 400;

export interface SupervisedRun {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
  /** Concurrency bucket (project or folder). */
  readonly bucket: string;
  readonly verbatimArguments?: boolean;
  /**
   * Streams each raw output chunk as it arrives (stdout + stderr), before the
   * capture cap. Used by the Pi engine's supervised terminal tools, which need
   * the live stream; the captured `output` above stays capped regardless.
   */
  readonly onData?: (data: Buffer) => void;
}

export interface SupervisedResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly output: string;
  /** Bytes dropped after the capture cap. */
  readonly discardedBytes: number;
  readonly durationMs: number;
}

export interface ProcessSupervisorOptions {
  readonly maxConcurrentPerBucket?: number;
  readonly maxCapturedBytes?: number;
  /** Test seam. */
  readonly killTree?: (pid: number) => Promise<void>;
}

async function taskkillTree(pid: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.once('error', () => resolve());
    killer.once('close', () => resolve());
  });
}

async function killTreeDefault(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    await taskkillTree(pid);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

export class ProcessSupervisor {
  private readonly active = new Map<number, { child: ChildProcess; bucket: string }>();
  private readonly maxPerBucket: number;
  private readonly maxCaptured: number;
  private readonly killTree: (pid: number) => Promise<void>;
  private disposed = false;

  constructor(options: ProcessSupervisorOptions = {}) {
    this.maxPerBucket = options.maxConcurrentPerBucket ?? DEFAULT_MAX_CONCURRENT;
    this.maxCaptured = options.maxCapturedBytes ?? MAX_CAPTURED_BYTES;
    this.killTree = options.killTree ?? killTreeDefault;
  }

  get activeCount(): number {
    return this.active.size;
  }

  async run(request: SupervisedRun): Promise<SupervisedResult> {
    if (this.disposed) {
      throw new DomainError('INTERNAL', 'the process supervisor is shut down');
    }
    if (request.signal.aborted) {
      throw new DomainError('CANCELLED', 'cancelled before the process started');
    }
    const inBucket = [...this.active.values()].filter((entry) => entry.bucket === request.bucket).length;
    if (inBucket >= this.maxPerBucket) {
      throw new DomainError('INVALID_REQUEST', `at most ${this.maxPerBucket} processes may run at once in this project`, { retryable: true });
    }
    const startedAt = Date.now();
    const child = spawn(request.file, [...request.args], {
      cwd: request.cwd,
      env: { ...request.env },
      windowsHide: true,
      windowsVerbatimArguments: request.verbatimArguments === true,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      shell: false,
    });
    const pid = child.pid;
    if (pid === undefined) {
      await new Promise<void>((resolve) => child.once('error', () => resolve()));
      throw new DomainError('TOOL_FAILED', 'the process could not be started', { retryable: false });
    }
    this.active.set(pid, { child, bucket: request.bucket });

    const chunks: Buffer[] = [];
    let captured = 0;
    let discarded = 0;
    const onData = (data: Buffer): void => {
      // The live stream goes to the caller uncapped (the engine truncates for
      // the model); the captured `output` below is still bounded by the cap.
      request.onData?.(data);
      if (captured >= this.maxCaptured) {
        discarded += data.length;
        return;
      }
      const room = this.maxCaptured - captured;
      const piece = data.length > room ? data.subarray(0, room) : data;
      chunks.push(piece);
      captured += piece.length;
      discarded += data.length - piece.length;
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);

    let timedOut = false;
    let cancelled = false;
    const terminate = (): Promise<void> => this.killTree(pid);
    const timer = setTimeout(() => {
      timedOut = true;
      void terminate();
    }, request.timeoutMs);
    const onAbort = (): void => {
      cancelled = true;
      void terminate();
    };
    request.signal.addEventListener('abort', onAbort, { once: true });

    try {
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.once('error', (error) => reject(error));
        child.once('exit', (code) => {
          // A grandchild that inherited the pipes can keep them open: do not wait forever.
          setTimeout(() => {
            child.stdout?.destroy();
            child.stderr?.destroy();
            resolve(code);
          }, DRAIN_GRACE_MS).unref();
        });
        // The pipes are closed: there is nothing left to wait for.
        child.once('close', (code) => resolve(code));
      });
      return {
        exitCode,
        timedOut,
        cancelled,
        output: Buffer.concat(chunks).toString('utf8'),
        discardedBytes: discarded,
        durationMs: Date.now() - startedAt,
      };
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener('abort', onAbort);
      this.active.delete(pid);
    }
  }

  /** Terminates every process this supervisor launched (app shutdown). */
  async dispose(): Promise<void> {
    this.disposed = true;
    const pids = [...this.active.keys()];
    await Promise.all(pids.map((pid) => this.killTree(pid)));
  }
}
