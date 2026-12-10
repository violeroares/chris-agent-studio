import { describe, expect, it } from 'vitest';
import { ENTITY_PREFIXES, entityIdSchema, isEntityId, newEntityId } from './ids';

describe('entity ids (ULID + prefix)', () => {
  it('creates identifiers with the expected shape', () => {
    const id = newEntityId('thr');
    expect(id).toMatch(/^thr_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(entityIdSchema.safeParse(id).success).toBe(true);
    expect(isEntityId(id, 'thr')).toBe(true);
  });

  it('creates unique identifiers', () => {
    const ids = new Set<string>();
    for (let index = 0; index < 500; index += 1) {
      ids.add(newEntityId('msg'));
    }
    expect(ids.size).toBe(500);
  });

  it('sorts by creation time (time-sortable prefix)', () => {
    const earlier = newEntityId('run', 1_700_000_000_000);
    const later = newEntityId('run', 1_700_000_000_001 + 1000);
    expect(earlier.slice(4) < later.slice(4)).toBe(true);
  });

  it('supports every documented prefix', () => {
    for (const prefix of ENTITY_PREFIXES) {
      expect(isEntityId(newEntityId(prefix), prefix)).toBe(true);
    }
  });

  it('rejects unknown prefixes at creation', () => {
    expect(() => newEntityId('bogus' as 'thr')).toThrow(/unknown entity prefix/);
  });

  it('rejects malformed identifiers', () => {
    expect(entityIdSchema.safeParse('no_prefix').success).toBe(false);
    expect(entityIdSchema.safeParse('thr_short').success).toBe(false);
    // I, L, O, U are excluded from Crockford base32.
    expect(entityIdSchema.safeParse(`thr_${'I'.repeat(26)}`).success).toBe(false);
    const msgId = 'msg_0123456789ABCDEFGHJKMNPQRS';
    expect(entityIdSchema.safeParse(msgId).success).toBe(true);
    expect(isEntityId(msgId, 'thr')).toBe(false);
  });
});