# Integraciones con agentes externos

Estado: **[PROPUESTA]** — nuevo en la Revisión 3 (2026-12-10). Fuentes oficiales consultadas el **2026-12-10**. Nada de lo que aquí figura como "verificado" se probó todavía en el equipo de Chris: "verificado" significa **documentado oficialmente**; la verificación práctica se hace en la etapa indicada (R4, R7, R13) y su resultado actualiza este documento.

## 1. Principios

1. **Agentes propios y externos son igual de centrales.** Un agente propio es un bucle que controla Chris Agent Studio (herramientas, contexto, memoria, permisos) sobre un modelo vía API. Un agente externo es un sistema de agentes existente al que se le delega trabajo por su **interfaz oficial**.
2. **Solo interfaces oficiales.** Nada de extraer credenciales, leer archivos de sesión, automatizar interfaces gráficas, interceptar tráfico ni reutilizar sesiones de forma no documentada.
3. **Instalado no es autorizado.** Que una app esté instalada no da acceso a su sesión, suscripción ni credenciales. La app puede **detectar** una instalación (ejecutable en PATH, ubicación documentada), pero el acceso lo da la interfaz oficial y la autenticación que esa interfaz admita.
4. **No modificar configuraciones ajenas.** La app no escribe la configuración de OpenCode, Codex, Claude Code ni DeepSeek Harness. Si un agente necesita configuración, se le indica al usuario cómo hacerlo en esa herramienta.
5. **Capacidades explícitas.** Cada adaptador declara lo que puede y no puede hacer (`AgentCapabilities`, CONTRATOS-TECNICOS.md §17). La interfaz y el coordinador solo usan lo declarado.
6. **Nada garantizado hasta verificarlo.** Cada integración tiene una clasificación y una fecha.

## 2. Clasificación

| Clase | Significado |
|---|---|
| **Verificada (documental)** | Existe una interfaz oficial documentada que permite delegar con una autenticación que podemos usar legítimamente. Falta la prueba práctica. |
| **Potencial** | Hay indicios oficiales, pero falta documentación de la interfaz o no se leyó completa. |
| **Condicionada a autorización** | Técnicamente posible, pero depende de un permiso del proveedor (acuerdo de socio, aprobación previa) o de condiciones que hoy no cumplimos. |
| **No disponible** | No existe interfaz oficial para delegar en ese producto. |

## 3. Resumen

| Integración | Interfaz | Clase | Etapa |
|---|---|---|---|
| **OpenCode** vía `opencode acp` | ACP v1 por stdio | **Verificada (documental)** | **R4** (primera integración externa) |
| OpenCode vía `opencode serve` / SDK | HTTP OpenAPI 3.1 / SDK TS | Verificada (documental), experimental | Alternativa si ACP no alcanza |
| **Codex** vía `codex app-server` con API key | JSON-RPC 2.0 por stdio | **Verificada (documental)** | **R7** (candidato a segundo agente externo) |
| Codex app-server con inicio de sesión de ChatGPT | Ídem | **Condicionada** (SIWC para apps comerciales vía socios; D-12 pospuesto) | Futuro |
| Codex Desktop (la app) | Ninguna para clientes externos | **No disponible** como delegado; se integra el binario `codex app-server` | — |
| **Claude** vía Agent SDK o adaptador `claude-agent-acp` con API key | SDK TS/Python o ACP | **Verificada (documental)** | **R7** (alternativa de segundo agente externo) |
| Claude Code con la suscripción del usuario lanzado desde la app | CLI | **Condicionada** (Anthropic exige API key a productos de terceros salvo aprobación previa; D-17 pospuesto) | Futuro |
| Claude Desktop como delegado | Ninguna | **No disponible** | — |
| Claude Desktop consumiendo un servidor MCP de la app | MCP (Claude Desktop como cliente) | **Potencial (inversa)** | V1 (R15) |
| **DeepSeek Harness** (dsh) | App de escritorio, web UI, SDK Python y modos CLI mencionados | **Potencial** (falta documentación de interfaz para clientes externos) | Investigación continua; R13 si se verifica |
| Modelos DeepSeek como agente propio | API OpenAI/Anthropic-compatible | Verificada (es un proveedor, no un agente externo) | R1 |
| Otros agentes ACP (Gemini CLI, codex-acp) | ACP | Potencial (cubiertos por el cliente ACP genérico) | R13 |

## 4. Ficha por integración

Campos de cada ficha: interfaz, madurez, autenticación admitida, reutilización de configuración, sesiones (crear/reanudar), envío de instrucciones, eventos de progreso, streaming, herramientas, permisos y aprobaciones, cancelación, directorio de trabajo, concurrencia, recuperación, restricciones comerciales y de distribución, licencia, limitaciones.

### 4.1 OpenCode — `opencode acp` (prioridad 1)

Fuente: https://opencode.ai/docs/cli/acp (consultada 2026-12-10).

| Campo | Valor |
|---|---|
| Interfaz | Proceso hijo que habla **ACP v1** (JSON-RPC 2.0 delimitado por líneas) por stdio. Inicia un servidor privado interno; **no abre puertos**. |
| Madurez | Documentado oficialmente; ACP v1 estable; algunas extensiones (uso, compactación) se apoyan en RFD en borrador. |
| Autenticación | La que el usuario ya configuró en OpenCode (`opencode auth login`, proveedores en su configuración). El método ACP `authenticate` **no recoge credenciales**: el inicio de sesión se hace en la terminal de OpenCode. La app nunca ve las claves. |
| Reutilización de configuración | **Sí**: reutiliza la configuración existente para el directorio de trabajo (modelos, agentes, comandos, skills, instrucciones, plugins, servidores MCP y credenciales de proveedores). Encaja con el escenario Basalt (§5). |
| Sesiones | Crear, cargar (con reproducción del historial), reanudar, bifurcar, listar, cerrar y borrar. Reanudar y bifurcar no reproducen el historial. |
| Instrucciones | `session/prompt`. |
| Progreso y streaming | Notificaciones `session/update` (mensajes, herramientas, planes); estados de compactación, uso y reintento. Sesiones hijas para subagentes. |
| Herramientas | Las de OpenCode y sus MCP; el cliente puede ofrecer `fs/*` y `terminal/*` si los implementa (no lo haremos en R4: OpenCode usa los suyos). |
| Permisos | `session/request_permission` y formularios; la app los muestra en su bandeja de aprobaciones. |
| Cancelación | `session/cancel`. |
| Directorio de trabajo | `cwd` absoluto obligatorio; directorios adicionales admitidos. |
| Concurrencia | **Un prompt a la vez por sesión**; varias sesiones posibles. El scheduler de la app lo respeta. |
| Recuperación | Cargar o reanudar sesión tras reiniciar la app. |
| Restricciones | Ninguna comercial conocida para lanzarlo como proceso del usuario; la app no redistribuye OpenCode (el usuario lo instala). Licencia: **pendiente de confirmar** en el repositorio oficial. |
| Limitaciones | Sin MCP por SSE ni OAuth de MCP en modo ACP; reanudar/bifurcar sin reproducción. |

Alternativas oficiales de OpenCode: `opencode serve` (HTTP OpenAPI 3.1, ~212 operaciones, experimental, autenticación por código de emparejamiento) y el SDK (`OpenCode.create()`, `sessions.create`, `sessions.prompt`, `events.subscribe()`). Se mantienen como plan B si ACP no cubre algo; ACP se prefiere porque el mismo cliente sirve para otros agentes.

### 4.2 Codex — `codex app-server` (prioridad 2)

Fuentes: https://learn.chatgpt.com/docs/app-server y https://openai.com/index/unlocking-the-codex-harness (consultadas 2026-12-10).

| Campo | Valor |
|---|---|
| Interfaz | JSON-RPC 2.0 por stdio (sin la cabecera `jsonrpc`). WebSocket experimental y no soportado. Es el "método de integración de primera clase" que OpenAI mantiene; lo usan VS Code, la app Codex, Codex Web, la CLI, JetBrains y Xcode. |
| Madurez | Oficial y estable en su núcleo; muchas funciones requieren la capacidad `experimentalApi`. |
| Autenticación | **API key de OpenAI: viable.** Inicio de sesión con ChatGPT a través del app-server desde una app propietaria no socia: **condicionado** (SIWC para apps comerciales requiere el formulario de socios; D-12 pospuesto). |
| Reutilización de configuración | Métodos `config/*` y `mcpServer/*` para leer/escribir configuración de Codex; **la app solo lee** (principio 4). |
| Sesiones | `thread/start`, `thread/resume`, `thread/fork`, `thread/list`, `thread/archive`. |
| Instrucciones | `turn/start`; `turn/steer` permite **añadir instrucciones durante el turno** (útil para la intervención del usuario). |
| Progreso y streaming | Notificaciones de elementos y deltas por turno. |
| Herramientas | Las de Codex (comandos, edición de archivos, MCP); `command/exec`, `fs/*`, `review/start`. |
| Permisos | Solicitudes de aprobación con decisiones `accept`, `acceptForSession`, `decline`, `cancel`; políticas de sandbox `readOnly`, `workspaceWrite`, `dangerFullAccess`, `externalSandbox`. La app usará por defecto `workspaceWrite` limitado al ámbito de escritura de la tarea. |
| Cancelación | `turn/interrupt`. |
| Directorio de trabajo | Por hilo. |
| Concurrencia | Varios hilos; un turno activo por hilo. |
| Recuperación | `thread/resume`. |
| Restricciones | Uso de la API sujeto a los términos de OpenAI; la app no redistribuye Codex. Código abierto en `openai/codex`; licencia **pendiente de confirmar**. |
| Limitaciones | Dependencia de funciones experimentales; la app de escritorio de Codex no es el punto de integración. |

### 4.3 Claude — Agent SDK, `claude-agent-acp` y Claude Code

Fuentes: https://code.claude.com/docs/en/agent-sdk/overview, https://code.claude.com/docs/en/authentication, https://claude.com/docs/third-party/claude-desktop/extensions (consultadas 2026-12-10).

| Campo | Valor |
|---|---|
| Interfaz | Agent SDK (TS/Python) que ejecuta el binario de Claude Code; o el adaptador ACP `claude-agent-acp` construido sobre el SDK (encaja con el cliente ACP genérico). |
| Madurez | Oficial y estable. |
| Autenticación | **Solo API key** (Console, Bedrock, Vertex, Foundry) para productos de terceros: "salvo aprobación previa, Anthropic no permite a terceros ofrecer el inicio de sesión de claude.ai ni sus límites, incluidos agentes construidos con el Agent SDK". La suscripción del usuario solo se usa en el binario no modificado que el propio usuario ejecuta. |
| Reutilización de configuración | Configuración de proyecto de Claude Code (CLAUDE.md, ajustes, MCP) en el `cwd`. **La app nunca lee `%USERPROFILE%\.claude\.credentials.json`.** |
| Sesiones, progreso, permisos, cancelación | Sesiones reanudables, streaming de mensajes, hooks y callbacks de permisos, interrupción (vía SDK o ACP). |
| Restricciones | Términos comerciales; marca: se permite "Claude Agent" o "Powered by Claude", **no** "Claude Code". |
| Claude Desktop | **No disponible como delegado**: no hay API documentada para que una app externa le envíe instrucciones. Solo es posible la integración **inversa**: que Claude Desktop consuma un servidor MCP que exponga Chris Agent Studio (V1). |

### 4.4 DeepSeek Harness (dsh)

Fuentes: https://www.deepseek.com/en/harness/ y https://deepseek-harness.github.io/deepseek-harness/en/guide/quickstart (consultadas 2026-12-10).

| Campo | Valor |
|---|---|
| Interfaz | App de escritorio oficial (macOS, Windows x64), interfaz web (`npx @deepseek-ai/dsh web`); la documentación menciona un **SDK de Python** y "otros modos de CLI" que **no se leyeron completos**. No se encontró ACP ni API HTTP documentada para clientes externos. |
| Madurez | Vista previa pública; arquitectura "todo es un plugin". |
| Autenticación | API key de DeepSeek configurada en la propia app (Ajustes → Modelos); también otros proveedores y endpoints compatibles con OpenAI. |
| Licencia | MIT (según la página oficial). |
| Clase | **Potencial**: se investiga el SDK y los modos CLI antes de R13. Distinguir la app oficial de varios envoltorios no oficiales en GitHub con nombres similares. |
| Alternativa inmediata | Usar los modelos de DeepSeek (`deepseek-flash`, `deepseek-v4-pro`, 1M de contexto) como **agente propio** vía API desde R1. |

### 4.5 Cliente ACP genérico

Fuente: https://agentclientprotocol.com/protocol/v1/overview (consultada 2026-12-10).

- Línea base del agente: `initialize`, `authenticate`, `session/new`, `session/prompt`; opcionales `session/load`, `session/set_mode`, etc.; notificación `session/cancel`.
- Línea base del cliente: `session/request_permission`; opcionales `fs/*`, `terminal/*`, `elicitation/create`; notificaciones `session/update`.
- Agentes con soporte: OpenCode (nativo), Claude (`claude-agent-acp`, API key), Codex (`codex-acp`), Gemini CLI.
- **Decisión** (ADR-031): un único `AcpAgentAdapter` que traduce ACP al modelo de eventos de la app; los agentes ACP se añaden como **perfiles** (comando, argumentos, capacidades conocidas), no como código nuevo.

## 5. Escenario OpenCode + Basalt

Configuración actual de Chris: OpenCode Desktop con proveedor "Basalt Local", API `http://127.0.0.1:8080/v1`, modelo Qwen4-35B-A3B NVFP4, contexto 196.608.

Dos modos que **coexisten**:

| Modo | Cómo | Quién controla el bucle | Cuándo conviene |
|---|---|---|---|
| **A. Delegación a OpenCode** | La app lanza `opencode acp` con `cwd` del proyecto; OpenCode reutiliza su configuración y habla con Basalt | OpenCode (sus herramientas, sus agentes) | Tareas de código donde OpenCode ya funciona bien |
| **B. Agente propio sobre Basalt** | La app se conecta directamente a `http://127.0.0.1:8080/v1` como proveedor OpenAI-compatible | Chris Agent Studio (sus herramientas, memoria, permisos) | Tareas donde se quiere control total del contexto y de las herramientas |

Reglas: la app **no modifica** la configuración de OpenCode ni de Basalt; **no inicia ni detiene** Basalt; ambos modos comparten la cubeta del motor Basalt en el scheduler (`max running 1` en Basalt implica una inferencia a la vez, que se respeta para no saturar el motor).

## 6. Detección

| Agente | Detección prevista | Nunca |
|---|---|---|
| OpenCode | `opencode` en PATH; `opencode --version` | Leer su almacenamiento de credenciales |
| Codex | `codex` en PATH; `codex --version` | Leer `auth.json` u otros archivos de sesión |
| Claude Code | `claude` en PATH; versión | Leer `.credentials.json` |
| DeepSeek Harness | Pendiente de documentación | Leer su configuración de claves |

La detección solo sugiere; el usuario confirma cada conexión.

## 7. Verificación práctica

| Etapa | Prueba |
|---|---|
| R4 | OpenCode vía ACP en el equipo de Chris: crear sesión, prompt, eventos, permiso, cancelación, reanudar; con Basalt como proveedor de OpenCode. Resultado → clase "Verificada (práctica)" o reclasificación. |
| R7 | Codex app-server con API key **o** `claude-agent-acp` con API key (según disponibilidad de claves de Chris). |
| R13 | DeepSeek Harness si su interfaz se documenta; otros agentes ACP. |
