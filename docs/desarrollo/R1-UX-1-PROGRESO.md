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
