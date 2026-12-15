# Contratos técnicos

Estado: **[PROPUESTA]** — Revisión 3 (2026-12-10: §12 ampliado; §17–§19 nuevos). Revisión 2: §12–§16. Los fragmentos son TypeScript ilustrativo para `@cas/protocol`; la versión definitiva se escribe al implementar cada etapa con esquemas Zod equivalentes y pruebas de contrato.

## 1. Principios

1. Todo dato que cruza un límite de proceso o de paquete tiene **tipo + esquema Zod**.
2. Los contratos se **versionan**: `PROTOCOL_VERSION` (semver). Cambios incompatibles requieren nueva major y periodo de compatibilidad.
3. Identificadores: ULID (ordenables por tiempo) con prefijo de tipo (`thr_`, `msg_`, `run_`, `agt_`…).
4. Fechas: ISO 8601 UTC en el protocolo; enteros epoch-ms en SQLite.
5. Toda operación larga recibe `AbortSignal` y emite eventos.

## 2. Studio Protocol (interfaz ↔ núcleo)

```ts
export const PROTOCOL_VERSION = '1.0.0';

type Envelope =
  | { v: 1; kind: 'request';  id: string; method: Method; payload: unknown }
  | { v: 1; kind: 'response'; id: string; ok: true;  result: unknown }
  | { v: 1; kind: 'response'; id: string; ok: false; error: CasErrorDTO }
  | { v: 1; kind: 'event';    topic: EventTopic; seq: number; payload: unknown };
```

- Cada `method` tiene `{ input: ZodSchema, output: ZodSchema, permission?: 'ui' | 'admin' }` en un registro único (`methods.ts`). El Core Host rechaza métodos o cargas inválidos con `ValidationError` y lo audita.
- Eventos con `seq` monotónico por tópico: el cliente detecta huecos y re-sincroniza con `*.snapshot`. En R1, `messages.list` devuelve también el snapshot del Run activo y las cancelaciones sin mensaje de asistente bajo el mismo hilo. `run.delta` incluye el offset del fragmento cuando lo emite el Core Host y `run.failed` puede señalar persistencia no confirmada.
- Métodos iniciales (H1): `app.info`, `settings.get/set`, `projects.*`, `threads.*`, `messages.list`, `chat.send`, `run.cancel`, `run.resume`, `approvals.list/resolve`, `agents.*`, `providers.*`, `models.list`, `engines.*`, `memory.*`, `search.query`, `audit.list`, `backup.create/restore`, `diagnostics.export`.

## 3. Proveedores de modelos

```ts
export interface ModelProvider {
  readonly id: string;                 // p. ej. 'anthropic', 'ollama-local'
  readonly kind: ProviderKind;         // 'anthropic' | 'openai' | 'openai-compatible' | 'ollama' | 'llamacpp' | ...
  readonly location: 'local' | 'cloud' | 'remote-server';
  listModels(signal: AbortSignal): Promise<ModelInfo[]>;
  stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
  countTokens?(req: ModelRequest, signal: AbortSignal): Promise<TokenCount>; // solo si es exacto
  healthCheck(signal: AbortSignal): Promise<HealthResult>;
}

export interface ModelInfo {
  id: string; displayName: string;
  contextWindow: number | null;        // null = desconocido -> política conservadora
  maxOutputTokens: number | null;
  capabilities: Capability[];          // 'tools' | 'vision' | 'json_schema' | 'reasoning' | 'prompt_cache' | 'exact_token_count' ...
  source: 'provider_api' | 'engine_props' | 'catalog' | 'user_override';
}

export type ModelEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'tool_call'; callId: string; name: string; argumentsJson: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number; cachedInputTokens?: number; exact: boolean }
  | { type: 'stop'; reason: 'end_turn' | 'max_tokens' | 'tool_use' | 'content_filter' | 'other' };
```

`ModelRequest` es neutral: mensajes con partes (`text`, `image`, `tool_call`, `tool_result`), herramientas con JSON Schema, `maxOutputTokens`, `temperature?`, `reasoning?`. Cada adaptador traduce al formato del proveedor y **declara qué ignora**.

## 4. Separación proveedor / motor / modelo / ubicación / agente / credencial

| Concepto | Contrato | Ejemplo |
|---|---|---|
| Proveedor | `ModelProvider` (API) | "Ollama en localhost:11434", "Anthropic" |
| Motor | `EngineDescriptor` (proceso/servicio que sirve modelos locales) | llama-server, Basalt, Ollama daemon |
| Modelo | `ModelInfo` dentro de un proveedor | `qwen4-35b-a3b`, `claude-…` |
| Ubicación de inferencia | `location` del proveedor (ver §13) | local-engine / cloud / remote-engine |
| Credencial | `CredentialRef` → `SecretStore` | `cred_…` (nunca el valor) |
| Capacidades | `Capability[]` descubiertas + *overrides* | tools, vision |
| Agente | `AgentDefinition` (§17): propio o externo | "Revisor de código", "OpenCode" |
| Runtime del agente | Quién ejecuta el bucle del agente: la app (agente propio) o el sistema externo (agente externo) | Core Host / proceso `opencode acp` |
| Ubicación de ejecución del agente | `placement.runtime` (§13) | local / servidor remoto |
| Motor externo | Motor que el usuario ya ejecuta; la app solo se conecta | Basalt en `127.0.0.1:8080` |
| Motor administrado | Motor que la app inicia y detiene (opcional, V1, ADR-032) | — |

```ts
export type ModelPreference = { candidates: ModelRef[]; fallback: 'ask' | 'project_default' };
export interface ModelRef { providerId: string; modelId: string }
```

La definición de agente se unificó en la revisión 3 (§17, variantes `own` y `external`); la de la revisión 2 queda absorbida en la variante `own`.

## 5. Motores locales

```ts
export interface EngineDescriptor {
  id: string; kind: 'ollama' | 'llamacpp' | 'basalt' | 'strata' | 'openai-compatible';
  ownership: 'managed' | 'external';           // external: nunca se detiene sin autorización explícita
  endpoint: string;                            // http://127.0.0.1:PORT
  launch?: LaunchSpec;                         // solo managed: ejecutable, args, env, cwd
  capabilities: EngineCapabilities;            // descubiertas: canLoadModels, canUnload, reportsSlots, tokenizeEndpoint...
  limits: { maxConcurrent: number; queueLimit: number };
}
export type EngineState = 'unknown' | 'stopped' | 'starting' | 'ready' | 'busy' | 'degraded' | 'stopping' | 'crashed';
export interface EngineManager {
  list(): EngineSnapshot[];
  detect(signal: AbortSignal): Promise<EngineDescriptor[]>;
  start(id: string): Promise<void>;            // solo managed
  stop(id: string, opts: { userConfirmed: boolean }): Promise<void>;
  loadModel?(id: string, modelId: string): Promise<void>;
  unloadModel?(id: string, modelId: string): Promise<void>;
  acquireSlot(req: SlotRequest, signal: AbortSignal): Promise<SlotLease>; // colas y prioridades
  on(event: 'state' | 'metrics' | 'log', fn: (e: EngineEvent) => void): Unsubscribe;
}
```

## 6. Herramientas

```ts
export interface ToolDefinition<I, O> {
  name: string;                       // 'fs.read_file', 'terminal.run', 'mcp.<server>.<tool>'
  version: string;                    // semver de la herramienta
  description: string;
  inputSchema: JSONSchema;            // JSON Schema 2020-12
  outputSchema?: JSONSchema;
  effects: ToolEffect[];              // 'read_fs' | 'write_fs' | 'exec' | 'network' | 'destructive' | 'external_side_effect'
  idempotent: boolean;                // define si puede reintentarse tras interrupción
  source: 'native' | 'mcp' | 'plugin' | 'subagent';
  trustLevel: 'N1' | 'N2' | 'N3';    // SEGURIDAD.md §1; N2 = proceso con permisos del usuario
  execute(input: I, ctx: ToolContext): Promise<ToolResult<O>>;
}
export interface ToolContext {
  runId: string; threadId: string; projectId?: string; agentId: string;
  grants: GrantSet;                   // carpetas y permisos efectivos, ya resueltos por el PolicyEngine
  signal: AbortSignal;
  reportProgress(p: ToolProgress): void;
}
```

El **PolicyEngine** decide antes de `execute`: `allow` | `ask` | `deny`, en función de efectos, rutas, agente, proyecto y concesiones vigentes. Ver [SEGURIDAD.md](SEGURIDAD.md).

## 7. Context Manager

```ts
export interface ContextManager {
  plan(input: ContextPlanInput): Promise<ContextPlan>;
  compact(threadId: string, reason: CompactionReason, signal: AbortSignal): Promise<CompactionRecord>;
  onProviderOverflow(err: ContextOverflowError, plan: ContextPlan): Promise<ContextPlan | 'give_up'>;
}
export interface ContextPlan {
  messages: ModelMessage[];           // lo que se envía
  effectiveMaxOutput: number;         // reserva de salida ajustada
  estimatedInputTokens: number; estimateKind: 'exact' | 'tokenizer' | 'heuristic';
  includedCompactionId?: string;
  warnings: ContextWarning[];
}
```

Detalle en [CONTEXTO-Y-MEMORIA.md](CONTEXTO-Y-MEMORIA.md).

> **Implementado en R2**: métodos `agents.list|create|update|delete`, `projects.list|create|update|delete|pickFolder|addFolder|removeFolder`, `threads.assign`, `projectDocs.list|create|update|delete`, `memory.list|create|update|delete`, `context.get|compact` (`context.get` devuelve además `usage`: tokens de entrada y salida acumulados de las respuestas) y `compactions.list`; eventos `compaction.state` y `compaction.created`. `memory.delete` acepta `reject: true` para rechazar una sugerencia (ADR-050); `projects.addFolder` solo recibe `projectId` y `path` y el acceso lo fija el Core Host en `read` (ADR-051); `projects.pickFolder` espera al usuario hasta 30 minutos; el plan de `context.get` incluye `compactionThresholdPercent` y `lastCompactionAt` (ADR-053). Los esquemas Zod en `@cas/protocol` (`agents.ts`, `projects.ts`, `project-docs.ts`, `memory.ts`, `context.ts`) son la referencia exacta.

## 8. Taxonomía de errores

```ts
export type CasErrorCode =
  | 'CONTEXT_OVERFLOW'        // el prompt + reserva no cabe
  | 'ENGINE_OUT_OF_MEMORY'    // RAM/VRAM del motor insuficiente
  | 'AUTH_INVALID' | 'AUTH_EXPIRED'
  | 'RATE_LIMITED'            // incluye retryAfterMs si se conoce
  | 'CONNECTIVITY'            // DNS, conexión rechazada, timeout de red
  | 'PROVIDER_UNAVAILABLE'    // 5xx, sobrecarga
  | 'INVALID_REQUEST'         // 4xx no clasificado
  | 'CONTENT_FILTERED'
  | 'PERMISSION_DENIED' | 'APPROVAL_REJECTED'
  | 'TOOL_FAILED' | 'TIMEOUT' | 'CANCELLED'
  | 'VALIDATION' | 'INTERNAL';
export interface CasErrorDTO { code: CasErrorCode; message: string; retryable: boolean; retryAfterMs?: number; details?: Record<string, unknown>; }
```

Cada adaptador tiene una función `classifyError()` cubierta por pruebas con respuestas reales grabadas (sin secretos). La interfaz muestra un mensaje y una acción distintos por código.

**R3.1 (E1, implementado):**
- `details.source` = `provider` | `runtime` | `context` | `tool` | `storage`, con mensaje fijo por origen; sin origen se asume el proveedor (datos anteriores).
- Límite de pasos: `INTERNAL` con `details.reason = 'tool_round_limit'`.
- `messageDto.status` admite `incomplete`.
- `messages.list` devuelve `failures: [{ runId, triggerMessageId, error }]`.
- `RunDTO.resumeBlocked = 'side_effects'`; `run.resume` lo rechaza con `INVALID_REQUEST` y `details.reason = 'side_effects'`.

## 9. Eventos de dominio

Tópicos: `run.created|state|delta|tool_call|tool_result|usage|completed|failed`, `thread.updated`, `approval.requested|resolved`, `engine.state|metrics`, `task.progress`, `compaction.created`, `notification`. Todos los eventos de Run se persisten (tabla `run_steps`/`events`) para reconstrucción y auditoría; los `delta` se agregan antes de persistir.

## 10. Puertos de infraestructura

`Repositories` (por agregado), `SecretStore { get, set, delete, list }` (en el Core Host, respaldado por `SecretBroker` de main, §16), `Clock`, `IdGenerator`, `Notifier`, `FileSystemGateway`, `ProcessSpawner`, `HttpClient` (inyectable, permite transporte simulado y control de red), `Logger` (estructurado, con redacción de secretos).

## 11. Compatibilidad y versionado de contratos

- `@cas/protocol` sigue semver estricto. Las pruebas de contrato (`@cas/testing/contracts`) se ejecutan contra cada implementación: todo adaptador de proveedor pasa la misma suite.
- Datos persistidos llevan versión de esquema (migraciones) y los JSON embebidos llevan `schemaVersion`.
- Extensiones declaran `engines.cas` (rango de versión de la API de extensiones) en su manifiesto.

## 12. Agentes externos (`ExternalAgentAdapter`) — separado de `ModelProvider`

Revisión 3: el adaptador declara sus capacidades (§17) y se añade `steer`, `cancel` y `pause` opcionales. El protocolo `acp` cubre OpenCode, Claude (`claude-agent-acp`) y otros agentes ACP mediante **perfiles** (INTEGRACIONES-AGENTES-EXTERNOS.md).

```ts
export interface ExternalAgentAdapter {
  readonly id: string;                     // 'acp:opencode' | 'acp:claude-agent' | 'codex-app-server' | 'opencode-http'
  readonly protocol: 'acp' | 'codex-app-server' | 'opencode-http';
  readonly integrationStatus: 'verified' | 'potential' | 'conditioned' | 'unavailable';
  readonly authModes: ExternalAuthMode[];  // solo modos autorizados para terceros
  capabilities(): Promise<AgentCapabilities>; // tras initialize; puede depender de la versión instalada
  detect(signal: AbortSignal): Promise<ExternalAgentInstall | null>; // PATH + versión; nunca lee credenciales
  startSession(opts: ExternalSessionOptions, signal: AbortSignal): Promise<ExternalSession>;
}
export interface ExternalSessionOptions { cwd: string; extraDirs?: string[]; writeScope: string[]; sandbox?: string; modelHint?: string }
export interface ExternalSession {
  readonly externalSessionId: string;
  runTurn(input: ExternalTurnInput, signal: AbortSignal): AsyncIterable<ExternalAgentEvent>;
  steer?(text: string): Promise<void>;     // añadir instrucciones durante el turno (Codex turn/steer)
  cancel(): Promise<void>;                 // session/cancel, turn/interrupt
  pause?(): Promise<void>;
  resolveApproval(requestId: string, decision: ApprovalDecision): Promise<void>;
  resume?(externalSessionId: string): Promise<void>;
  close(): Promise<void>;                  // termina el árbol de procesos
}
export type ExternalAuthMode = { kind: 'api_key'; credentialId: string } | { kind: 'agent_managed' } | { kind: 'none' };
```

Reglas: un adaptador nunca recibe credenciales de otros proveedores; `agent_managed` significa que el agente usa su propia configuración (p. ej. OpenCode) sin que la app la lea ni la modifique; un modo de autenticación solo se habilita si su uso por terceros está documentado como autorizado.

## 13. Ubicación de ejecución (`Placement`)

```ts
export interface RunPlacement {
  runtime: { location: 'local' | 'remote-server'; hostId?: string };
  inference:
    | { kind: 'model'; location: 'local-engine' | 'cloud' | 'remote-engine'; providerId: string; modelId: string;
        engineId?: string; engineOwnership?: 'managed' | 'external' }
    | { kind: 'external-agent'; adapterId: string; modelHint?: string };
}
export interface ResourceBuckets { engine?: string; provider?: string; local: LocalResourceClaim; project?: string; conversation: string; }
```

Se calcula al planificar el Run, se persiste en `runs.placement_json` y determina las cubetas que el scheduler debe adquirir (todas o ninguna).

## 14. Aprobaciones ligadas a la operación

```ts
export interface ApprovalRequest {
  id: string; runId: string; toolName: string; toolVersion: string;
  trustLevel: 'N1' | 'N2' | 'N3';
  effects: ToolEffect[];
  operation: CanonicalOperation;           // argumentos normalizados (rutas canónicas, comando exacto, cwd, env añadido, host)
  operationDigest: string;                 // sha256 de la forma canónica
  dataLeavesDevice: boolean;
  expiresAt: string;
}
export type ApprovalDecision = 'allow_once' | 'allow_session' | 'allow_always' | 'deny';
```

El ToolHost recalcula `operationDigest` inmediatamente antes de ejecutar y rechaza si no coincide con la aprobación. `allow_session` / `allow_always` crean la regla de texto que muestra la solicitud (`ApprovalDTO.rule`); `permissions.list` devuelve `{scope, projectId, rule}` y `permissions.revoke` recibe lo mismo. `permissions.get/setSettings` trabajan con capas `{mode, rules, legacyFullAccess}` (`protocol/permissions.ts`, ADR-108). `OperationClassification` declara `access`, `subject`, `parts`, `needsWrite`, `protected`, `critical` y `confined`.

## 15. Diario de operaciones

```ts
export interface OperationJournalEntry {
  id: string; runId: string; toolCallId: string; operationDigest: string;
  phase: 'intent' | 'outcome'; idempotent: boolean; trustLevel: 'N1' | 'N2';
  checkpointId?: string; outcome?: 'succeeded' | 'failed' | 'unknown'; at: string;
}
```

## 16. Servicios de plataforma

- `SecretBroker` (implementado en `main`, consumido por el Core Host por un canal privado): `encrypt(plain) → ciphertext`, `decrypt(ref, purpose) → plain`, con auditoría y límite de tasa. Usa la API asíncrona de `safeStorage`.
- `StorageManager`: ver ALMACENAMIENTO.md §2.
- `ProcessSupervisor`: `spawn(spec) → ProcessHandle` con Job Object, límites, captura de salida acotada y `killTree()`.

## 17. Agentes: definición unificada y capacidades (revisión 3)

```ts
export type AgentDefinition =
  | { kind: 'own'; id: string; name: string; role?: string; specialty?: string; instructions: string;
      requiredCapabilities: Capability[]; modelPreference: ModelPreference;   // §4: cualquier proveedor o motor
      toolPolicy: ToolPolicyRef; contextPolicy?: Partial<ContextPolicy>; limits: AgentLimits }
  | { kind: 'external'; id: string; name: string; role?: string; specialty?: string; adapterId: string;
      profile: Record<string, unknown>; limits: AgentLimits };   // perfil: comando, argumentos, sandbox, modelo sugerido

export interface AgentCapabilities {
  canCoordinate: boolean;        // puede usar las herramientas tasks.* (agentes propios: sí si el modelo admite herramientas)
  sessions: { create: true; resume: boolean; load: boolean; fork: boolean };
  streaming: boolean;
  progressEvents: 'rich' | 'basic' | 'none';
  ownTools: boolean;             // trae sus propias herramientas (agentes externos)
  acceptsClientTools: boolean;   // acepta herramientas o fs/terminal de la app
  permissionControl: 'full' | 'partial' | 'none';
  cancel: boolean; pause: boolean; steer: boolean;
  cwd: 'required' | 'optional' | 'none';
  maxConcurrentTurnsPerSession: number;   // OpenCode ACP: 1
  maxSessions?: number;
  structuredResult: boolean;     // puede devolver el formato TaskResult de forma fiable
}
export interface AgentLimits { maxConcurrentTasks: number; budget?: { tokens?: number; costUsd?: number; minutes?: number } }
```

Los roles no están atados a proveedores: `role` y `specialty` son datos del equipo, no del adaptador.

## 18. Delegación: TaskBrief y TaskResult (revisión 3)

```ts
export interface TaskBrief {
  taskId: string; projectId: string; parentConversationId: string;
  objective: string;
  acceptanceCriteria: string[];
  context: Array<{ kind: 'excerpt' | 'summary' | 'document' | 'task_result' | 'memory'; ref: string; text: string }>;
  sharedContracts: Array<{ documentId: string; version: number }>;
  readScope: string[]; writeScope: string[];   // globs absolutos dentro de carpetas concedidas
  constraints: string[];
  dependsOn: string[];
  expectedResult: { format: 'task_result_v1'; artifacts?: string[] };
  budget?: { tokens?: number; costUsd?: number; minutes?: number };
  generatedBy: { agentId: string; at: string }; editedByUser: boolean;
}
export interface TaskResult {
  taskId: string; attempt: number;
  status: 'completed' | 'partial' | 'failed' | 'cancelled';
  summary: string;
  changedFiles: Array<{ path: string; change: 'added' | 'modified' | 'deleted'; sha256After?: string }>;
  outOfScopeChanges: string[];        // detectados por la app, no declarados por el agente
  artifacts: string[];
  findings?: Array<{ severity: 'blocker' | 'major' | 'minor' | 'note'; text: string; location?: string }>; // auditorías
  openQuestions: string[];
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number };
}
```

Si el agente no devuelve `TaskResult` válido (`structuredResult: false` o salida mal formada), la app construye uno a partir de los eventos (archivos tocados, último mensaje) y lo marca `status: 'partial'`.

## 19. Eventos de coordinación (revisión 3)

`task.planned`, `task.plan_approved`, `task.queued`, `task.started`, `task.progress`, `task.waiting_approval`, `task.waiting_dependency`, `task.user_intervened`, `task.reassigned`, `task.completed`, `task.failed`, `task.cancelled`, `task.interrupted`, `audit.requested`, `audit.completed`, `coordination.cancel_all`. Todos llevan `projectId`, `taskId`, `agentId`, `seq` y se persisten para recuperación y para la vista de hilo.

## Contratos de R3 (herramientas, aprobaciones, permisos)

Definidos en `packages/protocol/src/tools.ts` y `tool-definition.ts`: `ToolDefinition` (`prepare` → `PreparedOperation` con `operationView`, `execute`, `reconcile` opcional), `ToolInfo`, `ToolCallDTO`, `ApprovalDTO`, `PermissionRuleDTO`, `JournalEntryDTO`, `CheckpointDTO`, `RulePattern`, códigos `TOOL_ERROR_CODES`. Métodos: `tools.list`, `tools.status`, `toolCalls.list`, `approvals.list`, `approvals.decide`, `permissions.list`, `permissions.revoke`, `journal.list`, `journal.resolve`, `checkpoints.list|create|restore`, `projects.setFolderAccess`, `models.setToolCalling`. Eventos: `tool.call`, `approval.requested`, `approval.resolved`. Los esquemas de entrada son `.strict()`; `approvals.decide` solo acepta `approvalId` y `decision`. Los proveedores añaden `tools` y `tool_calls` a la solicitud/stream (`openai-compatible`, `openai`, `anthropic`).

**R3.1 (E2 y E4a, implementado):**

- `ToolCallDTO.status` agrega `planned` y `not_executed`; `ToolErrorCode` agrega `NOT_EXECUTED`.
- `RunUsage` agrega `inferenceCount`, `lastInputTokens` y `complete` (presentes con más de una inferencia; los totales son la suma).
- `CompactionDTO` agrega `coversRunId`, `coversToEntrySeq` y `scope`.
- Contratos de la transcripción en `@cas/protocol` (`transcript.ts`); puerto `TranscriptPort` en `@cas/core`.
- `run.resume` rechaza con `INVALID_REQUEST` y `details.reason`: `side_effects`, `superseded` o `scope_changed`.

**R3.1 (E3, implementado):**

- `RunDTO.stopReason`, `stopDetail`; `resumeBlocked`: `side_effects` (sin transcripción y con efectos), `unreconciled` (llamadas sin resultado) o `uncertain` (resultado incierto sin resolver).
- `run.retrying` (E5): `{runId, threadId, attempt, maxRetries, delayMs, code, textOffset, reasoningOffset, at}`; el texto en vivo vuelve a esos offsets. E6 agrega `providerAsked` (la espera es la que pidió el proveedor).
- `run.progress` (E6): `{runId, threadId, activity}` al empezar cada inferencia; `activity.kind` es `generating` o `continuing`. Herramientas, aprobaciones, compactación y cancelación usan sus propios eventos.
- `messages.list.active.activity` (E6): lo mismo, más `retry_wait` `{attempt, maxRetries, retryAt, code, providerAsked}`, para una vista abierta durante la espera.
- `context.get.plan.excluded` (E6): `{access, unknown}`; solo dice por qué hay historial, resumen o memorias fuera de la solicitud (ADR-074), nunca el contenido.
- Motivos nuevos (E5): `provider_transient`, `provider_wait` (con `stopDetail` = hora ISO) `output_truncated`, `content_filtered` y, desde E8.1, `abnormal_end` (motivo terminal inesperado). Los dos últimos dejan la ejecución interrumpida con parcial visible, sin ejecución de herramientas ni reintento automático, incluso sin llamadas.
- `run.state`: `status: 'interrupted'` con `stopReason`; `cancelling: true` mientras una operación termina (el estado persistido sigue en `streaming`). `run.cancel` devuelve `cancelling`.
- `run.completed.unconfirmed`: cancelada sin confirmar el fin de la operación; hasta entonces `chat.send` y `run.resume` rechazan con `details.reason = 'operation_still_running'`.
- `messages.list.unconfirmed`: `{runId, stillRunning}` de la última ejecución cancelada sin confirmar. `resumeBlocked` admite además `superseded`, `scope_changed` y `storage_limit`.
- `messages.list.active`: `startedAt`, `cancelling`. Las advertencias `repeat_done` y `repeat_uncertain` ya no se producen (ADR-108).

## Recursos del proyecto (0.0.16 — pestaña Contexto)

Definidos en `packages/protocol/src/project-resources.ts` (los esquemas son la referencia exacta): `projectPins.list|add|remove`, `projectFolders.entries`, `projectResources.preview`, `projectFiles.list|pick|remove`. Los fijados son referencias (`resource_key` única por `(project_id, resource_key)`); `projectFolders.entries` lista lo que `PathGuard` autoriza dentro de la carpeta concedida (symlinks omitidos, listado acotado a 500 entradas); `projectResources.preview` devuelve `text | image | none{reason}` (acotado a 2 MB o 200 000 caracteres; el motivo es un código inglés que la UI localiza); `projectFiles.pick` recibe el contenido de los archivos por el selector nativo (las rutas nunca cruzan el bridge) y los archivos incorporados se deduplican por `sha256` en el store de blobs administrado por la app (20 MB por archivo, 8 por selección). Los esquemas de entrada son `.strict()`; borrar el proyecto limpia en cascade las filas y los blobs huérfanos (ADR-114).
