# R3 — Herramientas y permisos/aprobaciones: progreso e implementación

Rama: `feat/r3-tools-permissions`, creada desde `main` = `7f50a54`. **R3 COMPLETADA Y APROBADA (2026-12-11)**; integrada a `main` por fast-forward (ver «Cierre formal»).
Alcance: `ROADMAP.md` §R3. Este documento es el punto de recuperación tras una compactación de contexto: antes de repetir tareas, verificar el estado real de los archivos.

## Cierre formal de R3 (2026-12-11)

- **Dictamen independiente final (Codex): APROBADO CON OBSERVACIONES NO BLOQUEANTES**, sobre el commit `0dcf21d3cb795db2e4e81d502fa9bc07215fc797`. Cumple la regla de AGENTS.md («la verificación final de una etapa la hace un agente distinto del que implementó»).
- Resultados definitivos: H1 aprobado; H2, H2.2 y H2.3 resueltos y aprobados; H3 y H3.2 resueltos y aprobados; textos del diálogo de restauración aprobados; aceptación funcional manual aprobada. Verificación automática: `check` 97 archivos, 1.235 pruebas (1 omitida); `build` correcto; `test:e2e` 46 pruebas (1 omitida).
- Historial de la rama: `16d2592` (implementación) → `1cbece3` (H1–H3) → `8474f6b` (H2.2, H3.2) → `0dcf21d` (H2.3 y textos del diálogo) → commit documental de cierre. No se modificó código después del dictamen.
- **Observación no bloqueante (aceptada, sin cambios)**: el diálogo de restauración de carpeta completa no repite la indicación de captura parcial (`checkpoint_partial`) que sí figura en la fila del punto de restauración. Queda como mejora menor para una etapa posterior.
- **Limitaciones de seguridad aceptadas** (SEGURIDAD §15, ADR-054…064): TOCTOU en el sistema de archivos entre la validación y la ejecución; sin Job Objects (PV-16 parcial: si el Core Host muere, un árbol de comandos puede sobrevivir); `terminal.run` es N2 sin contención y no es un sandbox; la inyección de instrucciones se mitiga (resultados enmarcados como datos no confiables, aprobación ligada al `operationDigest`), no se elimina; los puntos de carpeta completa no registran estado posterior y su restauración sobrescribe lo modificado después de la instantánea; las carpetas creadas por una escritura no se eliminan al restaurar; tras denegar en el compromiso puede quedar un punto de restauración sin cambios asociados; las reglas de comando anteriores se eliminaron en la migración `0012` y deben concederse de nuevo.
- Pendiente tras el cierre (fuera de R3): generar el nuevo instalador; R4 no iniciada.

## Estado de cierre (2026-12-11)

- **Aceptación funcional manual: APROBADA por Chris** con la aplicación real y el proveedor Basalt Local con Qwen4-35B-A3B. Verificó: listado, lectura y búsqueda; creación y edición; solicitudes de aprobación; puntos de restauración y recuperación del original; comandos reales; bloqueo de lectura fuera de las carpetas y de `.env`; denegación por el usuario; instrucciones maliciosas tratadas como datos no confiables; aprobación especial de comandos destructivos; cancelación de comandos (comprobada con PowerShell que el proceso ya no existe); reglas (crear, aplicar, revocar), temporales y permanentes, y su persistencia tras reiniciar y en conversaciones nuevas del proyecto; recuperación tras cierre inesperado y nueva aprobación al reanudar una operación interrumpida; contenido y existencia de los archivos verificados externamente. **No se repite.** Esto no equivale a una auditoría integral de seguridad.
- **Correcciones UX de cierre (UX-01…UX-07)**: ver «Correcciones UX de cierre» abajo y `docs/diseno/DESIGN-SYSTEM.md` §18. No tocan `PolicyEngine`, `PathGuard`, permisos, ejecución ni restauración.
- **Verificación independiente**: AGENTS.md exige que la verificación final de una etapa la haga un agente distinto del que implementó. **Realizada por Codex** (tres rondas; ver «Cierre formal de R3» y las secciones de verificación independiente): aprobada sobre `0dcf21d`.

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

## Verificación independiente (Codex) sobre `16d2592` — dictamen: no aprobado, 3 hallazgos (2026-12-11)

Los tres hallazgos se verificaron en el código y se confirmaron. Corregidos en una sola intervención, sin tocar ADR ni la aceptación manual.

| ID | Causa raíz | Corrección | Pruebas de regresión |
|---|---|---|---|
| H1 | `terminal.run` generaba patrón de regla para todo comando no destructivo (incluidos los que escriben, `needsWrite`), y la coincidencia ignoraba intérprete y timeout. | Solo un comando de solo lectura genera patrón. `ToolHost` lo impone al crear la aprobación (`rulePattern = null` si es un comando que escribe) y `decideApproval` rechaza `allow_session`/`allow_always` sin patrón; `PolicyEngine` nunca permite por regla un comando que escribe ni una regla sin intérprete/timeout. `RulePattern` gana `shell` y `timeoutSeconds` y la coincidencia (memoria y SQLite) los compara. Migración `0012_r3_command_rule_identity`: columnas nuevas y **borrado de las reglas `command` guardadas antes** (ambiguas, sin intérprete/timeout y algunas cubrían comandos que escriben); las reglas de archivos se conservan. | `tool-host-security.test.ts` (4), `policy-engine.test.ts`, `terminal.test.ts`, `tools-integration.test.ts`, `tool-repositories.test.ts` (migración) |
| H2 | `ToolHost` comprobaba `policy[group]` solo al recibir la llamada; tras la espera releía carpetas pero no la política del agente. | Tras la espera y antes de preparar/consumir/ejecutar se relee la política vigente; si el grupo está deshabilitado se deniega (`TOOL_DISABLED`), se gasta la aprobación para que no pueda reutilizarse y no se ejecuta nada. Aplica a aprobación explícita y a regla (la regla ya se revalida en el mismo punto). | `tool-host-security.test.ts` (3), `tools-integration.test.ts` (política real del agente) |
| H3 | La captura previa resolvía el destino sin `allowMissingParents`: con directorios padre inexistentes el destino se omitía en silencio y la captura se declaraba completa; la restauración no podía retirar el archivo. | La captura admite padres inexistentes y registra `existed: false`; en modo `files`, un archivo que no se puede registrar marca la captura incompleta y `ToolHost` **no ejecuta** la operación. Restaurar retira solo ese archivo si no cambió después (`changed_since` en otro caso); no toca archivos ajenos ni posteriores. Las carpetas creadas no se eliminan (no previsto en R3). | `checkpoints.test.ts` (3), `tools-integration.test.ts` (extremo a extremo con `createDirectories`) |

**Reglas persistentes existentes**: las `command` previas se eliminan en la migración `0012` (deben concederse de nuevo; solo los comandos de solo lectura pueden recordarse). Las de archivos (`fs_read`, `fs_write`) no cambian.

Validación tras las correcciones: `check` verde (97 archivos, 1.211 pruebas, 1 omitida), `build` verde y `test:e2e` verde (46, 1 omitida). Una primera ejecución completa de e2e falló en `workspace.test.ts` (búsqueda global de proyectos tras reiniciar; no relacionada), pasó aislada y la ejecución completa repetida fue verde.

La verificación independiente (Codex) se repetirá solo sobre H1, H2 y H3 y regresiones relacionadas.

## Segunda verificación independiente (Codex) sobre `1cbece3` (2026-12-11)

Resultado: **H1 resuelto**; H2 y H3 parcialmente resueltos (H2.2 y H3.2, bloqueantes). H1 no se tocó.

| ID | Causa raíz | Solución | Garantías |
|---|---|---|---|
| H2.2 | `decideApproval` creaba la regla (sesión o permanente) en el mismo instante de la decisión, antes de que `invoke` revalidara la política; si la herramienta se había desactivado, la operación se denegaba pero la regla sobrevivía. | La decisión ya no crea reglas. `invoke` guarda la aprobación concedida y la regla se activa en el **punto de compromiso**: tras revalidar política del agente, digest, carpetas y consumir la aprobación, y antes de ejecutar, sin ningún `await` entre la última comprobación y la activación. Cualquier salida anterior (herramienta desactivada, destino cambiado, carpeta degradada, aprobación ya usada, cancelación) no deja regla. Tras activarla se vuelve a emitir `approval.resolved` para que la lista de reglas se actualice. | Sin limpieza posterior que pueda fallar: la regla no existe hasta el compromiso. Una caída antes del compromiso deja menos permisos, nunca más. Si guardar la regla falla, la operación aprobada se ejecuta una vez sin crearla. No hay ventana de concurrencia (el compromiso es síncrono en el Core Host). |
| H3.2 | La restauración normal solo protegía contra cambios posteriores si existía el hash posterior (`afterSha256`); si una interrupción o un fallo al registrarlo lo dejaba ausente, se trataba como autorización para borrar o sobrescribir. | En modo `files`, sin hash posterior la restauración normal no toca el archivo y lo informa como `unverified` (restauración incierta); con hash que no coincide, `changed_since`; un archivo que sigue igual al original no se toca ni se informa. `force` mantiene el comportamiento de ADR-058. La página Aprobaciones lista cada archivo omitido con su motivo (es/en). | Interrupción antes de escribir: el archivo sigue siendo el original, no hay nada que deshacer. Durante o después de escribir sin hash registrado: incierto, no se modifica. Con evidencia completa, la restauración normal funciona como antes. |

Limitaciones (reales): el punto de control de carpeta completa (`folder`, terminal) no registra hash posterior por diseño (el estado posterior de un comando es desconocido); su restauración devuelve los archivos modificados desde la instantánea a su contenido original, que es lo que el diálogo de confirmación describe. Un archivo cuyo resultado sí se aplicó pero no se pudo registrar solo se deshace con `force`.

Validación: `check` verde (97 archivos, 1.218 pruebas, 1 omitida), `build` verde, `test:e2e` verde (46, 1 omitida), una sola ejecución de cada una.

La verificación independiente (Codex) se repetirá solo sobre H2.2 y H3.2.

## Tercera verificación independiente (Codex) sobre `8474f6b` (2026-12-11)

Resultado: H1, H3 y H3.2 **aprobados**; H2.2 todavía bloqueante (**H2.3**: ventana residual). Más una observación de interfaz sobre H3. H1 y H3 no se reabren (lógica de restauración sin cambios).

**Causa raíz de H2.3.** `invoke` leía la política del agente y las carpetas **antes** de `await tool.prepare` y seguía usando esa lectura después: la decisión inicial usaba el alcance anterior a la preparación; tras la aprobación se releía el alcance, pero la segunda preparación se esperaba con ese alcance y la comprobación posterior usaba carpetas capturadas sin volver a consultar la política. Con el digest intacto, una herramienta deshabilitada o una carpeta revocada/degradada *durante* `prepare` no impedía consumir la aprobación, activar la regla ni ejecutar. Las pruebas de H2.2 cambiaban el estado antes de responder a la aprobación y no cubrían esta ventana. Había además otra espera posterior al compromiso: la captura del punto de restauración (`checkpoints.capture`).

**Flujo anterior → corregido.**

| Paso | Antes | Ahora |
|---|---|---|
| 1. prepare + decisión | alcance leído antes del `await` | `prepareStable`: lee el alcance, prepara, vuelve a leerlo; si cambió (política, proyecto, carpetas) prepara de nuevo (máx. 3) y si no se estabiliza deniega (`OPERATION_CHANGED`); si la herramienta está deshabilitada deniega (`TOOL_DISABLED`) |
| 2. pedir aprobación | igual | igual (la aprobación queda ligada a proyecto y `operationDigest`) |
| 3. segunda preparación | con alcance leído antes del `await` | `prepareStable` otra vez, comparación de digest y del proyecto de la aprobación |
| 4. revalidación temprana | solo digest y carpetas | `revalidate` síncrona: cancelación, política del agente, huella del alcance, `evaluatePolicy` con reglas vigentes. Sin efectos laterales |
| 5. captura del punto de restauración | tras consumir la aprobación y activar la regla | antes del compromiso (única espera entre 4 y 6) |
| 6. **compromiso** | repartido (consumo y regla antes de la captura) | un único tramo síncrono en `execute`: `revalidate` con consumo de aprobación → `activateRule` → intención del diario → llamada a `tool.execute` |

**Inventario de esperas** y garantía: (a) `tool.prepare` #1 y #2 → alcance releído y comparado tras cada una; (b) espera de la decisión del usuario → todo se repite después; (c) `checkpoints.capture` → el compromiso es posterior y revalida de nuevo; (d) `tool.execute` → ya comprometido (no hay aprobación ni regla pendientes de efecto). Las revocaciones posteriores al compromiso no deshacen una operación en curso (se cancela con la señal de aborto).

**Punto exacto de compromiso**: en `ToolHost.execute`, desde `revalidate({ commit: true })` hasta la llamada a `tool.execute`, sin `await` intermedio. Qué cubre y qué no: el estado propio del Core Host (reglas, concesiones, política del agente) vive en un único proceso con un driver SQLite síncrono, así que no cambia dentro de ese tramo; no se afirma nada sobre el sistema de archivos, que otros programas pueden cambiar en cualquier momento (TOCTOU, SEGURIDAD §15), ni sobre la ejecución ya iniciada. Si la validación del compromiso deniega tras la captura, queda un punto de restauración sin cambios asociados (restaurarlo no modifica nada). No se introducen bloqueos globales.

**Pruebas deterministas** (`tool-host-security.test.ts`, barrera asíncrona dentro de `tool.prepare`, sin sleeps): deshabilitar la herramienta / revocar la carpeta / degradarla a solo lectura mientras la segunda preparación está suspendida, con `allow_once`, `allow_session` y `allow_always` (9 casos: nada se ejecuta, no queda regla, aprobación gastada, sin intención en el diario); deshabilitar durante la primera preparación (ni se pregunta); regla permanente y de sesión revocadas durante la preparación (`POLICY_DENIED`); cancelación durante la preparación; alcance que cambia en cada preparación (`OPERATION_CHANGED`); cambio de proyecto durante la espera; política desactivada durante la captura del punto de restauración; flujo legítimo sin cambios (la regla se crea solo al comprometer). Comprobado que 13 de ellas fallan con el código anterior.

**Validación**: `check` verde (97 archivos, 1.235 pruebas, 1 omitida), `build` verde y `test:e2e` verde (46, 1 omitida), una ejecución de cada una.

**Diálogo de restauración.** Los puntos por archivo (`fs.*`) conservan el texto y la casilla de forzar, ahora mencionando los estados no verificables; los de carpeta completa (terminal y manual) muestran una advertencia propia —sobrescriben los archivos modificados después de la instantánea, incluidos los cambiados por el usuario u otro programa, no se puede deshacer, los archivos nuevos no se eliminan— y no ofrecen la casilla (no tiene efecto en ese modo). Textos en es/en; no se toca el motor de restauración.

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
