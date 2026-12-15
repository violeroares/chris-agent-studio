import { describe, expect, it } from 'vitest';
import { MODES, classifyThreadMode } from './routes';

/**
 * E1 (CAS 0.0.15): two product modes. Work is no longer a mode of its own —
 * its features live in Chat and in the shared projects — but the persisted
 * 'work' thread mode must keep parsing so legacy conversations stay
 * accessible: they classify into Chat.
 */
describe('routes: modes', () => {
  it('offers exactly the two product modes', () => {
    expect(MODES.map((item) => item.value)).toEqual(['chat', 'code']);
  });

  it('classifies the current modes into themselves', () => {
    expect(classifyThreadMode('chat')).toBe('chat');
    expect(classifyThreadMode('code')).toBe('code');
  });

  it('classifies the legacy work mode into Chat', () => {
    expect(classifyThreadMode('work')).toBe('chat');
  });
});