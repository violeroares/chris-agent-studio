# R0 — Progreso de implementación

Archivo de seguimiento persistente de R0. Fuente: instrucciones de Chris (2026-12-10) y `docs/arquitectura/HANDOFF.md`.
Si el contexto se compacta o la sesión se corta, retomar desde aquí y desde `docs/arquitectura/HANDOFF.md`. No reiniciar bloques completados.

## Estado global

- **R0 COMPLETADO Y APROBADO DEFINITIVAMENTE POR CHRIS (2026-12-10).** Bloques R0.1–R0.7 cerrados. Informe de etapa: `docs/arquitectura/R0-INFORME.md`. Aprobación tras prueba manual satisfactoria del instalador y de la aplicación real (código R0-UX.3); incluye R0-UX, R0-UX.2 y R0-UX.3; versión inicial **0.0.1**.
- **R0-UX COMPLETADO (2026-12-10).** Revisión de diseño/usabilidad posterior al prototipo V2.2, solicitada por Chris tras la primera prueba manual de v0.0.1. Decisiones, evidencia y limitaciones: `docs/desarrollo/R0-UX.md`; capturas reales: `docs/desarrollo/capturas-r0-ux/`. Instalador v0.0.1 regenerado con el código R0-UX.
- **R0-UX.2 COMPLETADO (2026-12-10).** Segunda revisión (barra superior integrada, persistencia de apariencia, zoom 80–150 %, tipografía centralizada, investigación del «borde verde»), solicitada por Chris tras R0-UX. Decisiones, evidencia y limitaciones: `docs/desarrollo/R0-UX-2.md`; capturas reales: `docs/desarrollo/capturas-r0-ux-2/`; ADR-039 (canal de zoom). Instalador v0.0.1 regenerado con el código R0-UX.2. Revisión manual de Chris: satisfactoria.
- **R0-UX.3 COMPLETADO (2026-12-10).** Tercera y última revisión estructural (Configuración como modal dentro del renderer, con arquitectura extensible de categorías), autorizada por Chris tras la revisión manual de R0-UX.2. Decisiones, evidencia y limitaciones: `docs/desarrollo/R0-UX-3.md`; capturas reales: `docs/desarrollo/capturas-r0-ux-3/`. Instalador v0.0.1 regenerado con el código R0-UX.3. En esta etapa Chris autorizó expresamente actualizar la documentación vigente del Design System: `docs/diseno/DESIGN-SYSTEM.md` consolidó R0-UX/R0-UX.2/R0-UX.3 en su nueva sección 15; los prototipos históricos V1 y V2.2 y el resto de los archivos de diseño quedan sin modificar.
- Bloque actual: ninguno — **R1 no inicia sin aprobación explícita de Chris**. R0 aprobado definitivamente (2026-12-10) tras la prueba manual satisfactoria del instalador R0-UX.3. Primer commit local en `main` autorizado por Chris y realizado en el cierre (sección «Cierre definitivo» más abajo).
- Fecha de inicio: 2026-12-10
- Autorización vigente (Chris, 2026-12-10): avanzar autónomamente por todos los bloques de R0 hasta R0.7; detenerse solo ante bloqueador real, cambio de arquitectura aprobada, operación destructiva/no autorizada, instalación de herramientas del sistema o riesgo significativo de seguridad/integridad/espacio. Sin R1, sin commits/pushes/remotos, sin tocar `docs/diseno/` ni las dos copias del núcleo. Excepción acotada autorizada en R0-UX.3: actualizar la documentación vigente del Design System (consolidación R0-UX/R0-UX.2/R0-UX.3 en `DESIGN-SYSTEM.md`), preservando los prototipos históricos V1 y V2.2 y el resto de los archivos de diseño. **Autorización de cierre (Chris, 2026-12-10):** R0 aprobado definitivamente; primer commit local en `main` autorizado (mensaje: `feat: initialize Chris Agent Studio desktop foundation (R0)`); siguen sin autorización: GitHub/repositorio remoto, push, tags, releases, ramas adicionales y R1.

## R0.1 — Entorno, protección de archivos y repositorio — COMPLETADO

### Inspección inicial

- Carpeta contenía solo `agent-orchestrator/` (copia del núcleo, prohibido modificar) y `docs/` (arquitectura y diseño). No había código ni archivos de sesión previa de otro agente.
- No existía repositorio Git, ni en la carpeta ni en repositorios superiores (`git rev-parse` falló: "not a git repository").
- Entorno verificado: Windows x64, PowerShell 5.1, Node v24.15.0, npm 11.12.1, git 2.45.1.windows.1, corepack 0.34.6. **pnpm NO está instalado globalmente** → se usará corepack (caché por usuario, sin modificar el equipo globalmente) con campo `packageManager` en el `package.json` raíz.
- Registro npm: `https://registry.npmjs.org/` (accesorio por defecto).

### Integridad del núcleo (SHA-256, criterio de la auditoría D-18)

- Criterio: 70 archivos, excluyendo `node_modules/`, `dist/` y metadatos de Git; formato `<hash>  ./ruta`.
- **Antes de cualquier modificación (2026-12-10):**
  - `D:\IA\Basalt-Coding-Test\agent-orchestrator`: 70 archivos.
  - `C:\Users\viole\source\repos\chris-agent-studio\agent-orchestrator`: 70 archivos.
  - Diff original vs copia: **0**. Diff de ambas copias vs inventario `docs/arquitectura/auditorias/NUCLEO-E4-E5-HASHES.txt`: **0**. Ambas copias intactas e idénticas al inventario de la auditoría.
- Hashes "antes" conservados en `%TEMP%\opencode\nucleo-original-antes.txt` y `nucleo-copia-antes.txt` (se recalculan al final de R0 para la entrega).

### Git

- `git init -b main` ejecutado en `C:\Users\viole\source\repos\chris-agent-studio`. **Sin commits, sin pushes, sin remotos** (no autorizados).
- `.gitignore` creado ANTES de incorporar archivos. Excluye: `agent-orchestrator/`, `node_modules/`, builds (`dist/`, `out/`, `release/`, `build/`), cachés, temporales, logs, bases de datos locales (`*.db`, `*.sqlite*`, `data/`), credenciales/secretos (`.env*`, `*.pem`, `*.key`, `secrets/`), artefactos de pruebas (`coverage/`, `playwright-report/`, `test-results/`), archivos de SO/editor.
- Conserva en el futuro repositorio: `docs/` (arquitectura y diseño, incluidos prototipos y recursos visuales), código fuente y configuración del monorepo.
- Verificado: `git check-ignore` confirma exclusión de `agent-orchestrator/` y `node_modules/`.

### Archivos creados/modificados en R0.1

- `.gitignore` (nuevo)
- `docs/desarrollo/R0-PROGRESO.md` (este archivo)

## R0.2 — Monorepo, dependencias y herramientas — COMPLETADO (2026-12-10)

### Entregado

- Monorepo pnpm 12.28.0 vía corepack (`packageManager` en raíz; `pnpm` no global). Workspace: `apps/*`, `packages/*`.
- Paquetes `@cas/*` mínimos (alcance R0 según HANDOFF §4.3.3): `protocol` (envelope, methods, errores tipados `CasErrorCode`, cliente RPC), `persistence` (drivers better-sqlite3/node:sqlite con fallback ADR-003, migrador embebido R0-D4/ADR-036, repositorio de settings), `ui` (tokens de tema V2, i18n es/en).
- `apps/desktop`: esqueleto Electron 45 + electron-vite con `main`, `preload` (`casBridge`), `core-host` (segundo input del pipeline, `utilityProcess` con `serviceName: 'cas-core-host'`), renderer React+Vite y `shared/ports.ts` (constantes del bridge MessagePort). Topología R0-D3: main reenvía entre dos puertos `MessageChannelMain` (renderer↔preload, main↔core-host).
- Tooling: TypeScript estricto 5.9.3 (proyectos `tsconfig.pkg/tests/node/web`), ESLint 10 + typescript-eslint, Prettier, Vitest 5.1 (unit + integration), dependency-cruiser 18.9 con reglas de ESTRUCTURA-REPOSITORIO §3, script de licencias (`tools/scripts/check-licenses.mjs` + `license-allowlist.mjs`), `e2e/` (Playwright) preparado.
- Scripts raíz: `typecheck`, `lint`, `format:check`, `deps:check`, `licenses:check`, `test`, `check` (cadena completa), `dev`, `build`, `package:win` (según etapa).

### Refactor verificado en este cierre (persistence)

- Drivers con imports estáticos del backend; `createSqlDriver` async con `await import('./<driver>.js')` (extensión explícita requerida por TS2835 bajo `moduleResolution: node16`); re-exports de drivers eliminados de `index.ts` para preservar el fallback perezoso (ADR-003).
- Fallo de backend explícito → `CasError('E_INTERNAL', ..., { cause })`; sin backend → `'no SQLite backend available'`.
- `factory-fallback.test.ts` nuevo (rama de fallback con `vi.mock('better-sqlite3', ...)`); cobertura de la rama nativa skippeada en `factory.test.ts` queda cubierta por ese archivo.
- `core-host`: inicialización async del driver con try/catch y `toCasError`; log `driver?.backend ?? 'none'`.

### Decisiones de tooling verificadas empíricamente (2026-12-10)

- **pnpm 12.28.0**: `allowBuilds` (en `pnpm-workspace.yaml`) reemplaza `onlyBuiltDependencies`; `minimumReleaseAgeExclude: electron@45.7.0`; `pnpm licenses list --json` ya no acepta `--depth` y su formato es objeto licencia→entries (script de licencias adaptado).
- **`node-linker` en `.npmrc` lo ignora pnpm ≥ 12** (verificado: layout efectivo era `isolated` pese a `.npmrc` declarar `hoisted`). El layout hoisted (intención del repo por electron-builder/módulos nativos) se declara ahora como `nodeLinker: hoisted` en `pnpm-workspace.yaml`, donde pnpm 12 sí lo lee. `.npmrc` conserva solo `engine-strict=true`.
- **electron ≥ 42 no usa `postinstall`** (breaking change documentado, RFC #22 por ataques de supply-chain): el binario se descarga **bajo demanda en el primer uso** del paquete/bin `electron`, o explícitamente con el bin `install-electron`. Verificado dos veces (layout isolated y hoisted): `require('electron')` sin `dist` → descarga automática (desde caché `%LOCALAPPDATA%\electron\Cache`) y resuelve `dist\electron.exe`. **No existe requisito manual no documentado para futuras instalaciones.** `allowBuilds.electron` se conserva como entrada inerte (el paquete no tiene scripts).
- **better-sqlite3 v13.2.0 empaqueta `prebuilds/*.node`** (incluido `win32-x64.node`): sin script de install, sin node-gyp, sin descarga. Verificado: carga y consulta OK (`select 1+1` → 2). La entrada `allowBuilds.better-sqlite3` se conserva como pre-aprobación inerte.
- **dependency-cruiser v18**: `parser: 'tsc'` obligatorio (el pipeline acorn por defecto pierde imports de módulos core en `.ts`, haciendo inoperantes las reglas core/ui); reglas generadas por paquete feature con helper `internalExcept` (sin falsos positivos intra-paquete); `node:` se resuelve sin prefijo (`node:fs` → `fs`); esquema v18 sin `external.transport`/`denied`/`ignored`/`tsPreConfig`/`exportsOnly`.
- **Store pnpm**: se eliminó el store global `v11` (caché regenerable, 0.3 GB) durante el diagnóstico de reproducibilidad; la reinstalación en frío (507→530 paquetes, red OK) funcionó sin anomalías. No hay datos de usuario en el store.

### Excepción de licencia aprobada por Chris (2026-12-10)

- `caniuse-lite` CC-BY-4.0: transitiva dev-only verificada (`pnpm why caniuse-lite` → browserslist ← @babel/core ← electron-vite / eslint-plugin-react-hooks, todos devDependencies; `pnpm why caniuse-lite --prod` → vacío).
- Excepción **específica por paquete+licencia** en `tools/scripts/license-allowlist.mjs` (`PACKAGE_EXCEPTIONS`), no autorización global de CC-BY-4.0; pruebas negativas inclusas (otro paquete con CC-BY-4.0 sigue rechazado; caniuse-lite con otra licencia sigue rechazada). Atribución conservada en el reporte de `licenses:check`.
- Condición registrada: si el empaquetado (R0.7) distribuyera caniuse-lite, reevaluar obligaciones antes de cerrar R0 (verificar asar).

### Evidencia de pruebas (este cierre)

| Prueba | Resultado |
|---|---|
| Eficacia reglas depcruise con probes temporales (config definitiva `parser: 'tsc'`) | PASS: 5 violaciones detectadas (`ui-no-node` ×2 sobre fs/path; `persistence-depends-only-on-protocol` ×2; `no-deep-imports` ×1). Probes borrados después. |
| `pnpm deps:check` código real (ámbito ampliado: `apps packages e2e tools`) | PASS: 0 violaciones (40 módulos, 45 dependencias); la rama `tools/e2e` de `no-deep-imports` es ahora efectiva |
| Prueba negativa permanente de dependencias prohibidas (`tools/scripts/dependency-rules.test.mjs`, HANDOFF §4.5) | PASS: 2 tests verdes (1.5 s); crea probes temporales, los analiza con depcruise y los elimina en `afterAll` (limpieza verificada). Cobertura fija en `pnpm test` |
| `pnpm licenses:check` | PASS: 254 dependencias, 0 no permitidas (caniuse-lite por excepción documentada) |
| `pnpm test` | PASS: 62 passed, 1 skipped (skip cubierto por factory-fallback.test) |
| `pnpm check` completo (lint+typecheck+deps+licenses+test) | PASS: EXIT 0 (verificado en layout isolated y en hoisted) |
| `pnpm install --frozen-lockfile` | PASS (múltiples ejecuciones; lockfile pasa supply-chain policies) |
| Reproducibilidad en frío: borrar `node_modules` → install → primer uso | PASS: layout hoisted (389 dirs raíz), electron auto-descarga en primer `require`, better-sqlite3 prebuild OK, 62 tests verdes |
| `pnpm why caniuse-lite --prod` | PASS (vacío: ausente del grafo de producción) |

### Limitaciones encontradas (registradas)

- La instalación del binario de Electron depende de red la primera vez (o caché `%LOCALAPPDATA%\electron\Cache`); sin red y sin caché, el primer `pnpm dev`/`require('electron')` falla con mensaje claro de `install-electron`. Riesgo de red ya registrado en R0.1; no bloqueante.
- El pack de electron (~240 MB `electron.exe` + dist ~400 MB) y el store requieren espacio: C: con ~33 GB libres verificados hoy. Vigilar durante R0.6/R0.7 (empaquetado).
- `pnpm install` en frío tardó ~11 s (red); en caliente ~4-8 s.

## R0.3 — Aplicación de escritorio que abre — COMPLETADO (2026-12-10)

### Entregado

- Ruta completa renderer→preload→main→core-host→respuesta funcionando en `apps/desktop`:
  - `main`: forkea el Core Host con `utilityProcess.fork` (post-`whenReady`), `serviceName: 'cas-core-host'`, topología R0-D3 (dos `MessageChannelMain`, reenvío entre puertos); handshake de attach por `ipcMain.handle` + `event.sender.postMessage(canal, null, [port])`.
  - `preload`: el `MessagePort` vive en el isolated world; `contextBridge` expone `casBridge` con `connect()/send()/onMessage()/close()` (ADR-037).
  - `renderer`: `bridge.ts` adapta `casBridge` a `StudioTransport` de `@cas/protocol`; `App.tsx` llama `app.info` + `settings.get('theme')` y escucha el evento `app.ready`; cáscara mínima con `data-testid` para E2E.
  - `core-host`: inicializa SQLite (better-sqlite3), aplica la migración R0-D4, sirve `app.info`, `settings.get`, `settings.set` y emite `app.ready`; errores tipados con `toCasError`.
- **Dato persistido verificado tras reinicio** (criterio ROADMAP R0): E2E escribe `theme=dark` vía `settings.set`, reinicia la app y comprueba `settings.get` → `dark` y la UI «theme: dark».
- `userData` fijado a `%APPDATA%\Chris Agent Studio` cuando no hay switch `--user-data-dir` (R0-D9); el E2E lanza con `--user-data-dir` temporal → aislamiento total (verificado: `studio.db` nace en el directorio temporal).
- Limpieza de instrumentación de diagnóstico: eliminados todos los `debugLog`/logs de traza de `core-host`, `main`, `renderer`; interfaces muertas `BridgePort`/`MessageTransferItem` borradas de `shared/ports.ts`; residuo de depuración anterior `%APPDATA%\Electron\studio.db*` eliminado.

### Hallazgos Electron 45 verificados empíricamente (diagnóstico R0.3)

- `contextBridge` **no puede pasar `MessagePort` al main world** → ADR-037 (API proxyada).
- `webContents.postMessage`: el puerto debe ir solo en la lista de transferencia; embeberlo da `An object could not be cloned`. El renderer lo recibe por `event.ports[0]`.
- `utilityProcess.fork` **falla antes de `app.whenReady()`** (`TypeError: utilityProcess cannot be created before app is ready`).
- Con `stdio: 'inherit'`, la salida del hijo no se ve en stdout redirigido por `Start-Process` (limitación de diagnóstico; en `pnpm dev`/E2E la salida fluye al terminal).
- **better-sqlite3 (prebuild NAPI) carga y opera dentro de `utilityProcess` de Electron 45** (backend `better-sqlite3` en el log de ready) → riesgo de ABI (D-03) resuelto para desarrollo; queda validar en empaquetado (R0.6/R0.7).
- `app.setName()` al inicio del módulo **no** cambia `userData` en ejecuciones de script suelto (seguía `%APPDATA%\Electron`) → R0-D9.

### Evidencia de pruebas (R0.3)

| Prueba | Resultado |
|---|---|
| E2E de arranque (Playwright, `e2e/app-launch.test.ts`, 3 tests) | PASS: 3 passed (1.4 s): shell+ready; `app.info` («Chris Agent Studio v0.0.1 · protocol 1»); persistencia tras reinicio (`theme: dark`) |
| Aislamiento E2E (`--user-data-dir` temporal) | PASS: `studio.db` verificado dentro del directorio temporal; limpieza en `afterAll` |
| userData fijado sin switch (R0-D9) | PASS: ejecución suelta crea `%APPDATA%\Chris Agent Studio\studio.db` |
| `pnpm build` (electron-vite: main+preload+core-host+renderer) | PASS: EXIT 0 |
| `pnpm check` completo | PASS: EXIT 0 (64 passed, 1 skipped; 254 deps de licencias, 0 no permitidas) |
| Core Host en `utilityProcess` con SQLite real | PASS: migración + `settings.set/get` end-to-end (better-sqlite3) |

### Limitaciones registradas (R0.3)

- Diagnóstico de errores del Core Host bajo `Start-Process` con stdout redirigido: la salida del hijo no aparece (verificado con test aislado); los errores tipados sí se propagan por el bridge. No bloqueante.
- El bundle del renderer pesa ~1.6 MB (React+i18next sin tree-shaking agresivo): revisar en R0.5/R0.6 (sizes del empaquetado).

## R0.4 — Seguridad y validaciones — COMPLETADO (2026-12-10)

### Entregado (SEGURIDAD.md §4, lo aplicable a R0)

- `apps/desktop/src/main/security.ts` (puro, testeable): `CSP_PROD`/`CSP_DEV`, `mimeForPath`, `resolveRendererAsset` (contención bajo el directorio del renderer, decodificación, rechazo de traversal/NUL/controles).
- Protocolo propio `app://` para la UI empaquetada (R0-D11): `registerSchemesAsPrivileged` (standard/secure/fetch/stream/cors) + `protocol.handle` que sirve `out/renderer` con `CSP_PROD` en cada respuesta y 404 ante rutas inválidas. El renderer ya no carga por `file://` (donde la CSP inyectada no aplica).
- CSP estricta en producción (`script-src 'self'`, sin inline); `CSP_DEV` (con `'unsafe-inline'` de script para el preamble de React Refresh y `ws:` para HMR) solo se inyecta en orígenes del servidor Vite vía `onHeadersReceived`.
- Hardening de ventana/sesión: `setWindowOpenHandler` → deny; `will-navigate` → `preventDefault`; `setPermissionRequestHandler`/`setPermissionCheckHandler` → denegar todo; `webSecurity: true` explícito. Superficie del preload sin cambios (solo `casBridge`, ADR-037).
- Pruebas: `security.test.ts` unitario (8 tests) y `e2e/security.test.ts` (3 tests sobre la ruta empaquetada `app://`).
- Puerta de diagnóstico dev-only `CAS_DEBUG_PORT` (R0-D12, nunca activa empaquetada) usada para el smoke de desarrollo vía CDP.
- Normalización Prettier de todo el repo (17 archivos; `format:check` verde).

### Evidencia de pruebas (R0.4)

| Prueba | Resultado |
|---|---|
| E2E seguridad (3 tests, ruta `app://`) | PASS: CSP bloquea scripts inline; `window.open` denegado; navegación de primer nivel bloqueada (URL intacta, documento vivo) |
| E2E completo (6 tests) | PASS 6/6 tras el cambio de protocolo y del formateo |
| Unit `security.test.ts` | PASS 8 tests (CSP, mime, contención de rutas) |
| Smoke dev vía CDP (run 1) | PASS: `pnpm dev` abre, shell `ready` («Chris Agent Studio v0.0.1 · protocol 1»), `settings.set theme=dark` → `ok:true` |
| Smoke dev vía CDP (run 2, tras reinicio) | PASS: status «theme: dark» — dato persistido en modo desarrollo |
| `pnpm check` + `format:check` | PASS: EXIT 0 (72 passed / 1 skipped; deps 41 módulos/48 dependencias, 0 violaciones; 254 licencias, 0 no permitidas) |

### Limitaciones registradas (R0.4)

- Navegaciones `about:blank` iniciadas por script **evaden `will-navigate`** (comportamiento Chromium): pueden reemplazar el documento por una página en blanco (DoS local), sin exposición de datos. Reevaluar al integrar contenido no confiable (R1+, Markdown del modelo).
- Los waits de locators de Playwright se cuelgan tras una navegación abortada («waiting for navigation to finish») → el E2E de bloqueo de navegación assert vía `page.evaluate`, no vía locators.
- La salida stdout del Core Host no llega a logs redirigidos (`stdio: 'inherit'` + `Start-Process`); el diagnóstico dev usa el puerto CDP.
- `style-src 'unsafe-inline'` se mantiene (React/Vite inyectan `<style>`); endurecer en R0.5 si el diseño lo permite. → R0.5: se mantiene igual; los estilos de la cáscara viven en `styles.css` estático pero las variables de tema se inyectan como `<style>` por React, por lo que `'unsafe-inline'` en `style-src` sigue siendo necesario en R0 (endurecimiento real postergado a R1+ junto con la CSP de contenido no confiable).
- El PathGuard completo (realpath, TOCTOU, reparse points, N1) llega en R3 con las herramientas; el handler `app://` usa el subconjunto de contención estática.

## R0.5 — Interfaz real V2.2 — COMPLETADO (2026-12-10)

### Entregado

- **Ventana sin marco** (ADR-038): `frame: false`, `titleBarStyle: 'hidden'`, `titleBarOverlay` nativo de 46 px con colores por tema, `backgroundColor` de ventana sincronizado; regiones arrastrables `.tb`/`.sb-head` con botones `no-drag`; IPC `cas:window-set-chrome` (`WINDOW_SET_CHROME_CHANNEL`) con validación `settingsValueSchemas.theme`; `nativeTheme.on('updated')` para preferencia `auto`; `main/chrome.ts` (paletas locales con paridad testeada contra `@cas/ui`) + `chrome.test.ts`.
- **Superficie mínima `casWindow.setTheme`** en el preload (segunda API, una función; `casBridge` intacto) + `global.d.ts` tipado.
- **Renderer fiel al prototipo `claude-v2.html`**: `theme.ts` (resolución light/dark/auto → paleta efectiva, variables CSS desde `@cas/ui` en runtime, `data-theme` en `<html>`, clases `t-light`/`t-dark` en body, aviso a `main`), aplicación sincrónica del tema antes de `createRoot` (evita flash con variables); `routes.ts` (nav principal, menú «Más» inline, modos chat/work/code); componentes `icons.tsx` (paths literales del prototipo, fallback `info`), `Logo.tsx` (dos trazos aprobados), `Sidebar.tsx` (fila `.sb-head` 46 px con plegar/atras/adelante, `Crear`/`Buscar` deshabilitados en R0, `aria-current`, sección fijada, footer perfil+⚙), `Header.tsx` (controles de nav solo colapsado, brand 20 px, `.seg` de modo centrada con `aria-pressed`, toggle de tema con icono sol/luna/monitor, `.wc-spacer` 138 px para los controles nativos), `Home.tsx` (logo 80 px, saludo por hora, subtítulo por modo, tagline), `PlaceholderPage.tsx` (título + `comingLater`, nada simulado).
- `styles.css` reescrito desde el prototipo: tokens estáticos en `:root` (fuentes, radios, espaciados, motion, `--sbw:264px`, `--tbh:46px`, `--wcw:138px`), layout app/sidebar/header/home, `prefers-reduced-motion`. Las variables de color las aplica `theme.ts` en runtime (única fuente de verdad: `@cas/ui`).
- `main.tsx`: tema aplicado antes del render; `App.tsx`: carga `app.info` + `settings.get` vía bridge, persistencia con `SETTINGS_SET_METHOD`, ciclo de tema light→dark→auto, atajos Ctrl+B / Ctrl+1|2|3 / Ctrl+Shift+L, `data-testid` (`shell`, `status`, `sidebar`, `header`, `main`), enlace `#main` y región `role="status"` sr-only con «<name> v<version> · protocol <n>».
- **i18n es/en con paridad** (`packages/ui/src/i18n.ts`): 22 claves nuevas (`appName`, saludos, subtítulos por modo, `tagline`, `collapseSidebar`, `expandSidebar`, `back`, `forward`, `localWorkspace`, `profile`, `projectsAndConversations`, `mode`, `noConversations`, `comingLater`, `theme*`, `cycleTheme`, `status*`, `skipToContent`). Textos de UI solo en i18n.
- Tests nuevos (renderer, jsdom, aserciones plain de Vitest — `@testing-library/jest-dom` no está instalado): `theme.test.tsx` (7), `components/Home.test.tsx` (3, `vi.setSystemTime`), `components/Sidebar.test.tsx` (8), `components/Header.test.tsx` (5), `main/chrome.test.ts` (3). `e2e/app-launch.test.ts` reescrito a la nueva UI (3 tests: cáscara+tagline+ready; status con nombre/versión/protocolo; toggle de tema → persistencia `settings.get=dark` tras reinicio + `studio.db` en el tmp).

### Verificación visual objetiva (no visual-subjetiva)

Las capturas de pantalla no se pueden leer con este modelo; la geometría se verificó con métricas DOM vía CDP (`%TEMP%\opencode\metrics.cjs`): sidebar 264×801; header 46 px en x=265; `.sb-head` 46 px; ítems nav 34 px; `logo-big` 80 px; `.seg` 252×36 centrada en el área principal; `.wc-spacer` 138 px; luz bg `rgb(250,249,246)` / ink `rgb(36,37,34)` / pressed `#FAF9F6`; oscuro bg `rgb(32,33,31)` / pressed `rgb(44,45,42)`; rail colapsado 56 px con header en x=57; saludo en serif; `overflowX:false`; cambio de modo actualiza el subtítulo. Smoke de desarrollo por CDP (`dev-smoke.ps1`+`cdp-eval.mjs`, `CAS_DEBUG_PORT=9223`): `status:"ready"`, `bodyClass:"t-dark"` (persistido), bg `rgb(32,33,31)`, `consoleErrors: []`.

### Evidencia de pruebas (R0.5)

| Prueba | Resultado |
|---|---|
| `pnpm test` | PASS: 98 passed, 1 skipped |
| `pnpm test:e2e` | PASS: 6 passed (2.7 s) — incluye persistencia de tema tras reinicio |
| `pnpm deps:check` | PASS: 0 violaciones (50 módulos, 70 dependencias) |
| `pnpm licenses:check` | PASS: 254 dependencias, 0 no permitidas |
| `pnpm check` completo | PASS: EXIT 0 |
| `pnpm format:check` | PASS: EXIT 0 |
| `pnpm build` (main+preload+core-host+renderer) | PASS: EXIT 0 (main 10.07 kB, preload 2.16 kB, CSS 9.94 kB, JS 873.33 kB) |
| Métricas de geometría/tema vía CDP | PASS (tabla de arriba) |
| Smoke dev por CDP | PASS: ready, tema persistido, sin errores de consola |

### Limitaciones registradas (R0.5)

- `Crear`, `Buscar`, atrás/adelante deshabilitados a propósito (funcionalidad de R1+); secciones no-inicio muestran `comingLater` — no se simula nada.
- Sin menú de perfil (el idioma queda en `auto`); sin auto-ocultado del sidebar ni redimensionado por arrastre de paneles.
- Estado colapsado del sidebar solo en memoria: el esquema `settingsKeySchema` solo admite `theme|lang|mode`; persistirlo exige una migración nueva (fuera del alcance R0).
- Flash mínimo posible si el tema persistido es oscuro (el tema sincrónico usa `light` como base antes del primer `settings.get`).
- Bundle renderer 873 kB (i18n es+en completos); revisión de sizes pendiente en R0.6/R0.7 si el empaquetado lo exige. → R0.6: asar 16.1 MB total; el bundle del renderer queda dentro; poda de prebuilds e iconos diferida a R14 (R0-INFORME §5).

## R0.6 — Empaquetado NSIS sin firma + Fuses + validaciones integradas — COMPLETADO (2026-12-10)

### Entregado

- `apps/desktop/electron-builder.yml` (R0-D15): appId `dev.chrisagentstudio.desktop`, NSIS por usuario (`oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory`), `npmRebuild: false` (prebuilds NAPI; sin requisito Visual Studio), `asarUnpack: **/*.node`, `files: out/** + package.json` (el collector de electron-builder añade solo dependencias de producción), `electronFuses` según SEGURIDAD.md §4.
- `tools/scripts/package-win.mjs` (R0-D16): wrapper de empaquetado — shim `pnpm` local del repo (`node_modules/.cas-tooling/bin` → `corepack pnpm`) para el collector de electron-builder (pnpm no está en PATH), convención `CAS_SIGN` (autodescuberta de certificados desactivada salvo `CAS_SIGN=1`), spawn de electron-builder con cwd=apps/desktop. Script `package` de apps/desktop apunta al wrapper.
- `electron` fijado a versión exacta `45.7.0` en apps/desktop/package.json (requisito de electron-builder; el lockfile ya resolvía 45.7.0; `pnpm install` sincronizó el specifier).
- `tools/scripts/verify-fuses.mjs` (script `verify:fuses`): verifica los 6 fuses esperados sobre el exe empaquetado con @electron/fuses 2.1.3 (`getCurrentFuseWire`). PV-03 cerrado: los nombres de SEGURIDAD.md coinciden con el wire real de la versión instalada.
- `tools/scripts/verify-packaged.mjs` (script `verify:packaged`): validación end-to-end de la app empaquetada/instalada (lancamento con `--user-data-dir` temporal + `--remote-debugging-port` como switch de Chromium; la app no lo habilita sola empaquetada): arranque vía CDP, `status=ready` + app.info, toggle de tema, `studio.db` creado por el Core Host empaquetado, persistencia tras reinicio, memoria en reposo, terminación de árbol (matar main sin `/T` → 0 huérfanos), inspección del asar (cabecera pickle: sin caniuse-lite, `.node` unpacked, renderer presente). Overrides `CAS_VERIFY_EXE` / `CAS_VERIFY_PORT` / `--keep`.
- Scripts raíz `verify:fuses` / `verify:packaged` agregados.

### Evidencia de pruebas (R0.6)

| Prueba | Resultado |
|---|---|
| `corepack pnpm package:win` (build + electron-builder --win) | PASS: EXIT 0; `Chris Agent Studio Setup 0.0.1.exe` 125.8 MB; win-unpacked 400.1 MB (asar 16.1 MB + unpacked 26.5 MB); fuses ejecutados; integridad asar embebida (resedit); firma omitida (sin certificado) |
| `verify:fuses` sobre win-unpacked | PASS: 6/6 (runAsNode=off, cookieEncryption=on, nodeOptionsEnv=off, cliInspect=off, asarIntegrity=on, onlyLoadFromAsar=on) |
| `verify:packaged` sobre win-unpacked | PASS: 10/10 — arranque 323 ms; «Chris Agent Studio v0.0.1 · protocol 1»; t-light→t-dark; studio.db 4096 bytes; persistencia tras reinicio; 5 procesos/441.6 MB/heap 3.9 MB; árbol 5→0 al matar main; asar sin caniuse-lite (1049 rutas); 8 `.node` unpacked; renderer presente |
| Instalador NSIS (install silencioso `/S /D=%TEMP%\cas-nsis-install` → `verify:packaged` con `CAS_VERIFY_EXE` → desinstalación `/S`) | PASS: app instalada 10/10 (arranque 341 ms, 437.4 MB); desinstalación limpia (directorio, shortcut de escritorio y menú inicio eliminados) |
| Terminación de árbol (probe previo con electron.exe de desarrollo) | PASS: 5 procesos durante ejecución → 0 tras TerminateProcess del main (job object de Electron) |
| `pnpm format` + `format:check` + `lint` | PASS: EXIT 0 (nuevos scripts/yml normalizados) |

### Limitaciones registradas (R0.6)

- Icono por defecto de Electron (sin pipeline de iconos en R0; recursos de `docs/diseno/` son referencias). Poda de prebuilds no-win32-x64 (~26.5 MB unpacked) y firma de código: etapa de distribución (R14 / D-08).
- La primera ejecución de empaquetado descarga recursos NSIS/7zip de electron-builder (cacheados en `%LOCALAPPDATA%\electron-builder`); requiere red la primera vez.
- El shim `pnpm` del wrapper vive en `node_modules/.cas-tooling/bin` (gitignored, regenerado en cada corrida; no modifica el entorno global).
- Advertencia harmless de electron-builder: «author is missed in the package.json» (metadata NSIS; sin impacto funcional).

## R0.7 — Verificaciones finales e informe — COMPLETADO (2026-12-10)

### Entregado

- `docs/arquitectura/R0-INFORME.md`: informe breve de etapa (D-01 y D-03 **confirmadas**, sin sustituciones; validaciones integradas; empaquetado; calidad; limitaciones; criterios de aceptación).
- Hashes del núcleo recalculados (criterio D-18): 70/70 en ambas copias; diff 0 entre original vs copia, vs inventario de auditoría (las 6 líneas extra del inventario son su encabezado de comentarios) y vs los hashes «antes» de R0.1 (`%TEMP%\opencode\nucleo-copia-antes.txt`). Ninguna copia modificada.
- Validaciones finales de reproducibilidad y calidad (tabla de abajo).

### Evidencia de pruebas (R0.7)

| Prueba | Resultado |
|---|---|
| `pnpm check` completo (lint+typecheck+deps+licenses+test) | PASS: EXIT 0 — 98 passed / 1 skipped (18 archivos); deps 0 violaciones (56 módulos, 83 dependencias); 254 licencias, 0 no permitidas (caniuse-lite por excepción R0-D7) |
| `pnpm test:e2e` | PASS: 6 passed (2.9 s) |
| `pnpm format:check` | PASS: EXIT 0 |
| `pnpm install --frozen-lockfile` | PASS: EXIT 0 («Lockfile is up to date», pasa supply-chain policies) |
| Hashes núcleo (original, copia, inventario, «antes» R0.1) | PASS: diffs 0 (70/70) |
| Condición R0-D7 (caniuse-lite no distribuido) | PASS: 0 coincidencias en el asar de win-unpacked y de la app instalada por NSIS |

### Limitaciones registradas (R0.7)

- Ninguna nueva. Las limitaciones acumuladas de R0.4–R0.6 quedan listadas en `R0-INFORME.md` §5.

## R0-UX — Revisión de diseño y usabilidad — COMPLETADO (2026-12-10)

Revisión solicitada por Chris tras la primera prueba manual de v0.0.1 (7 frentes), previa a la aprobación definitiva de R0. Detalle completo (decisiones R0-UX-D1…D8, implementación por área, índice de capturas y limitaciones): `docs/desarrollo/R0-UX.md`.

### Entregado (resumen)

- Logo de bienvenida 104×104 con pasos responsivos (88/72); SVG original intacto; logos de otros componentes sin cambios.
- Selector Chat/Work/Code compacto (solo iconos, tooltips, `aria-pressed`) en la cabecera de la barra lateral; fallback en el encabezado cuando está en riel/oculta/superpuesta; nombre de la app retirado del encabezado; sin superposición con los controles nativos de ventana.
- Ancho mínimo de ventana 960 → 500 px; barra lateral adaptativa con 4 estados (abierta/riel/oculta automática con histéresis 680+48/superpuesta con scrim); separador funcional 200–420 px (arrastre <140 pliega, doble clic restablece 264, teclado ±16); ancho/plegado en memoria (esquema de settings sin cambios).
- Selector de tema trasladado a Settings → Apariencia (nueva `SettingsPage.tsx`); persistencia y sincronización del chrome nativo (ADR-038) intactas; etiqueta «Sistema»/«System»; corrección de bug latente (`watchSystemTheme` reaplica el tema al cambiar el SO).
- 8 ilustraciones SVG originales de estados vacíos (96 px; 80 px en contenedor ≤480) con tokens de tema; iconos funcionales diferenciados (18–20 px); sin datos ficticios.
- Estados visuales/accesibilidad: `focus-visible`, hover/arrastre/selección diferenciados, `inert` en la barra lateral oculta, gestión de foco del overlay; 0 bordes de acento permanentes (escaneo de estilos computados en ambos temas).

### Evidencia de pruebas (R0-UX)

| Prueba | Resultado |
|---|---|
| `pnpm check` completo | PASS: EXIT 0 — 115 passed / 1 skipped (21 archivos); deps 0 violaciones (60 módulos, 93 dependencias); 254 licencias, 0 no permitidas |
| `pnpm test:e2e` | PASS: 7 passed — tema vía Settings → Apariencia con persistencia tras reinicio; shell R0-UX (selector de modos en la barra lateral con fallback en el encabezado al colapsar) |
| Arnés CDP temporal sobre la app real compilada (fuera del repo) | PASS: 36/36 — matriz de anchos (maximizada + solicitados 1920/1366/1024/800/650/500; reales 1907/1352/1011/787/637/499) con 0 desbordes horizontales y 0 superposiciones con controles de ventana; estados abierta/riel/oculta/superpuesta (+scrim, Esc con devolución de foco, cierre por navegación); modos Work/Code en sidebar y Chat desde el encabezado; temas Oscuro/Sistema/Claro vía Settings; idiomas es/en vía bridge real + recarga; barrido continuo 499→1867 (24 pasos, 0 anomalías); separador (arrastre +95→360, arrastre <140→riel, arrastre→260 reexpande, teclado +32, doble clic→264); foco Tab con anillo focus-visible; logo 104@1280 y 72@499; escaneo de acentos permanentes: 0 hits en claro y oscuro |
| `corepack pnpm package:win` | PASS: `Chris Agent Studio Setup 0.0.1.exe` regenerado con el código R0-UX |
| `verify:fuses` | PASS: 6/6 |
| `verify:packaged` | PASS: 10/10 — arranque 361 ms; «Chris Agent Studio v0.0.1 · protocol 1»; tema vía Settings t-light→t-dark; `studio.db` 4096 bytes; persistencia tras reinicio; 5 procesos/441.3 MB/heap 3.9 MB; árbol 5→0 al matar main; asar sin caniuse-lite (1049 rutas); 8 `.node` unpacked; renderer presente |

### Documentación actualizada en este cambio

- `docs/desarrollo/R0-UX.md` (nuevo): decisiones R0-UX-D1…D8 como revisión posterior al prototipo V2.2, evidencia, índice de capturas, limitaciones y propuestas.
- `docs/desarrollo/capturas-r0-ux/` (nuevo): 26 PNG reales de la app (dpr 1.75).
- `tools/scripts/verify-packaged.mjs`: verificación de tema actualizada al flujo Settings → Apariencia.
- `docs/arquitectura/DECISIONES-TECNICAS.md`: enmienda menor en ADR-038 (ubicación del control de tema; mecanismo y decisión intactos).
- `docs/diseno/`: intacto (solo lectura), según restricción de Chris.

### Limitaciones registradas (R0-UX)

- Ancho y plegado de la barra lateral en memoria (sin persistencia entre sesiones en R0; el esquema de settings solo persiste `theme|lang|mode`). Persistirlos exige migración nueva — propuesta diferida a R1+.
- El arnés de validación es un script temporal fuera del repo (Electron no expone `Browser.setWindowBounds` por CDP; el redimensionado real usa Win32 `MoveWindow`/`ShowWindow` DPI-aware); la regresión continua la cubren unitarias + e2e.
- Las capturas no fueron inspeccionadas visualmente por el agente (verificación programática de geometría/estados/estilos); la revisión visual queda para la prueba manual de Chris.
- Detalle completo en `docs/desarrollo/R0-UX.md` §Limitaciones.

## R0-UX.2 — Apariencia, tipografía, zoom y persistencia — COMPLETADO (2026-12-10)

Segunda revisión solicitada por Chris tras R0-UX y previa a la aprobación definitiva de R0. Detalle completo (decisiones R0-UX.2-D1…D10, implementación por área, índice de capturas y limitaciones): `docs/desarrollo/R0-UX-2.md`.

### Entregado (resumen)

- Barra superior integrada y contextual (`TopBar.tsx` sustituye a `Header.tsx`): 46 px, transparente, sin franja/borde/marca; ranura `context` para contenido futuro de pantalla (vacía en R0 — sin controles ficticios); controles de navegación y selector de modos solo con la barra lateral en riel/oculta/superpuesta.
- 10 claves nuevas de settings (tipografía, zoom, ancho de conversación, movimiento, contraste, fuente/tamaño de código, ancho/plegado de barra lateral) sobre la tabla genérica por clave: **sin migración SQL**; DBs antiguas devuelven `null` → defaults documentados (`APPEARANCE_DEFAULTS`). Resuelve la limitación de R0-UX-D4 (ancho/plegado ahora persisten).
- Zoom de aplicación 80–150 % (presets 80/90/100/110/125/150) con atajos Ctrl+=/-/0 y canal IPC `cas:window-set-zoom` + `casWindow.setZoom` (main revalida con el esquema del protocolo) → **ADR-039**. Re-aplicado en el arranque desde el valor persistido.
- Tipografía centralizada con fuentes del sistema (`@cas/ui`: `UI_FONT_STACKS`/`CODE_FONT_STACKS`; variables `--f-ui`/`--f-response`/`--f-code`/`--code-size` escritas por `applyAppearance`, único escritor del documento).
- Settings → Apariencia en 3 grupos (General/Accesibilidad/Código) con selects nativos, segmentos, preview tipográfico y «Restablecer apariencia»; notas honestas: respuesta/ancho → R1, código → R9.
- Movimiento (system/normal/reduced) y contraste (system/normal/high, `HIGH_CONTRAST_OVERRIDES` + `paletteWithContrast`) persistidos y aplicados.
- Investigación del «borde verde»: escaneo programático en la app real → es el anillo de foco por teclado (`:focus-visible`, accesibilidad, por diseño); sin bordes de acento persistentes en reposo; clic de ratón sin anillo; selección con lavado neutro. Sin cambio de estilos.

### Evidencia de pruebas (R0-UX.2)

| Prueba | Resultado |
|---|---|
| `pnpm check` completo | PASS: EXIT 0 — 150 passed / 1 skipped (23 archivos); deps 0 violaciones (62 módulos, 97 dependencias); 254 licencias, 0 no permitidas |
| `pnpm test:e2e` | PASS: 8 passed — incluye «R0-UX.2 appearance and sidebar preferences persist through the core host and an app restart» (zoom/tamaño de código/plegado persisten tras reinicio real) |
| Arnés CDP temporal sobre la app empaquetada real (fuera del repo) | PASS: 29/29 — Fase A: DB legacy (build R0-UX escribe `theme=dark`) abierta por el build nuevo: tema conservado, claves nuevas `null`, defaults aplicados, `zoom=110` re-aplicado en reinicio. Fase B: barra superior 46 px transparente; grupos de Settings en es/en; preview tipográfico; tamaño de código; contraste alto (`#55574F`/`#4C4E47`); movimiento reducido/normal; zoom 125 % medido como baseline/1.25 y persistido tras recarga; atajos Ctrl+0/=/-; barra lateral teclado +32→296 y plegado persistido tras reinicio real; doble clic→264; restablecer apariencia→defaults; escaneo del borde verde (conclusión D8); temas claro/oscuro |
| `corepack pnpm package:win` | PASS: `Chris Agent Studio Setup 0.0.1.exe` regenerado con el código R0-UX.2 (build anterior conservado fuera del repo para la comprobación de DB legacy) |
| `verify:fuses` | PASS: 6/6 |
| `verify:packaged` | PASS: 10/10 |

### Documentación actualizada en este cambio

- `docs/desarrollo/R0-UX-2.md` (nuevo): decisiones R0-UX.2-D1…D10 como revisión posterior al prototipo V2.2, evidencia, índice de capturas, limitaciones y propuestas.
- `docs/desarrollo/capturas-r0-ux-2/` (nuevo): 13 PNG reales de la app empaquetada (dpr 1.75).
- `docs/arquitectura/DECISIONES-TECNICAS.md`: **ADR-039** (canal `cas:window-set-zoom` + `casWindow.setZoom`, misma forma mínima que ADR-038).
- `docs/diseno/`: intacto (solo lectura), según restricción de Chris; `DESIGN-SYSTEM.md` sin modificar (precedente R0-UX: las decisiones de revisión se registran en `docs/desarrollo/`).

### Limitaciones registradas (R0-UX.2)

- `responseFont`/`chatWidth` se persisten pero su efecto visual llega en R1; `codeFont`/`codeFontSize` en R9 (notas honestas en la UI).
- El zoom escala el `webContents`; los controles nativos de `titleBarOverlay` los dibuja Windows y no se ven afectados.
- La conclusión sobre el «borde verde» es programática; la confirmación visual queda para la prueba manual de Chris.
- El arnés de validación es un script temporal fuera del repo; `devicePixelRatio` incluye el factor de zoom de página (dpr del SO capturado una sola vez en el arnés).
- Detalle completo en `docs/desarrollo/R0-UX-2.md` §Limitaciones.

## R0-UX.3 — Configuración como modal — COMPLETADO (2026-12-10)

Tercera y última revisión estructural solicitada y autorizada por Chris tras R0-UX.2 y previa a la aprobación definitiva de R0. Detalle completo (decisiones R0-UX.3-D1…D9, implementación por área, índice de capturas y limitaciones): `docs/desarrollo/R0-UX-3.md`.

### Entregado (resumen)

- Configuración como **modal amplio dentro del renderer existente** (`SettingsModal.tsx`; `SettingsPage.tsx` borrado): encabezado propio («Configuración» + cierre), barra lateral interna de categorías, contenido con scroll independiente y fondo de la app atenuado. Sin segunda `BrowserWindow`.
- Apertura solo desde el perfil inferior de la sidebar; `settings` eliminado de las rutas de navegación y del menú «Más»; sin entrada permanente en la navegación principal. La pantalla/modo/proyecto debajo se conserva (verificado en Chat, Work y Code).
- Foco y teclado: `role=dialog` + `aria-modal`, foco al abrir, Escape o botón cierran, foco restaurado al opener, trampa de foco con envoltura en los bordes; atajos de aplicación (Ctrl+B/=/-/0, Ctrl+Shift+L) inertes con el modal abierto.
- Fondo bloqueado sin romper el arrastre: scrim (z 40) + franjas elevadas top bar/sidebar (z 42, `filter: brightness(.82)`) + wrapper del modal (z 44, `pointer-events: none`); cuerpo de la sidebar y controles de la top bar inertes; regiones de arrastre y controles nativos de Windows (`titleBarOverlay` + `.wc-spacer`) funcionales.
- **Arquitectura extensible de categorías** (`settingsCategories.ts`): solo se listan categorías con contenido real — en esta etapa únicamente «Apariencia»; estructura lista para General, Proveedores y modelos, Agentes y motores, Contexto y memoria, Herramientas y permisos, Notificaciones, Almacenamiento, Aplicación de escritorio y Acerca de (sin implementar ni inventar).
- Preferencias de apariencia de R0-UX.2 reutilizadas íntegras (sin duplicar sistema): secciones General/Accesibilidad/Código + restablecer, filas nombre+descripción / control a la derecha, separadores sutiles, notas honestas R1/R9 conservadas.
- Responsive: dos columnas en ventanas amplias; por debajo de 620 px del diálogo (container query) la nav interna se reemplaza por un `<select>` de categorías; mínimo de ventana 500 px sin cambios; zoom 150 % verificado en la app real (correctivos: segmentos de preferencias con `flex-shrink`/`wrap` y `min-width` elástico del preview — desborde de 34 px detectado por el arnés y resuelto).
- 10 claves i18n nuevas (es/en); 16 unitarias nuevas del modal + 3 del registro; e2e nuevo del modal (9/9).

### Evidencia de pruebas (R0-UX.3)

| Prueba | Resultado |
|---|---|
| `pnpm check` completo | PASS: EXIT 0 — 158 passed / 1 skipped (24 archivos); deps 0 violaciones (63 módulos, 100 dependencias); 254 licencias, 0 no permitidas |
| `pnpm format:check` | PASS: EXIT 0 |
| `pnpm test:e2e` | PASS: 9 passed — incluye «R0-UX.3: the settings modal opens from Chat, Work and Code, preserves the screen and restores focus» |
| Arnés CDP temporal sobre la app empaquetada real (fuera del repo) | PASS: 41/41 — ruta de apertura (no en «Más», sí en el pie); encabezado/semántica/foco; Escape y botón con restauración; trampa de foco (4); apilado 40/42/44 + atenuación + inercia + hit-testing + regiones de arrastre + controles nativos; atajos inertes (3); modos Work/Code con pantalla conservada; temas claro/oscuro/sistema + persistencia + reset; zoom 150 % y ventana 500 px (150 % y 100 %) sin desbordes; sidebar restaurada; persistencia tras reinicio real (serif + 110 %); UI en inglés tras reinicio; estado final limpio es/claro/defaults |
| `corepack pnpm package:win` | PASS: `Chris Agent Studio Setup 0.0.1.exe` regenerado con el código R0-UX.3 (sin firma, `CAS_SIGN=0`) |
| `verify:fuses` | PASS: 6/6 |
| `verify:packaged` | PASS: 10/10 (tema vía modal t-light→t-dark incluido) |
| `pnpm install --frozen-lockfile` | PASS: lockfile al día; políticas de supply chain OK |

### Documentación actualizada en este cambio

- `docs/desarrollo/R0-UX-3.md` (nuevo): decisiones R0-UX.3-D1…D9, implementación por área, evidencia, detalle del arnés, índice de capturas, limitaciones y propuestas.
- `docs/desarrollo/capturas-r0-ux-3/` (nuevo): 11 PNG reales de la app empaquetada (dpr 1.75).
- `docs/diseno/DESIGN-SYSTEM.md`: nueva **sección 15** consolidando las revisiones de la app real (R0-UX · R0-UX.2 · R0-UX.3) — actualización autorizada explícitamente por Chris en esta etapa. Prototipos `claude-v1.html`/`claude-v2.html` y el resto de los archivos de diseño (NAVEGACION.md, CHANGELOG-V2.md, IDENTIDAD-VISUAL.md, referencias/) sin modificar (mtimes originales verificados).
- Sin ADR nuevo: la revisión no añade canales IPC ni toca contratos (puramente renderer); decisiones registradas en `R0-UX-3.md` y en DESIGN-SYSTEM §15.

### Limitaciones registradas (R0-UX.3)

- Capturas sin inspección visual por este agente (verificación programática); revisión visual pendiente en la prueba manual de Chris.
- Arnés temporal fuera del repo; validación en una sola pantalla (2195×1235 DIP @175 %); eventos sintéticos vía CDP.
- Caso extremo ventana 500 px + zoom 150 % (333 px CSS): segmentos en dos líneas (decisión D6); el `<select>` de categorías es el control nativo del sistema.
- Detalle completo en `docs/desarrollo/R0-UX-3.md` §Limitaciones.

## Cierre definitivo de R0 — aprobado por Chris y primer commit local (2026-12-10)

Chris realizó la prueba manual de la aplicación instalada (código R0-UX.3): **resultado satisfactorio**. **Aprobó definitivamente R0, incluyendo R0-UX, R0-UX.2 y R0-UX.3**, y autorizó preparar y realizar el primer commit local del proyecto.

### Registro del cierre (hecho verificado)

- **Aprobación**: R0 + R0-UX + R0-UX.2 + R0-UX.3 aprobados definitivamente por el propietario (2026-12-10). Validación manual satisfactoria del instalador NSIS 0.0.1 y de la aplicación real. Versión inicial: **0.0.1**.
- **Documentación de cierre actualizada en este cambio**: `README.md` (estado/estructura), `docs/arquitectura/ROADMAP.md` (R0 marcado COMPLETADO Y APROBADO; R1 pendiente de autorización), `docs/arquitectura/HANDOFF.md` (estado actual, D-16 resuelto, alcance R0 ejecutado), `docs/arquitectura/R0-INFORME.md` (aprobación, resultados finales, limitaciones diferidas), este archivo. Prototipos históricos V1/V2.2: sin modificar.
- **Auditoría previa al commit**: raíz efectiva del repo `C:/Users/viole/source/repos/chris-agent-studio`; rama `main`; sin commits previos; sin remotos; identidad Git presente (config global existente, no modificada); `.gitignore` efectivo (núcleo, `node_modules/`, `out/`, `release/`, `dist/`, `*.tsbuildinfo`, `test-results/`, BD locales, secretos y artefactos excluidos; ninguna copia del núcleo entra al commit).
- **Integridad del núcleo re-verificada en el cierre**: 70/70 archivos SHA-256 en `D:\IA\Basalt-Coding-Test\agent-orchestrator` y en la copia interna; diffs 0 vs inventario de auditoría, vs hashes «antes» de R0.1 y entre ambas copias. Copias intactas.
- **Revisión de contenido del commit**: sin secretos (escaneo de patrones: 0 coincidencias), sin archivos innecesariamente grandes (único >300 KB: prototipo histórico `claude-v2.html`, intencional), binarios solo recursos de diseño/evidencia documentados (PNG/WebP/SVG). Capturas de evidencia de R0 conservadas (no contienen información sensible). No se eliminó ningún archivo físico para lograr ignorados.
- **Validaciones finales ejecutadas en el cierre** (contra el árbol final): `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test:e2e`, `pnpm format:check`, `verify:fuses`, `verify:packaged` — resultados en la tabla de abajo y en los informes de etapa. El instalador vigente corresponde a la implementación aprobada (sin cambios de producto posteriores: **no se regeneró**).
- **Primer commit local**: único commit inicial en `main`, mensaje `feat: initialize Chris Agent Studio desktop foundation (R0)` (autorizado por Chris; sin coautorías). El hash completo se registra en el informe de sesión de cierre (no puede incluirse en el propio commit). Sin remotos, sin push, sin tags, sin ramas adicionales.
- **Diferido a etapas posteriores** (registrado, no iniciado): R1 chat utilizable (fuente de respuesta / ancho de conversación); R9 fuente/tamaño de código en la UI; categorías futuras de Configuración; icono de app/instalador y poda de prebuilds (R14/distribución); firma de código (D-08/ADR-027); repositorio privado en GitHub (publicación posterior autorizada por Chris como objetivo, aún sin ejecución).

### Validaciones finales del cierre

| Prueba | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | PASS |
| `pnpm check` (lint + typecheck + deps + licencias + unit) | PASS — 158 passed / 1 skipped (24 archivos); deps 0 violaciones (63 módulos, 100 dependencias); 254 licencias, 0 no permitidas |
| `pnpm test:e2e` | PASS — 9 passed |
| `pnpm format:check` | PASS |
| `verify:fuses` | PASS — 6/6 |
| `verify:packaged` | PASS — 10/10 |
| Arnés CDP R0-UX.3 sobre la app empaquetada real | PASS — 41/41 (detalle en `R0-UX-3.md`) |
| Integridad del núcleo (ambas copias vs inventario) | PASS — diffs 0 (70/70 por copia) |

## Decisiones técnicas registradas

| ID | Decisión | Justificación |
|---|---|---|
| R0-D1 | pnpm vía corepack (sin instalación global) | Chris: solución reproducible que no modifique globalmente el equipo. `packageManager` en package.json raíz fija la versión. |
| R0-D2 | Branch `main` en git init | Convención estándar; sin commits aún. |
| R0-D3 | Bridge IPC con `MessagePortMain`: main reenvía entre dos `MessageChannelMain` (renderer↔preload y main↔core-host); core-host forkeado con `serviceName` | Implementa la topología aprobada (ADR-002/D-01) con la API real de Electron 45 (`MessagePortMain` es EventEmitter: `port.on('message')` + `port.start()`). |
| R0-D4 | Migraciones embebidas como constantes TS en `@cas/persistence` | → **ADR-036** (funciona en asar, tipado, sin dependencias externas; probado con `migrator.test.ts`). |
| R0-D5 | Configuración de pnpm 12 en `pnpm-workspace.yaml` (`allowBuilds`, `nodeLinker: hoisted`, `minimumReleaseAgeExclude`); `.npmrc` solo `engine-strict` | pnpm 12 ignora `node-linker` en `.npmrc` (verificado empíricamente); hoisted es la intención del repo para electron-builder/nativos. |
| R0-D6 | Binario de Electron bajo demanda (electron ≥42, RFC #22): sin postinstall; primer uso lo descarga o `install-electron` | Mechanismo oficial verificado dos veces; no hay paso manual no documentado. |
| R0-D7 | Excepción de licencia específica caniuse-lite+CC-BY-4.0 (`PACKAGE_EXCEPTIONS`) | Aprobada por Chris 2026-12-10 con condiciones: dev-only, no distribuida, atribución conservada, reevaluar si R0.7 la distribuye. |
| R0-D8 | dependency-cruiser v18 con `parser: 'tsc'` y reglas por paquete | El parser por defecto (acorn) pierde imports core en `.ts` y debilita las reglas; verificado con probes. |
| R0-D9 | `userData` fijado a `%APPDATA%\<productName>` salvo switch `--user-data-dir` | `setName` no alcanza en ejecuciones de script suelto; el switch preserva el aislamiento de E2E. Verificado empíricamente. |
| R0-D10 | `casBridge` con API proxyada (`connect/send/onMessage/close`), puerto solo en el isolated world del preload | `contextBridge` no puede transferir `MessagePort` al main world (verificado). → **ADR-037**. |
| R0-D11 | UI empaquetada servida por protocolo propio `app://` con CSP estricta en `protocol.handle`; `CSP_DEV` solo para orígenes del servidor Vite | La CSP inyectada no aplica a `file://` (SEGURIDAD.md §4: «protocolo propio app://; CSP estricta»). |
| R0-D12 | Puerta `CAS_DEBUG_PORT` solo en dev (`!app.isPackaged`) para smoke tests automatizados vía CDP | Diagnóstico reproducible del modo desarrollo; inaccesible en la app empaquetada. |
| R0-D13 | Renderer consume `@cas/*` desde fuente TS (alias Vite), no desde `dist` CJS | Vite sirve los paquetes linkeados como ESM crudo y los named imports de `dist` CJS rompen en dev; el alias además mejoró el tree-shaking de producción (bundle renderer 1.644→834 kB). |
| R0-D14 | Ventana sin marco + `titleBarOverlay` nativo + IPC `cas:window-set-chrome` + superficie mínima `casWindow.setTheme` en el preload | Diseño V2.2 (DESIGN-SYSTEM §13/§14) exige controles nativos de ventana; el renderer no puede tocar el chrome sin Node. → **ADR-038**. |
| R0-D15 | Config de empaquetado en `apps/desktop/electron-builder.yml`: NSIS por usuario, `npmRebuild: false`, `asarUnpack: **/*.node`, `files: out/** + package.json`, `electronFuses` de SEGURIDAD §4, appId `dev.chrisagentstudio.desktop`; `electron` fijado a versión exacta 45.7.0 | ADR-010/D-06 (NSIS por usuario) + HANDOFF §4.3.6 (NSIS sin firma + Fuses). Prebuilds NAPI evitan node-gyp/Visual Studio; electron-builder exige versión exacta de Electron. |
| R0-D16 | Wrapper `tools/scripts/package-win.mjs`: shim `pnpm` local (corepack) para el collector de electron-builder + convención `CAS_SIGN` (sin firma salvo `CAS_SIGN=1`) | pnpm no está en PATH (R0-D1/corepack) y el collector ejecuta `pnpm list --prod --json` vía PowerShell; el shim vive en `node_modules/.cas-tooling/bin` (gitignored, regenerado) sin modificar el entorno global. |
| R0-D17 | Zoom de aplicación vía canal IPC `cas:window-set-zoom` + `casWindow.setZoom` (R0-UX.2) | El zoom de página (`webContents.setZoomFactor`) es del proceso main y el renderer no puede tocarlo sin Node (SEGURIDAD.md). → **ADR-039** (misma forma mínima que ADR-038; valor revalidado en main contra el esquema del protocolo). Decisiones de la revisión: `docs/desarrollo/R0-UX-2.md`. |

## Pruebas ejecutadas (histórico)

| Prueba | Resultado |
|---|---|
| Hashes SHA-256 ambas copias del núcleo vs inventario auditoría | PASS (70/70 en las dos, diffs vacíos) — recalculado al cierre de R0.7 (diff 0 también vs «antes» de R0.1) |
| `git check-ignore` de rutas protegidas | PASS |
| Tabla de evidencia de R0.2 | Ver sección R0.2 (todas PASS) |
| Tablas de evidencia de R0.3–R0.7 | Ver secciones correspondientes (todas PASS) |
| Tabla de evidencia de R0-UX | Ver sección R0-UX (todas PASS) |
| Tabla de evidencia de R0-UX.2 | Ver sección R0-UX.2 (todas PASS) |
| Tabla de evidencia de R0-UX.3 | Ver sección R0-UX.3 (todas PASS) |

## Problemas pendientes / riesgos

- Ninguno bloqueante para R0 (etapa cerrada).
- ABI de better-sqlite3 en `utilityProcess` de Electron: **resuelto en desarrollo y empaquetado** (R0.3 + R0.6: prebuild NAPI win32-x64 operativo; D-03 confirmado en R0-INFORME §1). El fallback `node:sqlite` existe como plan B (condición D-03); PV-01 (disponibilidad de `node:sqlite` en el Node interno de Electron 45) no se requirió — pendiente no bloqueante.
- CSP vía `onHeadersReceived`: **resuelto en R0.4** con protocolo propio `app://` + `CSP_PROD` por respuesta (R0-D11); validado empaquetado (E2E seguridad + verificación empaquetada).
- Espacio en C:: ~33 GB libres tras el empaquetado (release ≈ 526 MB). Sin riesgo.
- Diferidos a etapas futuras (registrados en R0-INFORME §5): iconos de app/instalador, poda de prebuilds no-win32-x64, firma de código (D-08/ADR-027), PathGuard completo (R3), `ProcessSupervisor` con Job Objects para procesos N2 (R3), endurecimiento de `style-src` y navegación `about:blank` (R1+ con contenido no confiable).

## Próxima acción concreta

**R0 aprobado definitivamente por Chris (2026-12-10) y primer commit local realizado en `main`.** Se esperan nuevas instrucciones. R1 no inicia sin autorización explícita. Si se autoriza R1, retomar desde `docs/arquitectura/ROADMAP.md` y `docs/arquitectura/HANDOFF.md`; el punto de entrada técnico es el bridge `casBridge` (ADR-037) y la cáscara R0.5/R0-UX/R0-UX.2/R0-UX.3 (rutas/modos en `routes.ts`, shell en `App.tsx`, apariencia en `appearance.ts`, modal de configuración en `SettingsModal.tsx` + `settingsCategories.ts`, contratos de preferencias ya persistidos en `@cas/protocol`).

## Criterios de aceptación de R0 (estado)

| # | Criterio | Estado |
|---|---|---|
| 1 | `pnpm install && pnpm check` verde en PowerShell 5.1 | **PASS** (verificado 2026-12-10, layout hoisted; reinstalación en fría y `--frozen-lockfile` incluidas; re-verificado al cierre de R0.7) |
| 2 | App de desarrollo y empaquetada abren, muestran la cáscara/interfaz y conservan un dato tras reiniciar | **PASS** (dev: E2E 6/6 + smoke CDP; empaquetada: `verify:packaged` 10/10 en win-unpacked y en la app instalada por NSIS, con persistencia tras reinicio) |
| 3 | Informe con D-01/D-03 confirmadas o sustituidas por ADR (R0-INFORME.md) | **PASS** (`docs/arquitectura/R0-INFORME.md`: ambas confirmadas, sin sustituciones) |
| 4 | `docs/diseno/` y `agent-orchestrator/` intactos (hashes antes/después) | **PASS** (70/70 en ambas copias; diff 0 vs inventario y vs hashes «antes» de R0.1). `docs/diseno/` solo lectura en R0…R0-UX.2; en R0-UX.3 Chris autorizó expresamente actualizar la documentación vigente del Design System: única modificación `DESIGN-SYSTEM.md` (sección 15 de consolidación); prototipos V1/V2.2 y el resto de los archivos de diseño sin modificar (mtimes originales verificados el 2026-12-10) |
| 5 | Interfaz real R0.5 (sidebar, header 46px, bienvenida, temas, i18n es/en) | **PASS** (R0.5: geometría verificada vía CDP, temas persisten, e2e 6/6) |
| 6 | Empaquetado NSIS sin firma + Fuses | **PASS** (R0.6: Setup 0.0.1.exe 125.8 MB; fuses 6/6 verificados; instalador probado install→verify→uninstall) |
| 7 | Spikes/validaciones registrados individualmente | **PASS** (este archivo por bloque + R0-INFORME.md §2; sin spikes separados: las validaciones son integrated checks reproducibles vía `verify:fuses`/`verify:packaged`) |