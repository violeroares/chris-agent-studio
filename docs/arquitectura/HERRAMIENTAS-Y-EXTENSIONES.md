# Herramientas, extensibilidad y automatización

Estado: **[PROPUESTA]**. Contrato `ToolDefinition` en CONTRATOS-TECNICOS.md §6.

## 1. Arquitectura

```mermaid
flowchart LR
  RUN[Run del agente] --> REG[ToolRegistry]
  REG --> POL{PolicyEngine<br/>allow / ask / deny}
  POL -->|ask| APR[Bandeja de aprobación]
  POL -->|allow| HOST[ToolHost]
  HOST --> NAT[Nativas<br/>fs, terminal, git, web,<br/>checkpoints, memoria, artefactos]
  HOST --> MCPC[Cliente MCP]
  HOST --> PLG[Herramientas de plugins]
  HOST --> SUB[Subagentes]
  HOST --> HK[Hooks pre/post]
  MCPC --> S1[MCP stdio<br/>proceso hijo]
  MCPC --> S2[MCP remoto<br/>Streamable HTTP + OAuth]
```

Todas las herramientas, sin importar su origen, pasan por el mismo **registro → política → ejecución → auditoría**.

## 2. Registro y descubrimiento

- Nombre único con espacio de nombres: `fs.read_file`, `terminal.run`, `mcp.<servidor>.<herramienta>`, `plugin.<id>.<herramienta>`.
- Cada herramienta declara `version`, esquemas JSON Schema 2020-12, `effects` e `idempotent`. Las herramientas MCP sin metadatos de efectos se tratan como `external_side_effect` (pedir aprobación) salvo que el usuario configure lo contrario.
- La lista que se envía al modelo se filtra por agente, modo y proyecto, y se ordena de forma determinista (mejora la caché de prompt).

## 3. Herramientas nativas

Nivel de confianza según SEGURIDAD.md §1 (N1 = controlada por la app; N2 = proceso con permisos del usuario).

| Grupo | Herramientas | Nivel | Etapa |
|---|---|---|---|
| Archivos | `fs.list`, `fs.read_file`, `fs.search`, `fs.write_file`, `fs.edit` (reemplazo exacto con `expectedSha256`), `fs.move`, `fs.delete` | N1 | R3 |
| Terminal | `terminal.run` (comando con timeout y límites), `terminal.session` (PTY ConPTY compartida) | **N2** | R3 |
| Checkpoints | `checkpoint.create/list/restore` | N1 | R3 |
| Memoria | `memory.search/write/list` | N1 | R2 |
| Orquestación y plan | `tasks.*` (ORQUESTACION-MULTIAGENTE.md §9), `user.ask` | N1 | R5 |
| Web | `web.fetch` vía `HttpClient` con hosts aprobados | N1 | R8 |
| Archivos generados | Markdown, CSV, HTML | N1 | R8 |
| Artefactos | `artifact.create/update` | N1 | R10 |
| Git básico | `git.status/diff/log/commit/branch` (librería o `git` con argumentos validados); `push` siempre con aprobación | N1 (lectura) / N2 (`git` CLI) | R9 |
| Pruebas | `tests.run` con detección de runner y resultado estructurado | **N2** | R9 |
| Navegador | `browser.open/read/screenshot` sobre `WebContentsView` aislado | N1 | R11 |
| Navegador con acciones | `browser.click/type` | N1 | R16 |
| Procesos | `devserver.start/stop/logs` | **N2** | R11 (vista previa básica) / R16 |
| Computer Use | Captura y entrada de teclado/ratón con aprobación por sesión | N2 | POST |

`fs.search`: **[PENDIENTE]** ripgrep empaquetado (licencia MIT/Unlicense, tamaño) o búsqueda en JS.

## 4. MCP

**[VERIFICADO]** La revisión vigente de la especificación MCP es **2026-07-28** (anterior: 2025-11-25). Cambios relevantes: protocolo sin estado (se elimina el *handshake* `initialize`; versión y capacidades en `_meta` de cada petición), nuevo `server/discover`, eliminación de sesiones en Streamable HTTP, `subscriptions/listen`, tareas como extensión oficial, patrón *Multi Round-Trip Requests* para elicitación, deprecación de Roots, Sampling y Logging, y de Dynamic Client Registration en favor de *Client ID Metadata Documents*; las credenciales OAuth deben asociarse al emisor. Fuente: https://modelcontextprotocol.io/specification/2026-07-28/changelog (consultada 2026-12-10).

Decisiones **[PROPUESTA]**:
- Usar el SDK oficial de TypeScript de MCP en la versión que soporte 2026-07-28 y mantener compatibilidad con servidores 2025-11-25 (muchos servidores tardarán en migrar). **[PENDIENTE]** verificar estado del SDK TS.
- Beta (R11): servidores **stdio** locales como procesos hijos supervisados (**N2**: corren con permisos del usuario y con red sin control de la app), con entorno mínimo, cwd concedido, Job Object y registro de stderr.
- V1 (R15): servidores remotos por Streamable HTTP con OAuth (PKCE, redirección por *loopback* o protocolo propio `cas://`), credenciales guardadas por emisor.
- No implementar Sampling ni Roots (deprecados); pasar carpetas como parámetros o configuración.
- Importación de configuraciones de otras apps solo como *archivo que el usuario elige*, nunca leyendo silenciosamente configuraciones ajenas.

## 5. Skills

Paquete de instrucciones + recursos (plantillas, scripts) con `SKILL.md` y metadatos (nombre, descripción, cuándo usarla). El agente ve solo nombre y descripción; carga el contenido cuando la usa (ahorro de contexto). Los scripts de una skill se ejecutan con las mismas políticas que `terminal.run` (N2). **Skills básicas antes de la beta (R12)**: instalación desde carpeta o ZIP, activación por proyecto/agente, carga diferida; sin catálogo. **[PENDIENTE]** evaluar compatibilidad con el formato abierto de skills usado por otros agentes para facilitar la reutilización.

## 6. Hooks

Puntos: `run.before`, `tool.before` (puede bloquear o modificar entrada), `tool.after`, `run.after`, `thread.completed`. Un hook es un comando (N2) o una función de plugin, con timeout y permisos propios. Los hooks no pueden ampliar permisos. Etapa R15 (V1).

## 7. Plugins

- **Manifiesto** `cas-plugin.json`: `id`, `version` (semver), `engines.cas` (rango de API de extensiones), `contributes` (`skills`, `mcpServers`, `agents`, `hooks`, `tools`), `permissions` solicitados, firma opcional.
- **Ciclo de vida**: instalar (desde archivo o catálogo; muestra permisos solicitados) → habilitar → actualizar (diff de permisos; si aumentan, nueva aprobación) → deshabilitar → eliminar (con opción de conservar datos).
- **Ejecución**: el código de plugins **no corre en el Core Host**. Corre en un proceso hijo propio con una API RPC limitada. Esto evita que acceda a la base de datos o a secretos **a través de la app**, pero el proceso sigue teniendo los permisos del usuario en el sistema (**N2**): puede leer archivos del usuario y usar la red. No es un sandbox. Plugins con código: V1 básicos, avanzados y catálogo en POST.
- **Compatibilidad**: la API de extensiones se versiona aparte del protocolo de la interfaz; las majors anteriores se soportan al menos 12 meses.

## 8. Subagentes

Un agente puede invocar a otro como herramienta (`agent.<id>.run`) con contexto aislado y presupuesto; devuelve un resultado resumido. Los subagentes heredan como máximo los permisos del agente que los invoca (nunca más). Etapa R16.

## 9. Tareas en segundo plano, programadas y por eventos

| Tipo | Requiere Windows encendido | Requiere app abierta | Etapa |
|---|---|---|---|
| Segundo plano (hilo largo) | Sí | Sí (puede estar minimizada en la bandeja) | R5 |
| **Programada básica** (diaria/semanal/cron simple) | Sí | Sí (abierta o en bandeja) | **R12 (beta)** |
| Programada con inicio de la app al iniciar sesión | Sí | Se inicia sola | V1 |
| Por eventos locales (archivo cambia, hilo termina) | Sí | Sí | POST |
| Remota (servidor propio) | No | No | POST, requiere `apps/server` |

- Cada tarea guarda `runtime_location` (`local` | `remote-server`) y la interfaz indica claramente "requiere este equipo encendido y la app abierta".
- Tareas perdidas mientras la app estaba cerrada: política por tarea (`skip` | `run_once_on_start`).
- Una tarea programada se ejecuta como un Run sin usuario presente: **las operaciones que requieren aprobación quedan en espera** y notifican; nunca se auto-aprueban. Solo se ejecutan sin intervención las cubiertas por reglas `allow_always` creadas por el usuario para esa tarea.
- No se instala un servicio de Windows (más privilegios y superficie). El Programador de tareas de Windows para despertar la app se evalúa en V1. **[PENDIENTE]**

## 10. Notificaciones

Notificaciones nativas de Windows (API de Electron) para: aprobación requerida, hilo completado/fallido, tarea programada completada, motor caído. Configurables por proyecto; agrupadas para evitar ruido.

## 11. Artefactos

Tipos: Markdown, código, archivo y HTML interactivo (etapa R10, antes de la beta). Los HTML se renderizan en un `WebContentsView` o `iframe` **sandbox** con origen propio (`cas-artifact://<id>`), CSP estricta, sin Node, sin acceso a la red por defecto y sin acceso a la API del puente. Versionado por `artifact_versions`. Detalle de aislamiento en SEGURIDAD.md.

## Estado R3 (hecho verificado)

Herramientas nativas disponibles: `fs.list`, `fs.read_file`, `fs.search` (literal, JavaScript; cierra PV-12), `fs.write_file`, `fs.edit` (N1) y `terminal.run` (N2). El registro (`tools.list`) las muestra con nivel de confianza, efectos e idempotencia en la página «Herramientas». Conectores, MCP, habilidades y complementos siguen fuera de alcance (R9 en adelante). Ver ADR-054…064.
