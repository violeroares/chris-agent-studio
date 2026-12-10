# Cambios de la Revisión 3 — cierre de la planificación inicial

Fecha: 2026-12-10. Origen: instrucciones de Chris del 2026-12-10 (visión original, agentes propios y externos, independencia del motor, coordinador configurable, trabajo simultáneo, intervención directa, roadmap, investigación temprana, núcleo, entorno Basalt, decisiones D-11…D-17) y aclaración de metodología (desarrollo incremental, la revisión 3 cierra la planificación).

## 1. Resumen

La arquitectura de la revisión 2 era sólida pero dejaba la **visión central** (un agente principal que planifica, delega, supervisa y audita sobre agentes propios y externos) para V1, y ponía la gestión de motores antes de la beta. La revisión 3:

1. Hace de la coordinación y de los agentes externos el **centro de H1**.
2. Declara la **independencia del motor**: la app funciona sin GPU; administrar motores es opcional (V1).
3. Reorganiza el roadmap en **entregas pequeñas y ejecutables**: R0 ya es una app que abre y R1 un chat utilizable con Basalt o cloud.
4. Documenta las integraciones externas con fuentes oficiales y una **clasificación honesta**.
5. Cierra la planificación: lo no bloqueante se decide al implementar.

Se conservan todas las decisiones anteriores que no entran en conflicto (stack, topología, SecretBroker, N1/N2/N3, aprobaciones por digest, almacenamiento, distribución, licencia, etc.).

## 2. Cambios realizados y documentos afectados

| Documento | Cambio |
|---|---|
| **INTEGRACIONES-AGENTES-EXTERNOS.md** (nuevo) | Principios, clasificación, resumen y fichas de OpenCode (ACP, serve, SDK), Codex app-server y Codex Desktop, Claude (Agent SDK, `claude-agent-acp`, Claude Code, Claude Desktop), DeepSeek Harness y cliente ACP genérico; escenario OpenCode + Basalt; detección; verificación práctica por etapa |
| VISION-PRODUCTO.md | §1b visión central del agente principal; §1c agentes propios y externos e independencia del motor; nuevo perfil de usuario |
| ORQUESTACION-MULTIAGENTE.md | Reescrito: coordinador configurable, equipos, modos manual/supervisado/automático, ciclo de coordinación, `TaskBrief`, contexto compartido controlado, trabajo simultáneo, auditoría cruzada, intervención directa, herramientas `tasks.*` |
| ROADMAP.md | Reescrito: método de trabajo; H1 R0–R7, H2 R8–R14, V1 R15–R19; por etapa: qué puede hacer Chris, alcance, fuera de alcance, dependencias, aceptación y pruebas |
| REQUERIMIENTOS-FUNCIONALES.md | Etapas renumeradas; nuevas secciones RF-AGT y RF-COORD; worktrees a H2; motor administrado a V1 opcional; matriz inversa nueva |
| CONTRATOS-TECNICOS.md | §4 conceptos ampliados (runtime, ubicación de ejecución, motor externo/administrado); §12 adaptador con capacidades, `steer`, `cancel`, `pause`; §17 `AgentDefinition` unificada y `AgentCapabilities`; §18 `TaskBrief`/`TaskResult`; §19 eventos de coordinación |
| PROVEEDORES-Y-MOTORES.md | §0 independencia del motor y glosario; §4 remite a INTEGRACIONES; §9.5 gestión de motores opcional sin motor preelegido |
| ENTORNO-DESARROLLO.md | §2 configuración de Basalt y resultados medidos por Chris; pendientes de validación; consecuencias de diseño |
| PLAN-INTEGRACION-NUCLEO.md | §0 nueva ubicación de la copia, hallazgos de la inspección de solo lectura, huellas SHA-256; congelado sin ZIP; checklist ampliado |
| CONTEXTO-Y-MEMORIA.md | §11 contexto por agente y tarea, prefijo estable para cachés, motores que ajustan la salida, limitaciones de E5 |
| SEGURIDAD.md | §11 ampliado: permisos ACP/Codex en la bandeja, nunca leer credenciales ni modificar configuraciones ajenas, cambios fuera de ámbito, contexto que sale de la app |
| MODELO-DATOS.md | Tablas de delegación (`delegated_tasks`, dependencias, resultados, equipo, contratos compartidos); `agents.kind`; `external_agents` con capacidades y clasificación |
| DECISIONES-TECNICAS.md | ADR-013 ajustado; ADR-025 reorganizado; ADR-026 sustituido; ADR-030…ADR-034 nuevos; registro D-11…D-18 |
| RIESGOS-Y-PENDIENTES.md | RG-05, 10, 17, 18 actualizados; RG-22…RG-28 y PV-19…PV-24 nuevos |
| ESTRUCTURA-REPOSITORIO.md | `@cas/tools/agents/` para el cliente ACP y adaptadores (H1) |
| ESTRATEGIA-PRUEBAS.md | Pruebas de agentes externos (agente ACP simulado) y de coordinación; E2E con coordinador |
| ARQUITECTURA-GENERAL.md, DISTRIBUCION-WINDOWS.md, HERRAMIENTAS-Y-EXTENSIONES.md, ALMACENAMIENTO.md, REQUERIMIENTOS-NO-FUNCIONALES.md | Renumeración de etapas y sustitución de "spikes" por validaciones integradas en R0 |
| AGENTS-PROPUESTA.md | Reglas de entregas pequeñas, documentación junto al código, copia del núcleo, configuraciones ajenas |
| HANDOFF.md, README.md | Estado, decisiones pendientes y alcance de R0 actualizados |

Equivalencia de etapas (revisión 2 → 3): R0, R1 → R0 · R2, R3, R4 → R1 · R5 → R2 · R6 → R3 · R19 (agentes externos) → R4 · R8 → R5 · R7 → R6 · nuevo R7 · R9 → R8 · R11 (+ worktrees de R17) → R9 · R10 → R10 · R13 → R11 · R14 → R12 · nuevo R13 · R15 → R14 · R16 → R15 · R17 → R16 · R18 → R17 · R20 → R18 · R12 + R21 → R19.

## 3. Decisiones modificadas y justificación

| Decisión | Antes | Ahora | Justificación |
|---|---|---|---|
| D-11 / ADR-025 → ADR-030 | Coordinación en H1 pero agentes externos en V1; gestión de motores en H2 | Coordinación + agentes externos en H1; motores en V1 opcional; app que abre desde R0 | Visión original de Chris; resultados tangibles tempranos |
| D-13 / ADR-026 → ADR-032 | llama-server primer motor administrado | Ningún motor obligatorio; gestión opcional en V1 | La app no es un motor; debe funcionar sin GPU |
| D-15 → ADR-034 | ZIP manual + SHA-256 | Copia en la carpeta del producto + inventario de hashes | Chris ya copió el núcleo; menos pasos manuales |
| ADR-013 | Worktrees en V1 | Ámbitos de escritura en H1 (R6); worktrees en H2 (R9) | Trabajo simultáneo de varios agentes en el mismo repo |
| ADR-020 → ADR-031 | Adaptadores específicos (Codex, `opencode serve`) en V1 | Cliente ACP genérico con perfiles en H1 | OpenCode, Claude, Codex y Gemini hablan ACP; OpenCode reutiliza su configuración sin exponer credenciales |
| R0 de la revisión 2 | Tooling + spikes S1–S6 descartables | App real que abre con validaciones integradas | Evitar sobreplanificación; la validación técnica ocurre en el producto |
| Herramientas `threads.*` | Hilos del coordinador | `tasks.*` con `TaskBrief`/`TaskResult` | Delegación con instrucciones y resultados estructurados |

D-12, D-14 y D-17: registradas según lo aprobado por Chris (posponer, con las condiciones indicadas). D-16: sigue sin autorizar.

## 4. Nuevo roadmap (resumen)

| Etapa | Chris puede… |
|---|---|
| R0 | Abrir la app y su instalador de prueba |
| R1 | Chatear con Basalt o con la nube, con historial |
| R2 | Crear agentes propios y proyectos con memoria |
| R3 | Dejar que un agente edite archivos y ejecute comandos con aprobaciones |
| R4 | Delegar en OpenCode (con su configuración Basalt) desde la app |
| R5 | Pedir trabajo al coordinador, aprobar su plan e instrucciones, recibir resultados |
| R6 | Trabajar con varias tareas y proyectos a la vez, intervenir, cancelar, reasignar |
| R7 | Auditorías cruzadas y un segundo agente externo → **H1** |
| R8–R14 | Work, Code con worktrees, artefactos, navegador + MCP, skills + tareas programadas, más agentes externos, distribución → **H2 beta** |
| R15–R19 | Extensiones, Code avanzado, debate y consenso, N3, gestión opcional de motores → **V1** |

Detalle, dependencias, aceptación y pruebas: ROADMAP.md.

## 5. Matriz de capacidades: agentes propios y externos

| Capacidad | Agente propio | OpenCode (ACP) | Codex app-server | Claude (SDK / ACP) | DeepSeek Harness |
|---|---|---|---|---|---|
| Estado | Diseño propio | Verificada (documental) | Verificada (documental) con API key | Verificada (documental) con API key | Potencial |
| Autenticación | API key del usuario o motor local | Configuración de OpenCode (la app no la ve) | API key; ChatGPT condicionado | API key; suscripción condicionada | Pendiente |
| Reutiliza configuración existente | — | Sí (modelos, agentes, MCP, credenciales) | Lectura de configuración | Configuración de proyecto | Pendiente |
| Sesiones crear / reanudar | Sí / sí | Sí / sí (cargar con reproducción) | Sí / sí | Sí / sí | Pendiente |
| Streaming y progreso | Sí | Sí (`session/update`) | Sí | Sí | Pendiente |
| Herramientas | Las de la app (N1/N2) | Propias + MCP | Propias + MCP | Propias + MCP | Plugins propios |
| Permisos en la bandeja de la app | Total | Parcial (`request_permission`) | Total en su modelo (`accept`/`decline`, sandbox) | Parcial–total (callbacks) | Pendiente |
| Añadir instrucciones durante el turno | Sí | No (siguiente prompt) | Sí (`turn/steer`) | Según SDK | Pendiente |
| Cancelar / pausar | Sí / sí | Sí / no | Sí / no | Sí / no | Pendiente |
| Directorio de trabajo | Carpetas concedidas | `cwd` absoluto | Por hilo | `cwd` | Pendiente |
| Concurrencia | Según scheduler | 1 prompt por sesión | 1 turno por hilo | Por sesión | Pendiente |
| Contexto controlado por la app | Total | Solo el `TaskBrief` | Solo el `TaskBrief` | Solo el `TaskBrief` | — |
| Puede coordinar | Sí (si el modelo admite herramientas) | No en H1 | No en H1 | No en H1 | — |
| Etapa | R2 | R4 | R7 o R13 | R7 o R13 | R13 si se verifica |

Claude Desktop y Codex Desktop: **no disponibles** como delegados (sin interfaz para clientes externos). Claude Desktop puede consumir un servidor MCP de la app (V1).

## 6. Integraciones prioritarias

1. **OpenCode vía `opencode acp`** (R4): oficial, reutiliza la configuración de Chris con Basalt, sin credenciales en la app.
2. **Segundo agente en R7**: Codex app-server con API key o Claude vía `claude-agent-acp` con API key, según las claves que Chris quiera usar.
3. **R13**: el que no entró en R7, DeepSeek Harness si se verifica una interfaz oficial y otros agentes ACP.
4. **V1**: servidor MCP propio para clientes como Claude Desktop.

## 7. Riesgos y dependencias principales

- RG-22: interfaces externas experimentales o cambiantes → capacidades declaradas y suites de contrato.
- RG-23: escritura fuera de ámbito por agentes externos → sandbox del agente cuando existe, detección al terminar el turno, checkpoints, worktrees en H2.
- RG-24/25: coste, bucles y fuga de contexto en modo automático → presupuestos, límites de rondas, modo supervisado por defecto, contexto explícito.
- RG-26: Basalt atiende una inferencia a la vez → cubeta de una ranura y preferencia de agentes cloud en paralelo.
- RG-28: volver a sobreplanificar → esta revisión cierra la planificación.
- Dependencias externas: OpenCode instalado y configurado por Chris (R4); API keys para el segundo agente (R7); diseño visual aprobado (R0/R1); auditoría del núcleo (no bloqueante: R2 y R6 tienen alternativa mínima).

## 8. Decisiones pendientes

D-11 (roadmap), D-13 (confirmar revisión), D-15 (confirmar actualización), D-16 (autorizar R0), D-18 (autorizar auditoría del núcleo). Detalle y recomendaciones en HANDOFF.md §3.2.

## 9. Alcance actualizado de R0

Aplicación que abre: monorepo y `pnpm check`; Electron 45 con Core Host en `utilityProcess`; cáscara visual; SQLite persistiendo un dato; instalador NSIS sin firma; validaciones integradas de módulos nativos, arranque, memoria y terminación de árbol de procesos; `AGENTS.md`. Sin proveedores ni chat (llegan en R1). Detalle en HANDOFF.md §4.

## 10. Lo que no se hizo en esta revisión

No se escribió código, no se instalaron dependencias, no se inicializó Git, no se crearon repositorios ni commits, no se modificó `agent-orchestrator` (solo lectura de la copia, con autorización), no se accedió a `D:`, no se tocó `docs/diseno/`, no se instalaron motores ni modelos, no se leyeron credenciales ni se modificaron configuraciones de otras aplicaciones.
