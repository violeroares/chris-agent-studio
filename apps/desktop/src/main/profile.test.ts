import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { preparePiProfile, resolveProfileDirectory } from './profile';

const appData = resolve('/users/someone/AppData/Roaming');
const installed = join(appData, 'Chris Agent Studio');
const development = join(appData, 'Chris Agent Studio Dev');
const temporary = resolve('/tmp/cas-profile');

const base = { appData, isPackaged: false, switchValue: null, envValue: undefined };

describe('resolveProfileDirectory', () => {
  it('keeps the installed application on its own profile', () => {
    expect(resolveProfileDirectory({ ...base, isPackaged: true })).toBe(installed);
  });

  it('never gives a development run the installed profile', () => {
    expect(resolveProfileDirectory(base)).toBe(development);
    expect(resolveProfileDirectory({ ...base, switchValue: installed })).toBe(development);
    expect(resolveProfileDirectory({ ...base, envValue: installed })).toBe(development);
    expect(resolveProfileDirectory({ ...base, envValue: installed.toUpperCase() + '\\' })).toBe(development);
    expect(resolveProfileDirectory({ ...base, switchValue: join(installed, 'sub') })).toBe(development);
  });

  it('accepts an isolated profile for tests, by switch or by variable', () => {
    expect(resolveProfileDirectory({ ...base, switchValue: temporary })).toBe(temporary);
    expect(resolveProfileDirectory({ ...base, envValue: temporary })).toBe(temporary);
    expect(resolveProfileDirectory({ ...base, switchValue: temporary, envValue: installed })).toBe(temporary);
  });

  it('ignores a relative path, which would depend on where the process started', () => {
    expect(resolveProfileDirectory({ ...base, envValue: 'profile' })).toBe(development);
  });

  it('honours the switch in the installed application and ignores the variable there', () => {
    expect(resolveProfileDirectory({ ...base, isPackaged: true, switchValue: temporary })).toBe(temporary);
    expect(resolveProfileDirectory({ ...base, isPackaged: true, envValue: temporary })).toBe(installed);
  });
});

it('refuses existing databases without modifying them and reopens a clean Pi profile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cas-profile-'));
  try {
    const db = join(dir, 'studio.db');
    writeFileSync(db, 'legacy');
    expect(preparePiProfile(dir, false)).toBe(false);
    expect(readFileSync(db, 'utf8')).toBe('legacy');
    expect(existsSync(join(dir, 'cas-session-format'))).toBe(false);
    const clean = join(dir, 'new');
    expect(preparePiProfile(clean, false)).toBe(true);
    writeFileSync(join(clean, 'studio.db'), 'new');
    expect(preparePiProfile(clean, true)).toBe(false);
    expect(preparePiProfile(clean, false)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
