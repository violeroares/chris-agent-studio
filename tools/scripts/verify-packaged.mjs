/**
 * Validates the packaged Windows app end-to-end (HANDOFF §4.3.6-4.3.7,
 * ROADMAP R0 acceptance criteria):
 *
 *  1. Launches release/win-unpacked with an isolated --user-data-dir and a
 *     CDP port (Chromium switch; the app never enables remote debugging by
 *     itself when packaged).
 *  2. Shell ready + app.info text through the real renderer.
 *  3. SQLite round-trip in the packaged Core Host (utilityProcess): the theme
 *     setting (Settings > Appearance, R0-UX) persists (studio.db created) and
 *     survives a restart (t-dark).
 *  4. Start-up time and idle memory (tasklist + renderer heap).
 *  5. Process-tree termination: killing the main process (TerminateProcess,
 *     no /T) must take every child down with it.
 *  6. Artifact inspection: the asar header contains no caniuse-lite (R0-D7
 *     condition) and native .node files are unpacked (asarUnpack).
 *
 * Usage: node tools/scripts/verify-packaged.mjs [--keep]
 *   --keep  keeps the temporary user-data directory for inspection.
 */
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const appDir = join(repoRoot, 'apps', 'desktop');
const exePath =
  process.env['CAS_VERIFY_EXE'] ?? join(appDir, 'release', 'win-unpacked', 'Chris Agent Studio.exe');
const exeDir = dirname(exePath);
const resourcesDir = join(exeDir, 'resources');
const asarPath = join(resourcesDir, 'app.asar');
const unpackedDir = join(resourcesDir, 'app.asar.unpacked');
const exeName = 'Chris Agent Studio.exe';
const cdpPort = process.env['CAS_VERIFY_PORT'] ?? '9333';
const keep = process.argv.includes('--keep');

const results = [];
let child = null;
let childOutput = '';

function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(
    `[verify-packaged] ${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ` — ${detail}` : ''}`,
  );
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function listAppProcesses() {
  const script = `Get-CimInstance Win32_Process -Filter "Name='${exeName}'" | ForEach-Object { "{0},{1}" -f $_.ProcessId, $_.WorkingSetSize }`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.includes(','))
    .map((line) => {
      const [pid, workingSet] = line.split(',');
      return { pid: Number(pid), memKb: (Number(workingSet) || 0) / 1024 };
    });
}

async function waitForCdpPage(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const targets = await response.json();
      const page = targets.find(
        (target) => target.type === 'page' && String(target.url).startsWith('app://'),
      );
      if (page !== undefined) {
        return page;
      }
    } catch {
      // CDP not up yet
    }
    await sleep(250);
  }
  throw new Error(`CDP page target (app://) not available on port ${cdpPort} within ${timeoutMs} ms`);
}

async function cdpEvaluate(wsUrl, expression) {
  const socket = new WebSocket(wsUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', () => rejectOpen(new Error('CDP WebSocket error')), { once: true });
  });
  try {
    const message = await new Promise((resolveMessage, rejectMessage) => {
      const timer = setTimeout(() => rejectMessage(new Error('CDP evaluate timeout')), 15000);
      socket.addEventListener('message', (event) => {
        const data = JSON.parse(String(event.data));
        if (data.id === 1) {
          clearTimeout(timer);
          resolveMessage(data);
        }
      });
      socket.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true, awaitPromise: true },
        }),
      );
    });
    if (message.error !== undefined) {
      throw new Error(JSON.stringify(message.error));
    }
    const wrapper = message.result;
    if (wrapper?.exceptionDetails !== undefined) {
      throw new Error(JSON.stringify(wrapper.exceptionDetails));
    }
    return wrapper?.result?.value;
  } finally {
    socket.close();
  }
}

async function waitForStatusReady(wsUrl, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await cdpEvaluate(
      wsUrl,
      `(() => {
        const el = document.querySelector('[data-testid="status"]');
        return el === null ? null : { state: el.getAttribute('data-status'), text: el.textContent ?? '' };
      })()`,
    );
    if (last !== null && last.state === 'ready') {
      return last;
    }
    await sleep(300);
  }
  return last;
}

function launch(userDataDir) {
  const started = Date.now();
  const spawned = spawn(exePath, [`--user-data-dir=${userDataDir}`, `--remote-debugging-port=${cdpPort}`], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawned.stdout.on('data', (chunk) => {
    childOutput += String(chunk);
  });
  spawned.stderr.on('data', (chunk) => {
    childOutput += String(chunk);
  });
  child = spawned;
  return { spawned, started };
}

function readAsarHeader(path) {
  const fd = openSync(path, 'r');
  try {
    // Chromium pickle layout used by asar: the JSON header starts at the
    // first '{' and the UInt32 immediately before it is its byte length.
    const head = Buffer.alloc(64);
    readSync(fd, head, 0, 64, 0);
    const jsonStart = head.indexOf(0x7b);
    if (jsonStart < 4 || jsonStart > 32) {
      throw new Error(`asar header: JSON start not found in the first 64 bytes (got ${jsonStart})`);
    }
    const jsonSize = head.readUInt32LE(jsonStart - 4);
    if (jsonSize <= 4 || jsonSize > 64 * 1024 * 1024) {
      throw new Error(`unexpected asar header json size: ${jsonSize}`);
    }
    const json = Buffer.alloc(jsonSize);
    readSync(fd, json, 0, jsonSize, jsonStart);
    return JSON.parse(json.toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

function walkAsar(node, prefix, out) {
  if (node.files !== undefined) {
    for (const [name, childNode] of Object.entries(node.files)) {
      walkAsar(childNode, prefix === '' ? name : `${prefix}/${name}`, out);
    }
    return;
  }
  out.push(prefix);
}

const userDataDir = join(tmpdir(), `cas-packaged-verify-${Date.now()}`);

async function run() {
  // --- Launch 1: shell ready, theme round-trip, SQLite ----------------------
  let { spawned, started } = launch(userDataDir);
  let page = await waitForCdpPage(60000);
  const startupMs = Date.now() - started;
  record('start-up (CDP page target app://)', startupMs < 60000, `${startupMs} ms`);

  const status = await waitForStatusReady(page.webSocketDebuggerUrl);
  record(
    'status ready + app.info',
    status !== null &&
      status.state === 'ready' &&
      status.text.includes('Chris Agent Studio v0.0.1') &&
      status.text.includes('protocol 1'),
    status === null ? 'no status element' : `${status.state}: "${status.text}"`,
  );

  const beforeClick = await cdpEvaluate(page.webSocketDebuggerUrl, 'document.body.className');
  // R0-UX.3: settings is a modal opened from the profile footer; the theme
  // control lives in its Appearance category (R0-UX moved it out of the header).
  const settingsOpened = await cdpEvaluate(
    page.webSocketDebuggerUrl,
    `(() => { const el = document.querySelector('[data-testid="nav-settings"]'); if (el === null) { return false; } el.click(); return true; })()`,
  );
  await sleep(300);
  const darkFound = await cdpEvaluate(
    page.webSocketDebuggerUrl,
    `(() => { const el = document.querySelector('[data-testid="theme-dark"]'); if (el === null) { return false; } el.click(); return true; })()`,
  );
  await sleep(400);
  const afterClick = await cdpEvaluate(page.webSocketDebuggerUrl, 'document.body.className');
  record(
    'theme dark via Settings > Appearance',
    settingsOpened === true &&
      darkFound === true &&
      String(beforeClick).includes('t-light') &&
      String(afterClick).includes('t-dark'),
    `${beforeClick} -> ${afterClick}`,
  );

  await sleep(1500); // settings.set round-trip: renderer -> preload -> main -> core-host -> SQLite
  const dbPath = join(userDataDir, 'studio.db');
  const dbOk = existsSync(dbPath) && statSync(dbPath).size > 0;
  record(
    'SQLite file created by packaged Core Host',
    dbOk,
    dbOk ? `${statSync(dbPath).size} bytes at ${dbPath}` : 'studio.db missing/empty',
  );

  // --- Restart: persisted theme read back from SQLite -----------------------
  spawned.kill(); // TerminateProcess on main; Electron's job object takes children down
  await sleep(2500);
  ({ spawned, started } = launch(userDataDir));
  page = await waitForCdpPage(60000);
  const restartStatus = await waitForStatusReady(page.webSocketDebuggerUrl);
  const restartedTheme = await cdpEvaluate(page.webSocketDebuggerUrl, 'document.body.className');
  record(
    'theme persisted across restart (SQLite read-back)',
    restartStatus !== null && restartStatus.state === 'ready' && String(restartedTheme).includes('t-dark'),
    `${restartStatus === null ? 'no status' : restartStatus.state}; body="${restartedTheme}"`,
  );
  void started;

  // --- Idle memory -----------------------------------------------------------
  const processes = listAppProcesses();
  const totalMb = processes.reduce((sum, p) => sum + p.memKb, 0) / 1024;
  const heapMb = await cdpEvaluate(
    page.webSocketDebuggerUrl,
    'performance.memory === undefined ? -1 : performance.memory.usedJSHeapSize / 1048576',
  );
  record(
    'idle memory (informational)',
    totalMb > 0,
    `${processes.length} process(es), ${totalMb.toFixed(1)} MB working set total; renderer heap ${Number(heapMb).toFixed(1)} MB`,
  );

  // --- Process-tree termination ----------------------------------------------
  const countBefore = listAppProcesses().length;
  spawned.kill(); // main process only, no /T
  await sleep(4000);
  const countAfter = listAppProcesses().length;
  record(
    'process tree dies with main (no orphans)',
    countBefore > 1 && countAfter === 0,
    `${countBefore} process(es) while running -> ${countAfter} after killing main`,
  );
  child = null;

  // --- Artifact inspection ----------------------------------------------------
  const header = readAsarHeader(asarPath);
  const paths = [];
  walkAsar(header, '', paths);
  const caniuse = paths.filter((p) => p.includes('caniuse-lite'));
  record(
    'asar contains no caniuse-lite (R0-D7 condition)',
    caniuse.length === 0,
    caniuse.length === 0 ? `${paths.length} paths in header` : caniuse.join(', '),
  );
  const nodeFiles = paths.filter((p) => p.endsWith('.node'));
  const unpackedOk = nodeFiles.length > 0 && nodeFiles.every((p) => existsSync(join(unpackedDir, p)));
  record(
    'native .node files unpacked from asar',
    unpackedOk,
    `${nodeFiles.length} .node file(s): ${nodeFiles.join(', ') || 'none'}`,
  );
  const rendererOk = paths.includes('out/renderer/index.html');
  record(
    'asar contains renderer build',
    rendererOk,
    rendererOk ? 'out/renderer/index.html present' : 'missing',
  );
}

try {
  if (!existsSync(exePath)) {
    console.error(`[verify-packaged] executable not found: ${exePath}`);
    console.error('[verify-packaged] run `corepack pnpm package:win` first.');
    process.exit(2);
  }
  if (!existsSync(asarPath)) {
    console.error(`[verify-packaged] asar not found: ${asarPath}`);
    process.exit(2);
  }
  await run();
} catch (error) {
  console.error('[verify-packaged] FAILED:', error instanceof Error ? error.message : String(error));
  if (childOutput.trim().length > 0) {
    console.error('[verify-packaged] app output:\n' + childOutput.trim());
  }
  process.exitCode = 1;
} finally {
  if (child !== null) {
    try {
      child.kill();
    } catch {
      // already gone
    }
  }
  if (!keep) {
    rmSync(userDataDir, { recursive: true, force: true });
  } else {
    console.log(`[verify-packaged] kept user data: ${userDataDir}`);
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`[verify-packaged] ${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length > 0) {
  process.exit(1);
}
