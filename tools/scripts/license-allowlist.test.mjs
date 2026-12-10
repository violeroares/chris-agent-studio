import { describe, it, expect } from 'vitest';
import {
  evaluateLicense,
  evaluatePackageLicense,
  ALLOWED_LICENSES,
  PACKAGE_EXCEPTIONS,
} from './license-allowlist.mjs';

describe('license allow-list', () => {
  it('allows common permissive licenses', () => {
    for (const lic of ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'CC0-1.0']) {
      expect(evaluateLicense(lic).allowed, lic).toBe(true);
    }
  });

  it('allows compound permissive expressions', () => {
    expect(evaluateLicense('MIT OR Apache-2.0').allowed).toBe(true);
    expect(evaluateLicense('(MIT OR Apache-2.0)').allowed).toBe(true);
  });

  it('rejects copyleft and unknown licenses (negative test)', () => {
    for (const lic of [
      'GPL-2.0',
      'GPL-3.0',
      'AGPL-3.0',
      'LGPL-3.0',
      'SSPL-1.0',
      'UNLICENSED',
      'UNKNOWN',
      '',
    ]) {
      expect(evaluateLicense(lic).allowed, lic).toBe(false);
    }
  });

  it('rejects compound expressions with a non-permissive part', () => {
    expect(evaluateLicense('MIT OR GPL-3.0').allowed).toBe(false);
  });

  it('allow-list contains only permissive entries', () => {
    for (const lic of ALLOWED_LICENSES) {
      expect(evaluateLicense(lic).allowed, lic).toBe(true);
    }
  });

  it('package exception allows the exact package+license pair', () => {
    const verdict = evaluatePackageLicense('caniuse-lite', 'CC-BY-4.0');
    expect(verdict.allowed).toBe(true);
    expect(verdict.reason).toContain('package exception');
  });

  it('package exception does not become a blanket license exemption', () => {
    // Same license, different package: still rejected.
    expect(evaluatePackageLicense('some-other-pkg', 'CC-BY-4.0').allowed).toBe(false);
    // Same package, different license: exception does not apply.
    expect(evaluatePackageLicense('caniuse-lite', 'GPL-3.0').allowed).toBe(false);
    expect(evaluatePackageLicense('caniuse-lite', 'MIT').allowed).toBe(true);
  });

  it('evaluatePackageLicense falls through to the allow-list for non-excepted packages', () => {
    expect(evaluatePackageLicense('zod', 'Apache-2.0').allowed).toBe(true);
    expect(evaluatePackageLicense('zod', 'GPL-3.0').allowed).toBe(false);
  });

  it('PACKAGE_EXCEPTIONS is frozen and scoped', () => {
    expect(Object.isFrozen(PACKAGE_EXCEPTIONS)).toBe(true);
    expect(Object.keys(PACKAGE_EXCEPTIONS)).toEqual(['caniuse-lite']);
    expect(Object.isFrozen(PACKAGE_EXCEPTIONS['caniuse-lite'])).toBe(true);
    expect(Object.isFrozen(PACKAGE_EXCEPTIONS['caniuse-lite'].licenses)).toBe(true);
  });
});
