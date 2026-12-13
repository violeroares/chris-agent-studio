import { describe, expect, it } from 'vitest';
import { buildToolsPreamble } from './result-framing';

const folders = [{ path: 'C:\\p', access: 'write' as const }];

/** AG-01: the model is told to use the native tools before the terminal, whatever model it is. */
describe('tools preamble', () => {
  it('asks to prefer the file tools and keep the terminal for what only it can do', () => {
    const text = buildToolsPreamble(folders, { files: true, terminal: true });
    expect(text).toContain('fs__');
    expect(text).toContain('terminal__run only');
  });

  it('says nothing about a tool group that is not offered', () => {
    expect(buildToolsPreamble(folders, { files: true, terminal: false })).not.toContain('terminal__run');
    expect(buildToolsPreamble(folders, { files: false, terminal: true })).not.toContain('fs__');
  });
});
