import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, operationDigest, summarizeArguments } from './canonical';

const hash = { sha256Hex: (text: string) => createHash('sha256').update(text).digest('hex') };
const tool = { name: 'fs.write_file', version: '1.0.0', trustLevel: 'N1' };

describe('canonical form and digest', () => {
  it('is independent of key order and sensitive to every field', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
    const base = operationDigest(hash, tool, { path: 'C:\\w\\a', sha: 'x' });
    expect(operationDigest(hash, tool, { sha: 'x', path: 'C:\\w\\a' })).toBe(base);
    expect(operationDigest(hash, tool, { path: 'C:\\w\\b', sha: 'x' })).not.toBe(base);
    expect(operationDigest(hash, { ...tool, version: '1.0.1' }, { path: 'C:\\w\\a', sha: 'x' })).not.toBe(base);
    expect(operationDigest(hash, { ...tool, trustLevel: 'N2' }, { path: 'C:\\w\\a', sha: 'x' })).not.toBe(base);
    expect(operationDigest(hash, { ...tool, name: 'fs.edit' }, { path: 'C:\\w\\a', sha: 'x' })).not.toBe(base);
  });

  it('summaries never keep file contents', () => {
    const secret = 'S'.repeat(500);
    const summary = summarizeArguments(hash, { path: 'a.txt', content: secret });
    expect(summary).not.toContain(secret);
    expect(summary).toContain('500 chars');
  });
});
