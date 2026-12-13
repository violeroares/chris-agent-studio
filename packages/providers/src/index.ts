/**
 * @cas/providers — model provider adapters (R1).
 *
 * Porting provenance (ADR-035, audit AUDITORIA-NUCLEO-E4-E5 §6): the HTTP
 * abstraction concept, status classification and cancellation semantics come
 * from the experimental core's `src/adapters/openai-compatible.ts` and
 * `src/adapters/inference-adapter.ts`; the streaming SSE implementation,
 * typed DomainError mapping (R1-D1) and the A-01 role fix are new. See
 * docs/desarrollo/R1-PROGRESO.md for the hash table.
 */
export * from './http';
export * from './sse';
export * from './errors';
export * from './timeouts';
export * from './multimodal';
export * from './openai-compatible';
export * from './anthropic';
export * from './openai';
export * from './basalt';
export * from './ollama';