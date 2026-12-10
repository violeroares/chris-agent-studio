# R0 — Informe de etapa (informe breve, HANDOFF §4.3.7)

Fecha: 2026-12-10. Estado: **R0 completado y aprobado definitivamente por Chris (2026-12-10)**, incluyendo las revisiones de diseño R0-UX, R0-UX.2 y R0-UX.3. Validación manual satisfactoria del instalador y de la aplicación real. Versión inicial **0.0.1**. Detalle de proceso y evidencia por bloque: `docs/desarrollo/R0-PROGRESO.md`.

## 1. Decisiones técnicas pendientes de R0 (ROADMAP: «informe breve de D-01/D-03»)

- **D-01 — Core Host en `utilityProcess`: CONFIRMADO.** Topología implementada (ADR-002): `main` delgado forkea el Core Host con `serviceName: 'cas-core-host'` después de `app.whenReady()` (verificado: `utilityProcess.fork` falla antes de ready). Bridge con dos `MessageChannelMain` (R0-D3) y `casBridge` proxyado (ADR-037). Validado en desarrollo (R0.3) **y en la app empaquetada** (R0.6: el Core Host empaquetado crea `studio.db` y responde `settings.get/set`).
- **D-03 — better-sqlite3: CONFIRMADO (sin sustitución).** El prebuild NAPI (`win32-x64.node`) carga y opera dentro de `utilityProcess` de Electron 45 en desarrollo y empaquetado (asar con el `.node` desempaquetado vía `asarUnpack`, MODELO-DATOS.md §1). Riesgo RG-02 cerrado para el alcance R0. El fallback `node:sqlite` (ADR-003) queda implementado y testeado como plan B; no fue necesario. La disponibilidad de `node:sqlite` en el Node interno de Electron 45 (PV-01) no se requirió y queda registrada como pendiente no bloqueante.

## 2. Validaciones integradas (ROADMAP R0)

| Validación | Resultado |
|---|---|
| Módulo nativo en `utilityProcess` (desarrollo) | PASS (R0.3: backend `better-sqlite3` operativo, migración + settings end-to-end) |
| Módulo nativo en `utilityProcess` (empaquetado) | PASS (`studio.db` de 4096 bytes creado por el Core Host empaquetado; round-trip de tema) |
| Arranque (empaquetado, win-unpacked y app instalada por NSIS) | PASS: 323–369 ms hasta el page target `app://` vía CDP; `status=ready` con «Chris Agent Studio v0.0.1 · protocol 1» |
| Memoria en reposo (informal) | PASS: 5 procesos, ~437–442 MB de working set total; heap del renderer 3.9 MB |
| Terminación de árbol de procesos (comando de prueba) | PASS: matar el proceso principal (TerminateProcess sin `/T`) deja 5 → 0 procesos (job object de Electron para sus hijos). El `ProcessSupervisor` con Job Objects para procesos N2 externos es R3 (SEGURIDAD.md §78) |
| Persistencia tras reinicio (criterio de aceptación) | PASS en desarrollo (E2E) y en la app empaquetada/instalada (verificación automatizada) |
| Fuses (SEGURIDAD.md §4, PV-03) | PASS 6/6 verificados sobre el binario empaquetado (`tools/scripts/verify-fuses.mjs`, @electron/fuses 2.1.3): `RunAsNode=false`, `EnableCookieEncryption=true`, `EnableNodeOptionsEnvironmentVariable=false`, `EnableNodeCliInspectArguments=false`, `EnableEmbeddedAsarIntegrityValidation=true` (integridad asar embebida por electron-builder/resedit), `OnlyLoadAppFromAsar=true` |
| CSP y hardening empaquetado | PASS (R0.4): protocolo propio `app://` con `CSP_PROD` por respuesta; popups/navegaciones/permisos denegados; `contextIsolation`+`sandbox`, sin `nodeIntegration` |
| caniuse-lite no distribuido (condición R0-D7) | PASS: 0 coincidencias en las 1049 rutas del asar (win-unpacked y app instalada); es transitiva dev-only (`pnpm why caniuse-lite --prod` vacío) |
| `.node` desempaquetados del asar | PASS: 8 prebuilds en `app.asar.unpacked` (ver `tools/scripts/verify-packaged.mjs`) |
| Instalador NSIS | PASS: instalación silenciosa por usuario (`/S /D=<dir>`) → app verificada 10/10 → desinstalación silenciosa → directorio, accesos directos de escritorio e inicio eliminados |

Herramientas de verificación agregadas en R0.6: `tools/scripts/package-win.mjs` (wrapper de empaquetado), `tools/scripts/verify-fuses.mjs`, `tools/scripts/verify-packaged.mjs` (scripts `verify:fuses` / `verify:packaged` en la raíz). Re-verificación en el cierre (build final R0-UX.3, 2026-12-10): `verify:fuses` 6/6 y `verify:packaged` 10/10 sobre el binario empaquetado; el instalador NSIS vigente corresponde a la implementación aprobada (no se regeneró: sin cambios de producto posteriores).

## 3. Empaquetado (ADR-010 / D-06)

- Configuración: `apps/desktop/electron-builder.yml` (R0-D15). NSIS por usuario (`oneClick: false`, `perMachine: false`), sin firma (`CAS_SIGN`≠1 desactiva la autodescuberta de certificados; R0-D16), `npmRebuild: false` (prebuilds; sin requerir Visual Studio), `asarUnpack: **/*.node`.
- Artefactos: `Chris Agent Studio Setup 0.0.1.exe` (125.8 MB, x64), `win-unpacked` (400.1 MB; asar 16.1 MB + unpacked 26.5 MB). `release/` excluido por `.gitignore`.
- electron-builder 26.18 detecta el workspace pnpm con `nodeLinker: hoisted` y recolecta solo dependencias de producción (@cas/*, better-sqlite3, zod, react, i18next…). El collector ejecuta `pnpm list --prod --json` a través de un shim `pnpm` local del repo (`node_modules/.cas-tooling/bin`, generado por el wrapper; R0-D16) porque pnpm no está instalado globalmente (R0-D1: corepack).
- `electron` queda fijado a versión exacta `45.7.0` en `apps/desktop/package.json` (requisito de electron-builder; el lockfile ya resolvía 45.7.0).
- La primera ejecución de empaquetado descarga recursos NSIS/7zip de electron-builder (cacheados en `%LOCALAPPDATA%\electron-builder` después).

## 4. Calidad y reproducibilidad (estado final de R0)

- `pnpm check` (lint + typecheck + deps:check + licenses:check + test): **EXIT 0**. Estado final tras las revisiones R0-UX/R0-UX.2/R0-UX.3: Tests **158 passed / 1 skipped (24 archivos)**; E2E **9 passed** (cierre R0.7: 98/1 y 6). `format:check`: EXIT 0.
- Dependencias: 0 violaciones (**63 módulos, 100 dependencias** cruiseadas; cierre R0.7: 56/83) con las reglas de ESTRUCTURA-REPOSITORIO §3 y la prueba negativa permanente (`tools/scripts/dependency-rules.test.mjs`).
- Licencias: 254 dependencias, 0 no permitidas; excepción específica caniuse-lite+CC-BY-4.0 documentada (R0-D7), condición de no-distribución verificada (§2).
- `pnpm install --frozen-lockfile`: EXIT 0 (re-ejecutado en el cierre). Binario de Electron bajo demanda (R0-D6, electron ≥42): sin paso manual no documentado.
- Integridad del núcleo (D-18/ADR-035): 70/70 archivos SHA-256 en ambas copias; diff 0 entre original, copia, inventario de auditoría y los hashes «antes» de R0.1 — **re-verificado en el cierre (2026-12-10): diffs 0**. Ninguna copia fue modificada; la copia interna queda excluida del repositorio por `.gitignore`.
- Git: repo en `main`; **primer commit local autorizado por Chris (2026-12-10)** con el mensaje `feat: initialize Chris Agent Studio desktop foundation (R0)`. Sin remotos, sin pushes, sin tags, sin ramas adicionales.

## 5. Limitaciones registradas (no bloqueantes)

1. Icono de la app/instalador: el icono por defecto de Electron (no hay pipeline de iconos en R0; los recursos de `docs/diseno/` son referencias de diseño). Definir iconos en la etapa de distribución (R14).
2. Se empaquetan los 8 prebuilds de better-sqlite3 (todas las plataformas; ~26.5 MB unpacked). Poda a win32-x64 en R14.
3. Sin firma de código: SmartScreen/marcas de agua en otras máquinas (D-08: firma por etapas; ADR-027).
4. Navegaciones `about:blank` iniciadas por script evaden `will-navigate` (comportamiento Chromium; R0.4). `style-src 'unsafe-inline'` se mantiene (React/Vite inyectan `<style>`); PathGuard completo (realpath/TOCTOU/N1) en R3.
5. La salida stdout del Core Host no llega a logs redirigidos bajo `Start-Process` (diagnóstico: `CAS_DEBUG_PORT` solo en desarrollo, R0-D12).
6. Alcance funcional R0 honesto: `Crear`/`Buscar` deshabilitados, secciones no-inicio con «próximamente». Ancho/plegado de la barra lateral persistidos desde R0-UX.2. Preferencias de apariencia persistidas con efecto visual diferido: fuente de respuesta / ancho de conversación → R1; fuente y tamaño de código → R9. Categorías futuras de Configuración no iniciadas (estructura lista: R0-UX.3-D4).
7. La verificación de la app empaquetada usa `--remote-debugging-port` como switch de Chromium (la app nunca lo habilita sola empaquetada) y un `--user-data-dir` temporal aislado.

## 6. Criterios de aceptación de R0 (ROADMAP)

| Criterio | Estado |
|---|---|
| `pnpm install && pnpm check` verde en PowerShell 5.1 | **PASS** (hoisted; reinstalación en fría y `--frozen-lockfile` incluidas) |
| App de desarrollo y app empaquetada abren, muestran la cáscara y conservan un dato tras reiniciar | **PASS** (E2E dev 6/6; verificación empaquetada 10/10 en win-unpacked y en la app instalada por NSIS) |
| Informe breve de D-01/D-03 (confirmar o ADR sustitutivo) | **PASS** (este informe: ambas confirmadas, sin sustituciones) |
| `docs/diseno/` y `agent-orchestrator/` intactos | **PASS** (hashes §4) |

**R0 queda completado y aprobado definitivamente por Chris (2026-12-10):** prueba manual satisfactoria del instalador y la aplicación real (código R0-UX.3, versión 0.0.1); primer commit local en `main` autorizado. Remotos, pushes, tags, releases, ramas adicionales y GitHub: no autorizados. **R1 no inicia sin aprobación explícita de Chris.**
