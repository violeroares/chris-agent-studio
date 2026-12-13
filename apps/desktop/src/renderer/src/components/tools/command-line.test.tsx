import { describe, expect, it } from 'vitest';
import { hideSecrets } from './CommandLine';

describe('hideSecrets', () => {
  it('leaves ordinary commands as they are', () => {
    expect(hideSecrets('git log --oneline | Select-String token')).toBe('git log --oneline | Select-String token');
  });

  it('does not repeat what looks like a credential', () => {
    const shown = hideSecrets('curl -H "Authorization: Bearer abc.def" https://user:pw@example.test; tool --password "hunter two" API_KEY=xyz123');
    for (const secret of ['abc.def', 'user:pw', 'hunter', 'xyz123']) expect(shown).not.toContain(secret);
  });
});
