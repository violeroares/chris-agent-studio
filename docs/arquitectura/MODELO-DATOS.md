# Modelo de datos (SQLite)

Estado: **[PROPUESTA]** — Revisión 2 (2026-12-09). D-03 **aprobado condicionalmente**: better-sqlite3 detrás de interfaces, sujeto a validación en R0.

## 1. Decisiones de acceso a SQLite

| Opción | Ventajas | Desventajas | Veredicto |
|---|---|---|---|
| **better-sqlite3** | Madura, síncrona (simple y rápida en un proceso dedicado), backup API, FTS5, extensiones, mejor rendimiento en lecturas masivas | Módulo nativo: requiere binarios para el ABI de Electron (`@electron/rebuild` o prebuilds) | **Recomendada para MVP** |
| `node:sqlite` (integrada en Node) | Sin módulo nativo; distribución más simple | **[VERIFICADO]** En Node 24 es *experimental* hasta 24.14 y *release candidate* desde 24.15 (API aún puede cambiar); SQLite atado a la versión de Node/Electron; **[PENDIENTE]** confirmar disponibilidad en el Node embebido de Electron 45 | Reevaluar en V1 |
| @photostructure/sqlite | API compatible con `node:sqlite`, prebuilds | Proyecto más joven | Alternativa de respaldo |
| ORM (Prisma) | Productividad | Motor binario adicional, peso, peor encaje con Electron | Descartado |
| Query builder (Kysely / Drizzle) | Tipado | Otra dependencia | Opcional; H1 con SQL explícito y repositorios tipados |

**Decisión (ADR-006, aprobada condicionalmente):** better-sqlite3 en el Core Host, detrás de interfaces de repositorio. **Condiciones a validar en R0**, en Windows y en el equipo de Chris:
1. Carga dentro de `utilityProcess` con Electron 45 (ABI de Electron, binario precompilado o `@electron/rebuild`).
2. Funcionamiento en la **aplicación empaquetada** (NSIS, asar con el `.node` desempaquetado) en un perfil de usuario sin herramientas de desarrollo.
3. WAL, FTS5 y backup online.
4. Comparación con `node:sqlite` dentro de Electron 45 (disponibilidad real, FTS5, backup, estabilidad de API) y con `@photostructure/sqlite`.

Si better-sqlite3 falla alguna condición sin solución razonable, el plan B es `node:sqlite` (si cumple 1–3) o `@photostructure/sqlite`. El cambio queda confinado a `@cas/persistence`.

Fuente: https://photostructure.github.io/node-sqlite/documents/library-comparison.html (consultada 2026-12-10).

## 2. Configuración de la base

- Archivo: `<data>\studio.db`, donde `<data>` lo resuelve `StorageManager` (por defecto `%APPDATA%\Chris Agent Studio\data`; configurable y migrable, ver ALMACENAMIENTO.md).
- `PRAGMA journal_mode=WAL; synchronous=NORMAL; foreign_keys=ON; busy_timeout=5000;`
- Una conexión de escritura (serializada) y una de lectura.
- Adjuntos y artefactos grandes como archivos en `<blobs>/<sha256>` (direccionamiento por contenido), referenciados desde SQLite.
- Secretos **nunca** en claro: tabla `secrets` con texto cifrado por `safeStorage` (DPAPI) **en el proceso main** vía SecretBroker; el Core Host solo almacena y entrega el cifrado.

## 3. Esquema (resumen por dominio)

Convenciones: `id TEXT PRIMARY KEY` (ULID con prefijo), `created_at`/`updated_at INTEGER` (epoch ms), `deleted_at` para borrado lógico donde aplique, JSON en columnas `*_json` con `schema_version`.

### Sistema y preferencias
- `app_meta(key, value)` — versión de esquema, id de instalación.
- `settings(scope, key, value_json)` — `scope`: `global` | `project:<id>`.
- `local_profile(id, display_name, locale, theme)` — un perfil local (multiusuario fuera de alcance).

### Proyectos y espacios
- `projects(id, name, description, instructions, default_agent_id, default_model_json, mode_default, archived_at, …)`
- `project_folders(id, project_id, path, kind['folder'|'repo'], access['read'|'write'], vcs['git'|null], remote_url, added_at)`
- `project_docs(id, project_id, title, path_or_blob, kind)` — en R2: `project_docs(id, project_id, title, content, created_at, updated_at)` (ADR-049)
- `project_files(id, project_id, name, mime_type, kind['image'|'document'|'other'], size_bytes, sha256, created_at)` — archivos incorporados al proyecto (migración `0035`, ADR-114): el contenido vive en el store de blobs administrado por la app (`project-blobs` bajo `dataDir`), deduplicado por `sha256`; la fila no guarda ruta alguna.
- `project_pins(id, project_id, resource_key, kind['folder'|'file'|'doc'|'projectFile'], folder_id NULL, rel_path NULL, doc_id NULL, file_id NULL, created_at)` — fijados del proyecto (migración `0035`, ADR-114): referencias únicas por `(project_id, resource_key)`; fijar nunca copia ni concede acceso.

### Conversaciones
- `threads(id, project_id NULL, parent_thread_id NULL, role['chat'|'coordinator'|'worker'], mode['chat'|'work'|'code'], title, agent_id, status, objective, created_by['user'|'agent'], active_leaf_message_id, …)` — `mode`: desde CAS 0.0.15 hay dos modos principales (Chat y Code); `'work'` es un valor **legacy** que se conserva para que las conversaciones anteriores sigan parseando y queden accesibles, clasificadas en Chat por el renderer (ADR-113). No se crean conversaciones nuevas con `'work'`.
- `messages(id, thread_id, parent_message_id NULL, role['user'|'assistant'|'tool'|'system'], content_json, model_ref_json, run_id NULL, token_count, token_count_kind, created_at)` — árbol: `parent_message_id` permite ramas; `threads.active_leaf_message_id` marca la rama visible.
- `attachments(id, message_id, blob_sha256, mime, name, size)`
- `messages_fts` — tabla virtual FTS5 sobre texto plano de mensajes.

### Ejecuciones
- `runs(id, thread_id, trigger_message_id, agent_id, model_ref_json, placement_json, status, priority, started_at, ended_at, error_json, usage_json, context_plan_json)` — `placement_json`: ubicación de runtime e inferencia, proveedor, motor y propiedad (CONTRATOS-TECNICOS.md §13).
- `run_steps(id, run_id, seq, kind['model_call'|'tool_call'|'tool_result'|'approval'|'compaction'|'note'], payload_json, started_at, ended_at, status)`
- `tool_calls(id, run_id, step_id, tool_name, tool_version, trust_level, input_json, output_json, effects, idempotent, operation_digest, status, approval_id)`
- `operation_journal(id, run_id, tool_call_id, operation_digest, phase['intent'|'outcome'], idempotent, trust_level, checkpoint_id, outcome, at)` — recuperación de operaciones no idempotentes (SEGURIDAD.md §10).
- `approvals(id, run_id, tool_call_id, operation_digest, trust_level, request_json, decision['allow_once'|'allow_session'|'allow_always'|'deny'], created_rule_id, decided_by, decided_at, expires_at)`
- `task_plans(id, thread_id, run_id, plan_json, status['proposed'|'approved'|'edited'|'rejected'|'superseded'], decided_at)` — planificación aprobada.
- `thread_dependencies(thread_id, depends_on_thread_id, condition)`
- **Revisión 3** — delegación (ORQUESTACION-MULTIAGENTE.md; el nombre evita confundirlas con las tareas programadas de `tasks`):
  - `delegated_tasks(id, project_id, coordinator_thread_id, agent_thread_id, agent_id, status, brief_json, brief_edited_by_user, write_scope_json, budget_json, attempt, previous_attempt_id NULL, created_at, updated_at)`
  - `delegated_task_dependencies(task_id, depends_on_task_id)`
  - `task_results(task_id, attempt, result_json, created_at)`
  - `team_members(project_id, conversation_id NULL, agent_id, role, specialty, enabled)`; `projects.coordination_mode['manual'|'supervised'|'automatic']`, `projects.coordinator_agent_id`
  - `shared_contracts(id, project_id, title, version, content_ref, created_by_task_id NULL)`
  - `agents.kind['own'|'external']`, `agents.adapter_id NULL`, `agents.profile_json NULL`

### Agentes, equipos, modelos
- `agents(id, name, instructions, required_capabilities_json, model_preference_json, tool_policy_json, context_policy_json, builtin, version)`
- `teams(id, project_id, name, strategy['coordinator'|'debate'|'pipeline'])`, `team_members(team_id, agent_id, role)`
- `providers(id, kind, name, location, base_url, credential_id NULL, settings_json, enabled)`
- `engines(id, kind, ownership['managed'|'external'], endpoint, launch_json, limits_json, enabled)` — `external` nunca se detiene sin confirmación.
- `external_agents(id, adapter, protocol, install_path, version, integration_status, capabilities_json, auth_mode_json, permission_control, enabled)`
- `models(provider_id, model_id, info_json, source, discovered_at, user_overrides_json)` — PK compuesta.
- `credentials(id, kind['api_key'|'oauth'|'none'], provider_kind, label, secret_ref, created_at, last_used_at)` y `secrets(ref, ciphertext BLOB)`.

### Herramientas, extensiones y permisos
- `extensions(id, kind['mcp'|'plugin'|'skill'], name, version, source, manifest_json, enabled, installed_at)`
- `tools(name, version, source, extension_id, schema_json, effects, enabled)`
- `permission_settings(scope['global'|'project'|'agent'], target_id, layer_json{mode?, rules{allow,ask,deny}, legacyFullAccess?}, updated_at)` (ADR-108; sustituye a `permission_rules`, eliminada en `0030`)

### Memoria y contexto
- `memories(id, scope['global'|'project'], scope_id, title, content, source['user'|'agent'], status['active'|'suggested'], pinned, source_thread_id, created_at, updated_at)` + `memories_fts` (FTS5 de contenido externo, sincronizado por triggers). `scope_id` es el proyecto cuando `scope='project'` y `NULL` en el ámbito global. El ámbito `agent` es de R12 y **no existe en R2**. `status='suggested'` (siempre `source='agent'`) nunca llega al modelo hasta que el usuario lo aprueba. `source_thread_id` es la conversación que originó la sugerencia; no tiene clave foránea (sobrevive al borrado de la conversación).
- `memory_rejections(scope, scope_id, content_key, rejected_at)` — clave primaria `(scope, scope_id, content_key)`; `scope_id` es `''` en el ámbito global y `content_key` el contenido sin diferencias de mayúsculas ni espacios. Registra las sugerencias que el usuario **rechazó** para no volver a proponerlas; no es memoria y nunca entra al contexto. Se borra con el proyecto y se levanta si el usuario agrega ese contenido de forma explícita. Eliminar una memoria activa no deja rechazo.
- `compactions(id, thread_id, covers_from_message_id, covers_to_message_id, summary_json, model_ref_json, input_tokens, output_tokens, created_at, superseded_by)` — por compatibilidad con los datos existentes las columnas conservan su nombre, pero `input_tokens` guarda el contexto estimado **antes** de compactar (`tokensBefore` en el contrato) y `output_tokens` el estimado **después** (`tokensAfter`). El mapeo vive en `CompactionRepository`.

### Artefactos, tareas, checkpoints
- `artifacts(id, project_id, thread_id, kind['markdown'|'code'|'html'|'file'], title, current_version)`, `artifact_versions(artifact_id, version, blob_sha256, created_by_run_id)`
- `tasks(id, project_id, kind['background'|'scheduled'|'event'], spec_json, schedule_cron, runtime_location['local'|'remote-server'], missed_policy['skip'|'run_once_on_start'], enabled, next_run_at)`, `task_runs(id, task_id, run_id, status, started_at, ended_at)`
- `checkpoints(id, project_id, thread_id, run_id, folder_id, strategy['git'|'snapshot'], ref, files_json, created_at)`
- `file_leases(path, folder_id, holder_thread_id, acquired_at, expires_at)` — prevención de conflictos.

### Almacenamiento
- `storage_locations(key, path, volume_id, updated_at, migration_json)` — espejo de `locations.json` (ALMACENAMIENTO.md).
- `storage_ownership(path, key, owned_by_app BOOLEAN)` — distingue archivos creados por la app (borrables por limpieza) de referencias externas (modelos externos: nunca se borran).

### Observabilidad
- `audit_log(id, at, actor['user'|'agent:<id>'|'system'], action, target, details_json, run_id)` — solo inserción.
- `metrics(id, at, kind, subject, value, labels_json)` — con rotación (p. ej. 30 días).
- `events(id, topic, seq, payload_json, at)` — opcional para resincronización; con rotación.

> **Estado R2**: `0006_r2_agents_projects` crea `agents` (kind `own`), `projects`, `project_folders` (única por proyecto y ruta) y `threads.project_id`/`agent_id`; `0007_r2_memory_context` crea `memories` (ámbitos `global` y `project`, estado `active`/`suggested`), `memories_fts` y `compactions`; `0008_r2_project_docs` crea `project_docs` (texto escrito en la aplicación, ADR-049); `0009_r2_memory_rejections` crea `memory_rejections` (ADR-050); `0010_r2_folders_read_only` normaliza a `read` el acceso de las carpetas ya registradas (ADR-051). Las migraciones son aditivas o conservan los datos. Los campos de VCS de las carpetas aún no existen.

> **R3.1**: desde E1, `messages.status` admite `incomplete` (parcial de una ejecución fallida; la columna no tiene restricción, no hubo migración). Una versión anterior de la aplicación no puede leer esos mensajes. La migración `0013_r3_1_run_continuity` (E2) es solo aditiva: tabla `run_entries`; `runs.project_id`, `transcript_version`, `stop_reason`, `attempts_json`; `tool_calls.turn`, `call_key`; `compactions.covers_to_entry_seq`, `covers_run_id`, `scope_json`. Estados nuevos de `tool_calls`: `planned`, `not_executed` (ADR-065, ADR-071).

> **R3.1 (E3)**: sin migración nueva. `runs.stop_reason` admite además `round_fuse`, `loop_detected`, `cancel_requested` (ejecución aún activa esperando a la herramienta), `cancel_unconfirmed`; `runs.attempts_json` guarda `{stopDetail}` (herramienta repetida) hasta que E5 le dé forma definitiva. La guarda de repetición lee `operation_journal` y `tool_calls`.
>
> **Copia previa y recuperación.** Antes de `0013`, una instalación existente se copia con `VACUUM INTO` (incluye lo que está en el WAL) a `studio.db.pre-0013`; se verifica con `integrity_check` y comparando filas por tabla. Nunca se sobrescribe una copia anterior (`-2`, `-3`, …). Si la copia falla, no se migra y la aplicación no arranca. Para volver atrás: cerrar la aplicación, apartar `studio.db`, `studio.db-wal` y `studio.db-shm`, y renombrar la copia a `studio.db`. **Se pierde todo lo escrito después de la copia** y hace falta la versión anterior de la aplicación.

> **R3.1 (E5)**: sin migración. Las entradas admiten la parte `truncated`; los intentos fallidos quedan en `run_steps` con `kind: 'error'`, el texto descartado y `detail: {retry, code, delayMs}`.

> **R3.1 (E4b)**: la migración `0014_r3_1_call_access` solo agrega `tool_calls.access_json`. Las entradas de la transcripción admiten la parte `access` y, en resultados, `folderIds` y `replayable`; `compactions.scope_json` agrega `complete`. `runs.stop_reason` admite `storage_limit`. La migración `0015_r3_1_provenance` agrega `runs.access_json` y `memories.access_json` (nulo = desconocido). La copia previa se hace antes de cualquiera de `0013`–`0015` que falte y lleva el número de la primera (`.pre-0013` desde R3, `.pre-0014` desde una base que ya tenía `0013`).
>
> **Auditoría 0.0.4 (ADR-093)**: sin migración. Las partes `access` y `tool_result` de la transcripción, los `access_json` y `compactions.scope_json` admiten `within` (`[{ projectId, agentId }]`). Un plan puede llegar a 501 eventos: el último es el que lo cierra o sustituye.

## 4. Migraciones

- Archivos SQL numerados en `packages/persistence/migrations/NNNN_descripcion.sql`, aplicados en transacción; tabla `schema_migrations(version, applied_at, checksum)`.
- Antes de migrar: backup automático con la API de backup de SQLite.
- Solo migraciones hacia adelante en producción; cada migración incluye una prueba que parte de una base de la versión anterior (fixture) y verifica datos.
- Cambios destructivos en dos pasos (añadir → migrar datos → retirar en versión posterior).

## 5. Transacciones y recuperación

- Mensaje del usuario y creación del Run en la misma transacción.
- Durante streaming, el texto parcial se guarda en `run_steps` cada ≤250 ms; al finalizar se consolida en `messages`.
- Al arrancar: Runs en `queued|preparing|streaming|awaiting_*` pasan a `interrupted`. La interfaz ofrece **Reanudar** (rehace la llamada al modelo desde el último estado consistente) o **Descartar**. Tool calls sin resultado y `idempotent = false` exigen confirmación del usuario.
- `PRAGMA integrity_check` en arranque tras cierre anómalo (rápido; `quick_check`).

## 6. Backups y restauración

- Backup manual y automático diario (rotación 7) con la API de backup online (sin detener la app), en la ubicación `backups` (puede estar en otro disco); validación de espacio previa.
- Exportación del proyecto en ZIP: JSON de entidades + blobs + manifiesto de versión. Importación con validación de esquema.
- Restauración: cierra conexiones, valida el archivo, conserva copia de la base actual y reinicia el Core Host.

> **E11.1a (estado implementado).** Además de la copia diaria prevista arriba, que sigue pendiente, hoy existen: copia verificada de la base antes de **cualquier** migración pendiente (`studio.db.pre-XXXX`) y copia de base más puntos de restauración antes de una limpieza (`backups\pre-purge-…`, con `manifest.json`). Ambas se listan y eliminan en Ajustes → Datos; la recuperación es manual con la app cerrada.
>
> Migraciones: `0022` `thread_plans.origins_json`; `0023` disparadores contra escrituras en conversaciones eliminadas; `0024` `artifacts.project_id` y `memory_rejections.source_thread_id`; `0025` `pending_file_deletions`; `0026` `threads.purged_at` y `profile_keys`. Todas aditivas. Qué se borra y qué se conserva de una conversación: `packages/persistence/src/conversation-inventory.ts` y ADR-091.

> **E11.1 (planes).** `0027_work_plans`: `plans(id, thread_id, number, state, anchor_run_id, anchor_offset, last_run_id, origin_plan_id, version, created_at, updated_at)` con un único plan `active` por conversación; `plan_events(plan_id, thread_id, seq, run_id, tool_call_id, change_json, origin_json, at)`; `tool_calls.plan_id` y `plan_task`. La migración traspasa `thread_plans` (no las conversaciones borradas; la tabla anterior se conserva) y añade las dos tablas nuevas a las protecciones de escrituras tardías y a la purga. El estado se deriva de los eventos (ADR-092). Copia previa: `studio.db.pre-XXXX`.

## 7. Evolución

- Cifrado completo de la base (SQLCipher) evaluado como opción para V1+, no antes: los secretos ya están cifrados aparte. **[PENDIENTE]**
- Embeddings: `sqlite-vec` u otra extensión evaluada en POST. **[PENDIENTE]**

> **Estado R3**: `0011_r3_tools_permissions` agrega `agents.tool_policy_json` y crea `tool_calls` (una fila por llamada del modelo: estado, argumentos resumidos, vista de la operación, resultado ≤ 8.000 caracteres, digest y punto de control), `approvals` (solicitud, estado, decisión, `expires_at`), `operation_journal` (intención y resultado), `permission_rules` (reglas «siempre» por proyecto) y `checkpoints` (instantáneas previas a escribir). `approvals` y `operation_journal` no tienen claves foráneas a propósito: la auditoría sobrevive al borrado de la conversación o del proyecto. Las reglas de sesión no se persisten (viven en memoria por conversación). La migración es aditiva. La tabla `tool_calls` de §3 se materializa con este esquema (ver `packages/persistence/src/migrations.ts`).

> **R3, verificación independiente**: `0012_r3_command_rule_identity` agrega `permission_rules.shell` y `timeout_seconds` (parte de la identidad de una regla `command`) y elimina las reglas `command` anteriores por ambiguas (ADR-055).
>
> **0.0.8 (ADR-108)**: `0030_permission_modes` traduce `permission_settings` a modos y reglas, agrega `tool_calls.authorized_by` y elimina `permission_rules`. `approvals.rule_pattern_json` pasa a guardar la regla como texto; las filas antiguas se conservan y se leen sin regla.
