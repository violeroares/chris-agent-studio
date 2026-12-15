# AGENTS.md — Chris Agent Studio

Instrucciones para cualquier agente (Claude, Qwen4 vía OpenCode u otro) que trabaje en este repositorio.
Origen: `docs/arquitectura/AGENTS-PROPUESTA.md` (aprobado al abrir R0) + decisiones tomadas durante la implementación.

## Producto

Aplicación Windows Desktop (Electron + React + Vite + TypeScript + Node + SQLite) para trabajar con agentes de IA locales y cloud. Documentación de arquitectura en `docs/arquitectura/` — **léela antes de cambiar algo estructural**. Empieza por `docs/arquitectura/HANDOFF.md` y `docs/desarrollo/R0-PROGRESO.md`.

## Reglas de proceso

1. Trabajo por etapas (R0…R19 con hitos H1, H2 y V1; ver `docs/arquitectura/ROADMAP.md`). Las etapas E0…E6 pertenecen al núcleo experimental, no a este repositorio. No empieces una etapa sin aprobación explícita de Chris.
2. Una tarea = un objetivo acotado con criterios de aceptación. Si el alcance crece, detente y pregunta.
3. Entregas pequeñas y ejecutables: cada cambio deja la app abriendo y funcionando. Evita la sobreingeniería; decide lo no bloqueante con pruebas y regístralo como ADR breve.
4. Actualiza la documentación de `docs/arquitectura/` en el mismo cambio que el código que la afecta.
5. Nunca crees commits, ramas remotas, releases ni publiques nada sin que Chris lo pida.
6. No modifiques `docs/diseno/` (hilo de diseño) ni el núcleo experimental: ni el original (`D:\IA\Basalt-Coding-Test\agent-orchestrator`) ni su copia local `agent-orchestrator/` (excluida del repositorio por `.gitignore`). No los modifiques ni los elimines. Consulta la copia para componentes de producto cuando haga falta. Para ejecución de agentes rige Pi SDK FIRST.
7. No uses credenciales reales en código, pruebas ni fixtures. Las pruebas `@live` solo las ejecuta Chris.
8. Diferencia en tus informes: hecho verificado, decisión aprobada, propuesta y pendiente.

## Reglas de arquitectura

### Pi SDK FIRST

1. El SDK oficial de Pi de la versión instalada es siempre la primera opción para ejecutar agentes.
2. Reutiliza las APIs públicas de Pi y sus ejemplos. No reimplementes las funciones que Pi ya proporciona, incluidos el ciclo de ejecución, el contexto, la compactación y la finalización.
3. Conserva el comportamiento nativo de Pi y respeta las capacidades y la configuración real del modelo.
4. Cualquier restricción adicional requiere una necesidad demostrada y la aprobación explícita de Chris.
5. CAS es la plataforma de producto. Gestiona la orquestación, los permisos, el aislamiento, la concurrencia configurable, la persistencia, la observabilidad y la interfaz. Pi es su único motor de ejecución.

- Dependencias permitidas: ver `docs/arquitectura/ESTRUCTURA-REPOSITORIO.md §3`. `pnpm deps:check` las verifica.
- `@cas/core` no importa `electron` ni módulos de E/S de Node; usa puertos.
- Solo `apps/desktop` importa `electron`.
- Todo dato que cruza procesos o paquetes tiene tipo y esquema Zod en `@cas/protocol`.
- Errores tipados (`CasErrorCode`); nada de `throw "texto"`.
- Toda operación larga acepta `AbortSignal`.
- Decisiones estructurales nuevas → ADR en `docs/arquitectura/DECISIONES-TECNICAS.md`.

## Seguridad (no negociable)

- `contextIsolation`, `sandbox`, sin `nodeIntegration`; el preload solo expone las superficies mínimas `casBridge` (`connect/send/onMessage/onDisconnected/close`, ADR-037 + H03) y `casWindow.setTheme/setZoom` (ADR-038/ADR-039); todo límite IPC valida el documento emisor (ADR-040).
- Los permisos se aplican en `PolicyEngine`, nunca mediante instrucciones al modelo.
- Rutas siempre canonizadas y validadas contra las carpetas concedidas.
- Secretos solo por `SecretStore`/`SecretBroker` (main, `safeStorage` asíncrono); nunca en logs, eventos ni renderer.
- Integraciones con proveedores solo por vías oficiales (ver `PROVEEDORES-Y-MOTORES.md`). Nunca leas credenciales de otras aplicaciones ni modifiques la configuración de agentes externos (OpenCode, Codex, Claude Code). Ejecutar un CLI oficial no autoriza por sí solo su modo de autenticación (ver `INTEGRACIONES-AGENTES-EXTERNOS.md`).
- Clasifica toda ejecución como N1 (herramienta de la app) o N2 (proceso con permisos del usuario). Nunca describas N2 como sandbox.
- Toda aprobación se liga al `operationDigest` de la operación exacta.
- Todo proceso hijo se lanza con `ProcessSupervisor` (Job Object) y límites.
- Nunca detengas un motor externo ni un proceso que la app no lanzó.
- `safeStorage` solo en `main` (SecretBroker, API asíncrona).

## Calidad

- TypeScript estricto (5.9.3 fijado; `typescript-eslint` actual no soporta TS 7). Sin `any` en contratos públicos.
- Pruebas para todo comportamiento nuevo, incluidas ramas de error, cancelación y recuperación cuando apliquen.
- Adaptadores nuevos deben pasar la suite de contrato de `@cas/testing`.
- Antes de entregar: `pnpm check` verde. Indica qué ejecutaste y el resultado real; si algo falla, dilo.
- La verificación final de una etapa la hace un agente distinto del que implementó.

## Estilo

- Scripts del repositorio en Node (`.mjs`), compatibles con Windows PowerShell 5.1 (sin sintaxis de PowerShell 7).
- Rutas siempre vía `StorageManager` (cuando exista); nunca rutas fijas de datos.
- Código, identificadores y comentarios en inglés; documentación de producto en español; textos de UI solo en archivos de i18n (es, en).
- Commits (cuando Chris los autorice): Conventional Commits.

## Diseño UI/UX

- **Claude Desktop como referencia visual:** los tamaños de los iconos deben ser iguales a los de Claude Desktop. También deben respetarse sus proporciones, áreas de interacción, márgenes, separación, alineación y consistencia visual. Reutilizar estilos y componentes compartidos, evitando tamaños arbitrarios o diferentes para controles equivalentes. Esta regla se aplica a todas las futuras implementaciones y correcciones visuales de CAS, no solamente a un espacio puntual.

## Recursos gráficos

- Fuente única: `docs/diseno/recursos-graficos/` (`manifest.json` + SVG oficiales, Icon System 1.0.0). Prohibido redibujar o sustituir recursos oficiales y no empaquetar catálogos, históricos ni alternativas.
- La app nunca lee `docs/` en runtime ni en build: `pnpm graphics:generate` (`tools/scripts/generate-graphics.mjs`) genera `apps/desktop/src/renderer/src/components/{icons,illustrations}.generated.ts` (con Prettier aplicado) y copia el `.ico` oficial a `apps/desktop/build/icon.ico`. Los generados se versionan y nunca se editan a mano; tras tocar recursos: regenerar y `pnpm graphics:check` (integrado en `pnpm check`).
- Iconos: solo nombres vigentes del tipo `IconName` (102). Los alias obsoletos (`memory`, `puzzle`, `work`) y el reservado (`inbox`) no se usan ni se envían. Un nombre desconocido lanza en desarrollo/pruebas; en producción se registra el error y se pinta un `<svg>` vacío con `data-icon-missing` — sin fallback silencioso.
- Identidad Windows: `app.setAppUserModelId('dev.chrisagentstudio.desktop')` en main; icono de ventana solo en desarrollo (`build/icon.ico`); `electron-builder.yml` usa `buildResources`/`win.icon`/`nsis.*Icon` con el `.ico` oficial. `verify-packaged.mjs` exige que el asar excluya `docs/` y recursos gráficos.

## Entorno y comandos

- Windows x64, PowerShell 5.1. Node >= 24. pnpm se ejecuta vía corepack (no instalar globalmente): si `pnpm` no está en el PATH, usar `corepack pnpm <cmd>` (requiere `packageManager` en la raíz; primera vez: `$env:COREPACK_ENABLE_DOWNLOAD_PROMPT=0`).
- `pnpm install` — dependencias (verificar con `pnpm install --frozen-lockfile`).
- `pnpm check` — graphics:check + lint + typecheck + reglas de dependencias + licencias + pruebas unitarias.
- `pnpm dev` — app en desarrollo (Electron + Vite + Core Host en `utilityProcess`).
- `pnpm test` — pruebas unitarias/integración (Vitest). `pnpm test:e2e` — E2E (Playwright/Electron sobre la app compilada).
- `pnpm build` — paquetes + app. `pnpm package:win` — instalador NSIS sin firma (`CAS_SIGN=0` por defecto).
- El Core Host se construye con el pipeline de `apps/desktop` (electron-vite); tras cambiar `packages/*` ejecutar de nuevo `pnpm build:packages`.
- Electron (>= 42) no descarga el binario en `postinstall`: se obtiene bajo demanda en el primer uso del paquete/bin (`require('electron')`, `pnpm dev`) o explícitamente con `pnpm exec install-electron`. No es un paso manual obligatorio; si falla la primera ejecución por falta de red, reintentar o usar el bin explícito.

### Verificación con procesos desatendidos (entornos que interrumpen procesos largos)

Algunos entornos de agente cortan los procesos que duran más de unos segundos: la llamada directa devuelve salida vacía y código 1 (incluso `Start-Sleep` o lecturas posteriores en el mismo comando), y `pnpm`/corepack y `npx` no producen salida. No reintentar la llamada directa: ir directo al patrón desatendido, verificado el 2026-12-15 para typecheck, Vitest, ESLint y Prettier:

1. **Lanzar desatendido con redirección, sin `-Wait`** (esperar también se corta). Los bins se invocan con `node` directamente:
   ```powershell
   $casCheck = Start-Process node -ArgumentList 'node_modules\typescript\bin\tsc','--noEmit','-p','apps\desktop\tsconfig.web.json' -RedirectStandardOutput tsc-web.log -RedirectStandardError tsc-web-err.log -WindowStyle Hidden -PassThru
   node node_modules\vitest\vitest.mjs run <ficheros>
   node node_modules\eslint\bin\eslint.js <ficheros>
   node node_modules\prettier\bin\prettier.cjs --check <ficheros>
   ```
2. **Sondear con comandos rápidos** (nunca `Start-Sleep` dentro del comando que sondea): tamaño y contenido de los logs; `Get-Process node` indica cuándo terminó (comparar por hora de inicio: puede haber procesos node legítimos del usuario).
3. **Verificar el resultado**: en la misma sesión, consultar `$casCheck.HasExited` y, cuando termine, `$casCheck.ExitCode`. Si el sondeo ocurre en otra sesión, el lanzador debe guardar el código de salida del comando en un archivo de estado. Solo un código de salida comprobado igual a `0` confirma que pasó. Los logs vacíos no garantizan éxito, y los logs con contenido también pueden incluir diagnósticos informativos. Si no se registró el código de salida, el resultado queda sin verificar.
4. **Acotar lo pesado**: `tsc -b tsconfig.pkg.json` (monorepo entero) fue interrumpido por memoria; por ámbito sí entra (`tsc -b packages/<p>/tsconfig.json`, `tsc --noEmit -p apps/desktop/tsconfig.node.json`, `-p tsconfig.web.json`, `-p tsconfig.tests.json`). Lanzar un proceso pesado a la vez.
5. **Limpiar**: borrar al final los logs creados; no dejar procesos huérfanos ni ficheros temporales en el árbol (comprobar con `git status`).

Notas: los tsconfig por paquete excluyen `*.test.ts` — las pruebas de `packages/*` se typecheckean con `tsconfig.tests.json` y las de desktop con sus `tsconfig.node/web.json`. Vitest resuelve `@cas/*` desde fuente (alias en `vitest.config.mts`), así que para probar no hace falta reconstruir dists; para el bundle del Core Host sí (ver `build:packages` arriba).
