import { describe, expect, it } from 'vitest';
import {
  ENVELOPE_VERSION,
  eventEnvelopeSchema,
  parseEnvelope,
  requestEnvelopeSchema,
  responseEnvelopeSchema,
  safeParseEnvelope,
} from './envelope';

describe('envelope schemas', () => {
  it('parses a valid request envelope', () => {
    const data = { v: ENVELOPE_VERSION, kind: 'request', id: 'r1', method: 'app.info' };
    const parsed = requestEnvelopeSchema.parse(data);
    expect(parsed.method).toBe('app.info');
    expect(parsed.params).toBeUndefined();
  });

  it('rejects an unknown envelope version', () => {
    const data = { v: 2, kind: 'request', id: 'r1', method: 'app.info' };
    expect(requestEnvelopeSchema.safeParse(data).success).toBe(false);
    expect(safeParseEnvelope(data)).toBeNull();
  });

  it('rejects an envelope without kind', () => {
    expect(safeParseEnvelope({ v: 1, id: 'r1' })).toBeNull();
  });

  it('parses a successful response envelope', () => {
    const data = { v: 1, kind: 'response', id: 'r1', ok: true, result: { name: 'x' } };
    const parsed = responseEnvelopeSchema.parse(data);
    expect(parsed.ok).toBe(true);
  });

  it('parses an error response envelope', () => {
    const data = {
      v: 1,
      kind: 'response',
      id: 'r1',
      ok: false,
      error: { code: 'E_METHOD_NOT_FOUND', message: 'nope' },
    };
    const parsed = responseEnvelopeSchema.parse(data);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error.code).toBe('E_METHOD_NOT_FOUND');
    }
  });

  it('rejects an error response with an invalid code', () => {
    const data = {
      v: 1,
      kind: 'response',
      id: 'r1',
      ok: false,
      error: { code: 'E_WHATEVER', message: 'nope' },
    };
    expect(responseEnvelopeSchema.safeParse(data).success).toBe(false);
  });

  it('parses an event envelope', () => {
    const data = { v: 1, kind: 'event', event: 'app.ready', payload: { startedAt: 'x' } };
    const parsed = eventEnvelopeSchema.parse(data);
    expect(parsed.event).toBe('app.ready');
  });

  it('parses event envelopes with an optional per-topic seq (R1)', () => {
    const withSeq = eventEnvelopeSchema.parse({ v: 1, kind: 'event', event: 'run.delta', seq: 42 });
    expect(withSeq.seq).toBe(42);
    const withoutSeq = eventEnvelopeSchema.parse({ v: 1, kind: 'event', event: 'run.delta' });
    expect(withoutSeq.seq).toBeUndefined();
    expect(eventEnvelopeSchema.safeParse({ v: 1, kind: 'event', event: 'run.delta', seq: -1 }).success).toBe(false);
    expect(eventEnvelopeSchema.safeParse({ v: 1, kind: 'event', event: 'run.delta', seq: 1.5 }).success).toBe(false);
  });

  it('dispatches through parseEnvelope', () => {
    expect(parseEnvelope({ v: 1, kind: 'event', event: 'app.ready' }).kind).toBe('event');
    expect(() => parseEnvelope({ v: 1, kind: 'nonsense' })).toThrow();
  });
});

// A.2: arbitrary exceptions, including internal typed storage errors, are private.
it('publishes fixed RPC text for internal transport and storage exceptions', async () => {
  const { CasError, toCasErrorPayload } = await import('./index');
  const marker = 'CAS_FAKE_RPC_EXCEPTION';
  for (const error of [new Error(marker), new CasError('E_INTERNAL', marker, { marker })]) {
    const payload = toCasErrorPayload(error);
    expect(payload).toEqual({ code: 'E_INTERNAL', message: 'Internal operation failed' });
  }
});
