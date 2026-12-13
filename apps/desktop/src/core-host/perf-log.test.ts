import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPerfLog } from './perf-log';
import { runCleanups, tempDir } from './tools-test-harness';

afterEach(runCleanups);

const record = (runId: string) => ({ kind: 'run' as const, runId, durationMs: 1, requests: 1, outcome: 'completed' as const });

describe('performance log', () => {
  it('is off without an absolute path', () => {
    for (const path of [undefined, '', 'perf.jsonl']) expect(createPerfLog(path)).toBeNull();
  });

  it('keeps order and never more than the current file and the one before', async () => {
    const path = join(tempDir(), 'perf.jsonl');
    const log = createPerfLog(path, 400)!;
    for (let i = 0; i < 20; i += 1) log.sink(record(`run${String(i)}`));
    await log.flush();
    const lines = (file: string): string[] => readFileSync(file, 'utf8').trim().split('\n');
    expect(Buffer.byteLength(readFileSync(path))).toBeLessThanOrEqual(400);
    expect(Buffer.byteLength(readFileSync(`${path}.1`))).toBeLessThanOrEqual(400);
    const kept = [...lines(`${path}.1`), ...lines(path)].map((line) => (JSON.parse(line) as { runId: string }).runId);
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => `run${String(20 - kept.length + i)}`));
    expect(existsSync(`${path}.2`)).toBe(false);
  });

  it('does not throw when the file cannot be written', async () => {
    const log = createPerfLog(join(tempDir(), 'missing', 'perf.jsonl'))!;
    log.sink(record('r'));
    await expect(log.flush()).resolves.toBeUndefined();
  });
});
