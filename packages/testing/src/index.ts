/**
 * @cas/testing — test doubles and contract suites (R1).
 *
 * Porting provenance (ADR-035, audit AUDITORIA-NUCLEO-E4-E5 §6): FakeProvider
 * is adapted from the experimental core's `src/adapters/simulated-adapter.ts`
 * (call records, concurrency tracking, latency with cooperative cancellation,
 * failure/response injection, conditional countTokens). The ModelProvider
 * contract encodes the cancellation contract preserved from
 * `src/adapters/inference-adapter.ts`. Deviations: streaming deltas instead
 * of a single response, DomainError('CANCELLED') instead of CancellationError
 * (R1-D1). See docs/desarrollo/R1-PROGRESO.md for the hash table.
 */
export * from './fake-provider';
export * from './contract';