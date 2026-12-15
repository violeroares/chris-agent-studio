# Requerimientos funcionales y matriz por etapa

Estado: **[PROPUESTA]** — Revisión 3 (2026-12-10). Las etapas se renumeraron con el roadmap de la revisión 3 (ROADMAP.md); se añadieron RF-AGT (agentes propios y externos) y RF-COORD (coordinación, delegación e intervención). Los requerimientos de la revisión 2 se conservan.

Hitos:
- **H1 — MVP técnico interno**: uso exclusivo de Chris; sin firma; R0–R7.
- **H2 — Beta funcional distribuible (v0.1)**: instalable por terceros; Chat, Work y Code presentes como pilares; R8–R14.
- **V1**: versión estable posterior; R15+.
- **POST**: posterior a V1.

La columna *Etapa* indica dónde se entrega la primera versión utilizable del requerimiento (ver ROADMAP.md).

## RF-CHAT — Conversaciones

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-CHAT-01 | Crear, renombrar, archivar, buscar y eliminar conversaciones | H1 | R1 |
| RF-CHAT-02 | Streaming con cancelación inmediata | H1 | R1 |
| RF-CHAT-03 | Markdown, tablas y código con resaltado | H1 | R1 |
| RF-CHAT-04 | Adjuntos de texto e imágenes (aviso si el modelo no tiene visión) | H1 | R1 |
| RF-CHAT-05 | Editar y regenerar creando ramas; navegar ramas | H1 | R1 |
| RF-CHAT-06 | Seleccionar agente y modelo; cambiar de modelo en cualquier turno | H1 | R1 |
| RF-CHAT-07 | Mostrar modelo, tokens, coste estimado y ocupación de contexto | H1 | R1/R2 |
| RF-CHAT-08 | Búsqueda de texto completo | H1 | R1 |
| RF-CHAT-09 | Herramientas desde el chat con tarjetas de llamada/resultado | H1 | R3 |
| RF-CHAT-10 | Artefactos con versiones y visualización aislada | H2 | R10 |
| RF-CHAT-11 | Exportar conversación a Markdown y JSON | H1 | R1 |
| RF-CHAT-12 | PDF y documentos como adjuntos (extracción de texto) | H2 | R8 |

## RF-PROJ — Proyectos persistentes y coordinador

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-PROJ-01 | Proyecto con instrucciones, coordinador y modelo por defecto | H1 | R2 (coordinador: R5) |
| RF-PROJ-02 | Vincular varias carpetas y repositorios con permisos | H1 | R2 |
| RF-PROJ-03 | Conversación principal con el coordinador | H1 | R5 |
| RF-PROJ-04 | El coordinador crea hilos con objetivo, agente, modelo y contexto compartido explícito | H1 | R5 |
| RF-PROJ-05 | Ejecución paralela respetando límites independientes | H1 | R6 |
| RF-PROJ-06 | Estado y progreso de cada hilo | H1 | R5 |
| RF-PROJ-07 | Conversación directa con cualquier hilo | H1 | R6 |
| RF-PROJ-08 | Informes de hilos al coordinador | H1 | R5 |
| RF-PROJ-09 | Dependencias simples entre hilos (esperar a otro) | H1 | R5 |
| RF-PROJ-09b | DAG avanzado y plantillas de equipo | V1 | R17 |
| RF-PROJ-10 | Memoria y documentación del proyecto | H1 | R2 |
| RF-PROJ-11 | Artefactos compartidos a nivel proyecto | H2 | R10 |
| RF-PROJ-12 | Bandeja de autorizaciones del proyecto | H1 | R3/R5 |
| RF-PROJ-13 | Notificaciones de Windows | H1 | R6 |
| RF-PROJ-14 | Recuperación de hilos tras reinicio | H1 | R6 |
| RF-PROJ-15 | Prevención de conflictos: ámbitos de escritura, leases + hash | H1 | R6 |
| RF-PROJ-15b | Worktrees por hilo en repositorios Git | H2 | R9 |
| RF-PROJ-16 | Proyecto de un solo agente | H1 | R2 |
| RF-PROJ-17 | **Planificación y aprobación de tareas**: el agente propone un plan, el usuario lo aprueba/edita antes de ejecutar | H1 | R5 |
| RF-PROJ-18 | Coordinación de tareas remotas | POST | — |

> **0.0.16 (implementado, ADR-114)**: la pestaña Contexto del espacio del proyecto administra los recursos del proyecto en una sola lista honesta: documentación (RF-PROJ-10), artefactos (RF-PROJ-11) y carpetas vinculadas (RF-PROJ-02), más archivos incorporados con copia administrada y fijados (referencias, nunca copias ni accesos). Superficie completa en CONTRATOS-TECNICOS.md, sección «Recursos del proyecto».

## RF-WORK — Modo Work (pilar)

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-WORK-01 | Trabajar sobre carpetas locales concedidas | H1 | R3 |
| RF-WORK-02 | Tareas de varios pasos con plan visible y progreso (vista Work) | H2 | R8 |
| RF-WORK-03 | Lectura web (`web.fetch`) y búsqueda vía proveedor o MCP | H2 | R8 / R11 |
| RF-WORK-04 | Generación de archivos Markdown, CSV, HTML | H2 | R8 |
| RF-WORK-04b | DOCX/XLSX/PDF mediante skills o extensiones | V1 | R15 |
| RF-WORK-05 | Tareas programadas básicas (app abierta o en bandeja) | H2 | R12 |
| RF-WORK-06 | Tareas por eventos | POST | — |
| RF-WORK-07 | Navegador integrado básico (navegar, leer, capturar) | H2 | R11 |
| RF-WORK-07b | Navegador controlable con acciones (clic, escribir) | V1 | R16 |
| RF-WORK-08 | Computer Use | POST | — |
| RF-WORK-09 | MCP stdio local | H2 | R11 |
| RF-WORK-09b | MCP remoto con OAuth | V1 | R15 |

## RF-CODE — Modo Code (pilar)

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-CODE-01 | Abrir repositorios locales | H1 | R2 |
| RF-CODE-01b | Clonar remotos con credenciales del usuario | V1 | R16 |
| RF-CODE-02 | Diffs revisables antes de aplicar | H2 | R9 |
| RF-CODE-03 | Terminal integrada compartida (N2) con aprobación | H1 | R3 |
| RF-CODE-04 | Git básico: estado, diff, commit, ramas; push solo con aprobación | H2 | R9 |
| RF-CODE-05 | Checkpoints y restauración | H1 | R3 |
| RF-CODE-06 | Ejecutar pruebas y mostrar resultados estructurados | H2 | R9 |
| RF-CODE-07 | Servidores de desarrollo supervisados y vista previa | H2 (vista previa básica) / V1 | R11 / R16 |
| RF-CODE-08 | Agentes especializados (revisor, tester) | V1 | R16 |
| RF-CODE-09 | Revisión agregada por hilo | V1 | R16 |
| RF-CODE-10 | Agentes externos de código (OpenCode vía ACP en R4; Codex o Claude en R7; ver RF-AGT) | H1 | R4/R7 |

## RF-AGT — Agentes propios y externos (revisión 3)

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-AGT-01 | Definir **agentes propios**: nombre, rol, especialidad, instrucciones, modelo (cualquier proveedor o motor), herramientas, permisos y límites | H1 | R2 |
| RF-AGT-02 | La app funciona **sin GPU** usando solo proveedores cloud | H1 | R1 |
| RF-AGT-03 | Conectar **agentes externos** por su interfaz oficial (cliente ACP genérico; primero OpenCode) | H1 | R4 |
| RF-AGT-04 | Detectar instalaciones de agentes externos cuando sea posible, sin leer credenciales ni modificar su configuración | H1 | R4 |
| RF-AGT-05 | Reutilizar la configuración autorizada del agente externo (p. ej. OpenCode → Basalt) sin que la app toque sus credenciales | H1 | R4 |
| RF-AGT-06 | Cada adaptador declara sus **capacidades** y la interfaz oculta lo no soportado | H1 | R4 |
| RF-AGT-07 | Segundo agente externo (Codex app-server con API key o Claude vía adaptador ACP con API key, según verificación) | H1 | R7 |
| RF-AGT-08 | Agentes externos adicionales (DeepSeek Harness si se verifica una interfaz oficial; otros agentes ACP) | H2 | R13 |
| RF-AGT-09 | Mostrar la clasificación de cada integración (verificada, potencial, condicionada, no disponible) | H1 | R4 |
| RF-AGT-10 | Exponer Chris Agent Studio como servidor MCP para clientes como Claude Desktop (integración inversa) | V1 | R15 |

## RF-COORD — Coordinación, delegación e intervención (revisión 3)

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-COORD-01 | Elegir libremente el **agente coordinador** (propio o externo con capacidad suficiente) por proyecto y conversación | H1 | R5 |
| RF-COORD-02 | Habilitar agentes delegables por proyecto y por conversación | H1 | R5 |
| RF-COORD-03 | Modos **automático, supervisado y manual** de distribución de tareas | H1 | R5 |
| RF-COORD-04 | Uso de un solo agente sin funciones multiagente | H1 | R1 |
| RF-COORD-05 | Generación automática de instrucciones por agente (TaskBrief) visible y editable antes de delegar en modo supervisado | H1 | R5 |
| RF-COORD-06 | Resultados estructurados de cada delegación y contratos compartidos entre tareas | H1 | R5 |
| RF-COORD-07 | Ejecución simultánea de tareas independientes y secuencial de dependientes | H1 | R6 |
| RF-COORD-08 | Ámbitos de escritura por tarea y detección de conflictos | H1 | R6 |
| RF-COORD-09 | Cancelación individual y global; pausa cuando el agente la soporta | H1 | R6 |
| RF-COORD-10 | Reasignar una tarea a otro agente conservando su historial | H1 | R6 |
| RF-COORD-11 | Abrir el hilo de cualquier agente, ver instrucciones, respuestas, progreso y archivos modificados, intervenir y volver a la conversación principal sin perder estado | H1 | R6 |
| RF-COORD-12 | Varios proyectos y conversaciones ejecutándose a la vez | H1 | R6 |
| RF-COORD-13 | Solicitar correcciones y **auditorías cruzadas** entre agentes | H1 | R7 |
| RF-COORD-14 | Recuperación de errores: reintento, reasignación o escalado al usuario | H1 | R6 |
| RF-COORD-15 | Debate, votación y consenso | V1 | R17 |

## RF-MOD — Proveedores, modelos, motores

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-MOD-01 | Proveedores cloud con API key (Anthropic, OpenAI, DeepSeek, OpenRouter, compatible) | H1 | R1 |
| RF-MOD-02 | Conectar motores externos ya en ejecución (Basalt, Ollama, llama.cpp, Strata, compatible) por su API | H1 | R1/R6 |
| RF-MOD-03 | Descubrir modelos y capacidades | H1 | R1 |
| RF-MOD-04 | Probar conexión con diagnóstico por tipo de error | H1 | R1 |
| RF-MOD-05 | **Configuración inicial guiada** de proveedores y motores (primer arranque) | H1 básica / H2 pulida | R1 / R14 |
| RF-MOD-06 | Un motor administrado (iniciar/detener, configurar). **Opcional y complementario**: la app funciona sin él (ADR-032) | V1 | R19 |
| RF-MOD-06b | Segundo motor administrado; carga/descarga de modelos | V1 | R19 |
| RF-MOD-07 | Monitor de RAM, VRAM, CPU y métricas (tokens/s, TTFT) | H1 básico / H2 | R6 / R19 |
| RF-MOD-08 | Colas, prioridades y límites independientes por motor, proveedor, recursos y proyecto | H1 | R6 |
| RF-MOD-09 | Descarga de modelos | POST | — |
| RF-MOD-10 | Ubicación de runtime e inferencia registradas por Run | H1 | R1/R6 |

## RF-CTX — Contexto y memoria

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-CTX-01…05 | Presupuesto, conteo, reserva adaptativa, compactación, historial intacto | H1 | R2 |
| RF-CTX-06 | Memoria global y de proyecto | H1 | R2 |
| RF-CTX-06b | Memoria de agente | H2 | R12 |
| RF-CTX-07 | Memoria semántica | POST | — |

## RF-EXT — Extensibilidad

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-EXT-01 | Registro de herramientas nativas con esquemas, efectos y nivel N1/N2 | H1 | R3 |
| RF-EXT-02 | Cliente MCP stdio | H2 | R11 |
| RF-EXT-03 | MCP remoto | V1 | R15 |
| RF-EXT-04 | Skills básicas (instrucciones + recursos, sin código o con scripts N2 aprobados) | H2 | R12 |
| RF-EXT-05 | Hooks | V1 | R15 |
| RF-EXT-06 | Plugins con ciclo de vida | V1 (básicos) / POST (avanzados, catálogo) | R15 |
| RF-EXT-07 | Subagentes como herramienta | V1 | R16 |

## RF-SYS — Sistema

| ID | Requerimiento | Hito | Etapa |
|---|---|---|---|
| RF-SYS-01 | Español e inglés | H1 | R1 |
| RF-SYS-02 | Temas claro, oscuro, automático | H1 | R1 |
| RF-SYS-03 | Instalador por usuario sin Node.js | H2 | R14 (prueba interna en R0) |
| RF-SYS-04 | Actualizaciones firmadas con canales | H2 | R14 |
| RF-SYS-05 | Backup y restauración | H1 | R1 |
| RF-SYS-06 | Paquete de diagnóstico | H2 | R14 |
| RF-SYS-07 | Auditoría consultable | H1 | R3 |
| RF-SYS-08 | **Ubicaciones de almacenamiento configurables** (por defecto) | H1 | R0/R1 |
| RF-SYS-09 | **Migración de ubicaciones entre discos y limpieza selectiva** | H2 | R14 |

## Matriz por etapa (vista inversa)

| Etapa | Requerimientos |
|---|---|
| R0 | — (base ejecutable: ventana, Core Host, SQLite, empaquetado de prueba); RF-SYS-08 (rutas) |
| R1 | RF-CHAT-01…08, 11; RF-MOD-01…05 (básica), 10; RF-SYS-01, 02, 05; RF-AGT-02; RF-COORD-04 |
| R2 | RF-AGT-01; RF-CTX-01…06; RF-PROJ-01, 02, 10, 16; RF-CODE-01 |
| R3 | RF-CHAT-09; RF-WORK-01; RF-CODE-03, 05; RF-EXT-01; RF-SYS-07; RF-PROJ-12 |
| R4 | RF-AGT-03…06, 09 |
| R5 | RF-COORD-01…03, 05, 06; RF-PROJ-03, 04, 06, 08, 09, 17 |
| R6 | RF-COORD-07…12, 14; RF-PROJ-05, 07, 13, 14, 15; RF-MOD-02, 07 (básico), 08 |
| R7 | RF-COORD-13; RF-AGT-07 |
| **H1** | **MVP técnico interno** |
| R8 | RF-WORK-02, 03 (fetch), 04; RF-CHAT-12 |
| R9 | RF-CODE-02, 04, 06; RF-PROJ-15b |
| R10 | RF-CHAT-10; RF-PROJ-11 |
| R11 | RF-WORK-07, 09, 03 (búsqueda vía MCP); RF-CODE-07 (vista previa básica); RF-EXT-02 |
| R12 | RF-WORK-05; RF-EXT-04; RF-CTX-06b |
| R13 | RF-AGT-08 |
| R14 | RF-SYS-03, 04, 06, 09; RF-MOD-05 (pulida) |
| **H2** | **Beta v0.1** |
| R15–R19 | V1 (ver ROADMAP.md): extensiones, Code avanzado, debate y consenso, N3, gestión opcional de motores (RF-MOD-06) |
