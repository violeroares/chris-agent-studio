# Proveedores, modelos y motores

Estado: mixto; cada fila indica su estado. Todas las fuentes consultadas el **2026-12-09/10**. Las condiciones de los proveedores cambian con frecuencia: **revalidar cada adaptador antes de implementarlo y antes de cada release**.

## 0. Independencia del motor (revisión 3)

**Chris Agent Studio no es un motor de inferencia.** Se conecta a modelos y agentes que ya existen. Debe funcionar completo en un PC **sin GPU**, usando solo proveedores cloud. Conectar motores y agentes existentes tiene prioridad; **instalar, descargar o administrar motores es opcional y complementario** (V1, R19; ADR-032) y no condiciona el núcleo.

| Concepto | Qué es | Ejemplo |
|---|---|---|
| Proveedor | Servicio que expone modelos por API | Anthropic, DeepSeek, "Basalt Local" |
| Modelo | Pesos concretos servidos por un proveedor | Qwen4-35B-A3B NVFP4, `deepseek-v4-pro` |
| Motor de inferencia | Software que ejecuta modelos | Basalt, llama-server, Ollama |
| Motor externo | Motor que el usuario ya ejecuta; la app solo se conecta y nunca lo detiene | Basalt en `127.0.0.1:8080` |
| Motor administrado | Motor que la app inicia y detiene por pedido del usuario (opcional, V1) | — |
| Agente | Rol con instrucciones, herramientas y permisos sobre un modelo (propio) o un sistema de agentes (externo) | "Revisor", "OpenCode" |
| Runtime del agente | Quién ejecuta el bucle: la app (propio) o el sistema externo | Core Host / `opencode acp` |
| Ubicación de ejecución del agente | Dónde corre el runtime | Equipo local / servidor remoto (futuro) |
| Ubicación de inferencia | Dónde se generan los tokens | Motor local, cloud, motor remoto |

Ejemplo: OpenCode (agente externo, runtime local) → Basalt (motor externo, inferencia local); o agente propio "Frontend" (runtime en la app) → DeepSeek (inferencia cloud).

## 1. Principios de integración

1. **Solo mecanismos oficialmente soportados**: API key del propio usuario, OAuth cuando el proveedor lo autoriza explícitamente para aplicaciones de terceros, SDK/CLI oficiales sin modificar, o servidores compatibles bajo control del usuario.
2. **Nunca**: extraer tokens de otras aplicaciones (p. ej. archivos de credenciales de Claude Code o Codex), reutilizar sesiones web, imitar clientes oficiales, ni eludir límites.
3. **No asumir que una suscripción de consumidor (Claude Pro/Max, ChatGPT Plus/Pro) habilita el uso desde una aplicación de terceros.**
4. Cada usuario usa **sus propias credenciales**; Chris Agent Studio no revende ni intermedia consumo.
5. Capacidades declaradas por el proveedor/motor o descubiertas por API; nunca inventadas. Si un dato no se conoce, `null` y política conservadora.

## 2. Tipos de integración

| Tipo | Descripción | Ejemplos |
|---|---|---|
| API key | El usuario pega su clave de la consola del proveedor; se cifra con DPAPI | Anthropic, OpenAI, DeepSeek, OpenRouter |
| OAuth autorizado | Flujo oficial del proveedor para apps de terceros; tokens propios de la app | Sign in with ChatGPT (preview, ver §4), MCP remotos con OAuth |
| SDK | Librería oficial usada con API key | SDK de Anthropic / OpenAI para TypeScript |
| CLI/agente externo | La app lanza un binario oficial **instalado y autenticado por el usuario**, sin modificarlo | Claude Code, Codex CLI, OpenCode |
| Servidor compatible | Endpoint HTTP local o propio con API OpenAI- o Anthropic-compatible | Ollama, llama.cpp, Basalt, Strata, vLLM, LM Studio |

## 3. Proveedores cloud (`ModelProvider`)

Revisión 2: datos ampliados el 2026-12-10. **Investigación técnica temprana ≠ implementación**: lo que sigue informa el diseño; ningún adaptador se implementa antes de su etapa del roadmap.

| Proveedor | Autenticación permitida | API | Capacidades relevantes | Costes (referencia, cambian) | Etapa |
|---|---|---|---|---|---|
| **Anthropic** | API key de Claude Console (o Bedrock / Vertex / Foundry con credenciales del usuario) | Messages API | streaming, herramientas, visión, *prompt caching*, `count_tokens` exacto | Por token, según modelo (consultar precios oficiales al implementar) | R1 |
| **OpenAI** | API key de la plataforma | Responses API (preferida), Chat Completions | streaming, herramientas, visión, uso exacto en respuesta | Por token | R1 |
| **DeepSeek** | API key | OpenAI-compatible `https://api.deepseek.com`; Anthropic-compatible `https://api.deepseek.com/anthropic`; también Responses API **[VERIFICADO]** | Modelos `deepseek-flash` (V4.1-Flash, visión) y `deepseek-v4-pro`; contexto 1M; salida máx. 384K; tool calls; JSON; modos con y sin *thinking* (por defecto *thinking*); límite de concurrencia 2.500 / 500 **[VERIFICADO]** | Por 1M tokens, tarifa valle/pico: flash entrada (miss) 0,15/0,30 USD, salida 0,60/1,20; pro entrada (miss) 0,66/1,32, salida 1,98/3,96; las horas pico son UTC en días laborables **[VERIFICADO 2026-12-09]** | R1 (vía adaptador compatible) |
| **OpenRouter** | API key (Bearer) | OpenAI-compatible; `GET /api/v1/models` | Catálogo con `context_length`, `top_provider.max_completion_tokens`, `supported_parameters` (p. ej. `tools`, `reasoning`), `architecture.input_modalities`, `pricing` por token **[VERIFICADO]**. Nota oficial: entrada y salida comparten la ventana | Por token según modelo y proveedor final | R1 |
| Otros compatibles | API key o ninguna (local) | OpenAI- o Anthropic-compatible | Según servidor | — | R1+ |

Fuentes: https://api-docs.deepseek.com/quick_start/pricing · https://openrouter.ai/docs/api/api-reference/models/get-models.md (consultadas 2026-12-10).

Implicación para OpenRouter: los términos y la política de datos dependen también del **proveedor final** que atiende la petición; la interfaz debe mostrarlo y permitir restringir proveedores. **[PENDIENTE]** leer términos y política de datos de OpenRouter antes de R1.

### 3.1 Anthropic: condiciones verificadas

**[VERIFICADO]** (https://code.claude.com/docs/en/legal-and-compliance.md, consultado 2026-12-10):

- OAuth de planes Free/Pro/Max/Ultra/Team/Enterprise: destinado al uso ordinario de Claude Code y de las aplicaciones nativas de Anthropic.
- Desarrolladores que construyen productos, **incluido el Agent SDK**, deben usar **API key** de Claude Console o de un proveedor cloud soportado.
- No se permite a terceros ofrecer login de Claude.ai, enrutar peticiones con credenciales de planes de consumidor en nombre de sus usuarios, ni recoger, almacenar o intermediar credenciales o tokens de sesión de Claude.ai.
- Un usuario puede iniciar sesión con su suscripción en el **binario sin modificar** de Claude Code. Ofrecer Claude Code preinstalado o ejecutarlo dentro de un producto requiere aceptar los **Commercial Terms**, no modificar el binario, no desactivar sus métodos de autenticación y no pagar, revender ni intermediar el consumo.
- Marca: no usar "Claude Code"/"Anthropic" en el nombre o logo del producto propio.

Reportes secundarios: aclaración en febrero de 2026 y aplicación desde abril de 2026 (The Register 2026-02-20; Cybersecurity News).

## 4. Agentes externos (`ExternalAgentAdapter`)

**Revisión 3**: la matriz detallada, la clasificación (verificada / potencial / condicionada / no disponible) y la prioridad de integraciones se movieron a **INTEGRACIONES-AGENTES-EXTERNOS.md**, que prevalece sobre este apartado. Los agentes externos pasan a **H1** (R4: ACP + OpenCode; R7: segundo agente). Lo que sigue se conserva como registro de la revisión 2.

**Separación estricta [APROBADO D-05/D-09]**: `ModelProvider` entrega *inferencia* (tokens) a nuestro runtime, que controla herramientas, permisos y contexto. `ExternalAgentAdapter` delega un *turno completo* a otro agente (con su propio bucle, herramientas y, a veces, su propio sandbox); nuestro runtime solo orquesta, muestra eventos y aplica los permisos que el adaptador permite controlar. Contrato en CONTRATOS-TECNICOS.md §12.

**Regla [APROBADO]**: que la app pueda ejecutar un CLI oficial **no implica** que la modalidad de autenticación de ese CLI esté autorizada para terceros. Cada combinación *agente × autenticación* se evalúa por separado con fuente oficial.

### 4.1 Matriz de investigación temprana (sin implementar)

| Integración | Qué es | Protocolo | Autenticación autorizada para nuestra app | Control de permisos desde nuestra app | Licencia / términos | Estado |
|---|---|---|---|---|---|---|
| **Claude Agent SDK** (TS/Python) | Librería que ejecuta el binario de Claude Code como agente embebido | API de librería; lanza el binario | **Solo API key** (Console, Bedrock, Vertex, Foundry). La documentación oficial indica que, salvo aprobación previa, Anthropic no permite a terceros ofrecer login de claude.ai ni los límites de suscripción, **incluidos los agentes construidos con el Agent SDK** **[VERIFICADO]** | Permisos, hooks y modos de aprobación propios del SDK | Commercial Terms de Anthropic; restricciones de marca ("Claude Agent", "Powered by Claude"; prohibido "Claude Code") **[VERIFICADO]** | Investigado. Candidato POST como `ExternalAgentAdapter` con API key del usuario |
| **Claude Code CLI** del usuario | Binario oficial instalado y autenticado por el usuario | `claude -p --output-format json` (modo no interactivo) | Login de suscripción solo dentro del binario sin modificar; ejecutarlo dentro de un producto exige Commercial Terms. **[PENDIENTE]** confirmación de que una app propietaria distribuida puede lanzar el binario del usuario con su suscripción; consulta a ventas de Anthropic recomendada | Limitado a flags del CLI | Ídem | Investigado; **no autorizado** hasta confirmación |
| **Codex app-server** | Interfaz oficial que usa Codex para clientes ricos (p. ej. extensión de VS Code) | JSON-RPC 2.0 (sin cabecera) por **stdio**; WebSocket *experimental y no soportado*; primitivas *thread / turn / item*; métodos `thread/start|resume|fork`, `turn/start|steer|interrupt`, `review/start`, `command/exec`, `model/list`, `fs/*`, `mcpServer/*` **[VERIFICADO]** | (a) API key del usuario; (b) *Sign in with ChatGPT* con token propio de nuestra app (§4.2). Nunca `~/.codex/auth.json` | **Sí**: el servidor pide aprobación de comandos y cambios de archivos (`accept`, `acceptForSession`, `decline`, `cancel`); políticas de sandbox `readOnly`, `workspaceWrite`, `dangerFullAccess`, `externalSandbox` **[VERIFICADO]** | Código abierto en `openai/codex` (**[PENDIENTE]** confirmar licencia exacta); muchas funciones requieren capacidad `experimentalApi` | Investigado. Mejor candidato técnico POST/V1 |
| **OpenCode** | Agente de programación de código abierto; Chris ya lo usa | `opencode serve`: API HTTP con especificación OpenAPI 3.1 (≈212 operaciones), sesiones, mensajes, *fork*, compactación, *revert*, diffs, permisos, registro de eventos durable con `follow`; emparejamiento con código de un solo uso **[VERIFICADO]** (la superficie se declara *experimental*) | Usa sus propios proveedores configurados por el usuario; nuestra app no toca sus credenciales | Endpoints de permisos y formularios (detalle **[PENDIENTE]**) | Repositorio `anomalyco/opencode` (**[PENDIENTE]** licencia) | Investigado. Candidato POST; útil también para integrar el flujo actual de Chris |
| **Agent Client Protocol (ACP)** | Protocolo abierto entre clientes (editores) y agentes | Agentes listados: Claude (adaptador `claude-agent-acp`), Codex (adaptador `codex-acp`), OpenCode, Gemini CLI y otros **[VERIFICADO]** | Depende de cada agente (el adaptador de Claude usa el Agent SDK → API key) | Definido por el protocolo (**[PENDIENTE]** detalle de permisos y versión) | Abierto (**[PENDIENTE]** licencia y gobernanza) | Investigado. **Recomendación**: diseñar `ExternalAgentAdapter` compatible con ACP para cubrir varios agentes con un solo adaptador |

Fuentes (consultadas 2026-12-10): https://code.claude.com/docs/en/agent-sdk/overview.md · https://learn.chatgpt.com/docs/app-server.md (redirigido desde developers.openai.com/codex/app-server) · https://opencode.ai/docs/server/ · https://agentclientprotocol.com/get-started/agents.md

### 4.2 Sign in with ChatGPT (SIWC) y elegibilidad para una app propietaria

**[VERIFICADO]** (Help Center y términos de SIWC, vigentes desde 2026-11-04):
- SIWC es inicio de sesión de identidad (nombre, email, foto). Por separado, ciertas apps pueden pedir permiso para usar la **cuota del plan ChatGPT** del usuario (solo Plus y Pro); el usuario fija topes semanales por app; los créditos adicionales requieren otra aceptación.
- Apps listadas: código abierto (OpenCode, OpenClaw, Pi, T3) y comerciales (Amp, Warp, Kilo Code, Conductor, Devin, Notion, Vercel, entre otras). **Para apps comerciales el acceso es mediante formulario de interés**; el programa empezó con socios limitados. Los desarrolladores de código abierto usan la documentación pública.
- Términos: peticiones desde el *runtime del propio usuario* y para el usuario autenticado; uso en segundo plano solo con consentimiento expreso; el plan solo sirve para la app conectada (sin acceso general a la API para otras herramientas); el usuario debe poder usar su plan **sin pagarnos ni actualizar**; prohibido compartir/revender cuota, rotar cuentas o pedir contraseñas/cookies; tokens guardados **localmente y bajo control del usuario**; uso de marcas OpenAI solo autorizado.

**Consecuencia para Chris Agent Studio (licencia propietaria, D-10):** no es elegible por la vía de código abierto. La vía posible es el **formulario de socios comerciales** de OpenAI, con aprobación incierta. Además, la condición "usar el plan sin pagarnos" debe respetarse si en el futuro la app es de pago. **[PENDIENTE]** decisión de Chris sobre solicitar acceso (D-12).

Fuentes: https://help.openai.com/en/articles/20001410 · https://help.openai.com/articles/20001542 · https://openai.com/policies/sign-in-with-chatgpt-terms/ · https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server

### 4.3 Política resultante [PROPUESTA]

| Hito | Integraciones permitidas |
|---|---|
| MVP técnico interno y Beta | `ModelProvider` con API keys del usuario y servidores locales compatibles (desde R1) |
| H1 (revisión 3) | Cliente ACP genérico con OpenCode (`opencode acp`, configuración gestionada por OpenCode) en R4; Codex app-server con API key o Claude vía `claude-agent-acp` con API key en R7 |
| Condicionado a autorización explícita del proveedor | SIWC con cuota del plan; Claude Code con suscripción del usuario dentro de nuestra app |
| Nunca | Leer credenciales de otras apps (`~/.codex`, `~/.claude`…), reutilizar sesiones web o cookies, modificar binarios oficiales, compartir o revender cuota |

## 5. Motores locales

| Motor | Qué es | API | Licencia | Gestión de modelos | Estado |
|---|---|---|---|---|---|
| **Ollama** | Servidor local con gestor de modelos | API propia (`/api/chat`, `/api/tags`, `/api/ps`, …) y compatibilidad OpenAI | MIT | `/api/ps` informa modelos residentes con `size_vram`, `expires_at` y `context_length` **[VERIFICADO]**; carga/descarga mediante `keep_alive` **[PENDIENTE]** verificar en documentación vigente | Externo: R1 (H1) |
| **llama.cpp (`llama-server`)** | Servidor HTTP de llama.cpp | OpenAI-compatible (`/v1/chat/completions`, `/v1/models`), `/health`, `/props`, `/slots`, `/metrics` (con `--metrics`), `/tokenize` **[VERIFICADO]** | MIT | Un modelo por proceso en el modo clásico; **[PENDIENTE]** verificar modo *router*/multi-modelo vigente | Externo: R1 (H1); administrado: opcional, R19 |
| **Basalt** | Motor de inferencia local optimizado para GPUs NVIDIA Blackwell (cc 12.0/12.1) | OpenAI- y Anthropic-compatible **[VERIFICADO]** | MIT (modelos con licencia propia) | Configuración por `basalt_config.json` y `basalt serve --config`; offload de expertos MoE a RAM; v0.7.0 (2026-12-06) añade Qwen4-35B-A3B; escucha en 127.0.0.1 por defecto. **Chris usa v0.7.2 con Qwen4-35B-A3B NVFP4 en una RTX 5070 Ti 16 GB** (dato de Chris, 2026-12-09) | Externo: R1 (H1); administrado: opcional, R19 (ver §9.5). Configuración y resultados medidos en ENTORNO-DESARROLLO.md §2 |
| **Strata** | Motor C++20/CUDA que reparte un modelo entre VRAM, RAM y NVMe | Servidor OpenAI-compatible (`strata-server`) **[VERIFICADO]** | Apache-2.0 | `--model`, `--model-type`, `--devices`, `--admission-only --json` (plan de ubicación) | Externo: R1/R6, OpenAI-compatible. **[PENDIENTE]** soporte Windows no documentado |
| OpenAI-compatible genérico | vLLM, LM Studio, otros | `/v1/chat/completions`, `/v1/models` | Variable | Según servidor | R1 |

Fuentes: https://docs.ollama.com/api/ps.md · https://mvysny.github.io/llama-server-endpoints/ (resumen; revalidar con el README oficial de `tools/server` en GitHub ggml-org/llama.cpp) · https://explainx.ai/blog/basalt-local-inference-engine-nvidia-blackwell-rtx-5090-qwen4-v0-7-0-december-2026 y https://github.com/jesdga95/basalt · https://github.com/ro99/strata

**[VERIFICADO]** En el equipo de Chris existen las carpetas `~/.ollama` y `~/.strata` (indicio de instalación; no se inspeccionó su contenido).

## 6. Descubrimiento de capacidades

Orden de confianza: (1) API del proveedor/motor (`/props`, `/api/show`, catálogo de OpenRouter, `/v1/models`); (2) catálogo interno versionado de la app (datos públicos con fecha de verificación); (3) *override* del usuario; (4) desconocido → `null` y política conservadora (ventana supuesta 8.192 tokens, sin herramientas hasta probar). Una prueba de conexión opcional verifica soporte real de herramientas con una llamada mínima.

## 7. Credenciales

- **[VERIFICADO]** `safeStorage` es un módulo **solo del proceso main**; en Windows usa DPAPI, que protege frente a otros usuarios del equipo pero **no frente a otras apps de la misma sesión de usuario**. La API síncrona está **deprecada y se retirará en Electron 46**: usar `encryptStringAsync` / `decryptStringAsync` (soportan rotación de clave). Fuente: https://electronjs.org/docs/latest/api/safe-storage (consultada 2026-12-10).
- Por eso el Core Host **no puede** cifrar por sí mismo. Diseño **[PROPUESTA]**: `main` actúa como **SecretBroker** por un canal de control privado main↔Core Host (no accesible al renderer). El Core Host guarda solo el texto cifrado en SQLite y pide `decrypt(ref, purpose)` justo antes de una petición; el secreto viaja en memoria por ese canal, se usa y se descarta. El broker registra cada uso en auditoría (sin el valor) y limita tasa.
- Nunca se envían al renderer: la interfaz ve `credentialId` y los últimos 4 caracteres.
- Rotación y borrado desde la interfaz; `shouldReEncrypt` provoca recifrado automático.
- Riesgo residual documentado en SEGURIDAD.md: malware en la misma sesión de Windows puede descifrar DPAPI.

## 8. Matriz de errores por integración

Cada adaptador implementa `classifyError()` hacia la taxonomía común (`CONTEXT_OVERFLOW`, `ENGINE_OUT_OF_MEMORY`, `AUTH_*`, `RATE_LIMITED`, `CONNECTIVITY`, `PROVIDER_UNAVAILABLE`…). Para motores locales, los errores de memoria física (fallo de asignación CUDA, OOM del proceso) se distinguen de los desbordes de contexto inspeccionando código HTTP, cuerpo y estado del proceso; las cadenas concretas se fijan con respuestas reales grabadas en pruebas. **[PENDIENTE]** recopilar muestras reales de cada motor.

## 9. Engine Lifecycle Manager (`@cas/engines`)

Estado: **[PROPUESTA]**. Diseñado para poder sustituirse o alimentarse con la etapa E6 del núcleo experimental tras su auditoría.

### 9.0 Estado

**[VERIFICADO]** E6 del núcleo experimental (Engine Lifecycle Manager) **no comenzó**. Este apartado es la especificación de referencia para alinearla (D-09), sin modificar el núcleo desde este hilo.

### 9.1 Conceptos

- **Motor activo** (proceso o servicio respondiendo) ≠ **modelo residente** (pesos cargados en RAM/VRAM). Un motor puede estar `ready` sin modelos residentes (Ollama) o con un único modelo fijo (llama-server clásico).
- **Propiedad**: `managed` (la app lo lanza y lo detiene) o `external` (lo lanzó el usuario u otro programa). **Un motor externo nunca se detiene ni se reinicia sin confirmación explícita del usuario**, registrada en auditoría.

### 9.2 Máquina de estados

```mermaid
stateDiagram-v2
  [*] --> unknown
  unknown --> ready: health OK
  unknown --> stopped: sin respuesta (managed)
  stopped --> starting: start()
  starting --> ready: health OK
  starting --> crashed: proceso termina / timeout
  ready --> busy: ranuras llenas
  busy --> ready
  ready --> degraded: health lento / errores
  degraded --> ready
  ready --> stopping: stop(confirmado)
  stopping --> stopped
  crashed --> starting: reinicio automático (managed, backoff, máx. 3)
```

### 9.3 Funciones

| Función | Diseño |
|---|---|
| Detección | Sondeo de puertos y endpoints conocidos en 127.0.0.1 (11434 Ollama, 8080 llama-server…) + rutas configuradas por el usuario. Solo lectura. |
| Health checks | Endpoint propio de cada motor (`/health`, `/api/version`, `/v1/models`) cada 10 s en reposo, 2 s durante arranque. |
| Inicio/parada | Solo `managed`: `ProcessSpawner` con `LaunchSpec` (ejecutable, args, env, cwd); stdout/stderr a log rotado; terminación ordenada y luego forzada tras timeout. En Windows, árbol de procesos con Job Object para no dejar huérfanos. **[PENDIENTE]** mecanismo concreto (librería nativa o `taskkill /T`). |
| Carga/descarga | Solo si `capabilities.canLoadModels/canUnload` está documentado para ese motor. |
| Recursos | `ResourceMonitor`: RAM/CPU del sistema y de procesos (APIs de Node/OS); GPU/VRAM vía `nvidia-smi --query-gpu=... --format=csv` si existe **[PENDIENTE]** validar en el equipo; datos del motor (`/slots`, `/api/ps`, `/metrics`). |
| Concurrencia y colas | Por motor: `maxConcurrent` (por defecto = ranuras reportadas por el motor o 1), cola con prioridad (`interactive` > `background` > `batch`) y límite de cola; cancelación libera la ranura de inmediato. |
| Conflictos de recursos | Antes de cargar un modelo administrado, estimación de memoria (tamaño de archivo + KV cache estimado) vs. VRAM/RAM libre; si no cabe, se pide confirmación o se propone descargar otro modelo. Los motores con planificador propio (Strata `--admission-only`) se consultan cuando esté disponible. |
| Fallos | Clasificación (crash, OOM, timeout); reinicio con backoff para `managed`; las ejecuciones afectadas fallan con error tipado y pueden reintentarse. |
| Métricas | TTFT, tokens/s de prefill y decode, cola, uso de VRAM; persistidas en `metrics` con rotación. |
| Logs | Por motor, rotados, visibles en la interfaz, incluidos en el paquete de diagnóstico (redactados). |

### 9.4 Proveedores cloud en el scheduler

Cada proveedor cloud tiene su propia cubeta (concurrencia y tasa configurables, respeto de `retry-after`). Las cubetas son independientes: **una cola local saturada nunca retrasa ejecuciones cloud**, y varios agentes pueden compartir un mismo motor local respetando sus ranuras.

### 9.5 Gestión de motores: opcional y sin motor preelegido (revisión 3, D-13 revisada)

- La revisión 2 recomendaba llama-server como primer motor administrado antes de la beta. **Queda sustituido** (ADR-032): ningún motor se elige como obligatorio y la gestión de motores pasa a V1 (R19) como capacidad **opcional**.
- Hasta entonces, los motores se usan como **externos**: el usuario los inicia (Basalt, llama-server, Ollama…) y la app se conecta, detecta su estado y respeta sus límites (Basalt: `max running 1`).
- Las secciones §9.1–§9.4 (estados, detección, scheduler, cubetas) siguen vigentes para motores externos desde R1/R6; el ciclo de vida administrado (iniciar, detener, reiniciar) se implementa en R19 si se confirma su valor con el uso.
- La app **no descarga modelos ni instala motores** en ninguna etapa de H1/H2.

## 10. Ubicación de ejecución e inferencia

Siete conceptos independientes **[APROBADO como requisito, diseño PROPUESTA]**:

| Concepto | Valores | Ejemplo |
|---|---|---|
| Ubicación del **runtime del agente** (dónde corre el bucle, herramientas y permisos) | `local` (Core Host en esta PC) · `remote-server` (futuro) | Local |
| Ubicación de la **inferencia** | `local-engine` · `cloud` · `remote-engine` (motor en otra máquina del usuario) | Cloud |
| **Proveedor** | Anthropic, OpenAI, Ollama-local… | Anthropic |
| **Modelo** | id del modelo | `claude-…` |
| **Motor** | solo si la inferencia es local o en servidor propio | — |
| **Propiedad del motor** | `managed` · `external` | — |
| **Agente externo** (opcional) | adaptador que delega el turno completo | — |

Ejemplo típico: agente con runtime en la PC de Chris + inferencia cloud de Anthropic; otro hilo con runtime local + inferencia en Basalt externo. Se registran por Run (`runs.placement_json`).

### Límites independientes

| Límite | Ámbito | Ejemplo |
|---|---|---|
| Ranuras por **motor** | cada motor local | Basalt: 2 simultáneos |
| Concurrencia y tasa por **proveedor cloud** | cada credencial/proveedor | Anthropic: 4 simultáneos, respeta `retry-after` |
| **Recursos locales** | equipo | VRAM libre mínima, RAM libre mínima, CPU para herramientas |
| **Proyecto** | cada proyecto | máx. 4 hilos activos |
| **Agente / conversación** | cada hilo | 1 Run activo por hilo (alineado con E5: concurrencia por conversación y agente) |

Un Run obtiene **todas** las cubetas que necesita o espera sin retener ninguna (evita interbloqueos). Las cubetas cloud no dependen de las locales. **Nunca se detiene un motor externo automáticamente**: ni por inactividad, ni por presión de memoria, ni al cerrar la app; solo con confirmación explícita del usuario registrada en auditoría.
