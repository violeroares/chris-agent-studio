/**
 * Verifies the hardened Electron fuses on the packaged executable
 * (SEGURIDAD.md §4; PV-03 resolved against @electron/fuses 2.1.3 on
 * Electron 45 — fuse names below match the installed wire enum).
 *
 * Usage: node tools/scripts/verify-fuses.mjs [path-to-executable]
 * Default: apps/desktop/release/win-unpacked/Chris Agent Studio.exe
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const defaultExe = join(repoRoot, 'apps', 'desktop', 'release', 'win-unpacked', 'Chris Agent Studio.exe');
const exePath = process.argv[2] !== undefined ? resolve(process.argv[2]) : defaultExe;

if (!existsSync(exePath)) {
  console.error(`[verify-fuses] executable not found: ${exePath}`);
  console.error('[verify-fuses] run `corepack pnpm package:win` first.');
  process.exit(2);
}

const STATE_NAMES = {
  [FuseState.DISABLE]: 'disabled',
  [FuseState.ENABLE]: 'enabled',
  [FuseState.REMOVED]: 'removed',
  [FuseState.INHERIT]: 'inherit',
};

// Expected states from apps/desktop/electron-builder.yml (electronFuses).
const EXPECTED = [
  [FuseV1Options.RunAsNode, FuseState.DISABLE, 'runAsNode'],
  [FuseV1Options.EnableCookieEncryption, FuseState.ENABLE, 'enableCookieEncryption'],
  [
    FuseV1Options.EnableNodeOptionsEnvironmentVariable,
    FuseState.DISABLE,
    'enableNodeOptionsEnvironmentVariable',
  ],
  [FuseV1Options.EnableNodeCliInspectArguments, FuseState.DISABLE, 'enableNodeCliInspectArguments'],
  [
    FuseV1Options.EnableEmbeddedAsarIntegrityValidation,
    FuseState.ENABLE,
    'enableEmbeddedAsarIntegrityValidation',
  ],
  [FuseV1Options.OnlyLoadAppFromAsar, FuseState.ENABLE, 'onlyLoadAppFromAsar'],
];

const UNSET = [
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot, 'loadBrowserProcessSpecificV8Snapshot'],
  [FuseV1Options.GrantFileProtocolExtraPrivileges, 'grantFileProtocolExtraPrivileges'],
  [FuseV1Options.WasmTrapHandlers, 'wasmTrapHandlers'],
];

const wire = await getCurrentFuseWire(exePath);

let failures = 0;
for (const [fuse, expected, label] of EXPECTED) {
  const actual = wire[fuse];
  const ok = actual === expected;
  if (!ok) {
    failures += 1;
  }
  console.log(
    `[verify-fuses] ${label}: ${STATE_NAMES[actual] ?? String(actual)} (expected ${STATE_NAMES[expected]}) ${ok ? 'OK' : 'FAIL'}`,
  );
}
for (const [fuse, label] of UNSET) {
  console.log(
    `[verify-fuses] ${label} (not set by config): ${STATE_NAMES[wire[fuse]] ?? String(wire[fuse])}`,
  );
}

if (failures > 0) {
  console.error(`[verify-fuses] ${failures} fuse(s) not as expected.`);
  process.exit(1);
}
console.log('[verify-fuses] all expected fuses verified on:', exePath);
