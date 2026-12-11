import { describe, expect, it } from 'vitest';
import { PickedFolders, type InspectedFolder } from './folders';

const folder = (path: string, identity = '1:1'): InspectedFolder => ({ path, kind: 'folder', identity });

describe('PickedFolders (H3)', () => {
  it('expires a choice that was not used in time', () => {
    let now = 0;
    const picked = new PickedFolders(() => now, 1_000);
    picked.remember(folder('C:\\a'));
    now = 999;
    expect(picked.verify('C:\\a', () => folder('C:\\a'))).toMatchObject({ path: 'C:\\a' });
    now = 1_000;
    expect(() => picked.verify('C:\\a', () => folder('C:\\a'))).toThrow(/chosen in the folder dialog/);
  });

  it('is single-use once consumed', () => {
    const picked = new PickedFolders();
    picked.remember(folder('C:\\a'));
    picked.consume('C:\\a');
    expect(() => picked.verify('C:\\a', () => folder('C:\\a'))).toThrow(/chosen in the folder dialog/);
  });

  it('rejects a path that differs from the one chosen, even in case', () => {
    const picked = new PickedFolders();
    picked.remember(folder('C:\\Code'));
    expect(() => picked.verify('C:\\code', () => folder('C:\\code'))).toThrow(/chosen in the folder dialog/);
  });

  it('rejects the folder when its canonical path or identity changed, and forgets the choice', () => {
    const picked = new PickedFolders();
    picked.remember(folder('C:\\a', '1:7'));
    expect(() => picked.verify('C:\\a', () => folder('C:\\a', '1:8'))).toThrow(/changed/);
    expect(() => picked.verify('C:\\a', () => folder('C:\\a', '1:7'))).toThrow(/chosen in the folder dialog/);
    picked.remember(folder('C:\\a', '1:7'));
    expect(() => picked.verify('C:\\a', () => folder('D:\\elsewhere', '1:7'))).toThrow(/changed/);
  });

  it('keeps a bounded number of pending choices, dropping the oldest', () => {
    const picked = new PickedFolders(() => 0, 1_000, 2);
    picked.remember(folder('C:\\1'));
    picked.remember(folder('C:\\2'));
    picked.remember(folder('C:\\3'));
    expect(() => picked.verify('C:\\1', () => folder('C:\\1'))).toThrow();
    expect(picked.verify('C:\\3', () => folder('C:\\3'))).toMatchObject({ path: 'C:\\3' });
  });
});
