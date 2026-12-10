/**
 * License allow-list for Chris Agent Studio (proprietary product, D-10 / ADR-028).
 * Allowed: MIT, Apache-2.0, BSD variants, ISC and other permissive licenses.
 * Anything else requires explicit review before being incorporated.
 */
export const ALLOWED_LICENSES = Object.freeze([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'CC0-1.0',
  'CC-PDDC',
  'Unlicense',
  'WTFPL',
  'Python-2.0',
  'BlueOak-1.0.0',
  'MIT OR Apache-2.0',
  '(MIT OR Apache-2.0)',
  '(MIT OR BSD-3-Clause)',
  '(MIT AND CC-BY-3.0)',
  'MPL-2.0',
]);

/**
 * Package-specific exceptions: { packageName: { licenses: string[], reason: string } }.
 * Scoped to the exact package AND license; never a blanket license exemption.
 * Chris approved the caniuse-lite exception on 2026-12-10 (R0.2) with conditions:
 * dev-only transitive dependency, not shipped to end users, attribution kept.
 */
export const PACKAGE_EXCEPTIONS = Object.freeze({
  'caniuse-lite': Object.freeze({
    licenses: Object.freeze(['CC-BY-4.0']),
    reason:
      'Dev-only transitive dependency: browserslist <- @babel/core <- electron-vite / ' +
      'eslint-plugin-react-hooks (all devDependencies). `pnpm why caniuse-lite --prod` is ' +
      'empty, so it is absent from the production dependency graph and from user-facing ' +
      'artifacts; its CC-BY-4.0 attribution is kept in the licenses:check report. ' +
      'Re-evaluate if packaging ever ships it (R0.7 asar check).',
  }),
});

/**
 * Evaluates a dependency by package name and license, applying package
 * exceptions before the general allow-list.
 * @param {string} name package name (e.g. "caniuse-lite")
 * @param {string} license
 * @returns {{ allowed: boolean, reason: string }}
 */
export function evaluatePackageLicense(name, license) {
  const exception = PACKAGE_EXCEPTIONS[String(name ?? '').trim()];
  const normalized = String(license ?? '').trim();
  if (exception && exception.licenses.includes(normalized)) {
    return { allowed: true, reason: `package exception (${exception.reason})` };
  }
  return evaluateLicense(license);
}

/**
 * Evaluates a SPDX-ish license expression.
 * Handles compound expressions like "MIT OR Apache-2.0" and "MIT *".
 * @param {string} license
 * @returns {{ allowed: boolean, reason: string }}
 */
export function evaluateLicense(license) {
  const raw = String(license ?? '').trim();
  if (!raw || raw === 'UNKNOWN') {
    return { allowed: false, reason: 'license unknown or missing' };
  }
  const normalized = raw.replace(/\*/g, ' ').trim();
  if (normalized === 'UNLICENSED' || normalized === 'NONE' || normalized === 'proprietary') {
    return { allowed: false, reason: 'non-permissive license declaration' };
  }
  if (ALLOWED_LICENSES.includes(normalized)) {
    return { allowed: true, reason: 'allowed' };
  }
  // Split compound expressions on OR/AND and parentheses.
  const parts = normalized
    .replace(/[()]/g, ' ')
    .split(/\s+(?:OR|AND|\|\|)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1 && parts.every((p) => ALLOWED_LICENSES.includes(p))) {
    return { allowed: true, reason: 'allowed (compound expression)' };
  }
  return { allowed: false, reason: `license not in allow-list: ${raw}` };
}
