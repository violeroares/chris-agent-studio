import { describe, expect, it } from 'vitest';
import type { EventTopic } from '@cas/protocol';
import { StudioEventBus } from './event-bus';
import type { BusEvent } from './event-bus';
import type { LoggerPort } from './ports';

interface LogEntry {
  readonly level: string;
  readonly message: string;
  readonly details?: Record<string, unknown> | undefined;
}

function makeLogger(): { port: LoggerPort; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const port: LoggerPort = {
    log: (level, message, details) => {
      entries.push({ level, message, details });
    },
  };
  return { port, entries };
}

function deltaPayload(runId = 'run_1', threadId = 'thr_1', text = 'hi') {
  return { runId, threadId, part: 'text' as const, text };
}

describe('StudioEventBus', () => {
  it('emits topic events with monotonic per-topic seq (R1-D2)', () => {
    const bus = new StudioEventBus();
    const seen: BusEvent<'run.delta'>[] = [];
    bus.on('run.delta', (event) => seen.push(event));
    bus.emit('run.delta', deltaPayload('run_1', 'thr_1', 'a'));
    bus.emit('run.delta', deltaPayload('run_1', 'thr_1', 'b'));
    bus.emit('run.delta', deltaPayload('run_1', 'thr_1', 'c'));
    expect(seen.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(seen.map((event) => event.payload.text)).toEqual(['a', 'b', 'c']);
    expect(bus.seqOf('run.delta')).toBe(3);
  });

  it('keeps sequence counters independent per topic', () => {
    const bus = new StudioEventBus();
    bus.emit('run.delta', deltaPayload());
    bus.emit('run.delta', deltaPayload());
    bus.emit('run.state', {
      runId: 'run_1',
      threadId: 'thr_1',
      status: 'streaming',
      at: new Date().toISOString(),
    });
    expect(bus.seqOf('run.delta')).toBe(2);
    expect(bus.seqOf('run.state')).toBe(1);
    expect(bus.seqOf('run.completed')).toBe(0);
  });

  it('notifies onAny listeners for every topic', () => {
    const bus = new StudioEventBus();
    const seen: EventTopic[] = [];
    bus.onAny((event) => seen.push(event.topic));
    bus.emit('run.delta', deltaPayload());
    bus.emit('thread.updated', { threadId: 'thr_1', reason: 'created' });
    expect(seen).toEqual(['run.delta', 'thread.updated']);
  });

  it('unsubscribes topic and any listeners through the returned functions', () => {
    const bus = new StudioEventBus();
    let topicHits = 0;
    let anyHits = 0;
    const offTopic = bus.on('run.delta', () => {
      topicHits += 1;
    });
    const offAny = bus.onAny(() => {
      anyHits += 1;
    });
    bus.emit('run.delta', deltaPayload());
    offTopic();
    offAny();
    bus.emit('run.delta', deltaPayload());
    expect(topicHits).toBe(1);
    expect(anyHits).toBe(1);
  });

  it('records listener exceptions through the logger and keeps emitting (A-09)', () => {
    const { port, entries } = makeLogger();
    const bus = new StudioEventBus({ logger: port });
    let healthyHits = 0;
    bus.on('run.delta', () => {
      throw new Error('listener boom');
    });
    bus.on('run.delta', () => {
      healthyHits += 1;
    });
    bus.emit('run.delta', deltaPayload());
    bus.emit('run.delta', deltaPayload());
    expect(healthyHits).toBe(2);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.level).toBe('error');
    expect(entries[0]?.message).toBe('event listener failed');
    expect(entries[0]?.details).toMatchObject({ topic: 'run.delta', seq: 1 });
    expect(entries[1]?.details).toMatchObject({ seq: 2 });
  });

  it('records non-Error listener throws without losing them', () => {
    const { port, entries } = makeLogger();
    const bus = new StudioEventBus({ logger: port });
    bus.on('run.delta', () => {
      throw 'plain string';
    });
    bus.emit('run.delta', deltaPayload());
    expect(entries[0]?.details).toEqual({ topic: 'run.delta', seq: 1 });
    expect(JSON.stringify(entries)).not.toContain('plain string');
  });

  it('swallows logger failures so emit never breaks the loop', () => {
    const bus = new StudioEventBus({
      logger: {
        log: () => {
          throw new Error('logger boom');
        },
      },
    });
    let hits = 0;
    bus.on('run.delta', () => {
      hits += 1;
    });
    bus.on('run.delta', () => {
      throw new Error('listener boom');
    });
    bus.on('run.delta', () => {
      hits += 1;
    });
    bus.emit('run.delta', deltaPayload());
    expect(hits).toBe(2);
  });

  it('clear drops every listener', () => {
    const bus = new StudioEventBus();
    let hits = 0;
    bus.on('run.delta', () => {
      hits += 1;
    });
    bus.onAny(() => {
      hits += 1;
    });
    bus.clear();
    bus.emit('run.delta', deltaPayload());
    expect(hits).toBe(0);
    // Seq counters keep advancing even with no listeners (emit always counts).
    expect(bus.seqOf('run.delta')).toBe(1);
  });
});