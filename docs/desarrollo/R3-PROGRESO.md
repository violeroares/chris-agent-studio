# R3 — Herramientas y permisos/aprobaciones: progreso e implementación

Rama: `feat/r3-tools-permissions`, creada desde `main` = `7f50a54`. **Sin commit, push ni merge**: Chris debe aprobar R3 antes.
Alcance: `ROADMAP.md` §R3. Este documento es el punto de recuperación tras una compactación de contexto: antes de repetir tareas, verificar el estado real de los archivos.

## Estado de cierre (2026-12-11)

- **Aceptación funcional manual: APROBADA por Chris** con la aplicación real y el proveedor Basalt Local con Qwen4-35B-A3B. Verificó: listado, lectura y búsqueda; creación y edición; solicitudes de aprobación; puntos de restauración y recuperación del original; comandos reales; bloqueo de lectura fuera de las carpetas y de `.env`; denegación por el usuario; instrucciones maliciosas tratadas como datos no confiables; aprobación especial de comandos destructivos; cancelación de comandos (comprobada con PowerShell que el proceso ya no existe); reglas (crear, aplicar, revocar), temporales y permanentes, y su persistencia tras reiniciar y en conversaciones nuevas del proyecto; recuperación tras cierre inesperado y nueva aprobación al reanudar una operación interrumpida; contenido y existencia de los archivos verificados externamente. **No se repite.** Esto no equivale a una auditoría integral de seguridad.
- **Correcciones UX de cierre (UX-01…UX-07)**: ver «Correcciones UX de cierre» abajo y `docs/diseno/DESIGN-SYSTEM.md` §18. No tocan `PolicyEngine`, `PathGuard`, permisos, ejecución ni restauración.
- **Verificación independiente**: AGENTS.md exige que la verificación final de una etapa la haga un agente distinto del que implementó. **Aún no se ha realizado**; todo lo registrado aquí es verificación propia (automática) más la aceptación manual de Chris. Decisión de Chris (2026-12-11): se realizará mediante **Codex** antes de integrar a `main`.

**Precaución**: nunca ejecutar la app de R3 contra el perfil instalado (la migración `0011` modificaría su base) ni contra `.acceptance/profile` (R2). Toda ejecución usa un perfil temporal (`--user-data-dir`); `tools/scripts/r3-acceptance.mjs` lo hace por ti.

## Fuera de alcance (etapas posteriores)

Agentes externos (R4), coordinador/hilos/equipos (R5), ejecución paralela (R6), MCP, conectores, habilidades y complementos (R9 en adelante), red/navegador/control del equipo, Job Objects y revalidación por handle (R14, PV-16), aislamiento N3.

## Qué se implementó (hecho verificado)

| Área | Resultado |
|---|---|
| Contratos | `@cas/protocol`: `ToolDefinition`, DTOs de llamadas, aprobaciones, reglas, diario y puntos de control; métodos y eventos nuevos; `toolPolicy` por agente; sección `tools` del contexto. |
| Paquete `@cas/tools` | `PathGuard`, `fs.list`, `fs.read_file`, `fs.search`, `fs.write_file`, `fs.edit` (N1), `terminal.run` (N2), clasificador de comandos, `ProcessSupervisor`, puntos de control. |
| Núcleo (`@cas/core`) | `PolicyEngine`, `ToolHost`, `PermissionRules`, `operationDigest`/forma canónica, enmarcado de resultados, puertos; bucle de herramientas en `ConversationRuntime`. |
| Proveedores | Llamadas a herramientas en `openai-compatible`, `openai` y `anthropic`; capacidad por modelo (`unknown` hasta que el usuario lo activa). |
| Persistencia | Migración `0011_r3_tools_permissions` y repositorios. |
| Core Host / main | `tools-service.ts` (composición y manejadores), confirmación nativa para elevar a escritura (`write-confirm.ts` + diálogo en `main`), recuperación al arrancar. |
| Interfaz | Grupo de herramientas y tarjeta de aprobación en el chat, página Aprobaciones real (pendientes, reglas, matriz con carpetas reales, historial y restauración), página Herramientas con el registro, política de herramientas por agente, interruptor por modelo, fila `tools` en «Contexto y uso», punto de pendientes en «Más». |

## Decisiones (no bloqueantes) — ADR-054…064

- **R3-D1** Paquete `@cas/tools` separado; el núcleo recibe las herramientas por inyección (ADR-054).
- **R3-D2** Política por defecto «preguntar», incluso lecturas; reglas solo del usuario (ADR-055). Carpeta asociada = lectura, no autorización.
- **R3-D3** Aprobación de un solo uso ligada a `operationDigest`, 10 min (ADR-056).
- **R3-D4** Diario de intención/resultado; solo N1 se reconcilia (ADR-057).
- **R3-D5** Punto de control antes de cada escritura; sin él no se escribe (ADR-058).
- **R3-D6** Terminal N2 sin contención, dicho en la interfaz (ADR-059).
- **R3-D7** Búsqueda literal en JavaScript, sin ripgrep (ADR-060, cierra PV-12).
- **R3-D8** Herramientas solo a modelos con soporte conocido o activado por el usuario (ADR-061).
- **R3-D9** Resultados enmarcados como datos no confiables (ADR-062).
- **R3-D10** Elevar a escritura exige diálogo nativo (ADR-063).
- **R3-D11** Bucle con 25 rondas y 8 llamadas por ronda como máximo (ADR-064).

## Contradicciones resueltas por precedencia

- `SEGURIDAD.md` §5 pide revalidar sobre el handle abierto: Node no lo permite en Windows → revalidación por ruta + escritura atómica + `expectedSha256`; residual documentado (SEGURIDAD §15).
- `SEGURIDAD.md` §7 pide Job Objects: no disponibles sin módulo nativo → `taskkill /T /F`; residual documentado (ADR-059, PV-16 parcial).
- `SEGURIDAD.md` §10 nombra `operation_journal`; `MODELO-DATOS.md` §3 nombra `tool_calls` con otras columnas: prevalece el esquema real de la migración `0011`.

## Registro de validación (2026-12-11)

| Comprobación | Resultado |
|---|---|
| `corepack pnpm check` (graphics:check, lint, typecheck, deps:check, licenses:check, pruebas) | **Verde** (ejecución final): 97 archivos, 1.195 pruebas (1 omitida), tras las correcciones UX. |
| `corepack pnpm build` | Verde (ejecución final) (paquetes + app; `@cas/tools` queda en el bundle del Core Host). |
| `corepack pnpm test:e2e` | Verde: 46 pruebas (1 omitida: captura comparable previa), incluidas 6 de R3 en `e2e/tools.test.ts` (la sexta comprueba el ancho de Conversaciones/Detalles en claro y oscuro) con perfil y carpeta temporales y proveedor simulado. |
| Pruebas negativas de seguridad | `tool-host-security.test.ts` (16), `tools-integration.test.ts` (15), `packages/tools` (path-guard, clasificador, terminal, puntos de control), `policy-engine.test.ts`, `canonical.test.ts`, `tools-ui.test.tsx`. |

## Correcciones UX de cierre (2026-12-11)

| ID | Corrección |
|---|---|
| UX-01 | `localize-view.ts` traduce título, etiquetas y valores fijos de la vista de operación (tarjeta, grupo de herramientas, historial); no traduce rutas, comandos, nombres de protocolo ni contenido. |
| UX-02 | «Esperando aprobación» en cabecera y lista cuando la conversación tiene aprobaciones pendientes (a partir de `approvals.list` pendientes, no de texto); verbos en infinitivo hasta que la llamada termina. |
| UX-03 | Conversaciones del proyecto con ancho de página y botón a la derecha del encabezado. |
| UX-04 | Detalles del proyecto en dos columnas amplias, una sola bajo 940 px. |
| UX-05 | Escala de iconos de R2 aplicada a las piezas de R3 (18 px encabezados/acciones, 16 px filas). |
| UX-06 | Texto obsoleto de carpetas, política de herramientas del agente y página Herramientas actualizados. |
| UX-07 | Revisado en claro y oscuro con capturas (`docs/desarrollo/capturas-r3/`). |

## Limitaciones y riesgos residuales

Ver `docs/arquitectura/SEGURIDAD.md` §15. Además: el texto de la descripción de cada herramienta en la página Herramientas es el que recibe el modelo (inglés); no se midió el comportamiento con un proveedor real (las pruebas `@live` son de Chris).

## Aceptación manual

`docs/desarrollo/R3-ACEPTACION.md` y `node tools/scripts/r3-acceptance.mjs`. Capturas: `docs/desarrollo/capturas-r3/`.
