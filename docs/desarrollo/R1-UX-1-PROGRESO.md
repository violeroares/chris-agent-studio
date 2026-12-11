# R1-UX.1 — Consolidación técnica y funcional: progreso

Rama: `feat/r1-real-conversations` (worktree `C:\Users\viole\source\repos\chris-agent-studio-r1`).
Autorización: Chris, 2026-12-10 (bloque A: consolidación técnica y funcional). Referencia obligatoria: `docs/arquitectura/auditorias/AUDITORIA-R1-2026-12-10.md` (Codex, solo lectura — no modificar).
Consolidación visual diferida (Claude trabaja en `docs/diseno/` de la carpeta principal): los dos hallazgos P3 (§4 de la auditoría) quedan pendientes del siguiente bloque.

Este documento es el punto de recuperación tras cada compactación. Antes de repetir tareas, verificar el estado real de los archivos.

## Orden de trabajo (según instrucción §7)

1. Seguridad P1: (a) transporte de credenciales, (b) errores sensibles. — HECHO
2. Runtime y persistencia P2: exclusión de Runs concurrentes, fallos de escritura terminal. — HECHO
3. Recuperación: completar H03 (canal muerto con hijo vivo) — HECHO; H05 (binding nativo vs apertura de BD) — HECHO
4. Transporte de inferencia robusto (Content-Type, SSE tipado, EOF, límites, timeouts). — HECHO
5. Correcciones funcionales: modelo seleccionado persistente, historial de generaciones detenidas, navegación entre conversaciones activas. — HECHO
6. Validación integral + entrega técnica (`R1-UX-1-ENTREGA-TECNICA.md`) + instalador de prueba diferenciado. — HECHO

## Estado

### Sub-bloque A — P1(a): protección de credenciales en el transporte — HECHO

- `@cas/protocol`: nuevo `transport-security.ts` (`CREDENTIAL_TRANSPORT_MESSAGE`, `isLoopbackHostname`, `parseHttpUrl`, `isSecureEndpoint`), exportado desde `index.ts`.
- `@cas/providers`: nuevo `security.ts` con `assertCredentialTransport(baseUrl, hasApiKey)`; `http.ts`: `ProviderFetchInit.redirect`, `MAX_TEXT_READ_CHARS`, `readTextCapped()`; los tres adaptadores (openai-compatible, anthropic, openai) validan en el constructor y usan `redirect: 'error'` cuando hay clave (HTTP loopback sigue permitido para Basalt local).
- `composition.ts`: `providers.setCredential` rechaza endpoints no seguros fuera de loopback; `providers.upsert` (update) desvincula y borra credencial+blob en la misma transacción cuando cambia `kind` u origen (helper exportado `sameOrigin`); revinculación obligatoria al cambiar de destino.
- `provider-registry.ts`: `assertCredentialBinding` antes de cargar la clave en `resolve()`/`adapter()`; guarda adicional en `buildProvider`.
- Pruebas: `transport-security.test.ts` (10), `security.test.ts` (9), `redirect-security.test.ts` (2 — dos orígenes simulados con `node:http`, la clave nunca llega al segundo origen), `credential-security.test.ts` (6), +1 en `provider-registry.test.ts`. Total P1(a): 42/42; providers 128/128; core-host 49/49.

### Sub-bloque B — P1(b): información sensible en errores — HECHO

- `packages/providers/src/errors.ts`: `MAX_ERROR_DETAIL_CHARS` (= `MAX_TEXT_READ_CHARS`, 4096), `MAX_TRANSPORT_MESSAGE_CHARS` (200), `httpStatusMessage`/`httpStatusError` (solo mensajes CAS generados), `sanitizeMessage` (bucle `codePointAt`, sin secuencias `\u`), `transportError` (mensajes fijos o saneados), `safeText` truncado.
- `healthCheck` de los tres adaptadores: `detail` seguro (`httpStatusMessage` en fallo HTTP; `transportError` en fallo de transporte) — cubre los probes de proveedores.
- SSE: `anthropic.ts` `mapInStreamError(errorType)` y `openai.ts` `mapResponseError(code)` — sin texto remoto; call sites actualizados.
- Pruebas actualizadas (errors, anthropic, openai, openai-compatible) con marcadores sensibles ficticios y aserciones de ausencia en eventos/filas.

### Sub-bloque C — P2: exclusión de Runs concurrentes y fallos de escritura terminal — HECHO

Persistencia (`packages/persistence`):

- Migración `0004_r1_run_exclusion`: degrada duplicados activos por hilo (conserva el más reciente: `started_at DESC, rowid DESC`) a `discarded` y crea `idx_runs_one_active_per_thread`, único parcial sobre `(thread_id) WHERE status IN ('queued','streaming')`.
- Decisión R1-UX1-D1: los duplicados se degradan a `discarded` (no `interrupted`) para que la UI no ofrezca reanudar un duplicado espurio — reanudarlo re-ejecutaría el mismo mensaje disparador.
- Pruebas: `migrations-r1.test.ts` (+1 degradación desde BD heredada con duplicados; arrays `applied` actualizados en 3 archivos de test), `conversation-repositories.test.ts` (+1 exclusión a nivel BD; 3 pruebas reestructuradas para un activo por hilo), `migrator.test.ts` (constant actualizado). Persistence: 72 pasan, 1 skip.

Runtime (`packages/core/src/runtime/conversation-runtime.ts`):

- `sendChat`: re-verifica hilo y Run activo DENTRO de la transacción (el gate previo corre antes del `await providers.resolve()`); el título de `thread.updated` se re-lee dentro de la transacción.
- `resumeRun`: re-verifica hilo, estado del Run (`interrupted`) y activos dentro de la transacción antes de `markStreaming` — reclamo condicional.
- Decisión R1-UX1-D2: no se añadió `claimInterrupted` al puerto/repositorio; la re-verificación dentro de la transacción (síncrona y serializada bajo `BEGIN IMMEDIATE`) + el índice único parcial de 0004 cubren la garantía sin sobreingeniería (`SqlDriver.run` no devuelve conteo de cambios).
- Fallos de escritura terminal: `record.finalized = true` solo tras escritura confirmada en las tres rutas (`finalizeCompleted`/`finalizeCancelled`/`finalizeFailed`); nuevo `handleTerminalWriteFailure`: compensación `markFailed` con mensaje fijo `TERMINAL_PERSISTENCE_FAILURE_MESSAGE` (exportado), limpieza best-effort de pasos separada, siempre `releaseRecord`, eventos `run.state failed` + `run.failed` INTERNAL; el error crudo queda solo en el log (nunca en eventos/BD).
- Decisión R1-UX1-D3: si la compensación también falla, el Run queda activo en BD hasta la reconciliación (recuperación de arranque `markActiveRunsInterrupted` o `cancelRun`, que ya alinea el estado anómalo).
- Pruebas (+7 en `conversation-runtime.test.ts`): 4 carreras (doble envío, doble reanudación con resolución detenida deliberadamente — nuevo helper `makeGatedRegistry` —, borrado de hilo durante la espera, descarte durante la espera; una sola inferencia y una sola escritura válida en cada caso) + 3 inyecciones de fallo terminal (completed/cancelled/failed; compensación exitosa con hilo recuperado, y compensación fallida con reconciliación vía `cancelRun`). Harness: `SetupOptions.runs` para inyección; `plantCrashedRun` movido a nivel de módulo.

### Sub-bloque D — H03: identidad de sesión de transporte y reconexión — HECHO

Hallazgo resuelto: «H03 permite reintento contra un puerto que Main sigue considerando ocupado» — el preload cerraba su extremo (`close()`/`invalidateBridge()`) sin avisar a Main, que además no cerraba explícitamente su propio extremo ni liberaba la sesión cuando el otro extremo moría; un attach posterior encontraba `rendererPort !== null` y retornaba sin transferir puerto (handshake en timeout). Con un hijo vivo pero bloqueado, la reconexión tampoco podía reiniciarlo (`startCoreHost` retornaba temprano).

Cambios:

- `shared/ports.ts`: nuevo `BRIDGE_DETACH_CHANNEL` (`cas:bridge-detach`, preload→main, fire-and-forget) con token de sesión; `BridgePortData { sessionId }` viaja con el puerto en `BRIDGE_PORT_CHANNEL`; nuevos `CORE_HOST_PING_TYPE`/`CORE_HOST_PONG_TYPE` en el canal de control utilityProcess↔parentPort (nunca en el bridge).
- `main/transport-session.ts` (NUEVO, puro y unit-testeable como `ipc-auth`): identidad de sesión (`beginSession`, tokens desde 1), guard de desenganche (`detachMatchesSession`: token 0/sin sesión nunca coincide; token huero o de sesión reemplazada se ignora) y generación de attach (`beginAttach`/`isLatestAttach`: un attach reemplazado nunca publica su puerto).
- `main/index.ts`:
  - `attachRendererPort` ahora es asíncrono y SIEMPRE instala una sesión nueva: sonda de viabilidad al hijo vivo (`probeCoreHost`: ping/pong con cota `CORE_HOST_PROBE_TIMEOUT_MS` = 5 s, resuelve false en timeout o muerte del hijo), reinicio del hijo propio si está bloqueado (`killCoreHost` desenchufa el listener de exit antes de matar: una muerte planeada nunca anuncia desconexión), `disposeRendererPort` cierra explícitamente el extremo viejo, y el puerto se publica con su `{ sessionId }`. Generación de attach + `reattachDepth` (contador) cubren attaches solapados y muertes durante la recuperación (el exit handler libera puertos pero omite el aviso de desconexión mientras hay un reattach en curso).
  - `ipcMain.on(BRIDGE_DETACH_CHANNEL)`: valida remitente (H01) y libera la sesión solo con token coincidente. El hijo NO se mata al desenganchar (un hijo sano debe sobrevivir para reconexión rápida).
  - `coreHostEntry()`: seam dev-only `CAS_CORE_HOST_ENTRY` (jamás en empaquetado) para que el E2E bifurque un fixture.
- `core-host/index.ts`: responde `ping` con `pong` por `parentPort` (bucle de eventos bloqueado ⇒ sin respuesta ⇒ main lo reinicia).
- `preload/index.ts`: guarda el `sessionId` recibido con el puerto; `close()` e `invalidateBridge()` envían el desenganche con el token (best-effort). La superficie `casBridge` no cambia (renderer intacto).
- Decisión R1-UX1-D4: la identidad de sesión + guard de token vive en un módulo puro (`transport-session.ts`) para unit-test sin electron, following la convención de `ipc-auth.ts`.
- Decisión R1-UX1-D5: sonda ping/pong por el canal de control (no el bridge) y cota de 5 s ≪ timeout de handshake del preload (15 s); el reinicio solo alcanza al hijo que la app lanzó (nunca procesos externos). El seam `CAS_CORE_HOST_ENTRY` existe solo para el E2E del hijo bloqueado y está excluido en empaquetado.

Pruebas:

- Unit: `main/transport-session.test.ts` (7): identidad monotónica, token 0/sin sesión, desenganche obsoleto, token no numérico, generación latest/superseded.
- E2E (`e2e/core-host-recovery.test.ts`, describe nuevo «transport session recovery (H03 audit)»):
  - D «a renderer-side close does not strand the session»: close() con hijo vivo + reconexión acotada (10 s) resuelve, `app.info` responde y `threads.list` sigue con exactamente un hilo (sin escritura repetida).
  - E «a live-but-unresponsive Core Host is restarted...»: fixture CJS bifurcado por `CAS_CORE_HOST_ENTRY` (fork #1 vivo pero mudo; fork #2 mini-host sano con log de métodos); reconexión < 14 s, contador de forks = 2 (prueba el reinicio), log de llamadas solo con métodos de lectura (prueba no repetición de escrituras).
  - A/B/C preexistentes siguen pasando (muerte del hijo, aviso de desconexión, runs interrumpidos).

### Sub-bloque E — H05: sonda de disponibilidad del binding SQLite — HECHO

Hallazgo resuelto: «El fallback detecta errores de apertura de la BD como si faltara better-sqlite3» — el modo `auto` de `createSqlDriver` distinguía el fallback por el mensaje del error lanzado por better-sqlite3, y cualquier fallo de apertura real de `studio.db` (permisos, archivo corrupto, ruta inválida) podía enmascararse como «binding no disponible» activando el fallback; además, importar `better-sqlite3` no prueba que el binding nativo cargue: el addon se carga dentro del constructor (verificado en `lib/index.js` → `getAddon(nativeBinding)`), así que un binding ausente/corrupto solo falla al instanciar.

Cambios:

- `packages/persistence/src/better-sqlite3-driver.ts`: nuevo export `probeBetterSqlite3Binding()` — intenta `new BetterSqlite3(':memory:')` + `close()`; resuelve sin lanzar si el binding carga.
- `packages/persistence/src/factory.ts`: `loadBetterSqlite3()` ahora importa el módulo Y ejecuta la sonda antes de devolverlo; el modo `auto` hace fallback a node:sqlite únicamente por indisponibilidad del binding (módulo ausente o probe fallido). Un error real de apertura (probe OK, apertura falla) se propaga con su mensaje original.
- Seam de verificación: `CAS_SQL_BACKEND` (`better-sqlite3` | `node-sqlite` | ausente→auto) en `apps/desktop/src/core-host/index.ts` (`resolveBackend()`), usado por la fase de verificación empaquetada.
- `tools/scripts/verify-packaged.mjs`: nueva fase que lanza la app empaquetada con `CAS_SQL_BACKEND=node-sqlite` y verifica `ready` + creación de `studio.db` (registra «node:sqlite backend reaches ready in packaged Electron» y «studio.db created by the node:sqlite backend»).

Pruebas:

- NUEVO `packages/persistence/src/factory-binding-fallback.test.ts` (2): binding roto con importación sana → `auto` hace fallback a node:sqlite; petición explícita de better-sqlite3 → error «unavailable» con `details.cause`, nunca «failed to initialize».
- `packages/persistence/src/factory-init-error.test.ts`: mock ampliado (`probeBetterSqlite3Binding: () => undefined`); binding sano + apertura fallida → el error de apertura se propaga (no hay fallback).
- `packages/persistence`: 11 archivos, 74 pasan, 1 skip. ADR-043 documenta la sonda y el seam.
- Pendiente para la validación integral: la fase `CAS_SQL_BACKEND=node:sqlite` de `verify-packaged.mjs` solo corre en el empaquetado final.

### Sub-bloque F — Transporte de inferencia robusto — HECHO

Hallazgo resuelto: «El Run solo suministra al proveedor su señal de cancelación, sin un plazo de espera inicial o de inactividad. Un servidor que deja la conexión abierta puede mantener ocupado el hilo hasta que se cancele manualmente» + despacho por Content-Type + EOF prematuro + límites de frames/cuerpos.

Cambios (`packages/providers`):

- NUEVO `timeouts.ts`: `TransportTimeouts` (`connectMs`/`firstByteMs`/`idleMs`), `DEFAULT_TRANSPORT_TIMEOUTS` = 30 s / 300 s / 180 s (generosos por prefill local con contextos extensos — auditoría), `resolveTimeouts` (valores no positivos/no finitos → default), `StreamWatchdog` + `createStreamWatchdog(callerSignal, timeouts)`: señal combinada (abort del cliente propaga y cancela plazos; plazo disparado aborta el transporte), `timedOut`, `armFirstByte()`, `armIdle()`, `timeoutError()` (`TIMEOUT` retryable, mensaje CAS generado por fase), `dispose()` idempotente, `timer.unref()`.
- `sse.ts`: `MAX_SSE_FRAME_CHARS` (1 MiB) + `frameTooLarge()` (`PROVIDER_UNAVAILABLE` no retryable); límites por frame delimitado y por buffer acumulado sin delimitador.
- `http.ts`: `MAX_JSON_BODY_CHARS` (16 MiB) + `readJsonCapped()` (cancela el stream al exceder — nunca bufferiza un payload ilegítimo completo); `selectResponseFormat()` + `ResponseFormat` (`sse`|`json`|`unexpected`|`unknown`; `unknown` = sin Content-Type → conducta heredada por presencia de body, servidores locales sin headers siguen funcionando); `nodeFetch.json()` usa la lectura acotada.
- `errors.ts`: `mapProtocolError(code, type, context)` — normaliza code/type en minúsculas, clasifica solo por campos de protocolo (`rate_limit|quota`→RATE_LIMITED, `authentication|auth`→AUTH_INVALID, `invalid_request`→INVALID_REQUEST, resto→PROVIDER_UNAVAILABLE retryable); prefijo «response error:»/«stream error:»; el texto remoto nunca se lee ni publica.
- Los tres adaptadores (openai-compatible, openai, anthropic): opción `timeouts?`; `stream()` envuelto en watchdog (plazo de conexión en `send`, `armFirstByte` tras headers, `armIdle` por evento); despacho por `selectResponseFormat` (`unexpected`→`PROVIDER_UNAVAILABLE`; `json` o body null→`emitJsonCompletion`; resto→SSE conservando conducta heredada sin Content-Type); `catch`: plazo disparado sin cancelación del cliente→`TIMEOUT`, abort→`CANCELLED`; `finally`→`watchdog.dispose()` (hilo liberado en toda ruta). `decodeChunk` detecta errores SSE genéricos (objeto/cadena `error`) → `mapProtocolError(..., 'stream')` (elimina el «éxito vacío» tras `[DONE]`); `emitJsonCompletion`/`listModels` re-lanzan `DomainError` verbatim (el tope de cuerpo no se enmascara en INTERNAL).
- Decisión R1-UX1-D6 (ADR-044): los plazos viven en el adaptador (no en el runtime) con defaults generosos; un plazo disparado es `TIMEOUT` (el Run falla, nunca persiste éxito) y la cancelación del cliente siempre gana la clasificación; los comentarios keep-alive no reactivan el plazo de inactividad (semántica WHATWG: solo eventos).

Pruebas:

- NUEVO `timeouts.test.ts` (9): defaults/overrides inválidos, fases connect/first-byte/idle, prioridad de cancelación del cliente, dispose idempotente.
- `sse.test.ts` (+4): frame no terminado excesivo, frame delimitado excesivo, acumulación entre chunks, límite exacto en `MAX_SSE_FRAME_CHARS`.
- `http.test.ts` (+8): `selectResponseFormat` (sse/json/unexpected/unknown, case-insensitive) y `readJsonCapped` (tope, cancelación del stream, JSON válido).
- `errors.test.ts` (+6): `mapProtocolError` por code/type/contexto + ausencia del marcador sensible.
- `openai-compatible.test.ts` (+7): despacho JSON con cuerpo real, Content-Type inesperado, error SSE tipado, error SSE como cadena, TIMEOUT por inactividad, CANCELLED por cancelación del cliente, liberación del reader.
- NUEVO `transport-robustness.test.ts` (9 — integración sobre el adaptador real `nodeFetch` con servidor simulado `node:http`, según exige la auditoría): JSON válido despachado sin parser SSE, Content-Type inesperado, error SSE + `[DONE]` sin éxito vacío ni material remoto, EOF prematuro («Stream ended before completion»), frame excesivo con conexión liberada, plazos connect/first-byte/idle con `TIMEOUT` y sin evento `stop` (nunca éxito falso) + socket destruido, cancelación del cliente→`CANCELLED` (no TIMEOUT).
- ADR-044 documenta plazos, colocación y clasificación TIMEOUT vs CANCELLED.

### Sub-bloque G — Correcciones funcionales (§5 de la autorización) — HECHO

**(a) Persistencia del modelo seleccionado (R1-UX1-D8).**

- `@cas/protocol` (`methods.ts`): `'selectedModel'` en `settingsKeySchema`; `settingsValueSchemas.selectedModel = modelRefSchema`. Sin migración SQL: `SettingsRepository` es genérico por clave (serializa el valor con `JSON.stringify`).
- `App.tsx`: `'selectedModel'` en `SETTING_KEYS`; al arrancar restaura la selección validándola con `settingsValueSchemas.selectedModel` (inválida → sin selección); `changeModelRef` persiste con `settings.set` en cada cambio; cableado a ChatView vía `onModelRefChange`.
- Compositor (`ChatView.tsx`): si la selección restaurada referencia un proveedor deshabilitado o un modelo eliminado, `cmp-model` muestra `'-1'` (sin selección) y `cmp-send` queda deshabilitado — nunca se envía con un modelo inválido en silencio.
- Pruebas: `methods.test.ts` (12, round-trip de `selectedModel`), `settings-repository.test.ts` (7, round-trip tras reinicio), `ChatView.test.tsx`: «notifies the parent when the model selection changes», «keeps a restored selection unusable when its provider is disabled», «keeps a restored selection unusable when its model was removed».

**(b) Historial de generaciones detenidas (R1-UX1-D7 — enmienda de R1-D6).**

- `@cas/protocol` (`threads.ts`): `MESSAGE_STATUSES = ['complete','cancelled']` y `messageStatusSchema`; `messageDtoSchema.status` obligatorio (sin default: todo dato que cruza procesos tiene tipo explícito).
- Persistencia: migración `0005_r1_message_status` (`ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'`); `message-repository.ts` persiste/lee el estado; `core/ports.ts`: `status?` opcional en `MessageAppendPortInput` (default `complete`).
- Runtime (`conversation-runtime.ts`): nuevo helper `contextMessages()` — excluye `cancelled` del contexto de inferencia (R1-D6 enmendada por R1-UX1-D7: una generación detenida no es una respuesta exitosa en la que el modelo pueda apoyarse); `finalizeCancelled` persiste el parcial producido antes del stop como mensaje assistant `status: 'cancelled'` y `tokenCount: null` dentro de `uow.transaction` junto a `markCancelled`, y emite `run.completed` con el `assistantMessageId` real; un parcial vacío no escribe mensaje (la UI cubre el aviso).
- Renderer (`ChatView.tsx`): insignia `stopped-${message.id}` con texto «Generación detenida»/«Generation stopped» (i18n `generationStopped`) en el pie de los mensajes cancelados; se conserva el aviso transitorio `chat-cancelled` («Generación detenida.»).
- Pruebas: `conversation-runtime.test.ts` (37 en total: el parcial se persiste una sola vez como `cancelled`, queda fuera del contexto del envío siguiente, el parcial vacío no escribe), `conversations.test.ts` (6), `migrations-r1.test.ts` (5, incluye `0005`), `migrator.test.ts` (10), `conversation-repositories.test.ts` (24, round-trip de estado), `ChatView.test.tsx` (30 en total: insignia presente en `cancelled` / ausente en `complete`).

**(c) Navegación entre conversaciones activas (R1-UX1-D9).**

- NUEVO `apps/desktop/src/renderer/src/live-runs.ts`: caché global de Runs activos por hilo (`LiveRunState`, `LiveRunTopic`) con reductor puro `applyLiveRunEvent` (valida cada payload con Zod); `live-runs.test.ts` (3).
- `App.tsx`: se suscribe a `LIVE_RUN_TOPICS` (`run.created`/`run.delta`/`run.completed`/`run.failed`) y alimenta `liveRunsRef`; `allThreads` conserva la identidad completa de los hilos — la búsqueda solo filtra la lista visible, nunca la identidad activa; `activeThread` se deriva de `allThreads`; `getLiveRun(threadId)` expone la caché a ChatView; la caché se limpia en `onDisconnected` y en la reconexión (el estado se re-lee de persistencia).
- `ChatView.tsx`: nueva prop opcional `getLiveRun`; al montar, tras leer el historial, adopta el Run en curso de este hilo (identidad, texto parcial, reasoning, fase `streaming` y control de parada `cmp-stop`); `loadSeqRef` evita que una lectura obsoleta pise la adopción; reconcilia respuestas terminales rápidas que carrera el fetch de montaje (`run.completed`/`run.failed` con `runId` no adoptado y `runIdRef.current === null` → `reloadMessages()`); `matches(threadId)` evita mezclar respuestas entre conversaciones.
- Pruebas: `ChatView.test.tsx`: «adopts the live run of the thread across navigation (R1-UX1-D9)», «does not adopt a live run belonging to another thread», «reconciles a fast terminal reply that raced the mount fetch», «clears the adopted stream when its terminal event lands», «adopts a run that re-enters the active set via run.state (no run.created)», «ignores run.state events from other threads».

**E2E (validación integral):**

- `e2e/conversation.test.ts`: `MessageLike` incluye `status`; test 2 reescrito como «cancellation preserves the stopped generation across sends, navigation and restart»: parcial persistido como `cancelled` (2 mensajes, `tokenCount` null), insignia visible, la segunda petición de completado excluye el parcial del contexto (sin rol assistant), navegación por la barra lateral y reinicio de la app con el mismo perfil — parcial + insignia + modelo restaurado (D8).

### Validación integral (tras sub-bloques A–G) — HECHO

- `corepack pnpm check` EXIT 0: lint + typecheck + deps + licencias + **65 archivos, 684 pasan, 1 skip** (3.5 s).
- E2E `corepack pnpm test:e2e` EXIT 0: **18/18** (20.8 s) — app-launch 7, conversation 3 (test 2 reescrito para D7/D8/D9), core-host-recovery 5, security 3.
- Arnés CDP desechable (`%TEMP%\opencode\cas-r1-validate.mjs`, perfil aislado, proveedor simulado): **20/20** sobre la app compilada (`out/`).
- `corepack pnpm build` EXIT 0; empaquetado `node tools/scripts/package-win.mjs -- --win --config.artifactName=Chris Agent Studio Setup 0.0.1-R1-UX1.exe` EXIT 0 → `apps/desktop/release/Chris Agent Studio Setup 0.0.1-R1-UX1.exe` (132,042,675 bytes + blockmap). Los instaladores anteriores (R0 en la carpeta principal, `0.0.1-R1.exe` en el worktree) **no se tocaron**.
- `node tools/scripts/verify-fuses.mjs`: **6/6** OK sobre `win-unpacked`.
- `node tools/scripts/verify-packaged.mjs`: **13/13** — incluida la **fase 7 nueva (H01)**: app empaquetada lanzada con `ELECTRON_RENDERER_URL` apuntando a un origen hostil local → el renderer queda fijado en `app://local/index.html`, `status=ready` y el servidor hostil recibe 0 peticiones (comprobación de liberación que Codex dejó pendiente). La fase `CAS_SQL_BACKEND=node-sqlite` (H05) sigue verde.
- Integridad del núcleo experimental (`NUCLEO-E4-E5-HASHES.txt`, script desechable de solo lectura): **70/70 hashes coinciden en ambas copias** (original `D:\IA\Basalt-Coding-Test\agent-orchestrator` y copia en la carpeta principal).
- `git status --short`: 109 entradas (41 modificadas + 68 sin seguimiento, incluida esta entrega), todas de R1/R1-UX.1; nada de la carpeta principal modificado desde este worktree.

## Siguiente paso

Bloque A terminado y documentado (`R1-UX-1-ENTREGA-TECNICA.md` redactado). Detenerse y esperar autorización de Chris. No iniciar la consolidación visual (pendiente de que Claude termine y se aprueben sus especificaciones) ni R2/R3. Pendientes de Chris: verificación manual con Basalt/Qwen4 y verificación independiente por otro agente.
## Bloque A.2 — Consolidación tras la segunda auditoría

Autorizado por Chris el 2026-12-10. Se mantienen diferidos buscador y foco visual. La vinculación usa revisión transaccional, los errores publicados descartan texto y causas no confiables, y la recuperación de almacenamiento, de canal IPC y del Run activo se realiza sin repetir la inferencia. Las cancelaciones sin contenido se representan mediante el Run persistido. Los límites y las decisiones se registraron en ADR-045/046.

El detalle de implementación, verificación y artefactos se registra en [la entrega A.2](R1-UX-1-BLOQUE-A2-ENTREGA.md). La aprobación de R1 y el inicio del bloque visual quedan a cargo de Chris.

## Validación manual del propietario y aprobación del bloque A.2 — HECHO (2026-12-10)

Chris (propietario del proyecto) realizó la validación manual del ejecutable empaquetado A.2 con perfil aislado y Basalt/Qwen4 real, y **aprueba el bloque A.2**. R1 completo **todavía no** queda aprobado. Se diferencian los dos tipos de prueba.

**Pruebas de escritorio** (ejecutable empaquetado A.2, perfil aislado, Basalt/Qwen4 real) — todas satisfactorias:

1. Conservación del historial, proveedor y modelo.
2. Selección global del modelo persistente entre conversaciones y reinicios (R1-UX1-D8).
3. Generación activa conservada al navegar entre conversaciones (R1-UX1-D9).
4. Ausencia de contaminación entre hilos.
5. Recuperación del streaming y del botón Detener al regresar.
6. Cancelación efectiva de la inferencia.
7. Persistencia del código parcial y del aviso de cancelación después del reinicio (R1-UX1-D7).
8. Cancelación antes del primer fragmento con marcador persistente y sin mensaje vacío (A08).
9. Continuidad correcta del contexto después de las cancelaciones.

**Prueba directa HTTP streaming contra la API de Basalt** (contexto amplio; sin intervención de la app de escritorio):

- Entrada: 187.652 tokens sobre 196.608; tokens de contexto reutilizados: 0.
- Encabezados HTTP: 1,243 s; primer fragmento útil: 24,628 s; espera posterior a encabezados: 23,385 s.
- Prefill: 22,9 s a 8.206 tokens/s; generación: 64 tokens a 58,2 tokens/s; duración total: 25,747 s.
- Finalización normal y respuesta correcta.

**Conclusión de transporte (ADR-046):** se confirma que Basalt envía los encabezados HTTP **antes** de completar el prefill (encabezados en 1,243 s ≪ límite de conexión de 30 s; primer fragmento útil en 24,628 s ≪ plazo de prefill de 300 s). **No se requieren cambios en los timeouts actuales para este entorno.** El riesgo residual identificado en la revisión independiente (P2) se mantiene para otros proveedores que demoren los encabezados hasta completar el prefill, y permanece documentado en §5 y §10 del informe `docs/arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-A2-2026-12-10.md` (informe histórico, no modificado). Si otro motor lo confirmara, la corrección mínima sería cablear la opción `timeouts` por adaptador o elevar `connectMs` para motores locales (decisión de R2/mantenimiento; no adelantar R2).

**Revisión independiente previa:** realizada por un agente distinto (regla de verificación final de AGENTS.md) y aprobada por el propietario el 2026-12-10: A01–A08 cerrados a nivel técnico, sin defectos confirmados; `pnpm check` (699 pasan, 1 skip), E2E 21/21, fuses 6/6, empaquetado 13/13, integridad del núcleo 70/70 ×2 y artefactos A.2 5/5 verificados por el auditor.

**Pendientes resueltos con este registro:** la verificación manual con Basalt/Qwen4 (anunciada en «Siguiente paso» del bloque A) y la verificación independiente por otro agente.

**Siguiente paso:** a la espera de las instrucciones de Chris para incorporar el diseño V2.4 (desde `docs/diseno/` de la carpeta principal) e implementar el bloque B integral (visual). En este registro no se modificó código funcional, no se generó instalador, no se ejecutaron pruebas adicionales y no se realizó ninguna operación de Git.

---

## Bloque B integral — autorización y decisión de alcance del propietario (2026-12-10)

Chris autorizó la implementación visual integral del bloque B (subbloques B.1–B.9) conforme al diseño definitivo **V2.4** y al **Icon System 1.0.0**, sobre el estado verificado: rama `feat/r1-real-conversations`, HEAD `4bd78ff27ef402f687711dbe0066f0ae4a17fe32`, worktree limpio y sincronizado, checkpoint técnico aprobado `7a419a72f7aea7ee0b00c252931d68e2c9fe52cf`.

**Decisión explícita de alcance (registrada por indicación del propietario):** se implementará visualmente **toda** la interfaz proyectada de V2.4 (Chat, Work, Code y sus secciones), incluida la correspondiente a etapas futuras. Esto amplía expresamente el alcance **visual** previsto para R1, **sin ampliar el alcance funcional**:

- Las funcionalidades de R1 siguen operando realmente (servicios, contratos, persistencia y mecanismos existentes; comportamiento aprobado en A y A.2 intacto).
- Las pantallas de etapas futuras se implementan con su estructura, navegación, controles y estados vacíos fieles a V2.4; las acciones no disponibles permanecen deshabilitadas o con indicación discreta y honesta.
- Prohibido: inventar datos (proyectos, agentes, conversaciones, archivos, tareas, métricas, permisos, conexiones), simular operaciones exitosas, crear persistencia ficticia o endpoints artificiales, y convertir las pantallas futuras en una única plantilla genérica de «Próximamente».
- El modelo de conversación sigue siendo global (no por conversación); no se adelanta el gestor avanzado de contexto de R2; no se ejecutan comandos reales ni operaciones de Git/archivo desde las pantallas de Code.
- La ampliación no requiere ADR nuevo (es alcance de UI sobre contratos existentes); si una interacción visual exigiera un contrato inexistente, se representará como no disponible y se documentará la dependencia futura.

Restricciones no negociables del encargo: trabajar solo en este worktree; no modificar `main`, los núcleos experimentales, `docs/diseno/**` (prototipos y recursos gráficos originales) ni los artefactos aprobados anteriores; no debilitar validaciones ni pruebas; sin commits/push/merge/rebase/stash/reset ni PR/releases por parte de los agentes; Basalt solo para validación manual del propietario (nunca en pruebas automatizadas); ejecución del compilador NSIS autorizada para el empaquetado final en `apps/desktop/release/R1-UX1-B/`, sin ejecutar el instalador generado.

## B.1 — Sistema visual e identidad: IMPLEMENTADO (2026-12-10)

**Generador centralizado.** Nuevo `tools/scripts/generate-graphics.mjs` con scripts `pnpm graphics:generate` / `pnpm graphics:check` (este último integrado al inicio de `pnpm check`). Lee `docs/diseno/recursos-graficos/manifest.json` + SVG oficiales, normaliza (elimina `<metadata>`/c2pa, comentarios, `xmlns:*`, `role`, `aria-label`; colapsa espacios), valida convenciones (viewBox 24/96, `currentColor`, tokens de tema con fallback, contenido prohibido: `<script|<style|<image|<foreignObject>`, manejadores `on*=`), y emite:

- `apps/desktop/src/renderer/src/components/icons.generated.ts` — 101 iconos vigentes (`ICON_PATHS`, `ICON_NAMES`, `ICON_ALIASES`, `ICON_SYSTEM_VERSION`); excluye el reservado `inbox` y los alias obsoletos (`memory`, `puzzle`, `work`).
- `apps/desktop/src/renderer/src/components/illustrations.generated.ts` — 12 ilustraciones oficiales (`ILLUSTRATION_MARKUP`, `ILLUSTRATION_NAMES`), colores solo por tokens de tema con fallback (`var(--ill-ink, …)` etc.).
- `apps/desktop/build/icon.ico` — copia byte-idéntica del `.ico` oficial.

`--check` compara generador↔archivos versionados byte a byte y el hash del `.ico`; es idempotente y determinista. **Decisión justificada:** el generador aplica el Prettier ya existente del repositorio (devDep de la raíz; sin agregar dependencias — hay precedente: `verify-fuses.mjs` importa `@electron/fuses`), porque las reglas de salto de línea de Prettier (printWidth 110 en objetos con strings largos) no se reproducen de forma fiable a mano; HANDOFF-ICON-SYSTEM §2.4 exige la salida «con Prettier aplicado» y así `graphics:check` conserva su significado (salida del generador == archivos versionados == `prettier --check`). **Divergencia documentada:** HANDOFF/README referencian `branding/app/dist/icon.ico`, pero el archivo oficial es `icono-app.ico` (17868 bytes, sha256 `e1b3d6fe…`, 8 tamaños 16–256); el generador usa la vía del manifest (`distribucion.windows_ico`). Se reflejará en el informe de entrega.

**Componentes finos (sin duplicación).** `icons.tsx` reescrito: `Icon`, `IconName`, `IconSize`, `isIconName`, `resolveIconMarkup`, `unknownIconMessage`; regla sin fallback (§4): nombre desconocido **lanza** en desarrollo/pruebas; en producción registra el error y pinta un `<svg>` vacío marcado `data-icon-missing`; los alias obsoletos informan su reemplazo. `Illustrations.tsx` reescrito con la misma política (`data-illustration-missing`). `Logo.tsx` sin cambios (paridad con `branding/logo.svg` verificada por prueba). Nuevo `vite-env.d.ts` (referencia `vite/client` para `import.meta.env`).

**Migración semántica de nombres (HANDOFF §6).** `routes.ts`: tareas `clock`→`tasks`, plugins `plug`→`plugins`, modos `chat`→`modeChat`, `work`→`modeWork`, `code`→`modeCode`. `settingsCategories.ts`: `plug`→`plugins`. `SettingsModal.tsx`: iconos de tema tipados `Extract<IconName, 'sun'|'moon'|'monitor'>`.

**Identidad Windows (B.8, base).** `electron-builder.yml`: `directories.buildResources: build`, `win.icon: build/icon.ico`, `nsis.installerIcon/uninstallerIcon/installerHeaderIcon` con el `.ico` oficial (appId, NSIS per-user y fuses intactos). `main/index.ts`: `app.setAppUserModelId('dev.chrisagentstudio.desktop')` antes de ready; icono de ventana **solo en desarrollo** (`existsSync` sobre `build/icon.ico`; en el empaquetado lo aporta el recurso del ejecutable).

**Verificación y gobernanza.** `.dependency-cruiser.cjs`: nueva regla `no-docs-imports` (apps/ y packages/ no importan de `docs/`). `verify-packaged.mjs`: el asar debe excluir `docs/`, `.svg`, `manifest.json` y los tokens de recursos de diseño (histórico, propuestas, catálogo, alternativas, inventario, icon-system). `package.json`: scripts nuevos y `check` actualizado. `AGENTS.md`: nueva sección «Recursos gráficos».

**Pruebas (afectadas por B.1).** Nuevas: `tools/scripts/generate-graphics.test.mjs` (proyecto unit, 8 pruebas: paridad 101 iconos + 12 ilustraciones contra los SVG con normalización independiente, manifest↔archivos, reservado/alias excluidos, versión y mapa de alias, `.ico` byte-idéntico con los 8 tamaños oficiales, paridad de trazos de `Logo.tsx`) y `apps/desktop/src/renderer/src/components/icons.test.tsx` (proyecto ui, 14 pruebas: uso del registro en navegaciones/ajustes/modos, semántica por sección, regla sin fallback —lanza en dev, alias con reemplazo, producción no pinta `info`—, render del componente y ilustraciones de `PlaceholderPage`). Actualizada `settingsCategories.test.ts` (`plug`→`plugins`; migración, no debilitamiento). Detalle jsdom: la comparación de `innerHTML` pasa por el mismo serializador del DOM (contexto SVG) porque jsdom expande etiquetas auto-zerradas.

**Resultado verificado:** pruebas dirigidas 56/56 en verde (generate-graphics 8, icons 14, PlaceholderPage 3, settingsCategories 4, Sidebar 18, TopBar 9); `pnpm typecheck` OK; `eslint .` OK; `pnpm deps:check` OK (118 módulos, regla nueva activa); `pnpm graphics:check` OK; generador idempotente; Prettier limpio en los archivos nuevos y, a nivel de contenido, en los editados (el worktree está en CRLF de forma preexistente en todo el repositorio —`core.autocrlf=true`, sin `.gitattributes`— y `pnpm check` no ejecuta Prettier sobre el árbol; git normaliza al commitear).

**Pendientes concretos de B.1:** evidencias visuales intermedias (capturas de la shell con los nuevos iconos) — se producirán al completar B.2, cuando la shell nueva las muestre; suite completa y verificación de empaquetado en la validación final (§7/§8 del encargo). No se modificó código funcional (Core Host, IPC, contratos, persistencia, proveedores), `docs/diseno/**`, los núcleos experimentales ni artefactos anteriores; no se realizó ninguna operación de Git.

**Siguiente paso:** B.2 — estructura general y navegación V2.4 (sidebar expandida/compacta/plegada/oculta, modos, historial atrás/adelante, encabezado contextual con sus tres niveles adaptativos, paneles lateral e inferior, perfil y acceso a configuración), preservando controles nativos de ventana, regiones de arrastre, testids E2E y comportamiento real de R1.

---

## B.2 — Estructura general y navegación V2.4: IMPLEMENTADO (2026-12-10)

**Módulos puros nuevos.** `history.ts`: historial de navegación real (entradas `{route, threadId}`, pila + índice actual; `initHistory/pushHistory/backHistory/forwardHistory/canGoBack/canGoForward/currentEntry`). El empuje deduplica la entrada actual — desviación documentada del prototipo (`pushHist` empuja sin condición); los cambios solo de modo no crean entradas (fiel al prototipo). `h1-fit.ts`: decisión pura del encabezado adaptativo (`h1Fits`, `pickH1Level`, `H1_CLASSES`; mínimos 240/160/resto; umbral extremo 96 px). La regla `genc` del nivel mínimo usa 96 px como `claude-v2.4.html:4046` (`0||96`).

**Menú genérico (`components/Menu.tsx`).** Portal a `document.body`, posición fixed con volteo sobre el ancla si desborda; entradas item/header/divider; roles `menu/menuitem/menuitemradio/separator`; teclado (foco al primer ítem habilitado, flechas/Home/End, Escape/Tab cierran restaurando el foco al ancla, pointerdown exterior cierra sin robar foco); clases V2.4 (`.pop/.mi/.mh/.mdiv/.chkm/.kbd/.danger`).

**Encabezado adaptativo (`components/TopBar.tsx`).** Doble variante: pantalla (sin clases h1) y conversación (`.tb.h1` con `h1-left/h1-right`). Niveles Amplio/Estrecho/Mínimo (+xs extremo) medidos del DOM real con `ResizeObserver` sobre el encabezado + re-medición a 240 ms tras la transición de sidebar (regla del prototipo); la decisión es imperativa (clases + `data-h1`) y el nivel se lee al abrir el menú del título (sin setState en efectos; regla `react-hooks/set-state-in-effect`). En conversación: título con menú (Renombrar/Eliminar; Atrás/Adelante prependeados en Mínimo con sidebar oculta), botón compacto de modo con menú `menuitemradio` y Ctrl+1/2/3, selector segmentado con etiquetas; controles de historial reales. En pantalla: orden V2.3 `navCtl → modo → contexto` (el prototipo 3698 manda; la app previa ponía el contexto antes del modo — prueba actualizada por diseño, no debilitada). El espacio «Generando» queda preparado en `h1-right` (se cablea en B.3; la medición lo reduce a punto para no cambiar de nivel al iniciar/terminar una generación).

**Sidebar (`components/Sidebar.tsx`).** `sb-head` con plegado + historial real; «Nueva conversación» con chip `Ctrl+N`; búsqueda inline con `Ctrl+K` (el modal llega en B.4; el atajo ya la abre); navegación principal; botón «Más» con menú popup (plugins `Ctrl+Shift+P`, engines `Ctrl+Shift+E`) y elemento fijado de la sección actual; lista «Conversaciones» con ítems `.cv-item` sin icono inicial (métrica V2.4, `aria-current` en la activa); pie de perfil: botón `profile-btn` con menú (Configuración `Ctrl+,`, Proveedores y modelos cuando la categoría es visible) más el botón ⚙ existente. En rail se oculta el control de perfil completo (`.sb.col .me .who`, fiel a `claude-v2.4.html:180`).

**Integración y estilos.** `App.tsx`: estado `navHistory` real; `navigate/openThread/createThread` empujan entradas y `goBack/goForward` restauran (espejando el modo del hilo); atajos Alt+←/→, Ctrl+K, Ctrl+Shift+P/E y Ctrl+,; `SettingsModal` acepta `initialCategory` (enlaces profundos del menú de perfil); ranuras `.rp`/`.bp` ocultas (`hidden`) con su CSS V2.4 — contenido, toggles y resizes en B.5/B.6. `styles.css`: regla global `[hidden]{display:none!important}` (prototipo 54); tokens `--rpw/--bph`; bloques V2.4 (`.kbd`, `.pop` y menú, `.tag/.dot/pulse`, encabezado `.tb.h1` completo wide/narrow/min/xs/genc, `.ni .cnt`, métrica `.cv-item`, paneles `.rp/.bp` + head/body + float + `rp-max/bp-max`, `.me .who` como botón, zona de arrastre `set-open` extendida a `.ttl/.h1-mbtn`, movimiento reducido cubre `.pop/.dot.run`). `routes.ts`: `NavItem.kbd`. `ModeSelector`: variante `h1` (etiquetas + `Ctrl+n`). i18n es/en: `conversations`, `conversationActions`, `changeMode`, `contextPanel`, `bottomPanel`.

**Pruebas.** Nuevas: `history.test.ts`, `h1-fit.test.ts`, `Menu.test.tsx` (9); `TopBar.test.tsx` reescrito (19: h1 niveles y `data-h1`, menús título/modo, renombrado inline con Escape/Enter, historial, orden de ranuras); `Sidebar.test.tsx` ampliado (25: menú Más popup con atajos, menú de perfil con enlaces profundos, historial, sección y etiquetas). Corregida una prueba propia de `h1-fit` (la regla `genc` del nivel mínimo usa el umbral de 96 px del prototipo; la implementación era fiel y la prueba la tenía mal). E2E: `tb-conv/tb-rename` no se usaban en E2E (migración a `h1-*` segura); todos los testids E2E preservados (`shell/sidebar/sb-toggle/sb-toggle-header/nav-create/nav-more/nav-settings/mode-seg/mode-*/thread-*/header/cmp-*`).

**Resultado verificado (B.2):** vitest renderer+ui 218/218; `pnpm typecheck` 0; `eslint .` 0; `pnpm deps:check` 0 (122 módulos, 236 dependencias); `pnpm graphics:check` 0; `pnpm build` 0; E2E `app-launch`+`conversation` 12/12 sobre la app compilada; `pnpm check` completo 0 (762 pasan, 1 skip `@live`).

**Evidencias visuales intermedias** (§6): capturas de la app compilada con perfil aislado temporal en `docs/desarrollo/evidencias/R1-UX1-B/` — `B2-01` conversación 1600 px claro (h1 wide), `B2-02` rail claro, `B2-03` rail oscuro, `B2-04` 1280 px oscuro, `B2-05` 500 px overlay oscuro (h1 narrow medido), `B2-06` menú de perfil, `B2-07` menú «Más». Cubren también el pendiente de B.1 (la shell nueva muestra los iconos del sistema oficial en ambos temas).

**Pendientes concretos de B.2:** el nivel Mínimo del encabezado no se puede forzar en jsdom (mediciones 0 → siempre wide; la decisión pura está cubierta por `h1-fit.test.ts` y los niveles reales por E2E/capturas); buscador modal en B.4; toggles/contenido de paneles `.rp/.bp` en B.5/B.6; «Generando» en B.3. No se modificó código funcional (Core Host, IPC, contratos, persistencia, proveedores), `docs/diseno/**`, los núcleos experimentales ni artefactos anteriores; no se realizó ninguna operación de Git.

**Siguiente paso:** B.3 — chat funcional completo V2.4 (bienvenida, compositor, selector global de proveedor/modelo, controles de razonamiento, streaming, markdown, bloques de código, razonamiento expandible, respuestas parciales y cancelación, métricas honestas, acciones de mensajes y conversaciones, estados vacíos), preservando el comportamiento aprobado en A/A.2.

## B.3 — Chat funcional completo V2.4: IMPLEMENTADO (2026-12-10)

**Formateo puro.** `chat-format.ts`: `formatCount` (Intl, 0 decimales) y `formatContextWindow` (`192K` bajo 1e6 con `Math.round(n/1024)`; `1.5M`/`2M` sobre 1e6 con 1 decimal salvo múltiplo exacto; `null` → `null`). Pruebas (5).

**Menú y Markdown.** `Menu.tsx`: ítems con `sub` opcional (columna `.lbl-col` + línea secundaria `.mdl-sub`, solo cuando existe — DOM previo intacto) y encabezados con `icon`. `markdown.tsx`: `highlightCode` exportado (nodos React, sin `innerHTML`; clases `.tk-k/s/c/n/f` del prototipo 294), `CODE_LANG` + `languageName` (regex → `langRegex`; desconocido → crudo); CodeBlock V2.4: `.code[role=group]` con `aria-label` `codeGroup`, cabecera `.code-h` (icono oficial + `.lang` + botón copiar `.btn.ghost.sm` «Copiar»/«Copiado» revierte a 1600 ms), `<pre tabIndex=0>` enfocable; regex sin resaltado (fiel a `r1Code`).

**ChatView V2.4 (reescritura).** Acciones `.acts-row` (ocultas hasta hover/focus; la última respuesta con `.show`): copiar (`copy-{id}`), regenerar solo en la última (`regenerate-{id}`), meta «Modelo · Proveedor» y métricas `.gen-met` (`tokens-{id}` con `tokenCount` + clase; detalle exacto/estimado en `title`/`aria-label` vía `metricsAria` — sin tok/s ni duración inventados). Parciales: `.stopnote` con icono oficial (conserva lo aprobado). Razonamiento: `ReasoningFold` (`.rsn`) con shimmer en vivo («Razonando.») e «Razonamiento interrumpido»; **sin los segundos del prototipo** (el contrato no expone tiempos — desviación registrada). Espera: `.gen-live` (spinner + `waitingFirstResponse` con nombre de proveedor) **solo cuando texto y razonamiento están vacíos** (decisión registrada). Error: `.card.errc` con `role=alert`, título mapeado del código (`ERROR_TITLE_KEYS`; genérico el resto) con prefijo de proveedor, etiqueta mono del código, mensaje guardado (`messageSaved`) y pista de contexto overflow; acciones: reintentar solo para `RETRYABLE_ERROR_CODES` (decisión aprobada R1-B6-2 prevalece sobre el prototipo), cambiar modelo siempre, revisar proveedor solo para `SETTINGS_ERROR_CODES`. Compositor: `.composer-dock` + `.cmp` (radio 18, foco por borde, oscuro `--raise`), píldora global de modelo (`cmp-model`: icono laptop/nube según ubicación, nombre, punto `.pv-st.err` si no utilizable, máx 300 px, solo-icono ≤640 px según HANDOFF §4.2), envío/detener reales (38 px) y `dock-note`; auto-altura hasta 240 px. Menú de modelos agrupado por proveedor (encabezado con icono, `.mdl-sub` con contexto + razonamiento, ítems deshabilitados `noModelsEnabled`/`noModelsDiscovered`, pie `providers-settings` → `onOpenSettings('providers')`). Fuera `onModelChange`/`placeholderKey`; `onOpenSettings(categoría?)`.

**«Generando» cableado (pendiente de B.2).** `live-runs.ts`: `liveRunMembershipDelta` puro (created/streaming+ref → live; completed/failed → no live; delta/inválido → null). `App.tsx`: estado `liveThreadIds` que solo cambia en transiciones de membresía (los deltas no re-renderizan la shell) y se limpia en desconexión/reconexión; `conversationGenerating` alimenta la etiqueta `h1-gen` del `TopBar` (role=status) en `h1-right`, y `liveThreadIds` alimenta el punto `.dot.run` de la fila en `Sidebar` (`thread-generating-{id}`).

**Estilos (`styles.css`).** Bloques V2.4 portados: `.grow`, `.btn.ghost`, `.mi .lbl-col`/`.mdl-sub`, `.pop .mh` flexible, `.acts-row`/`.rsn`/`.gen-live`/`.gen-met`/`.stopnote`/`.spin`/`.shimmer`/`.cursor` (movimiento reducido cubre las animaciones nuevas), `.code` V2.4 + `.tk-*` + `.code .btn.copied`, `.composer-dock`/`.dock-note`/`.cmp`/`.cmp-bar`/`.pill`/`.pv-st`/`.send`/`.send.stop`, `.card`/`.errc`/`.tag.mono`, `.bubble` con `--press` (oscuro `--raise`), tipografía markdown 15 px/1.65 (listas, cita con `--acc-line`, código en línea con `--code-bg`). Columna de mensajes con colapso de márgenes de 22 px como el prototipo. Clases muertas eliminadas: `chat-composer-wrap`, `cmp-send`/`cmp-stop`, `msg-foot`, `fold`/`fold-body`, `caret` (reemplazada por `cursor` V2.4), `code-head`/`code-lang`/`code-pre`, flex de `chat-messages`, `cmp-model-label`.

**i18n (es/en).** 35 claves nuevas por idioma (desde `message` hasta `reasoningRegion`), incluido `selectModel` («Selecciona un modelo») y `dockNote`; verificado U+2248 (≈) en `metricTokensEstimate`; eliminadas las muertas `tokensExact`, `tokensEstimate`, `runFailed` y `locationRemote`. Paridad y claves usadas verificadas.

**Pruebas.** `chat-format.test.ts` (5); `Menu.test.tsx` (10, +1 sub/icono); `markdown.test.tsx` (15, +3: clases tk, regex, estructura V2.4); `ChatView.test.tsx` (39, nuevo bloque «R1-UX1-B.3 V2.4 conversation surface» con 6 pruebas: menú de modelos, selección no utilizable + placeholder, regenerar, gen-live con proveedor, plegado de razonamiento, nota del dock); `TopBar.test.tsx` (21, +2 «Generando»); `Sidebar.test.tsx` (26, +2 punto); `live-runs.test.ts` (6, +3 membresía). E2E `conversation.test.ts`: `selectFirstModel` pasa de `selectOption` a píldora+menú (primer ítem habilitado = `fake-model-a`) y la persistencia del modelo se verifica por el texto de la píldora; intención preservada, sin debilitar aserciones.

**Resultado verificado (B.3):** vitest dirigido 128/128; `pnpm check` completo 0 (784 pasan, 1 skip `@live`); `pnpm build` 0; `pnpm test:e2e` 21/21 (36 s) sobre la app compilada. No se modificó código funcional (Core Host, IPC, contratos, persistencia, proveedores), `docs/diseno/**`, los núcleos experimentales ni artefactos anteriores; no se realizó ninguna operación de Git.

**Evidencias visuales (§6):** `docs/desarrollo/evidencias/R1-UX1-B/` — `B3-01` conversación 1600 px claro (acciones, métricas, meta, nota del dock), `B3-02` menú de modelos agrupado con sublíneas, `B3-03` oscuro 1280 px con razonamiento abierto (el fake emite `reasoning_content`, mapeado por el adaptador openai-compatible), `B3-04` oscuro estado de espera de primera respuesta (gen-live + detener + punto de la sidebar; el arnés afirma el punto `true`), `B3-05` oscuro tarjeta de error (RATE_LIMITED). Arnés desechable en `%TEMP%` con servidor fake y perfil aislado temporal. **Pendiente:** revisión visual del propietario (quien capturó no puede ver imágenes; los estados fueron afirmados por el arnés antes de cada toma).

**Desviaciones de B.3 (registradas):** sin píldora «Razonar» (`chat.send` no trae parámetro de razonamiento); sin segundos en el plegado; sin etiqueta «Predeterminado» ni estado de proveedor en el encabezado del menú (la app no tiene esos datos); gen-live solo con contenido vacío; reintento del error según R1-B6-2; modelos deshabilitados como ítem único en vez de lista `aria-disabled`.

**Siguiente paso:** B.4 — buscador modal (Ctrl+K) con resultados reales, navegación de teclado y restauración de foco.

## B.4 — Buscador modal global (Ctrl+K): IMPLEMENTADO (2026-12-10)

**Alcance (HANDOFF §2).** Reemplaza la búsqueda en línea de la sidebar por el modal global: combobox con `aria-activedescendant` + tablist (Todo/Conversaciones, las únicas de R1) + listbox. Sin consulta: recientes (cap 5 en Todo, 20 en Conversaciones, orden por `lastMessageAt ?? updatedAt`) y acciones rápidas (Nueva conversación `Ctrl+N`, Abrir Configuración `Ctrl+,`, Proveedores y modelos, Cambiar tema `Ctrl+Shift+L` con icono sol/luna según tema efectivo). Con consulta: búsqueda real de título + contenido vía `threads.search` (R1-D8 ya cubre contenido server-side), resaltado con nodos React (sin `innerHTML`), snippet 36/60 con elipsis, fecha relativa (ahora/min/h/ayer/días), sublínea con nombre de modelo cuando existe `modelRef`, contador por categoría y «Ver todo» sobre 5 resultados. Estados: carga (5 esqueletos + spinner), error (`role=alert` + Reintentar), vacíos con ilustración. Teclado: ↑↓ con wrap, Ctrl+Home/End, Enter, Tab pasa a categorías, flechas/Home/End cambian de categoría, Escape y clic en el scrim cierran con restauración de foco al opener. Región `aria-live` con el contador; ≤600 px oculta pie y fechas. Ctrl+K queda inerte con Configuración abierta (guard preexistente; §2.1 prevalece sobre el toggle del prototipo).

**Archivos nuevos.** `search.ts` (helpers puros: `threadSortKey`, `recentsOrder`, `titleMatches`, `highlightParts`, `snippetFor`, `relativeTime`, `joinMessageText`, `lastAssistantModelRef`) + `search.test.ts` (8); `components/SearchModal.tsx` + `SearchModal.test.tsx` (12). CSS `.gs` portado del prototipo (`claude-v2.4.html:919-968`) con ajustes: `.gs-grp .n` en CSS (sin estilos inline), `.gs-skel` reutiliza `shimmer-sweep`, z-index 46 (sobre settings 44, bajo popups 60 — mutuamente excluyentes), `.gs-skel`/`.gs-scrim`/`.gs` en los bloques de movimiento reducido.

**Cableado (App/Sidebar).** Estado y cachés de sesión en App: debounce 120 ms para `threads.search`; caché best-effort de texto unido (`messages.list` por hilo mostrado) para snippets; `modelRef` del último mensaje asistente y nombres de modelo (`providers.list` + `models.list` por proveedor, una vez por sesión) para la sublínea; abrir desde la búsqueda registra reciente (cap 5). El sidebar perdió la caja inline (props, markup y CSS `.sb-search` eliminados); `nav-search` abre el modal. Claves i18n: 26 nuevas por idioma (búsqueda + fechas relativas con conteos explícitos, sin plurales); muertas eliminadas: `searchConversations`, `searchConversationsPlaceholder`, `noThreadsFound`.

**Resultado verificado (B.4):** `pnpm check` 0 (803 pasan, 1 skip `@live`, 73 archivos); `pnpm build` 0 (CSS del renderer 57,33 kB); `pnpm test:e2e` 22/22 (35,5 s), incluido el nuevo test «the global search modal opens with Ctrl+K, finds threads and opens them (B.4)» (búsqueda real, marcado, contador, abrir reciente, Escape).

**Evidencias visuales (§6):** `docs/desarrollo/evidencias/R1-UX1-B/` — `B4-01` recientes + acciones rápidas 1600 px claro (84 KB); `B4-02` resultados de «plan» con resaltado, nombre de modelo, contador 8 y «Ver todo» (74 KB); `B4-03` oscuro, snippet con resaltado de «presupuesto» en «Plan principal» (64 KB); `B4-04` oscuro, estado «Sin resultados» (63 KB). Arnés desechable en `%TEMP%` (servidor fake, perfil aislado, UI real); estados afirmados antes de cada toma; script borrado tras capturar. **Pendiente:** revisión visual del propietario.

**Desviaciones de B.4 (registradas):**
- Icono de borrar búsqueda: HANDOFF lo llama `close`; el nombre vigente del Icon System es `x` (precedente B.3).
- `threads.search` no devuelve snippets ni nombres de modelo: se enriquecen desde el renderer con cachés best-effort; un fallo degrada a título/fecha sin bloquear resultados.
- Recientes de nivel sesión (no persisten): el prototipo y el HANDOFF no exigen persistencia.
- Categoría «Estado» y demás proyecciones del prototipo: no se renderizan (§9, sin datos falsos en R1).
- La acción «Cambiar tema» cierra el modal antes de ciclar (fiel al `gsAct` del prototipo).
- El icono sol/luna se calcula con `systemPrefersDark()` en cada render (no reactivo a cambios del OS con el modal abierto; `Ctrl+Shift+L` re-renderiza).
- El cableado nuevo de App (debounce, cachés, recientes) queda cubierto por E2E; sus ramas de error de caché no tienen prueba unitaria (no existe `App.test.tsx`; la degradación es silenciosa por diseño).

**Siguiente paso:** B.5 — pantalla Work integral según la estructura proyectada de V2.4 (prototipo `claude-v2.4.html`), sin funcionalidad futura simulada (autorización de bloque, líneas 199-211). Corrección: el «HANDOFF §3» citado en esta línea era erróneo (ese apartado regula Proveedores y modelos, alcance de B.7).

---

## B.5 — Paneles `.bp`/`.rp`, toggles, resize y modo Work: IMPLEMENTADO (2026-12-10)

**Alcance.** Infraestructura compartida de los paneles contextual (`.rp`) e inferior (`.bp`) de V2.4: toggles del encabezado, atajos de teclado, resize, maximizado, pestañas fieles con estados vacíos honestos y los detalles del modo Work. Los detalles de Code quedan para B.6. No se simula ninguna funcionalidad futura: los paneles carecen de terminal/trabajos/registros/procesos/pruebas/diagnóstico reales y cada pestaña muestra un estado vacío honesto; el panel de contexto no trae el gestor de R2 (HANDOFF §4.7).

**Archivos nuevos.** `panels.ts`: geometría pura (`BP_TABS` con las 6 pestañas fieles al prototipo, clamps `appliedRpW`/`rpWFromPointer`/`bpHFromPointer`/`stepRpW`/`stepBpH`, breakpoint `isRpFloat` 1180 px) + `panels.test.ts` (13 pruebas). `components/BottomPanel.tsx` (+8 pruebas): `bp-head` con tablist `role=tab` de 6 pestañas, tabindex móvil y flechas/Home/End, maximizar (iconos `maximize`/`minimize`, `aria-pressed`) y cerrar (`x`); cuerpo `.empty` con icono por pestaña y `comingLater`. `components/ContextPanel.tsx` (+6 pruebas): título «Contexto y uso», mismos controles; vacío honesto: `ctxEmptyNoConv` sin conversación y `comingLater` con conversación abierta; clase `float` bajo 1180 px.

**Cambios.** `TopBar.tsx`: dos toggles `.ib.sm` (`panelB`/`panelR`, `aria-pressed`, estado `on`) en `tb-right` presentes en ambas variantes del encabezado. `Home.tsx`: nota honesta del modo Work (`.row`+`.note` con icono `agents`, clave `workHomeNote`). `App.tsx`: estado de paneles (tamaños 420/240 de sesión), resizers `rz-h`/`rzR` (pointer capture, flechas ±16 px, doble clic restaura, clamps fieles al prototipo 2706-2707), atajos `Ctrl+J` y `Ctrl+Alt+B`, guard de teclado inerte con el modal de búsqueda abierto, variables `--rpw`/`--bph` en `.body` y clases `rp-max`/`bp-max`. `styles.css`: `.rz-h`, `.ib.on`, `.ic.lg`, `.rp-tabs`/`.rp-tab` (+oculto `.tl`), `.rp-title`, `.bp-body`, `.viewer`, `.row`/`.note`/`.home-note` y `.rz-h` en movimiento reducido. `i18n`: 15 claves nuevas es/en (pestañas, `contextTitle`, `ctxEmptyNoConv`, `maximizePanel`/`restorePanel`/`closePanel`, `resizeBottomPanel`/`resizeContextPanel`, `workHomeNote`).

**Verificado.** `pnpm check` EXIT=0 (76 archivos, 834 pasan, 1 skip `@live`); `pnpm build` EXIT=0; `pnpm test:e2e` 30/30 (37,7 s), incluido el nuevo `e2e/panels.test.ts` 8/8 (toggles, `Ctrl+J`, `Ctrl+Alt+B`, cambio de pestañas, maximizado con clase `rp-max`, resize por teclado 436/420 y 256/240, cierre y atajos inertes con el modal abierto). Evidencias en `docs/desarrollo/evidencias/R1-UX1-B/`: `B5-01` panel inferior abierto 1600 claro (49 KB); `B5-02` panel contextual vacío (47 KB); `B5-03` contexto maximizado con conversación (35 KB); `B5-04` contexto flotante oscuro 1000 px con `float=true` afirmado por el arnés (45 KB); `B5-05` inicio modo Work con la nota (44 KB). Arnés desechable borrado tras capturar. **Pendiente:** revisión visual del propietario.

**Desviaciones de B.5 (registradas).**
- Botón «Limpiar» del `bp-head` del prototipo: omitido (no hay contenido que limpiar en R1; habría sido simulación).
- Pastillas `SUGG` del inicio del prototipo: no implementadas (los escenarios de Work/Code remiten a funcionalidad futura y el Home aprobado de R1 no las tiene).
- Tamaños de paneles solo de sesión: persistirlos exigiría nuevas claves `SettingsKey` (cambio de contrato fuera del alcance de B); dependencia futura documentada.
- «Contexto y uso» sin métricas reales visibles: el contrato tiene `contextWindow`, pero su UI queda diferida a R2 (HANDOFF §4.7); el vacío honesto usa el texto fiel del prototipo sin conversación y `comingLater` con conversación.
- Prueba aprobada de TopBar «sin controles con la barra abierta» actualizada intencionadamente: ahora afirma que los únicos controles del encabezado son los dos toggles de panel (cambio de V2.4, no debilitamiento).
- Los atajos de panel y el resto del atajo global quedan inertes con el modal de búsqueda abierto (antes solo lo estaba con Ajustes): el modal posee el teclado, consistente con R0-UX.3; `Ctrl+K` dentro del modal cierra con Escape.

**Siguiente paso:** B.6 — Code integral: pills de repositorio y home honestos (prototipo `renderHome`), `rp` con las 7 `CODE_TABS` (Archivos/Buscar/Git/Revisión/Navegador/Servidores/Checkpoints) con vacíos honestos y vista `files` por defecto en modo Code.

---

## B.6 — Code integral: pill del home y panel contextual con `CODE_TABS`: IMPLEMENTADO (2026-12-10)

**Alcance.** Detalles de Code sobre la infraestructura de B.5: la pill honesta de repositorio del inicio Code (prototipo `renderHome` 1563) y el panel contextual con la tira de pestañas `CODE_TABS` fiel (prototipo 2958: Archivos/Buscar/Git/Revisión/Navegador/Servidores/Checkpoints), con Archivos por defecto (`toggleRp` 2455). Todos los cuerpos son estados vacíos honestos: sin repos, ramas, diffs, servidores ni checkpoints falsos.

**Cambios.** `panels.ts`: `RP_CODE_TABS`/`RpCodeTabId` (orden e iconos fieles; el tag de cuenta de Git del prototipo es falso y se omite). `ContextPanel.tsx`: prop `variant: 'ctx' | 'code'`, estado interno de pestaña por defecto `files`, tablist con tabindex móvil y flechas/Home/End, pestañas icono+etiqueta (`.tl` oculto en no seleccionadas, CSS de B.5) y vacío honesto por pestaña. `Home.tsx`: fila `home-code-repos` con `.pill.outline` deshabilitada (icono `folder` + `codeHomeNoRepo`). `App.tsx`: `variant={mode === 'code' ? 'code' : 'ctx'}`. `styles.css`: `.pill[disabled]` (+hover sin feedback), `.pill.outline`, `.home-note` renombrada a `.home-row` (compartida por Work y Code). `i18n`: 8 claves nuevas es/en (`rpTab*` ×7 y `codeHomeNoRepo`).

**Verificado.** `pnpm check` EXIT=0 (76 archivos, 841 pasan, 1 skip `@live`); `pnpm build` EXIT=0; `pnpm test:e2e` 31/31 (37,6 s) incluido el E2E de Code nuevo (pill deshabilitada con su texto, Files seleccionada, clic en Git y vacío honesto). Pruebas unitarias nuevas: +2 `panels` (RP_CODE_TABS), +4 `ContextPanel` (variante code), +1 `Home` (pill). Evidencias en `docs/desarrollo/evidencias/R1-UX1-B/`: `B6-01` inicio Code con la pill 1600 claro (43 KB); `B6-02` panel contextual code Files 1600 claro (50 KB); `B6-03` pestaña Browser en oscuro (51 KB). Arnés desechable borrado tras capturar. **Pendiente:** revisión visual del propietario.

**Desviaciones de B.6 (registradas).**
- Pill de rama (`feat/checkout-cache`) y nombre de repos falsos: omitidos; la única pill queda deshabilitada con texto honesto (sin repositorio en R1).
- Tag de cuenta de Git en la pestaña (prototipo `GITST`): omitido (dato falso).
- Composer del inicio (prototipo `renderHome` en línea): no implementado — enviar desde el inicio sería un cambio funcional (crear hilos desde home) fuera del alcance visual aprobado; la creación de conversaciones conserva el comportamiento real de R1 (barra lateral/Ctrl+N). Mismo criterio que `SUGG` en B.5.
- La pestaña de código es estado interno del componente (como las categorías del modal de búsqueda de B.4): se reinicia al desmontar; el prototipo no exige persistirla.

**Siguiente paso:** B.7 — Configuración integral según HANDOFF §3 (Proveedores y modelos: lista, estado de conexión, detalle del proveedor, modelo, agregar proveedor, estados globales y ancho) y §5 (contratos: `ModelProvider`/`ModelInfo`/`CasErrorCode`→mensaje/acción).

---

## B.7 — Configuración integral: Proveedores y modelos V2.4 en tres niveles: IMPLEMENTADO (2026-12-11)

**Alcance.** La categoría «Proveedores y modelos» del modal de configuración pasa a la estructura de tres niveles de HANDOFF §3: lista (§3.2) → proveedor (§3.4) → modelo (§3.5), más el flujo Agregar proveedor (§3.6: tarjetas de tipo → formulario), con los estados globales (§3.7: carga con esqueletos, lista vacía con ilustración `connectors`, «sin modelos utilizables» en el inicio), los estados de conexión (§3.3, punto + texto, nunca solo color) y las container queries de contenido (§3.8). Se conservan todas las funcionalidades reales de R1 sobre el contrato existente (`providers.upsert/setCredential/removeCredential/delete/test/list`, `models.list/refresh`, `settings.selectedModel`); nada se simula.

**Cambios.** `components/ProvidersCategory.tsx` reescrito (~1450 líneas): niveles con Escape que sube uno (§3.1), enlace de vuelta `chevL`, fila de proveedor 56 px con baldosa de ubicación (`laptop`/`cloud`/`server`) y subtítulo «Ubicación · protocolo · N modelos», modelo predeterminado global con `optgroup` por proveedor y opciones deshabilitadas si el proveedor está desactivado (§3.2), detalle con «Probar conexión» (`pulse`), menú `more` anclado (Editar/Desactivar-Activar/Quitar credencial/Eliminar), nota en línea `.pv-note` para sondeo y descubrimiento, tabla clave/valor de Conexión (URL mono, clave enmascarada + `lock`, última verificación), sección Modelos con contador, filtro si hay más de 6, etiquetas `Predeterminado`/`Nuevo`/capacidades con icono (`bulb`/`eye`/`tools`), sublínea mono «id · contexto 192K · salida 32K» omitiendo `null`, detalle de modelo de solo lectura (§3.5) con «Usar como predeterminado», confirmación de borrado en línea (nunca `window.confirm`), tarjetas de tipo (§3.6: solo los 3 kinds con adaptador R1; «Servidor local compatible»/Anthropic/OpenAI como texto, sin logotipos), prellenado de URL base por tipo con ayuda de puertos habituales, clave con `eye` (`aria-pressed`, icono sin cambio de forma), validaciones previas (nombre, URL, settings) y descubrimiento automático tras crear. `SettingsModal.tsx`/`App.tsx`: props `selectedModelRef`/`onSelectedModelChange` (el default global vive en App, como `modelRef` de R1) + estado `homeModelsPhase` que alimenta la nota §3.7 del inicio. `Home.tsx`: nota `--err-soft` «sin modelos utilizables» con botón «Proveedores y modelos». `settingsCategories.ts`: icono de la categoría `plugins`→`cloud` (§3.1). `styles.css`: `.prov-*`/`.pv-*` nuevos (filas, baldosas, tablas, esqueletos con `shimmer-sweep`, tarjetas de tipo, notas, confirmación), tonos `.pv-st` (ok/warn/checking con pulso/off con aro/muted) + movimiento reducido, `.set-panel` con `container-type: inline-size` y `@container (max-width: 560px)` (§3.8), variantes `.tag.info`/`.tag.cap` y `.note.err`. `i18n`: ~57 claves nuevas es/en, `addProvider`→«Agregar proveedor», `testOk`/`descApiKey`/`providersEmpty` actualizados, `providerKind`→`protocol` («Protocolo»), claves muertas eliminadas. `e2e/conversation.test.ts`: flujo de proveedores reescrito al de 3 niveles (tarjeta de tipo → formulario prellenado → guardar → detalle con descubrimiento automático → sondeo → vuelta a la lista con «Local · OpenAI-compatible · 2 modelos» → segundo descubrimiento «ningún modelo nuevo»).

**Verificado.** `pnpm check` EXIT=0 (76 archivos, 850 pasan, 1 skip `@live`); `pnpm build` EXIT=0; `pnpm test:e2e` 31/31 (39,6 s). Pruebas: `ProvidersCategory.test.tsx` reescrito a 24 pruebas (+8: esqueletos de carga, tarjetas de tipo y prellenado, estado faltante de clave, optgroups deshabilitados, restauración del default, sondeo OK/error con nota, descubrimiento repetido, quitar credencial, confirmación de borrado en línea sin `window.confirm`, Escape por niveles, fallo tipado del sondeo, detalle de modelo con «No informado» y default); `SettingsModal.test.tsx` 18 (+1: el default global atraviesa el modal); `Home.test.tsx` 6 (+1: nota §3.7 con su acción); `settingsCategories.test.ts` (icono `cloud`). Evidencias en `docs/desarrollo/evidencias/R1-UX1-B/`: `B7-01` inicio sin modelos utilizables 1600 claro (46 KB); `B7-02` categoría vacía con ilustración (59 KB); `B7-03` tarjetas de tipo (54 KB); `B7-04` detalle con descubrimiento automático y etiqueta Nuevo (75 KB); `B7-05` sondeo exitoso con nota (75 KB); `B7-06` lista con default seleccionado (62 KB); `B7-07` detalle de modelo en oscuro (57 KB). Arnés desechable borrado tras capturar. **Pendiente:** revisión visual del propietario (la verificación visual integral la hará sobre la app empaquetada).

**Desviaciones de B.7 (registradas).**
- Estado de conexión solo de sesión: el contrato no persiste `lastHealth`; «Sin verificar» es el estado neutro honesto y «Última verificación» solo refleja sondeos de la sesión.
- §5.3 no es representable completo: `healthResult` no trae `CasErrorCode`, así que «Clave inválida» y «Sin conexión» no se distinguen (estado único + `detail` en la nota en línea).
- Interruptor Visible/Oculto por modelo (§3.4) omitido: no existe contrato de oculto por modelo; la nota de la sección se reemplazó por una honesta («Los modelos descubiertos se ofrecen en el selector de modelo»).
- «Agregar modelo por ID» (§3.4) omitido: no hay método R1 que escriba modelos individuales.
- «Parámetros del modelo» editables (§3.5) omitidos conforme a su propia regla («implementar solo los que el contrato de R1 admite»): el detalle de modelo es de solo lectura («Información descubierta») + «Usar como predeterminado».
- Candado de «Probar conexión antes de guardar» (§3.6.3) omitido: `providers.test` exige un `providerId` persistido, imposible para un formulario sin guardar; el guardado se habilita con las validaciones previas y tras crear se descubren los modelos y se abre el detalle (fiel al resto de §3.6.3).
- Contador de conversaciones en la confirmación de borrado (§3.4): `ThreadSummary` no referencia el modelo, se contarían N+1 hilos; el texto solo afirma la conservación del historial.
- Subtítulo de fila «N de M modelos» → «N modelos»: el total M (descubiertos vs. del servidor) no está en el contrato.
- El menú `more` conserva «Quitar credencial» (fuera de la lista de §3.4): es funcionalidad real de R1 (`providers.removeCredential`) que no puede perderse.
- §3.5 lista cuatro fuentes pero el contrato tiene tres (`provider_api|catalog|user_override`): mapeadas a «API del proveedor»/«catálogo»/«ajuste manual»; «propiedades del motor» queda sin fuente a la que asignar.
- §3.8: las container queries aplican al contenido del panel (≤560 px); el selector de categorías bajo 620 px conserva la media query de viewport existente (comportamiento V2.3 ya aprobado).
- Etiquetas con el `.tag` del sistema (22 px) en lugar de los 20 px del prototipo; las capacidades usan `.tag.cap` con icono 12 px.
- La nota «sin modelos utilizables» del inicio se calcula en App con `providers.list`+`models.list` best-effort: si la red falla no se alarma en falso (mantiene el estado utilizable).
- El placeholder del composer cuando el modelo no es utilizable (§3.7, lado conversación) ya existía de bloques anteriores (`ChatView`): no se duplicó.

**Siguiente paso:** B.8 — Identidad Windows: icono oficial en ejecutable, ventana, tareas, NSIS y accesos (preservando appId `dev.chrisagentstudio.desktop` e identidad existentes), con verificación de recursos empaquetados.

---

## B.8 — Identidad Windows: verificación del empaquetado real: IMPLEMENTADO (2026-12-11)

**Alcance.** La identidad Windows ya estaba cableada por B.1 conforme a HANDOFF-ICON-SYSTEM §8 (`.ico` oficial generado byte a byte por `generate-graphics.mjs` a `apps/desktop/build/icon.ico` con hash verificado por `graphics:check`; `electron-builder.yml` con `buildResources`/`win.icon`/`nsis.installerIcon`/`uninstallerIcon`/`installerHeaderIcon`; `app.setAppUserModelId('dev.chrisagentstudio.desktop')` igual al `appId`; icono de ventana solo en desarrollo porque en el paquete sale del recurso del ejecutable; accesos de escritorio y menú Inicio con el icono del ejecutable). B.8 **no cambió código**: verificó la identidad sobre el empaquetado real.

**Verificado.** `pnpm package:win` EXIT=0 (electron-builder 26.18.0, Electron 45.7.0, sin firma `CAS_SIGN=0`): `release/win-unpacked/Chris Agent Studio.exe` (239,2 MB) + `release/Chris Agent Studio Setup 0.0.1.exe` (126,0 MB) + blockmap. `pnpm verify:packaged` 14/14 PASS (start-up 326 ms vía CDP, `app.info`, tema persistido en SQLite y tras reinicio, árbol de procesos muere con el main sin huérfanos, backend `node:sqlite` en el Electron empaquetado, H01 ignora `ELECTRON_RENDERER_URL` (hostil: 0 hits, `app://local`), asar sin `caniuse-lite`, asar excluye `docs/` y recursos gráficos (§9), `.node` desempaquetados, renderer build presente). Chequeo de iconos PE con script desechable (`resedit`): **exe y instalador NSIS incrustan las 8 imágenes oficiales (16–256 px, PNG) byte a byte idénticas a `build/icon.ico`, con un único grupo que referencia las 8** (`ICON CHECK OK` en ambos). Evidencias en `docs/desarrollo/evidencias/R1-UX1-B/`: `B8-01` inicio de la app empaquetada (94 KB); `B8-02` categoría Proveedores de la app empaquetada (UI B.7 dentro del paquete, 119 KB); `B8-03` log de verificación (icon-check ×2 + verify:packaged, todos EXIT=0). Arnaces desechables borrados tras capturar.

**Notas de B.8 (registradas).**
- Las capturas salen al tamaño nativo de ventana (1280×800): el resize vía CDP (`Browser.setWindowBounds`) no estuvo disponible en la conexión empaquetada; no afecta el contenido.
- La verificación visual de las superficies de Windows del §10.8 (Explorador, accesos, barra de tareas clara/oscura, Alt+Tab, instalador/desinstalador en Aplicaciones) queda para la revisión del propietario sobre el paquete instalado; el instalador solo se generó, no se ejecutó (fuera de alcance).
- `App.tsx` quedó con finales de línea normalizados a CRLF (3 LF sueltos introducidos por ediciones de B.7); sin cambios de contenido.

**Siguiente paso:** B.9 — Validación completa final (`pnpm check`, `pnpm build`, `pnpm test:e2e`), copia de los artefactos a `apps/desktop/release/R1-UX1-B/` con sus hashes, y el informe final `docs/desarrollo/R1-UX-1-BLOQUE-B-ENTREGA.md`.

---

## B.9 — Validación completa final, instalador NSIS e informe de entrega: IMPLEMENTADO (2026-12-11)

**Alcance.** Cierre del bloque B: validación completa sobre el código final, consolidación de los artefactos de distribución y el informe de entrega al propietario.

**Verificado.** `pnpm check` EXIT=0 (graphics:check 101 iconos/12 ilustraciones/`.ico` en sincronía; eslint 0 errores; typecheck paquetes+tests+desktop; dependency-cruiser 0 violaciones (128 módulos); licencias 254 OK; vitest **76 archivos, 850 pasan, 1 skip `@live`**). `pnpm build` EXIT=0 con **hashes del bundle renderer idénticos** a los del empaquetado de B.8 (`index-BbmHBA4T.css 7FE258E3…`, `index-CRi9G2bX.js 1A1F2A79…`): la normalización CRLF de `App.tsx` no alteró la salida y el paquete verificado (14/14 + iconos 8/8 ×2) sigue siendo válido sin repetirse. `pnpm test:e2e` **31/31** (36,6 s) sobre la app compilada. Artefactos copiados a `apps/desktop/release/R1-UX1-B/` (precedente `R1-UX1-A2`): `Chris Agent Studio Setup 0.0.1-R1-UX1-B.exe` (126,0 MB, SHA256 `87C54806…232E6`), su blockmap y `builder-debug.yml`; exe de referencia `win-unpacked` SHA256 `4D9EAC0D…E20327`. El instalador **no se instaló ni ejecutó** (fuera de alcance). Informe final: `docs/desarrollo/R1-UX-1-BLOQUE-B-ENTREGA.md` (hecho verificado / decisión aprobada / propuestas / pendiente, con índice de las 34 evidencias `B2`–`B8`).

**Bloque B: completo.** Los subbloques B.1–B.9 están implementados y verificados técnicamente. **Pendiente (propietario):** revisión visual integral sobre la aplicación empaquetada (incluidas las superficies de Windows del §10.8) y verificación independiente por un agente distinto del implementador (AGENTS.md, Calidad). No se realizó ninguna operación de Git; núcleos experimentales, `docs/diseno/` y artefactos anteriores intactos.

---

## Bloque B — Auditoría independiente y decisión del propietario (2026-12-11)

**Decisión aprobada por el propietario.** El Bloque B (B.1–B.9), implementado por OpenCode, queda formalmente **NO APROBADO** y pendiente de corrección. El propietario acepta el diagnóstico de la auditoría independiente de solo lectura, completada por Codex. Se conservan las aprobaciones anteriores de **R1, los bloques A y A.2, el diseño V2.4 y el Icon System 1.0.0**.

**Hallazgo de alcance.** La entrega incumple el alcance visual integral autorizado. Las secciones proyectadas usan una plantilla genérica de disponibilidad, Configuración solo presenta Apariencia y Proveedores y modelos, y Work y Code solo incorporan parte de las superficies aprobadas. El requisito para la implementación correctiva es **implementar la interfaz visual completa de V2.4 en su vista proyectada**. La vista reducida R1 por sí sola es insuficiente. Las funcionalidades futuras deben tener estructuras visuales reales, navegación, estados vacíos honestos y controles deshabilitados cuando corresponda. Sus contratos, backend y persistencia quedan para sus etapas funcionales. Quedan excluidos los datos ficticios y las operaciones simuladas como exitosas.

**Revisión manual del propietario.** Se observó un icono inesperado en la barra de tareas, ausencia de bienvenida al pulsar Nueva conversación, recorte de etiquetas y atajos en Más, y diferencias de fidelidad en Configuración. También se señalaron contornos verdes al usar el mouse, ocultación del nombre del modelo en ventanas pequeñas, iconos percibidos como pequeños, categorías ausentes, altura variable del modal, mezcla de parámetros en el alta de proveedores, controles y acciones con jerarquía inconsistente, textos obsoletos, estructuras incompletas de Work y Code y dificultad para encontrar Eliminar conversación. El informe distingue lo confirmado por inspección de lo pendiente de comprobación dinámica. Los recursos PE oficiales coinciden en ambos ejecutables. La resolución del icono de la barra de tareas queda pendiente.

**Evidencia.** [Informe completo de la auditoría independiente del Bloque B](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-B-2026-12-11.md), con hallazgos B-01 a B-15, matriz V2.4, evaluación de evidencia y plan de correcciones. El [informe original de OpenCode](R1-UX-1-BLOQUE-B-ENTREGA.md) se conserva como evidencia histórica de la entrega.

**Pendiente y próximo paso.** Implementación correctiva del Bloque B, seguida de pruebas de aceptación sobre la aplicación empaquetada y nueva revisión del propietario. El plan incluye completar las superficies proyectadas, corregir el recorrido de nueva conversación, verificar el borrado desde la interfaz y ajustar fidelidad, accesibilidad, comportamiento adaptable e identidad nativa. La implementación queda pendiente de autorización y el Bloque B permanece sin aprobar.

## Bloque B — Inicio de implementación correctiva (2026-12-11)

**Decisión del propietario.** El Bloque B permanece **NO APROBADO**. Se autoriza B.C1–B.C8 sobre los cambios de OpenCode, con la vista proyectada completa de V2.4 como criterio visual y los contratos aprobados como límite funcional. Se conserva el informe original de entrega.

**Preparación completada.** Se verificó la [auditoría independiente](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-B-2026-12-11.md) y se abrió la [matriz de implementación y aceptación](R1-UX-1-BLOQUE-B-CORRECCION-MATRIZ.md). Se inicia B.C1 por el recorrido de bienvenida y conversaciones.

### B.C1–B.C7 — Implementación y verificaciones por subbloque

- **B.C1:** la bienvenida comparte el compositor real. Sidebar, atajo y buscador preparan un borrador local y el primer envío válido crea el hilo. Se agregaron el aviso de borrado con generación, la limpieza del historial y enlaces al proveedor real. La primera ejecución E2E de conversaciones fuera del sandbox pasó 6/6; se agregó luego una comprobación específica del borrado.
- **B.C2:** Más ajusta ancho y desplazamiento al viewport, la modalidad de entrada controla el foco visible en botones y el buscador expone seis categorías con operaciones futuras inactivas. Las pruebas afectadas pasaron 72/72.
- **B.C3:** Work y Code muestran controles propios. Los paneles inferiores y de Code presentan cuerpos diferenciados sin datos simulados. Las pruebas afectadas pasaron 64/64.
- **B.C4:** las secciones proyectadas se abren desde la navegación habitual, incluidos Skills dentro de Plugins y los accesos de autorizaciones, herramientas, uso y actividad. Las primeras pruebas de páginas y sidebar pasaron 39/39.
- **B.C5–B.C6:** Configuración presenta 14 categorías; Idioma utiliza el contrato existente. Proveedores conserva el ID persistido al reintentar credenciales y solo descubre modelos tras un sondeo exitoso. Las pruebas de Configuración y Proveedores pasaron 44/44.
- **B.C7:** el ICO oficial y AUMID se preservaron. Se acotó la excepción de Git al ICO y el filtro del asar a recursos de diseño. La verificación de las superficies instaladas sigue pendiente.

**Validación global en curso.** El primer `pnpm check` completo pasó 866 pruebas con una `@live` omitida. Se ejecutará de nuevo tras los cambios de verificación visual. El Bloque B permanece **NO APROBADO**.

### B.C8 — Evidencia comparativa y paquete de revisión (2026-12-11)

Se verificó el recorrido normal de las superficies proyectadas y se conservaron 20 pares de capturas de la aplicación y de V2.4, con dimensiones iguales por par y metadatos de zoom, tema, idioma y paneles. La revisión integral de fidelidad visual, en especial los estados de detalle, sigue abierta.

El paquete Windows de revisión se generó en `apps/desktop/release/R1-UX1-B-CORREGIDO/`. Verificaciones del paquete 14/14, fuses 6/6 e imágenes oficiales PE 8/8 en cada EXE. Se preservaron los 16 artefactos anteriores inventariados y el diseño aprobado.

Resultados, resolución de los hallazgos, matriz, evidencias y SHA-256 en la [entrega correctiva](R1-UX-1-BLOQUE-B-CORRECCION-ENTREGA.md). El Bloque B permanece **NO APROBADO**. Quedan pendientes la auditoría independiente de la corrección, la revisión visual del propietario y las comprobaciones de shell e instalación en un entorno Windows aislado.

## Bloque B — Segunda revisión manual y corrección V2.4

**Decisión del propietario.** El Bloque B permanece **NO APROBADO**. Se registró la [segunda revisión manual](R1-UX-1-BLOQUE-B-REVISION-MANUAL-2.md), incluidos los resultados satisfactorios, diferencias pendientes y excepciones autorizadas.

**Subbloque 1, inventario inicial.** Rama, HEAD, índice, cambios locales y paridad gráfica verificados. Se inspeccionaron las muestras previas de Proyectos, Agentes y Configuración. Próximo paso: trasladar el patrón de pestañas y filas de V2.4 y verificar foco y adaptación.

**Subbloques 2 y 3.** SectionTabs.tsx separa la navegación subrayada de los filtros y mantiene flechas, Home y End. Typecheck web y 14 pruebas de ProjectedPage en verde. La primera evidencia renderizada del subbloque 2 pasó 2/2, con 20 pares en la carpeta de la segunda revisión; permitió confirmar el acordeón y las acciones fuera de cabecera. Después se corrigieron encabezados y acciones de Proyectos, Artefactos y Agentes, se retiró el acordeón de los listados y se diferenciaron los cuerpos de Plugins, Memoria y Aprobaciones. Typecheck web y 14 pruebas de ProjectedPage en verde tras esos cambios. En curso: comparación renderizada de los encabezados y cuerpos corregidos. Pendiente: revisar individualmente el detalle completo de cada superficie, Configuración, modos, modales, B-36, proveedor e identidad Windows.

**Evidencia de subbloques 3 y 4.** Comparación ejecutada con 20 pares de pantallas secundarias y luego 34 pares con las 14 categorías de Configuración, ambos recorridos 2/2. Se inspeccionaron Agentes y General renderizados. Las acciones y descripciones vuelven al encabezado y el detalle genérico ya no aparece bajo los listados. SettingsRow.tsx comparte la composición con Apariencia; Idioma y Atajos figuran en el grupo operativo. Typecheck web y 20 pruebas de Configuración pasaron. La paridad de detalles y estados de todas las pestañas sigue pendiente. Subbloque 5 en curso: retirar la repetición de tarjetas Work y revisar la distribución de los paneles.

**Subbloques 5 y 6.** Se retiró la tarjeta de Work repetida del panel contextual y se ajustó el ancho de las acciones de panel. Modales propios con foco y Escape sustituyen la alerta nativa y el renombrado inline. B-36 separa la intención de apertura del ancho del área medido por ResizeObserver y usa margen de salida de 24 px para evitar oscilaciones. Typecheck de renderer y pruebas, 64 pruebas afectadas de modos, 48 de cabecera y paneles y 18 E2E de conversaciones y paneles pasaron. La prueba B-36 conserva borrador y ancho elegido. Pendiente inspeccionar las capturas de los modales y B-36. Próximo paso: metadatos del catálogo y errores del sondeo. El contrato ModelInfo vigente admite contexto y visión.

**Subbloque 7, metadatos y localización.** El adaptador compatible con OpenAI conserva `meta.n_ctx` entero positivo y reconoce `image` solo en las modalidades de entrada declaradas. El límite de salida sigue sin informarse. El renderer distingue visión declarada del envío de texto disponible, oculta Guardar proyectado y la acción redundante sobre el modelo predeterminado, y traduce el fallo de conexión sin mostrar mensajes del transporte. Pasaron 59 pruebas afectadas, la compilación y `pnpm check` (866 pasadas, una omitida). Los datos comunicados sobre Basalt se probaron con fixtures, queda pendiente redescubrir el modelo con el proveedor real durante la próxima revisión del propietario. Identidad Windows leída en main y configuración de empaquetado. Queda pendiente comprobar PE con el nuevo paquete y las superficies de shell en Windows aislado.

**Subbloque 3, segunda pasada en curso.** Tareas mueve las acciones a la fila de pestañas con iconos y distingue la acción manual del estado vacío. Motores distingue detección externa y catálogo no disponibles de la ausencia de motores administrados. Próximo paso: ejecutar pruebas y comparar capturas de esta pasada, incluidos modales y B-36. La entrega final sigue pendiente.

**Subbloques 3 y 8, verificación en curso.** Tareas y Uso y costos se compararon con V2.4. Uso mueve período y exportación a la cabecera y pasa presupuesto a filas de controles deshabilitados, sin estadísticas inventadas. La ejecución `pestanas` pasó 36/36 E2E y generó 63 pares y 6 capturas de modales y B-36. Inspeccioné el modal de renombrado, B-36 a 650 px y el par de Uso y costos. Se aprecia la jerarquía general de Uso, con diferencias de altura, tipografía de las métricas y estado de la tabla. El paquete de ese checkpoint, en `apps/desktop/release/R1-UX1-B-REVISION-MANUAL-2/`, pasó 14/14 checks, fuses 6/6 y PE 8/8 en ambos ejecutables. Después se conectó Motores al catálogo persistido de R1 mediante dos lecturas de contratos existentes. Los proveedores configurados y modelos descubiertos aparecen en sus pestañas sin implicar detección ni carga local. Pasaron 15 pruebas de ProjectedPage. Se corrigió la opción del selector incompatible con el tipo de Testing Library y está en curso una segunda ejecución global con capturas en `catalogo`. Próximo paso: recoger ese resultado, reconstruir en carpeta diferenciada, inventariar y continuar la revisión de las vistas de detalle y composición que aún difieren de V2.4.

**Checkpoint con catálogo y regresiones compactas.** `pnpm check` pasó con 867 pruebas y una `@live` omitida, build correcto y 36/36 E2E con 63 pares en `catalogo`. La ampliación de conversaciones y paneles pasó 20/20 E2E y generó `compacto-final`, con renombrado y panel derecho en Work y Code a 500 px. La prueba exige que Cerrar esté dentro del viewport y que el panel cubra el ancho real del área de trabajo. Nuevo paquete en `apps/desktop/release/R1-UX1-B-REVISION-MANUAL-2-CATALOGO/`, con 14/14 verificaciones, fuses 6/6 y 8/8 imágenes PE por ejecutable. El instalador queda sin ejecutar. Verificados 70 hashes del núcleo y los tres artefactos principales de la entrega anterior. Rutas, tamaños, hashes y matriz de pendientes en el [registro de entrega](R1-UX-1-BLOQUE-B-REVISION-MANUAL-2-ENTREGA.md). **Bloque B NO APROBADO.** Próximo trabajo: subbloque 3, par de referencia de Proyectos y Artefactos, pasar los detalles a sus vistas independientes y validar su geometría; continuar con formulario de Tareas y vistas de Herramientas y Actividad. Sigue pendiente la matriz completa de adaptación y la verificación de shell en Windows aislado.

## 2026-12-11 · Corrección integral del Bloque B (Claude) — checkpoint 1

Retoma el checkpoint de Codex (catálogo en Motores). El Bloque B **no está aprobado**.

### Decisiones vigentes del propietario (registradas, no modifican el prototipo)

- La arquitectura y los contratos determinan el alcance funcional; la vista proyectada completa de V2.4 (`claude-v2.4.html` de este worktree) determina el alcance visual.
- Todas las pantallas, categorías, pestañas, listas, formularios y paneles proyectados se representan y son navegables; las operaciones futuras quedan deshabilitadas o marcadas como no disponibles.
- No se implementa funcionalidad futura, no se introducen datos ficticios y no se modifican contratos, arquitectura ni persistencia para simularla.
- Selección global única de modelo, persistida; cada respuesta conserva el modelo con el que se generó.
- Un proveedor se puede guardar sin que el servicio esté disponible (con todas las validaciones de seguridad); la prueba de conexión actúa sobre el proveedor guardado; los modelos se descubren tras una conexión correcta.
- La búsqueda ordena las conversaciones recientes por última actividad, sin excluir las abiertas.
- Temperatura, tokens máximos y presupuesto de razonamiento pertenecen al proveedor; los parámetros por modelo se representan deshabilitados.
- No se ofrecen acciones redundantes para elegir el modelo que ya está en uso.

### Decisiones de implementación

- Un componente propio por pantalla en `components/projected/`; `ProjectedPage.tsx` solo enruta. Estilos portados de V2.4 en `projected.css`; textos nuevos en `packages/ui/src/i18n-projected.ts` (prefijo `v24_`, es/en).
- Como no existen entidades, cada lista muestra su estado vacío y, debajo, una fila «Estructura proyectada · sin datos» que permite abrir la vista de detalle. No se muestran nombres ni cifras de demostración (`—`).
- Los formularios futuros se abren como diálogos (guardar siempre deshabilitado); los detalles de agente, tarea, conector y artefacto se abren en el panel derecho, como en el prototipo.
- En Work se quitaron las tarjetas Plan/Coordinación/Actividad/Resultados del centro (duplicaban el panel contextual y no existen en V2.4); Work y Code tienen la barra de acciones de la conversación del prototipo.

### Completado

- Proyectos (lista, vista independiente, coordinación y tablero, conversaciones, detalles, diálogos de proyecto e hilo).
- Artefactos (filtros, visor en panel derecho con vista previa/código/versiones).
- Agentes (Agentes, Equipos, En ejecución, ficha en panel).
- Tareas programadas (Tuyas, Plantillas, Historial, formulario con programación recurrente/única/por evento, detalle).
- Plugins (siete composiciones distintas, diálogo MCP, ficha de conector).
- Motores y proveedores (capas, cinco pestañas, catálogo real R1 de proveedores y modelos, parámetros).
- Memoria, Autorizaciones (incluida «Permisos por proyecto y agente», que faltaba), Uso, Herramientas, Actividad.
- Configuración: categorías proyectadas con controles de V2.4 (segmentos, interruptores, tabla de atajos, almacenamiento, aviso de categoría proyectada). Se corrigió la tercera opción errónea del modo de permisos.
- Modos y paneles: 7 vistas de Code, 6 del panel inferior, panel de contexto.

### Evidencia

- `pnpm check` verde: 77 archivos, 873 pruebas, 1 `@live` omitida (2026-12-11).
- Pendiente de ejecutar en este checkpoint: build, E2E, comparación visual, empaquetado.

### Punto de reanudación

Verificar proveedores e investigar el icono de Windows; después matriz visual/responsive con capturas, pruebas finales y paquete nuevo en `apps/desktop/release/R1-UX1-B-CLAUDE-FINAL/`.

## 2026-12-11 · Corrección integral del Bloque B (Claude) — cierre

**Estado:** corrección finalizada, pendiente de auditoría independiente y aprobación del propietario. El Bloque B no está aprobado.

- Completado: inspección visual de las 64 comparaciones y corrección de los defectos hallados; filas faltantes de Configuración y bloque proyectado de Proveedores; causa del icono de Windows; paquete en `apps/desktop/release/R1-UX1-B-CLAUDE-FINAL/`.
- Pruebas: `pnpm check` 873 pasadas y 1 `@live` omitida; build correcto; E2E 39/39; paquete 14/14.
- Pendiente: decisiones sobre las categorías «Bandeja del sistema» y «Datos y exportación» y sobre voseo/tuteo; reinstalación por el propietario para confirmar el icono; Basalt real; auditoría de OpenCode.
- Detalle, matriz y punto de reanudación: [entrega](R1-UX-1-BLOQUE-B-CLAUDE-FINAL-ENTREGA.md). Siguiente paso: auditoría independiente sobre ese paquete.

## 2026-12-11 · Bloque B (Claude) — decisiones finales del propietario

**Estado:** pendiente de auditoría independiente y aprobación del propietario. El Bloque B no está aprobado.

- Decisión aprobada: Configuración reproduce las 16 categorías del prototipo. Hecho: se agregaron «Bandeja del sistema» y «Datos y exportación», sin operaciones, contratos ni persistencia nuevos.
- Decisión aprobada: español neutro con tuteo. Hecho: textos corregidos, inglés sin cambios, prueba contra la reaparición del voseo.
- Icono de Windows: documentado el diagnóstico y el procedimiento; **pendiente de confirmación manual** del propietario.
- Verificado: `pnpm check` 875 pasadas y 1 `@live` omitida; build correcto; E2E 39/39; paquete 14/14 en `apps/desktop/release/R1-UX1-B-CLAUDE-FINAL-2/`.
- Pendiente: auditoría integral de OpenCode, reinstalación y comprobación del icono, Basalt real y pruebas `@live`.
- Detalle: [entrega](R1-UX-1-BLOQUE-B-CLAUDE-FINAL-ENTREGA.md).

## 2026-12-11 · Aprobación del propietario: Bloque B cerrado y R1 cerrada

**Estado:** Bloque B **aprobado** por el propietario. R1 cerrada funcionalmente. Este apartado reemplaza los estados «pendiente de auditoría y aprobación» anteriores.

- Paquete aprobado: `apps/desktop/release/R1-UX1-B-CLAUDE-FINAL-2/` (instalador SHA-256 `EEFC4210936AB0907220CDA9AE340C72712B1A3EC49CFBDF4A5160738B864E69`).
- Revisión manual satisfactoria: diseño general, pantallas secundarias y pestañas, las 16 categorías de Configuración, modos Chat/Work/Code, responsive y paneles, conversaciones reales con Basalt, respuestas del modelo, persistencia tras reabrir, y respaldo, desinstalación y reinstalación.
- Resultados automatizados de FINAL-2: `pnpm check` 875 pasadas y 1 `@live` omitida; build correcto; E2E 39/39; paquete 14/14.
- **Decisión del propietario: no se repite la auditoría integral independiente.** No se realizó ninguna auditoría sobre el código final.
- Riesgos residuales: ver [entrega, §0 y §7](R1-UX-1-BLOQUE-B-CLAUDE-FINAL-ENTREGA.md).
- Pendiente: commit de cierre (a confirmar por el propietario) e integración con `main`. R2 no se ha comenzado.
