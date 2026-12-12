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
 *  6. node:sqlite inside the packaged Electron (H05 verification seam
 *     `CAS_SQL_BACKEND=node-sqlite`): the app must reach ready and create
 *     studio.db with the builtin driver — 'auto' would always prefer the
 *     native addon, so the seam is the only way to prove this.
 *  7. H01 release check (Codex audit): the packaged app ignores
 *     ELECTRON_RENDERER_URL — launched with the variable set to a hostile
 *     local origin, the renderer must stay pinned to app://local and the
 *     hostile server must receive zero requests.
 *  8. Artifact inspection: the asar header contains no caniuse-lite (R0-D7
 *     condition) and native .node files are unpacked (asarUnpack).
 *
 * Usage: node tools/scripts/verify-packaged.mjs [--keep]
 *   --keep  keeps the temporary user-data directory for inspection.
 */
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const appDir = join(repoRoot, 'apps', 'desktop');
const { productName, version } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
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

function launch(userDataDir, extraEnv) {
  const started = Date.now();
  const spawned = spawn(exePath, [`--user-data-dir=${userDataDir}`, `--remote-debugging-port=${cdpPort}`], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: extraEnv === undefined ? process.env : { ...process.env, ...extraEnv },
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
// Phase 6 (H05) uses an isolated data dir of its own; '' until the phase runs.
let nodeSqliteUserDataDir = '';
// Phase 7 (H01) uses an isolated data dir of its own; '' until the phase runs.
let h01UserDataDir = '';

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
      status.text.includes(`${productName} v${version}`) &&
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

  // --- node:sqlite inside the packaged Electron (H05) --------------------------
  // The verification seam forces the builtin driver in an isolated data dir:
  // the app must reach ready and create studio.db with node:sqlite. Without
  // the seam, 'auto' would always prefer the native addon and this could
  // never be proven on a packaged run.
  nodeSqliteUserDataDir = join(tmpdir(), `cas-packaged-verify-nodesqlite-${Date.now()}`);
  ({ spawned } = launch(nodeSqliteUserDataDir, { CAS_SQL_BACKEND: 'node-sqlite' }));
  page = await waitForCdpPage(60000);
  const nodeSqliteStatus = await waitForStatusReady(page.webSocketDebuggerUrl);
  record(
    'node:sqlite backend reaches ready in packaged Electron',
    nodeSqliteStatus !== null && nodeSqliteStatus.state === 'ready',
    nodeSqliteStatus === null ? 'no status element' : `${nodeSqliteStatus.state}: "${nodeSqliteStatus.text}"`,
  );
  await sleep(1000); // the Core Host attaches (and creates studio.db) during boot
  const nodeDbPath = join(nodeSqliteUserDataDir, 'studio.db');
  const nodeDbOk = existsSync(nodeDbPath) && statSync(nodeDbPath).size > 0;
  record(
    'studio.db created by the node:sqlite backend',
    nodeDbOk,
    nodeDbOk ? `${statSync(nodeDbPath).size} bytes at ${nodeDbPath}` : 'studio.db missing/empty',
  );
  spawned.kill();
  await sleep(2500);
  child = null;

  // --- H01 release check: packaged app ignores ELECTRON_RENDERER_URL ----------
  // Codex audit (H01): "queda como comprobación de liberación probar el
  // instalador con la variable de entorno establecida". The packaged main pins
  // the renderer to app://local (app.isPackaged ignores the variable); a
  // hostile local origin proves it at runtime.
  let hostileHits = 0;
  const hostileServer = createServer((_req, res) => {
    hostileHits += 1;
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>CAS-H01-HOSTILE</title>');
  });
  await new Promise((resolveListen) => hostileServer.listen(0, '127.0.0.1', resolveListen));
  const hostileAddress = hostileServer.address();
  const hostilePort = hostileAddress === null || typeof hostileAddress === 'string' ? 0 : hostileAddress.port;
  h01UserDataDir = join(tmpdir(), `cas-packaged-verify-h01-${Date.now()}`);
  ({ spawned } = launch(h01UserDataDir, {
    ELECTRON_RENDERER_URL: `http://127.0.0.1:${String(hostilePort)}/`,
  }));
  // Wait for ANY page target (the pinned one may take a moment), then assert
  // where the renderer actually landed.
  let h01Page = null;
  const h01Deadline = Date.now() + 30000;
  while (Date.now() < h01Deadline && h01Page === null) {
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const targets = await response.json();
      h01Page = targets.find((target) => target.type === 'page') ?? null;
    } catch {
      // CDP not up yet
    }
    if (h01Page === null) {
      await sleep(250);
    }
  }
  const h01Status = h01Page === null ? null : await waitForStatusReady(h01Page.webSocketDebuggerUrl, 20000);
  record(
    'H01: packaged renderer ignores ELECTRON_RENDERER_URL',
    h01Page !== null &&
      String(h01Page.url).startsWith('app://') &&
      hostileHits === 0 &&
      h01Status !== null &&
      h01Status.state === 'ready',
    h01Page === null
      ? 'no page target within 30 s'
      : `loaded="${h01Page.url}", hostile hits=${String(hostileHits)}, status=${h01Status === null ? 'none' : h01Status.state}`,
  );
  spawned.kill();
  await sleep(2500);
  child = null;
  await new Promise((resolveClose) => hostileServer.close(resolveClose));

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
  // HANDOFF-ICON-SYSTEM.md §9: the production package must never contain the
  // design tree (historical icons, proposals, catalog, graphic resources,
  // alternatives, inventory/manual docs, the icon-system manifest or any
  // docs/ .svg/.md). The app only ever ships the generated *.generated.ts.
  const graphicsTokens = new Set([
    'recursos-graficos',
    'inventario-grafico.md',
    'icon-system.md',
    'handoff-icon-system.md',
  ]);
  const graphicsLeaks = paths.filter((entry) => {
    const segments = entry.toLowerCase().replaceAll('\\', '/').split('/');
    return segments[0] === 'docs' || segments.some((segment) => graphicsTokens.has(segment));
  });
  record(
    'asar excludes design/graphics resources (HANDOFF-ICON-SYSTEM §9)',
    graphicsLeaks.length === 0,
    graphicsLeaks.length === 0
      ? 'no docs/ or graphics resources inside'
      : graphicsLeaks.slice(0, 5).join(', '),
  );
  const developmentFiles = paths.filter((entry) =>
    /\.(?:tsx?|mts|cts|tsbuildinfo|map|gypi?|c|cc|cpp|h|hpp|sh|patch|test\.js|spec\.js)$|(?:^|\/)tsconfig[^/]*\.json$/i.test(
      entry,
    ),
  );
  record(
    'asar excludes development files',
    developmentFiles.length === 0,
    developmentFiles.slice(0, 5).join(', ') || 'no sources, tests or build metadata',
  );
  const nodeFiles = paths.filter((p) => p.endsWith('.node'));
  const sqliteFiles = nodeFiles.filter((entry) => entry.includes('better-sqlite3/prebuilds/'));
  record(
    'asar contains only the matching SQLite prebuild',
    sqliteFiles.length === 1 && sqliteFiles[0].endsWith('/win32-' + process.arch + '.node'),
    sqliteFiles.join(', ') || 'none',
  );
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
    if (nodeSqliteUserDataDir !== '') {
      rmSync(nodeSqliteUserDataDir, { recursive: true, force: true });
    }
    if (h01UserDataDir !== '') {
      rmSync(h01UserDataDir, { recursive: true, force: true });
    }
  } else {
    console.log(`[verify-packaged] kept user data: ${userDataDir}`);
    if (nodeSqliteUserDataDir !== '') {
      console.log(`[verify-packaged] kept user data: ${nodeSqliteUserDataDir}`);
    }
    if (h01UserDataDir !== '') {
      console.log(`[verify-packaged] kept user data: ${h01UserDataDir}`);
    }
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`[verify-packaged] ${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length > 0) {
  process.exit(1);
}
