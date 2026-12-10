/**
 * Verifies dependency licenses against the allow-list (proprietary product; ADR-028, D-10).
 * Uses `pnpm licenses list --json`. Fails (exit 1) when a dependency license is not allowed.
 * Usage: node tools/scripts/check-licenses.mjs [--json out.json]
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { evaluatePackageLicense } from './license-allowlist.mjs';

const args = process.argv.slice(2);
const jsonOutIndex = args.indexOf('--json');
const jsonOut = jsonOutIndex >= 0 ? args[jsonOutIndex + 1] : undefined;

// pnpm is not necessarily on PATH (it may run through corepack). Prefer the
// pnpm executable that invoked this script (npm_execpath), then fall back to
// `corepack pnpm`.
function resolvePnpmCommand() {
  const execPath = process.env.npm_execpath;
  if (execPath) {
    return { command: execPath, prefixArgs: [] };
  }
  return { command: 'corepack', prefixArgs: ['pnpm'] };
}

const { command, prefixArgs } = resolvePnpmCommand();
const licenseArgs = [...prefixArgs, 'licenses', 'list', '--json'];

let stdout;
try {
  stdout = execFileSync(command, licenseArgs, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32' && command === 'corepack',
  });
} catch (err) {
  console.error(`Failed to run \`${command} ${licenseArgs.join(' ')}\`:`, err.message);
  process.exit(2);
}

const parsed = JSON.parse(stdout);

/**
 * Normalizes the `pnpm licenses list --json` output into rows.
 * - pnpm 12: object keyed by license, each value an array of entries.
 * - Older pnpm: object keyed by package name (string or object values).
 * - Defensive: a plain array of entries.
 */
function toRows(data) {
  if (Array.isArray(data)) {
    return data.map((e) => ({
      name: e.name ?? e.title ?? '',
      license: e.license ?? e.spdx ?? '',
      publisher: e.publisher ?? e.author ?? '',
    }));
  }
  const rows = [];
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      for (const e of value) {
        rows.push({
          name: e.name ?? '',
          license: e.license ?? key,
          publisher: e.author ?? e.publisher ?? '',
        });
      }
    } else {
      rows.push({
        name: key,
        license: typeof value === 'string' ? value : (value?.license ?? ''),
        publisher: typeof value === 'object' && value !== null ? (value.publisher ?? value.author ?? '') : '',
      });
    }
  }
  return rows;
}

const entries = toRows(parsed);

const rows = entries.map((e) => {
  const verdict = evaluatePackageLicense(e.name, e.license);
  return { name: e.name, license: e.license || 'UNKNOWN', allowed: verdict.allowed, reason: verdict.reason };
});

const bad = rows.filter((r) => !r.allowed);
const table = rows
  .map((r) => `${r.allowed ? 'OK  ' : 'FAIL'}  ${r.name}@  ${r.license}${r.allowed ? '' : `  (${r.reason})`}`)
  .join('\n');
console.log(table);
console.log(`\n${rows.length} dependencies checked; ${bad.length} not allowed.`);

if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2), 'utf8');
  console.log(`Report written to ${jsonOut}`);
}

process.exit(bad.length === 0 ? 0 : 1);
