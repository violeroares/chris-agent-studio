import { describe, expect, it } from 'vitest';
import { newEntityId, type RunPlacement, type RunStatus } from '@cas/protocol';
import {
  createSqlDriver,
  migrate,
  MessageRepository,
  RunRepository,
  RunStepRepository,
  ThreadRepository,
  withTransaction,
  type SqlDriver,
} from './index';

const PLACEMENT: RunPlacement = {
  runtime: { location: 'local' },
  inference: { kind: 'model', location: 'local-engine', providerId: 'prv_local', modelId: 'qwen4' },
};
const MODEL_REF = { providerId: 'prv_local', modelId: 'qwen4' };

interface Ctx {
  driver: SqlDriver;
  threads: ThreadRepository;
  messages: MessageRepository;
  runs: RunRepository;
  steps: RunStepRepository;
}

async function setup(): Promise<Ctx> {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  return {
    driver,
    threads: new ThreadRepository(driver),
    messages: new MessageRepository(driver),
    runs: new RunRepository(driver),
    steps: new RunStepRepository(driver),
  };
}

describe('ThreadRepository', () => {
  it('creates a thread with defaults', async () => {
    const { driver, threads } = await setup();
    try {
      const thread = threads.create({ title: 'Hello' });
      expect(thread.id).toMatch(/^thr_/);
      expect(thread.title).toBe('Hello');
      expect(thread.mode).toBe('chat');
      expect(thread.status).toBe('active');
      expect(thread.lastMessageAt).toBeNull();
      expect(threads.list()).toHaveLength(1);
    } finally {
      driver.close();
    }
  });

  it('honors an explicit mode', async () => {
    const { driver, threads } = await setup();
    try {
      expect(threads.create({ title: 'Work', mode: 'work' }).mode).toBe('work');
    } finally {
      driver.close();
    }
  });

  it('renames a thread', async () => {
    const { driver, threads } = await setup();
    try {
      const thread = threads.create({ title: 'Old' });
      const renamed = threads.rename(thread.id, 'New');
      expect(renamed.title).toBe('New');
      expect(threads.get(thread.id)?.title).toBe('New');
    } finally {
      driver.close();
    }
  });

  it('soft-deletes a thread (hidden from list/get, rows kept)', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const thread = threads.create({ title: 'Bye' });
      messages.append({ threadId: thread.id, role: 'user', text: 'kept' });
      threads.delete(thread.id);
      expect(threads.get(thread.id)).toBeNull();
      expect(threads.list()).toHaveLength(0);
      // The message row still exists (soft delete does not cascade).
      expect(messages.list(thread.id)).toHaveLength(1);
    } finally {
      driver.close();
    }
  });

  it('searches by title and by message content (LIKE, escaped)', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const a = threads.create({ title: 'Quarterly report' });
      const b = threads.create({ title: 'Groceries' });
      messages.append({ threadId: b.id, role: 'user', text: 'buy 100% organic_ items' });
      expect(threads.search({ query: 'report' }).map((t) => t.id)).toEqual([a.id]);
      // Content search matches; the % and _ in the query are treated literally.
      expect(threads.search({ query: 'organic_' }).map((t) => t.id)).toEqual([b.id]);
      expect(threads.search({ query: '100%' }).map((t) => t.id)).toEqual([b.id]);
      // Escaping proof: a literal '%' matches only the thread whose content
      // really contains '%' (b), not every thread as a bare wildcard would.
      expect(threads.search({ query: '%' }).map((t) => t.id)).toEqual([b.id]);
      // A literal '_' matches only real underscores; unescaped it would be the
      // single-char wildcard and also match thread `a` (whose title has chars).
      expect(threads.search({ query: '_' }).map((t) => t.id)).toEqual([b.id]);
    } finally {
      driver.close();
    }
  });

  it('orders the list by most recently updated', async () => {
    const { driver, threads } = await setup();
    try {
      const first = threads.create({ title: 'First' });
      const second = threads.create({ title: 'Second' });
      threads.touch(first.id, Date.now() + 5_000);
      const list = threads.list();
      expect(list[0]?.id).toBe(first.id);
      expect(list[1]?.id).toBe(second.id);
    } finally {
      driver.close();
    }
  });
});

describe('MessageRepository', () => {
  it('appends a user message and round-trips it', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const msg = messages.append({ threadId: thread.id, role: 'user', text: 'hi' });
      expect(msg.id).toMatch(/^msg_/);
      expect(msg.role).toBe('user');
      expect(msg.text).toBe('hi');
      expect(msg.reasoning).toBeNull();
      expect(msg.modelRef).toBeNull();
      expect(msg.tokenCount).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('round-trips the message completion state (cancelled partials)', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const plain = messages.append({ threadId: thread.id, role: 'assistant', text: 'done' });
      const stopped = messages.append({
        threadId: thread.id,
        role: 'assistant',
        text: 'partial',
        status: 'cancelled',
      });
      expect(plain.status).toBe('complete');
      expect(stopped.status).toBe('cancelled');
      const listed = messages.list(thread.id);
      expect(listed.map((m) => m.status)).toEqual(['complete', 'cancelled']);
    } finally {
      driver.close();
    }
  });

  it('accepts explicit null token metrics (runtime finalize shape)', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const msg = messages.append({
        threadId: thread.id,
        role: 'assistant',
        text: 'answer',
        tokenCount: null,
        tokenCountKind: null,
      });
      expect(msg.tokenCount).toBeNull();
      expect(msg.tokenCountKind).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('stores reasoning, modelRef, runId and token metrics on an assistant message', async () => {
    const { driver, threads, messages, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const run = runs.create({
        threadId: thread.id,
        triggerMessageId: newEntityId('msg'),
        modelRef: MODEL_REF,
        placement: PLACEMENT,
      });
      const msg = messages.append({
        threadId: thread.id,
        role: 'assistant',
        text: 'answer',
        reasoning: 'thinking...',
        modelRef: MODEL_REF,
        runId: run.id,
        tokenCount: 42,
        tokenCountKind: 'exact',
      });
      expect(msg.reasoning).toBe('thinking...');
      expect(msg.modelRef).toEqual(MODEL_REF);
      expect(msg.runId).toBe(run.id);
      expect(msg.tokenCount).toBe(42);
      expect(msg.tokenCountKind).toBe('exact');
    } finally {
      driver.close();
    }
  });

  it('lists oldest → newest and supports a latest-N limit', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const base = Date.now();
      messages.append({ threadId: thread.id, role: 'user', text: 'm1', createdAt: base });
      messages.append({ threadId: thread.id, role: 'assistant', text: 'm2', createdAt: base + 1 });
      messages.append({ threadId: thread.id, role: 'user', text: 'm3', createdAt: base + 2 });
      const all = messages.list(thread.id);
      expect(all.map((m) => m.text)).toEqual(['m1', 'm2', 'm3']);
      const latest = messages.list(thread.id, { limit: 2 });
      expect(latest.map((m) => m.text)).toEqual(['m2', 'm3']);
    } finally {
      driver.close();
    }
  });

  it('rejects an invalid role', async () => {
    const { driver, threads, messages } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      let caught: unknown;
      try {
        messages.append({
          threadId: thread.id,
          role: 'tool' as unknown as 'user',
          text: 'x',
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeDefined();
    } finally {
      driver.close();
    }
  });
});

describe('RunRepository', () => {
  it('creates a queued run and walks the lifecycle', async () => {
    const { driver, threads, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const run = runs.create({
        threadId: thread.id,
        triggerMessageId: newEntityId('msg'),
        modelRef: MODEL_REF,
        placement: PLACEMENT,
      });
      expect(run.id).toMatch(/^run_/);
      expect(run.status).toBe('queued');
      expect(run.startedAt).toBeNull();
      expect(run.durationMs).toBeNull();

      const t0 = Date.now();
      runs.markStreaming(run.id, t0);
      expect(runs.get(run.id)?.status).toBe('streaming');
      expect(runs.get(run.id)?.startedAt).not.toBeNull();

      const usage = { inputTokens: 10, outputTokens: 20, cachedInputTokens: null, exact: true, estimatedInputTokens: null };
      runs.markCompleted(run.id, t0 + 1_500, usage);
      const done = runs.get(run.id);
      expect(done?.status).toBe('completed');
      expect(done?.usage).toEqual(usage);
      expect(done?.durationMs).toBe(1_500);
    } finally {
      driver.close();
    }
  });

  it('marks cancelled and failed runs', async () => {
    const { driver, threads, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const cancelled = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      runs.markCancelled(cancelled.id, Date.now());
      expect(runs.get(cancelled.id)?.status).toBe('cancelled');

      const failed = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      runs.markFailed(failed.id, Date.now(), { code: 'CONNECTIVITY', message: 'down', retryable: true });
      const failedRun = runs.get(failed.id);
      expect(failedRun?.status).toBe('failed');
      expect(failedRun?.error?.code).toBe('CONNECTIVITY');
    } finally {
      driver.close();
    }
  });

  it('finds the active run per thread (one-active-run gate)', async () => {
    const { driver, threads, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      expect(runs.findActiveByThread(thread.id)).toBeNull();
      const run = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      expect(runs.findActiveByThread(thread.id)?.id).toBe(run.id);
      runs.markCompleted(run.id, Date.now(), null);
      expect(runs.findActiveByThread(thread.id)).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('enforces one active run per thread at the database level (0004)', async () => {
    const { driver, threads, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const other = threads.create({ title: 'U' });
      const first = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      // A second active run on the same thread violates the partial unique index.
      expect(() =>
        runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT }),
      ).toThrow();
      // Streaming also counts as active.
      runs.markStreaming(first.id);
      expect(() =>
        runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT }),
      ).toThrow();
      // Terminal states free the thread; another thread is unaffected.
      runs.markCompleted(first.id, Date.now(), null);
      const second = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      expect(second.status).toBe('queued');
      const elsewhere = runs.create({ threadId: other.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      expect(elsewhere.status).toBe('queued');
      // interrupted does not block the thread either.
      runs.markStreaming(second.id);
      runs.markInterrupted(second.id, Date.now());
      const third = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      expect(third.status).toBe('queued');
    } finally {
      driver.close();
    }
  });

  it('recovers in-flight runs as interrupted at startup', async () => {
    const { driver, threads, runs } = await setup();
    try {
      // One active run per thread (0004 index): the in-flight pair lives on
      // two threads; the completed run shares the first thread afterwards.
      const threadA = threads.create({ title: 'A' });
      const threadB = threads.create({ title: 'B' });
      const done = runs.create({ threadId: threadA.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      runs.markCompleted(done.id, Date.now(), null);
      const queued = runs.create({ threadId: threadA.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      const streaming = runs.create({ threadId: threadB.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      runs.markStreaming(streaming.id);

      const recovered = runs.markActiveRunsInterrupted();
      expect(recovered.sort()).toEqual([queued.id, streaming.id].sort());
      expect(runs.get(queued.id)?.status).toBe('interrupted');
      expect(runs.get(streaming.id)?.status).toBe('interrupted');
      // A completed run is left alone.
      expect(runs.get(done.id)?.status).toBe('completed');
      // No active runs remain.
      expect(runs.findActiveByThread(threadA.id)).toBeNull();
      expect(runs.findActiveByThread(threadB.id)).toBeNull();
    } finally {
      driver.close();
    }
  });

  it('lists runs with thread/status filters, newest-first and a bounded limit', async () => {
    const { driver, threads, runs } = await setup();
    try {
      const threadA = threads.create({ title: 'A' });
      const threadB = threads.create({ title: 'B' });
      // The exclusion index (0004) requires a terminal state before a second
      // run is created on the same thread.
      const first = runs.create({ threadId: threadA.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      runs.markCancelled(first.id, Date.now());
      const second = runs.create({ threadId: threadA.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      runs.markStreaming(second.id);
      runs.markCompleted(second.id, Date.now(), null);
      const other = runs.create({ threadId: threadB.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });

      // No filter: newest insertion first (rowid DESC), bounded default limit.
      expect(runs.list().map((run) => run.id)).toEqual([other.id, second.id, first.id]);
      // Thread filter.
      expect(runs.list({ threadId: threadA.id }).map((run) => run.id)).toEqual([second.id, first.id]);
      // Status filter combines with the thread filter.
      expect(runs.list({ threadId: threadA.id, status: 'completed' }).map((run) => run.id)).toEqual([second.id]);
      expect(runs.list({ status: 'queued' }).map((run) => run.id)).toEqual([other.id]);
      // The limit bounds the result, still newest-first.
      expect(runs.list({ limit: 1 }).map((run) => run.id)).toEqual([other.id]);
      // An unknown status is rejected before touching SQL.
      expect(() => runs.list({ status: 'nope' as RunStatus })).toThrow();
    } finally {
      driver.close();
    }
  });
});

describe('RunStepRepository', () => {
  it('assigns monotonic seq per run and updates/closes steps', async () => {
    const { driver, threads, runs, steps } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const run = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      const first = steps.append({ runId: run.id, kind: 'model_call', payload: { text: 'Hello' } });
      expect(first.seq).toBe(0);
      expect(first.status).toBe('running');
      const second = steps.append({ runId: run.id, kind: 'context_plan' });
      expect(second.seq).toBe(1);

      steps.updatePayload(first.id, { text: 'Hello world' });
      steps.close(first.id, 'completed', Date.now());
      const list = steps.listByRun(run.id);
      expect(list.map((s) => s.seq)).toEqual([0, 1]);
      expect(list[0]?.payload.text).toBe('Hello world');
      expect(list[0]?.status).toBe('completed');
      expect(list[0]?.endedAt).not.toBeNull();
    } finally {
      driver.close();
    }
  });

  it('keeps seq per run independent', async () => {
    const { driver, threads, runs, steps } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const runA = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      // The exclusion index (0004) allows one active run per thread: finish
      // runA before creating runB on the same thread.
      runs.markCompleted(runA.id, Date.now(), null);
      const runB = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      expect(steps.append({ runId: runA.id, kind: 'model_call' }).seq).toBe(0);
      expect(steps.append({ runId: runB.id, kind: 'model_call' }).seq).toBe(0);
      expect(steps.append({ runId: runA.id, kind: 'model_call' }).seq).toBe(1);
    } finally {
      driver.close();
    }
  });
});

describe('withTransaction', () => {
  it('commits user message + run atomically', async () => {
    const { driver, threads, messages, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const result = withTransaction(driver, () => {
        const msg = messages.append({ threadId: thread.id, role: 'user', text: 'hi' });
        const run = runs.create({ threadId: thread.id, triggerMessageId: msg.id, modelRef: MODEL_REF, placement: PLACEMENT });
        return { msg, run };
      });
      expect(messages.list(thread.id)).toHaveLength(1);
      expect(runs.listByThread(thread.id)).toHaveLength(1);
      expect(result.run.threadId).toBe(thread.id);
    } finally {
      driver.close();
    }
  });

  it('rolls back both the message and the run when the work throws', async () => {
    const { driver, threads, messages, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      let caught: unknown;
      try {
        withTransaction(driver, () => {
          const msg = messages.append({ threadId: thread.id, role: 'user', text: 'hi' });
          runs.create({ threadId: thread.id, triggerMessageId: msg.id, modelRef: MODEL_REF, placement: PLACEMENT });
          throw new Error('boom');
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe('boom');
      expect(messages.list(thread.id)).toHaveLength(0);
      expect(runs.listByThread(thread.id)).toHaveLength(0);
    } finally {
      driver.close();
    }
  });
});

describe('foreign key cascades (better-sqlite3 / node:sqlite)', () => {
  it('cascades messages and runs on a hard thread delete', async () => {
    const { driver, threads, messages, runs } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const msg = messages.append({ threadId: thread.id, role: 'user', text: 'hi' });
      runs.create({ threadId: thread.id, triggerMessageId: msg.id, modelRef: MODEL_REF, placement: PLACEMENT });
      driver.run('DELETE FROM threads WHERE id = ?', [thread.id]);
      expect(messages.list(thread.id)).toHaveLength(0);
      expect(runs.listByThread(thread.id)).toHaveLength(0);
    } finally {
      driver.close();
    }
  });

  it('cascades run steps on a hard run delete', async () => {
    const { driver, threads, runs, steps } = await setup();
    try {
      const thread = threads.create({ title: 'T' });
      const run = runs.create({ threadId: thread.id, triggerMessageId: newEntityId('msg'), modelRef: MODEL_REF, placement: PLACEMENT });
      steps.append({ runId: run.id, kind: 'model_call' });
      driver.run('DELETE FROM runs WHERE id = ?', [run.id]);
      expect(steps.listByRun(run.id)).toHaveLength(0);
    } finally {
      driver.close();
    }
  });
});