# Roadmap de implementación

Estado: **[PROPUESTA]** — Revisión 3 (2026-12-10), **cierre de la planificación inicial**. Sustituye al roadmap de la revisión 2.

Cambios principales respecto de la revisión 2:
- **Desde R1 hay una aplicación de escritorio que se abre y se usa** (chat real con Basalt o un proveedor cloud).
- La **coordinación multiagente y la delegación en agentes externos** pasan a H1 (antes R18/R19 en V1).
- La **gestión de motores** pasa a V1 como capacidad **opcional** (ADR-032). La app no depende de ella.
- Debate, votación y consenso quedan para V1.

Las etapas del producto se nombran **R0…Rn**; **E0…E6** son etapas del núcleo experimental.

## 0. Método de trabajo

- **Entregas pequeñas, funcionales, ejecutables y verificables.** Cada etapa deja la app en un estado que Chris puede abrir y usar, con algo nuevo y visible.
- **Lo mínimo que funcione, primero.** Cada etapa tiene un alcance "básico pero completo" y una lista explícita de lo que queda fuera.
- **Decisiones no bloqueantes durante la implementación.** Se toman con pruebas y uso real, se registran como ADR breve y la documentación se actualiza en el mismo cambio que el código.
- **Cierre de etapa**: pruebas verdes, demostración en el equipo de Chris, documentación actualizada, verificación por un agente distinto del implementador y **aprobación de Chris**.
- Etapas cortas: objetivo orientativo de 1 a 2 semanas de trabajo de agentes cada una.

## 1. Hitos

| Hito | Para quién | Resultado | Etapas |
|---|---|---|---|
| **H1 — MVP técnico interno** | Chris, en su equipo | Un agente principal que conversa, planifica, delega en agentes propios y en al menos un agente externo (OpenCode), coordina trabajo simultáneo con aprobaciones y cancelación, y audita de forma cruzada | R0–R7 |
| **H2 — Beta v0.1** | Terceros invitados | H1 + Work, Code (diffs, Git, pruebas, worktrees), artefactos, navegador básico, MCP, skills, tareas programadas, más agentes externos, distribución firmada. Suficiente para **sustituir progresivamente el flujo actual con varias apps** | R8–R14 |
| **V1** | Usuarios generales | Extensiones, Code avanzado, debate y consenso, aislamiento N3, gestión opcional de motores | R15–R19 |
| **POST** | — | Computer Use, catálogo de plugins, memoria semántica, web/móvil, servidor remoto, SIWC si se autoriza | — |

## 2. Dependencias

```mermaid
flowchart LR
  R0[R0 App que abre] --> R1[R1 Chat utilizable]
  R1 --> R2[R2 Agentes propios<br/>y proyectos]
  R1 --> R3[R3 Herramientas<br/>y aprobaciones]
  R1 --> R4[R4 Agente externo<br/>ACP + OpenCode]
  R2 --> R5[R5 Coordinador<br/>y delegación]
  R3 --> R5
  R4 --> R5
  R5 --> R6[R6 Trabajo simultáneo<br/>e intervención]
  R6 --> R7[R7 Auditoría cruzada<br/>+ 2.º agente externo]
  R7 --> H1{{H1}}
  H1 --> R8[R8 Work] & R9[R9 Code] & R10[R10 Artefactos] & R11[R11 Navegador + MCP] & R12[R12 Skills + tareas prog.] & R13[R13 Más agentes externos]
  R8 & R9 & R10 & R11 & R12 & R13 --> R14[R14 Endurecimiento<br/>y distribución]
  R14 --> H2{{H2 Beta}}
  AUD[[Auditoría E4/E5]] -.-> R2
  AUD -.-> R6
  DIS[[Diseño visual aprobado]] -.-> R1
```

R2, R3 y R4 pueden avanzar en paralelo después de R1.

## 3. Etapas de H1

Cada etapa indica: **qué puede hacer Chris al terminar**, alcance, fuera de alcance, dependencias, aceptación y pruebas.

### R0 — Aplicación que abre — **COMPLETADO Y APROBADO** (10 dic 2026)
- **Chris puede**: abrir una app de escritorio con la cáscara visual del prototipo aprobado (navegación vacía), que guarda y lee datos de una base SQLite local, y un instalador de prueba sin firma.
- **Alcance**: monorepo pnpm y tooling (`pnpm check`); Electron 45 con `main` mínimo, preload, renderer React+Vite y Core Host en `utilityProcess`; Studio Protocol mínimo (sobre, un método, un evento); SQLite en el Core Host con una migración; empaquetado electron-builder/NSIS sin firma; `AGENTS.md`.
- **Validaciones integradas** (sustituyen a los spikes separados de la revisión 2): better-sqlite3 dentro de `utilityProcess` en desarrollo y empaquetado (si falla, `node:sqlite`); arranque y memoria medidos; terminación de árbol de procesos con un comando de prueba.
- **Fuera**: proveedores, chat, SecretBroker, node-pty, almacenamiento configurable.
- **Depende de**: autorización de R0 (D-16) y diseño visual aprobado (para la cáscara; si no está, cáscara neutra).
- **Aceptación**: `pnpm install && pnpm check` verde en PowerShell 5.1; app de desarrollo y app empaquetada abren y persisten un dato tras reiniciar; informe breve de D-01/D-03 (confirmar o ADR que sustituya).
- **Pruebas**: unitarias del protocolo; E2E de arranque (Playwright para Electron); prueba de reglas de dependencias.
- **Estado (10 dic 2026)**: ejecutado y **aprobado definitivamente por Chris**, incluyendo las revisiones de diseño R0-UX, R0-UX.2 y R0-UX.3; validación manual satisfactoria del instalador y de la aplicación real; versión inicial **0.0.1**. Evidencia: `docs/arquitectura/R0-INFORME.md` y `docs/desarrollo/R0-PROGRESO.md`. **R1 queda pendiente de autorización explícita.**

### R1 — Chat utilizable
- **Chris puede**: conversar con Qwen4 en Basalt (conexión directa) o con un modelo cloud (DeepSeek, OpenRouter, Anthropic u OpenAI con su API key), con streaming, cancelación e historial persistente. Funciona sin GPU usando solo cloud.
- **Alcance**: proveedores OpenAI-compatible, Anthropic Messages y OpenAI Responses; descubrimiento de modelos y límites; SecretBroker en main con `safeStorage`; asistente mínimo de primer arranque; conversaciones (crear, renombrar, buscar básico, borrar), Markdown y código; cambio de modelo; registro de ubicación de inferencia por Run; temas claro/oscuro; es/en.
- **Fuera**: herramientas, proyectos, ramas de conversación, adjuntos, compactación.
- **Depende de**: R0.
- **Aceptación**: una semana de uso diario de Chris sin pérdida de datos; cancelar detiene la generación en < 500 ms; clave guardada cifrada y no visible desde el renderer.
- **Pruebas**: suite de contrato de proveedores con transporte grabado; `@live` manual con Basalt; E2E de conversación; prueba de que el renderer no alcanza el SecretBroker.

### R2 — Agentes propios y proyectos
- **Chris puede**: crear agentes propios (nombre, rol, instrucciones, modelo de cualquier proveedor) y proyectos con instrucciones, carpetas y memoria; conversaciones largas sin errores de contexto.
- **Alcance**: `AgentDefinition` (kind `own`); proyectos; memoria global y de proyecto (manual y sugerida); Context Manager básico (presupuesto, reserva adaptativa de salida, compactación preventiva, historial intacto) — adoptando o adaptando E5 **si su auditoría está aprobada**; si no, implementación mínima propia detrás del puerto `ContextManager`.
- **Fuera**: herramientas, delegación, memoria de agente.
- **Depende de**: R1; auditoría E5 (no bloqueante: hay alternativa mínima).
- **Aceptación**: conversación de > 150K tokens con Basalt (contexto 196.608) sin error de desborde; reserva de salida respetada.
- **Pruebas**: presupuesto y compactación con modelos simulados de distintos límites (32K, 196K, 1M); persistencia de proyectos y agentes.

### R3 — Herramientas y aprobaciones
- **Chris puede**: pedir a un agente propio que lea y modifique archivos de una carpeta concedida y ejecute comandos, aprobando cada operación sensible y deshaciendo cambios.
- **Alcance**: ToolRegistry N1/N2; `fs.read/list/search/write/edit` con PathGuard; `terminal.run` (N2) con terminación de árbol; aprobaciones ligadas a `operationDigest`; bandeja de aprobaciones; checkpoints antes de escribir; diario de operaciones.
- **Fuera**: PTY interactiva completa, Git, navegador.
- **Depende de**: R1 (en paralelo con R2 y R4).
- **Aceptación**: un agente propio corrige un archivo y ejecuta una prueba en una carpeta de ejemplo con aprobaciones; deshacer restaura el estado.
- **Pruebas**: matriz de políticas y digests; reparse points y rutas UNC/ADS; límites de salida; corpus de inyección de instrucciones.

### R3.1 — Continuidad de ejecuciones de agentes
- **Chris puede**: encargar tareas largas sin un límite visible de pasos, ver el motivo si algo se detiene y continuar sin perder el trabajo ni repetir operaciones.
- **Alcance**: errores por origen y parcial visible; transcripción persistida; compactación dentro de la ejecución; fin del límite de 25 rondas con fusible y detección de bucles; guarda de repetición; reintentos y continuación; interfaz de estados. Diseño: `R3.1-DISENO.md`; ADR-065 a ADR-070.
- **Etapas**: E1, E2, E4a, E3, E4b, E5, E6, E7, E8 (auditoría de Codex), E9, E10. Sin versiones intermedias.
- **Fuera**: presupuestos de tiempo o costo, modos de permisos, mejoras de UX ajenas, R4.
- **Depende de**: R3.
- **Aceptación**: una tarea de más de 40 operaciones con Basalt termina, sin intervención salvo aprobaciones, y sobrevive a un cierre y continuación.

### R4 — Primer agente externo: ACP + OpenCode
- **Chris puede**: elegir "OpenCode" como agente, que trabaja en una carpeta del proyecto usando **su propia configuración** (Basalt Local), ver su progreso y responder a sus solicitudes de permiso desde la app.
- **Alcance**: módulo `agents/` de `@cas/tools` con cliente ACP genérico; perfil OpenCode (`opencode acp`); detección (PATH y versión); `AgentCapabilities` declaradas; mapeo de `session/update` a eventos de la app; `session/request_permission` → bandeja de aprobaciones; cancelación; reanudación si está soportada; clasificación visible de la integración.
- **Fuera**: Codex, Claude, DeepSeek Harness; `opencode serve`.
- **Depende de**: R1; OpenCode instalado y configurado por Chris.
- **Aceptación**: tarea real de OpenCode → Basalt lanzada y cancelada desde la app; la app **no** lee credenciales ni modifica la configuración de OpenCode (verificado por inspección de accesos a archivos durante la prueba).
- **Pruebas**: agente ACP simulado (fixture) para la suite de contrato; prueba `@live` con OpenCode real; prueba de no acceso a rutas de credenciales.

### R5 — Coordinador y delegación
- **Chris puede**: pedirle al coordinador un trabajo; el coordinador propone un plan con agentes elegidos e instrucciones generadas; Chris lo aprueba o edita; los agentes trabajan y el coordinador presenta los resultados.
- **Alcance**: coordinador configurable (propio, o externo si declara `canCoordinate`); equipo por proyecto y conversación; modos manual, supervisado y automático; `TaskBrief` y `TaskResult`; herramientas `tasks.*` y `user.ask`; dependencias simples (secuencial); contratos compartidos como documentos del proyecto.
- **Fuera**: paralelismo, reasignación, auditoría cruzada.
- **Depende de**: R2, R3, R4.
- **Aceptación**: un plan de 3 tareas secuenciales con un agente propio y OpenCode se ejecuta en modo supervisado; las instrucciones generadas son visibles y editables; los resultados se presentan en la conversación principal.
- **Pruebas**: coordinador con modelo simulado determinista; validación de `TaskBrief`/`TaskResult`; selección de agentes según capacidades.

### R6 — Trabajo simultáneo e intervención
- **Chris puede**: tener varias tareas y proyectos ejecutándose a la vez, abrir el hilo de cualquier agente, añadir instrucciones, cancelar una tarea o todas, reasignar, y volver a la conversación principal sin perder nada; recuperar tareas tras cerrar la app.
- **Alcance**: scheduler con cubetas independientes (motor, proveedor, recursos, proyecto, conversación, agente externo) — reutilizando E4/E5 si la auditoría lo aprueba; DAG; ámbitos de escritura y leases; cancelación individual y global; reasignación; recuperación de errores; tablero de tareas; vista de hilo con archivos modificados; notificaciones de Windows; recuperación tras reinicio; monitor básico de recursos.
- **Fuera**: worktrees (R9).
- **Depende de**: R5.
- **Aceptación**: dos tareas en paralelo (agente propio cloud + OpenCode/Basalt) con ámbitos disjuntos; un intento de escritura fuera de ámbito se bloquea; cancelación global detiene todo en < 2 s; reabrir la app ofrece reanudar.
- **Pruebas**: concurrencia con agentes simulados y reloj controlado; conflictos de ámbito; cancelación; recuperación con corte simulado.

### R7 — Auditoría cruzada y segundo agente externo (cierre de H1)
- **Chris puede**: pedir que un agente audite el trabajo de otro y que el coordinador gestione las correcciones; usar un segundo agente externo.
- **Alcance**: `tasks.audit`, rondas de corrección limitadas; segundo adaptador: **Codex app-server con API key** o **Claude vía `claude-agent-acp` con API key** (el que Chris pueda usar con sus claves); prueba de resistencia del flujo completo.
- **Depende de**: R6.
- **Aceptación de H1**: Chris usa la app una semana en un proyecto real con un coordinador, al menos dos agentes propios y OpenCode; un ciclo completo planificar → delegar → paralelo → auditar → corregir → presentar; informe de incidencias.
- **Pruebas**: suite de contrato del segundo adaptador; E2E del ciclo completo con agentes simulados; `@live` con agentes reales.

## 4. Etapas de H2 (Beta v0.1)

Independientes entre sí en buena medida tras H1; cada una "básica pero completa".

| Etapa | Chris puede | Fuera | Aceptación | Pruebas clave |
|---|---|---|---|---|
| **R8 Work** | Tareas de varios pasos sobre carpetas con plan aprobado, `web.fetch` con hosts aprobados, informes Markdown/CSV/HTML, PDF como adjunto | Búsqueda web propia, DOCX/XLSX | Informe de investigación sobre carpeta + 3 URLs | Control de hosts |
| **R9 Code** | Diffs revisables, Git básico (push con aprobación), ejecución de pruebas con resultado estructurado, **worktree y rama por tarea** con fusión aprobada | Dev servers avanzados | Dos agentes trabajan en ramas distintas y se fusiona con aprobación | Git en repo temporal |
| **R10 Artefactos** | Artefactos Markdown, código y HTML con versiones y vista aislada | Artefactos con datos o conectores | HTML interactivo sin red ni puente | Aislamiento |
| **R11 Navegador + MCP** | Navegador integrado básico (leer, capturar, vista previa local), cliente MCP stdio | Acciones de clic del agente, MCP remoto | Página leída y servidor MCP de prueba | Seguridad del navegador |
| **R12 Skills + tareas programadas** | Skills desde carpeta; tareas programadas con la app abierta o en bandeja; memoria de agente | Tareas por eventos | Tarea diaria ejecutada y notificada | Reloj simulado |
| **R13 Más agentes externos** | Codex o Claude (el que no entró en R7); DeepSeek Harness si su interfaz se verifica; otros agentes ACP como perfiles | Agentes sin interfaz oficial | Cada agente nuevo pasa la suite de contrato | Contrato de adaptadores |
| **R14 Endurecimiento y distribución** | Instalar la beta en un Windows limpio | — | Riesgos "antes de distribuir" cerrados (SEGURIDAD.md §13); firma (D-08); updater; migración de almacenamiento; revisión de seguridad independiente | E2E sobre binario firmado |

**Adelantado en V2.5 (ADR-090):** biblioteca con documentos, código y datos en texto. **Categorías futuras de R10:** presentaciones, hojas de cálculo, diseño y pizarra, cada una solo cuando exista generación y visor reales; además versiones, exportación a archivo, vista HTML aislada y búsqueda global.

**Criterio de H2**: Chris puede hacer en la app, sin copiar y pegar entre aplicaciones, un ciclo real de su trabajo actual (arquitectura, backend, frontend y auditoría con agentes distintos).

## 5. V1 (R15–R19)

| Etapa | Contenido |
|---|---|
| R15 Extensiones | MCP remoto con OAuth, hooks, plugins básicos, DOCX/XLSX vía skills, servidor MCP propio para clientes como Claude Desktop |
| R16 Code avanzado | Dev servers supervisados, navegador con acciones, revisión agregada, clonado de remotos |
| R17 Equipos avanzados | Pipeline, **debate, votación y consenso** (E4 si la auditoría lo permite) |
| R18 Aislamiento | Investigación y prototipo N3 (AppContainer, Windows Sandbox o WSL) |
| R19 Gestión de motores (opcional) | Iniciar/detener motores locales, perfiles, carga de modelos donde esté documentado. Sin motor preelegido (ADR-032) |

## 6. Paralelización

| Trabajo | En paralelo con |
|---|---|
| Auditoría E4/E5 | R0–R1 |
| R2, R3, R4 | entre sí, tras R1 |
| R8–R13 | entre sí, tras H1 |
| Componentes de `@cas/ui` | desde la aprobación del diseño visual |

## 7. Asignación sugerida de agentes

| Trabajo | Agente sugerido |
|---|---|
| Contratos, seguridad (R3, R14), cliente ACP, coordinador, auditorías del núcleo | Claude |
| Componentes UI especificados, repositorios, migraciones, adaptadores con suite de contrato | Qwen4 vía OpenCode/Basalt |
| Verificación de cada etapa | El agente que no implementó |

A partir de R5, la propia app puede usarse para coordinar parte del desarrollo (uso real como prueba).

**Recursos**: Basalt (`max running 1`) atiende una inferencia a la vez; no se programan tareas de Qwen4 durante builds empaquetados o E2E pesados (ENTORNO-DESARROLLO.md).

## 8. Puntos de aprobación de Chris

1. Esta revisión (cierre de la planificación) y el diseño visual.
2. Autorización de R0 (D-16: Git, repositorio, dependencias).
3. Fin de cada etapa (demostración).
4. Resultado de la auditoría del núcleo.
5. Entrada a H1 y a H2.

> **Estado R3** (2026-12-11): **completada y aprobada** (aceptación manual de Chris y verificación independiente de Codex sobre `0dcf21d`); integrada a `main`. Ver `docs/desarrollo/R3-PROGRESO.md` y `R3-ACEPTACION.md`.
>
> **Estado R3.1** (2026-12-11): diseño aprobado; E1, E2, E4a y E3 aprobadas en `feat/r3.1-agent-execution-continuity`; E4b aprobada; E5 aprobada. Pendiente, después de E4b y antes de E7: **endurecimiento del cierre y la cancelación** (fallo al guardar la intención de cancelar seguido de cierre; cierre del Core Host con operaciones o procesos hijos activos; aviso de operación activa al eliminar una conversación). No son aceptables para publicar R3.1. **Hecho** el 2026-12-12 (ADR-075).
>
> **Requisito obligatorio de E6**: aviso discreto en toda conversación con información histórica excluida del contexto del modelo por falta de procedencia o por permisos revocados, sin mostrar ni resumir el contenido restringido (ADR-074).

> **Requisito obligatorio de E6**: indicación visible de los reintentos y de los tiempos de espera en curso (R3.1-DISENO §7; el evento `run.retrying` ya se emite).

> **Requisito obligatorio de E6**: el rechazo de «Continuar» antes de la hora de `provider_wait` se muestra traducido (sistema de i18n existente), con la fecha y hora en el formato del idioma del usuario; hoy llega en inglés y en ISO (PV-28).

> **Antes del cierre integral de R3.1**: un resumen cortado por el límite de salida durante la compactación no debe dejar la ejecución irrecuperable (PV-28).

> **Requisitos para E7 sobre «Continuar» tras un filtrado** (`content_filtered`): la reanudación manual no autoriza a ejecutar herramientas; una llamada no ejecutada no se reproduce automáticamente; toda nueva solicitud de herramienta pasa por permisos, aprobaciones, procedencia e idempotencia vigentes; y continuar no puede servir para eludir el filtrado del proveedor. Hoy se reenvían al modelo el texto filtrado y la llamada como no ejecutada (aceptado provisionalmente).
>
> **Incidencia conocida, a investigar antes del cierre de R3.1** (PV-25): caída intermitente de la suite con `0xC0000409`.
>
> Ver `docs/desarrollo/R3.1-PROGRESO.md`.
