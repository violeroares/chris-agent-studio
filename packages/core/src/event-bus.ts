import type { EventPayload, EventTopic } from '@cas/protocol';
import { NULL_LOGGER, type LoggerPort } from './ports';

/**
 * Typed event bus adapted from the experimental core's `events.ts`
 * (audit §6: "adaptar al Studio Protocol, incluyendo secuencias y registro
 * de errores de listeners" — defect A-09). Differences from the core:
 * - topics and payloads are the protocol's Zod-validated contracts
 *   (`EventTopic`/`EventPayload`), not free maps;
 * - every emitted event carries a monotonically increasing `seq` per topic
 *   (R1-D2) so clients detect gaps and resynchronize with snapshot methods
 *   (e.g. messages.list);
 * - listener exceptions never break the emit loop: they are caught and
 *   recorded through the Logger port (the core silently dropped them).
 */

export interface BusEvent<T extends EventTopic = EventTopic> {
  readonly topic: T;
  readonly seq: number;
  readonly payload: EventPayload<T>;
}

export type BusListener<T extends EventTopic = EventTopic> = (event: BusEvent<T>) => void;

export interface StudioEventBusOptions {
  readonly logger?: LoggerPort;
}

export class StudioEventBus {
  private readonly logger: LoggerPort;
  private readonly listeners = new Map<EventTopic, Set<BusListener<EventTopic>>>();
  private readonly anyListeners = new Set<BusListener<EventTopic>>();
  private readonly seqCounters = new Map<EventTopic, number>();

  constructor(options: StudioEventBusOptions = {}) {
    this.logger = options.logger ?? NULL_LOGGER;
  }

  /** Registers a topic listener; the returned function unsubscribes. */
  on<T extends EventTopic>(topic: T, listener: BusListener<T>): () => void {
    const set = this.listeners.get(topic);
    if (set === undefined) {
      this.listeners.set(topic, new Set([listener as BusListener<EventTopic>]));
    } else {
      set.add(listener as BusListener<EventTopic>);
    }
    return () => {
      const current = this.listeners.get(topic);
      if (current !== undefined) {
        current.delete(listener as BusListener<EventTopic>);
      }
    };
  }

  /** Registers a listener for every topic (used by the Core Host bridge). */
  onAny(listener: BusListener<EventTopic>): () => void {
    this.anyListeners.add(listener);
    return () => {
      this.anyListeners.delete(listener);
    };
  }

  /** Emits an event with its per-topic sequence number to all listeners. */
  emit<T extends EventTopic>(topic: T, payload: EventPayload<T>): void {
    const seq = (this.seqCounters.get(topic) ?? 0) + 1;
    this.seqCounters.set(topic, seq);
    const event: BusEvent<T> = { topic, seq, payload };
    const topicSet = this.listeners.get(topic);
    if (topicSet !== undefined) {
      for (const listener of [...topicSet]) {
        this.invoke(listener, event);
      }
    }
    for (const listener of [...this.anyListeners]) {
      this.invoke(listener, event);
    }
  }

  /** Current sequence number of a topic (0 when never emitted). */
  seqOf(topic: EventTopic): number {
    return this.seqCounters.get(topic) ?? 0;
  }

  /** Drops every listener (used on shutdown; no events flow afterwards). */
  clear(): void {
    this.listeners.clear();
    this.anyListeners.clear();
  }

  private invoke(listener: BusListener<EventTopic>, event: BusEvent<EventTopic>): void {
    try {
      listener(event);
    } catch {
      // A-09 fix: listener failures are recorded, never silently dropped.
      try {
        this.logger.log('error', 'event listener failed', {
          topic: event.topic,
          seq: event.seq,
        });
      } catch {
        // A broken logger must not break the emit loop either.
      }
    }
  }
}