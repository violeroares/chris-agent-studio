/**
 * Unsigned Windows packaging wrapper (HANDOFF §4.3.6, ADR-010/D-06).
 *
 * Responsibilities:
 * 1. Provide a repo-local `pnpm` shim on PATH. electron-builder's pnpm
 *    dependency collector executes `pnpm list --prod --json` through
 *    PowerShell, but pnpm is not installed globally in this environment (it
 *    runs through corepack, R0-D1). The shim forwards to `corepack pnpm` and
 *    lives under node_modules (gitignored, regenerated each run); it never
 *    modifies the global environment.
 * 2. Enforce the CAS_SIGN convention: code-signing certificate
 *    auto-discovery is disabled unless CAS_SIGN=1 (unsigned R0 packaging).
 * 3. Spawn electron-builder for @cas/desktop with cwd=apps/desktop.
 *
 * Usage: node tools/scripts/package-win.mjs [-- <extra electron-builder args>]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const appDir = join(repoRoot, 'apps', 'desktop');
const signed = process.env['CAS_SIGN'] === '1';

const shimDir = join(repoRoot, 'node_modules', '.cas-tooling', 'bin');
mkdirSync(shimDir, { recursive: true });
writeFileSync(
  join(shimDir, 'pnpm.cmd'),
  ['@echo off', 'set COREPACK_ENABLE_DOWNLOAD_PROMPT=0', 'corepack pnpm %*', ''].join('\r\n'),
);
writeFileSync(join(shimDir, 'pnpm'), '#!/bin/sh\nexec corepack pnpm "$@"\n');

process.env['PATH'] = `${shimDir};${process.env['PATH'] ?? ''}`;
process.env['COREPACK_ENABLE_DOWNLOAD_PROMPT'] = '0';
process.env['CSC_IDENTITY_AUTO_DISCOVERY'] = signed ? 'true' : 'false';

const builderCli = join(repoRoot, 'node_modules', 'electron-builder', 'cli.js');
const separatorIndex = process.argv.indexOf('--');
const extraArgs = separatorIndex >= 0 ? process.argv.slice(separatorIndex + 1) : [];
const args = extraArgs.length > 0 ? extraArgs : ['--win'];

console.log(`[package-win] electron-builder ${args.join(' ')} (signed=${signed ? 'yes' : 'no'})`);
const child = spawn(process.execPath, [builderCli, ...args], {
  cwd: appDir,
  env: process.env,
  stdio: 'inherit',
});
child.on('error', (error) => {
  console.error('[package-win] failed to spawn electron-builder:', error.message);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal !== null) {
    process.exit(1);
  }
  process.exit(code ?? 1);
});
