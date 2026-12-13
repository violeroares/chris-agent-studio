import { appendFile, rename, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { EngineMetrics, MetricsSink } from '@cas/core';

/** One file and one previous one, so measurements never take more than twice this. */
export const PERF_LOG_MAX_BYTES = 10 * 1024 * 1024;

export interface PerfLog {
  readonly sink: MetricsSink;
  /** Settles when everything measured so far has been written or given up on. */
  flush(): Promise<void>;
}

/**
 * The opt-in file of engine measurements (`CAS_PERF_LOG`): one JSON line per record, written in
 * order and off the event loop. Past the limit the file becomes `<path>.1`, replacing the one
 * before. A relative path is ignored, and a write that fails never affects a run.
 */
export function createPerfLog(path: string | undefined, maxBytes: number = PERF_LOG_MAX_BYTES): PerfLog | null {
  if (path === undefined || !isAbsolute(path)) return null;
  let size: number | null = null;
  let tail: Promise<void> = Promise.resolve();
  const write = async (line: string): Promise<void> => {
    size ??= await stat(path).then((found) => found.size, () => 0);
    const bytes = Buffer.byteLength(line);
    if (size > 0 && size + bytes > maxBytes) {
      await rename(path, `${path}.1`);
      size = 0;
    }
    await appendFile(path, line);
    size += bytes;
  };
  return {
    sink: (entry: EngineMetrics) => {
      const line = `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`;
      tail = tail.then(() => write(line)).catch(() => {
        size = null;
      });
    },
    flush: () => tail,
  };
}
