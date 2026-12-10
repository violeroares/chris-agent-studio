# Chris Agent Studio — Revisión independiente del bloque A.2 de R1-UX.1

Fecha: 2026-12-10 (America/Buenos_Aires). Auditor: agente independiente (distinto del implementador, conforme a la regla de verificación final de AGENTS.md). Objeto: las correcciones A01–A08 de la [segunda auditoría independiente](AUDITORIA-R1-UX1-BLOQUE-A-2026-12-10.md), implementadas por Codex y documentadas en [R1-UX-1-BLOQUE-A2-ENTREGA.md](../../desarrollo/R1-UX-1-BLOQUE-A2-ENTREGA.md).

## 1. Dictamen ejecutivo

**Las correcciones A01–A08 son efectivas. No se confirmó ningún defecto.** Los dos P1 de la segunda auditoría (vinculación de credenciales a un destino equivocado y exposición de texto sensible por excepciones de transporte) quedan cerrados con evidencia de código, invariantes y pruebas representativas. Los ocho hallazgos se cierran como «corregido y verificado», salvo un riesgo sustentado (P2, A05/A06: el plazo de 30 s para encabezados HTTP puede cancelar una inferencia válida si el proveedor demora los encabezados hasta completar el prefill; semántica probada con servidores simulados y tiempos reducidos, no un defecto contra la política documentada en ADR-046) y limitaciones de cobertura sin defecto demostrado (A04, A07, y notas P4).

Verificaciones ejecutadas por este auditor: `pnpm check` EXIT 0 (65 archivos, 699 pruebas aprobadas, 1 omitida); `pnpm test:e2e` 21/21; simulación propia de transporte con servidor local (4/4 casos, incluida la semántica de encabezados demorados); `verify-fuses.mjs` y `verify-packaged.mjs` (13/13, con H01) sobre el ejecutable A.2; integridad del núcleo experimental 70/70 en ambas copias; SHA-256 de los cinco artefactos A.2 coincidentes con la tabla de entrega; estado de git coincidente con lo declarado (43 modificados + 111 sin seguimiento = 154 entradas con `-uall`).

**Recomendación: estamos en condiciones de iniciar el bloque visual B (V2.4)** una vez que Chris apruebe este informe. La verificación manual de Basalt/Qwen4 (latencia real de encabezados/prefill) queda pendiente como prerrequisito de la aprobación final de R1 y de la validación manual del motor, pero no bloquea el trabajo visual. No se inició la implementación visual ni se modificó código fuente alguno en esta revisión.

## 2. Entorno y estado verificado

| Comprobación | Resultado |
|---|---|
| Directorio efectivo / raíz Git | `C:/Users/viole/source/repos/chris-agent-studio-r1` ✓ |
| Rama | `feat/r1-real-conversations` ✓ |
| HEAD | `6d3708a115099ffae1b68c3abe20ae32aafe4562` (`feat: initialize Chris Agent Studio desktop foundation (R0)`) ✓ |
| Estado de trabajo (`git status --short -uall`) | 154 entradas: 43 modificadas + 111 sin seguimiento — coincide con lo declarado en la entrega ✓ |
| Commits / push / merge / rebase / reset | Ninguno ejecutado por el auditor ni observado en la entrega ✓ |
| Carpeta principal y copias del núcleo | Sin modificar (integridad 70/70 ×2 verificada por el auditor) ✓ |

Documentación leída: AGENTS.md, ambas auditorías previas, entrega A.2, entrega técnica R1-UX.1, progreso, ADR-042…ADR-046 (incluida ADR-046 de límites de transporte), CONTRATOS-TECNICOS.md (cambio A.2: snapshot de Run activo y cancelaciones en `messages.list`, offset en `run.delta`, persistencia no confirmada en `run.failed`) y SEGURIDAD.md (línea 120: descarte de mensaje y causa de excepciones arbitrarias en el transporte de inferencia).

## 3. Matriz A01–A08

| Hallazgo | Dictamen del auditor | Clasificación | Evidencia principal |
|---|---|---|---|
| A01 · P1 · Vinculación de credenciales | **Cerrado.** Revisión monótona estricta; vínculo re-comprobado dentro de la transacción; bajas y cambios de origen/tipo desvinculan y eliminan en transacción; revocación invalida caché; Core re-comprueba al admitir Run; sin secretos huérfanos. | Corregido y verificado | §4.1 |
| A02 · P1 · Exposición de excepciones | **Cerrado.** El transporte descarta texto, detalles y causa arbitrarios (incluso de `DomainError`); RPC y eventos publican solo literales CAS; logs omiten contenido de excepciones. | Corregido y verificado (nota P4 sobre `toDomainError`) | §4.2 |
| A03 · P2 · Doble fallo de escritura terminal | **Cerrado.** Compensación en una sola transacción; resultado no confirmado distinguible del snapshot; recuperación por UI con `run.cancel` sin reinferencia; hilo disponible tras reconciliar. | Corregido y verificado | §4.3 |
| A04 · P2 · Sesiones y puertos tardíos | **Cerrado en los caminos principales.** Correlación intento↔generación↔sesión↔frame emisor; revalidación inmediata antes de transferir; puertos tardíos cerrados; rechazos/detaches obsoletos ignorados. Los escenarios no reproducidos por Codex se evalúan como limitación de cobertura, sin riesgo concreto demostrado (§8). | Corregido y verificado + limitación de cobertura | §4.4, §8 |
| A05 · P2 · Semántica de terminales | **Cerrado.** Los tres adaptadores exigen terminal de su protocolo con evidencia; `[DONE]` sin `finish_reason` requiere salida previa; rutas JSON reconocen errores y descartan no terminales. | Corregido y verificado | §4.5 |
| A06 · P2 · Límites y recursos | **Cerrado.** Plazos por fase (30/300/180 s), techo total 6 h, cota acumulada 8 Mi de caracteres, progreso solo con texto/razonamiento, cancelación y liberación de locks en dispose y readers. | Corregido y verificado + riesgo P2 sobre encabezados (§5) | §4.6, §5 |
| A07 · P2 · Runs vivos y terminales rápidas | **Cerrado.** Snapshot vivo separado del historial; caché por hilo; offset evita duplicados; precedencia terminal frente a RPC tardías; sin contaminación entre hilos; control Detener conservado. Escenarios de concurrencia no inyectados: limitación de cobertura (§8). | Corregido y verificado + limitación de cobertura | §4.7, §8 |
| A08 · P3 · Aviso persistente | **Cerrado.** Parcial cancelado persiste con runId; sin fragmentos, marcador derivado del Run asociado al mensaje disparador; sin mensaje vacío; marcador excluido del contexto de inferencia. | Corregido y verificado | §4.8 |

## 4. Evidencia detallada por hallazgo

### 4.1 A01 — Seguridad de credenciales

- **Monotonía estricta de revisión**: `packages/persistence/src/provider-repository.ts:183` aplica `updated_at = MAX(updated_at + 1, ?)` en el UPDATE: dos modificaciones dentro de la misma unidad temporal (mismo milisegundo) **no** pueden compartir revisión, porque la segunda fuerza `primer + 1` aunque el reloj no avance. `row-helpers.ts:12` serializa con `new Date(ms).toISOString()` (preserva milisegundos), por lo que la revisión expuesta al cliente conserva la precisión del contador monótono.
- **Cifrado fuera de transacción y vínculo re-comprobado dentro**: `apps/desktop/src/core-host/composition.ts:394` vuelve a comprobar `updatedAt` dentro de la transacción de vinculación; la caché del registro (`provider-registry.ts`) se invalida con la revocación y comprueba la revisión tras descifrar (`ensureCurrent`); el Core Host re-comprueba `resolved.assertCurrent?.()` al admitir un Run (`packages/core/src/runtime/conversation-runtime.ts:337` en sendChat y `:878` en resumeRun).
- **Bajas y sustitución**: `credential-repository.ts:96-104` elimina credential y blob en la misma transacción (sin secretos huérfanos); cambios de origen/tipo desvinculan y re-vinculan.
- **Destino efectivo**: `packages/protocol/src/transport-security.ts:17` define `CREDENTIAL_TRANSPORT_MESSAGE` (literal CAS fijo, nunca eco de material remoto); política HTTPS en cualquier destino y HTTP en texto plano solo en loopback, con bloqueo de redirects en transportes autenticados.
- **Hint de claves cortas**: claves de ≤ 4 caracteres reciben hint fijo, sin revelar la clave completa (verificado en la suite de `credential-security.test.ts`).
- **Pruebas**: `credential-security.test.ts:252-277` (carrera de revisiones: edición de origen, de tipo y doble cambio de clave en paralelo, con recuento de secretos) y `provider-registry.test.ts:459` (revocación durante el descifrado: la resolución y el adaptador no entregan la credencial; la fábrica nunca se invoca).
- **Nota de cobertura (P4)**: no existe una prueba dedicada específicamente al caso «dos modificaciones en el mismo milisegundo». La garantía es la invariante SQL (`MAX(updated_at+1, ?)`) + serialización de milisegundos; las pruebas de carrera con barreras de cifrado cubren el escenario observable. Se considera suficiente conforme a la regla de no exigir combinaciones teóricas cuando invariantes + código + pruebas representativas lo justifican.

### 4.2 A02 — Información sensible

- **Transporte**: `packages/providers/src/errors.ts:83-91` (`transportError`) reemplaza el mensaje por texto CAS fijo incluso cuando la excepción original es un `DomainError`, conserva solo `code` y `retryable`, y **descarta `details` y `cause`**. Aplicado en los tres adaptadores y en sus probes (`openai.ts:156`, `openai-compatible.ts:160`, `anthropic.ts:183`, probes `:380/:398/:456`).
- **RPC**: `packages/protocol/src/envelope.ts:119-144` (`toCasErrorPayload`): cualquier error arbitrario se reduce a `E_INTERNAL` con texto fijo; `DomainError` publica `message`/`details` tal cual. La seguridad de esta vía descansa en la invariante de que **todo `DomainError` construido en producción es un literal CAS**: verificado por búsqueda de los 91 puntos de construcción en `packages/` y 23 en `apps/` (todos literales, IDs u constantes CAS; ningún eco de `error.message` externo).
- **Core y eventos**: `conversation-runtime.ts:495-497` sanitiza antes de publicar; `packages/core/src/event-bus.ts:90-103` registra tópico y secuencia sin contenido de excepción; `apps/desktop/src/core-host/index.ts:178` log de inicio con texto fijo.
- **Persistencia**: el DTO de `run.failed` usa `TERMINAL_PERSISTENCE_FAILURE_MESSAGE` (literal CAS) cuando la escritura falla (§4.3).
- **Pruebas**: `errors.test.ts:75-86` (marcador ficticio en errores tipados y genéricos no se publica), `transport-robustness.test.ts:366-376` (probes de los tres adaptadores con marcadores), E2E `conversation.test.ts:528-557` (error visible en UI sin filtrar el marcador). Fixtures distintos por frontera, como declara la entrega.
- **Nota P4 (informativa, sin impacto actual)**: `packages/protocol/src/domain-errors.ts:136-146` (`toDomainError`) conserva `error.message`/`String(error)` del original. No se invoca en producción (búsqueda completa: solo su propia definición y tests). Si se adoptara en el futuro para errores de terceros, reintroduciría la fuga; conviene prohibirlo por convención o sanearlo en un mantenimiento menor. No es defecto demostrado.

### 4.3 A03 — Recuperación de persistencia

- **Compensación atómica**: `conversation-runtime.ts:716-738` (`handleTerminalWriteFailure`) intenta cerrar pasos y marcar el Run fallido en una sola transacción; si también falla, libera el estado en memoria y publica un resultado **no confirmado** con el runId (`packages/protocol/src/events.ts:84`, flag `persistenceUnconfirmed`; mensaje `TERMINAL_PERSISTENCE_FAILURE_MESSAGE` en `:52,723,786`).
- **Snapshot distinguible**: `readConversation` (`conversation-runtime.ts:265-280`) marca `active.needsReconciliation` para ese Run, diferenciándolo de una inferencia viva.
- **Recuperación por UI sin reinferencia**: `apps/desktop/src/renderer/src/components/ChatView.tsx:542-553` (`reconcileRun`) invoca `run.cancel`; la ruta zombie de cancelación (`conversation-runtime.ts:784-797`) marca failed y cierra pasos en una transacción **sin invocar al proveedor** (no hay segunda inferencia). Tras reconciliar, el snapshot recarga con `active=null` → `unconfirmedRun=null` → `canSend` se restablece (invariante en `ChatView.tsx:606,706`): el hilo queda disponible.
- **Pruebas**: `conversation-runtime.test.ts:1545-1653` (tres inyecciones de fallo: compensación simple, doble fallo, publicación del no confirmado); E2E `conversation.test.ts:497-526` (doble fallo por bloqueo SQLite en perfil temporal: un solo pedido al proveedor, un solo mensaje original, Run `failed` y banner de reconciliación visible); `ChatView.test.tsx:749-753` («reconciles an unconfirmed storage outcome without sending another request to the model»: tras clic en reconciliar, el banner desaparece y no hay nueva request de modelo).

### 4.4 A04 — Reconexión, sesiones y puertos tardíos

- **Correlación de extremo a extremo**: `apps/desktop/src/main/transport-session.ts` (sessionId/attachGeneration, `beginSession`, `detachMatchesSession`); `apps/desktop/src/preload/index.ts:56-115` correlaciona por `attempt`, cierra puertos tardíos (`:84-93`) e ignora rechazos/desconexiones obsoletos (`:56-59,106-115`), con `CONNECT_TIMEOUT_MS = 15_000`.
- **Vigencia del documento emisor**: `apps/desktop/src/main/index.ts` (`attachRendererPort`, ~352-425) captura `senderFrame`, y `isCurrent()` revalida generación + identidad del frame emisor + `validateIpcSender` **inmediatamente antes de transferir** (`:394-397,402,409`); la sonda del hijo se correlaciona por generación.
- **Reemplazo limitado al hijo propio**: el listener de exit solo actúa si `coreHost === forked` (`main/index.ts:283`).
- **Escenarios cubiertos por E2E** (`e2e/core-host-recovery.test.ts`): attach reemplazado por otro (`:595`), cierre del renderer (`:619`), hijo vivo pero no respondón (`:656`), salida durante arranque y salida con trabajo activo (pruebas existentes `:381,:466`). Suite completa 21/21 en la ejecución del auditor.
- **Análisis del escenario no reproducido** (caída del hijo justo durante la transferencia): ver §8.1 — la mecánica es segura por inspección; sin riesgo concreto demostrado.

### 4.5 A05 — Semántica de terminales

- **Responses** (`packages/providers/src/openai.ts`): exige terminal de su protocolo (`response.completed`/`response.incomplete`) con estado válido (`:435-453` en SSE; `:344-346` en JSON); `failed`/`error` se mapean vía `mapProtocolError` (`:455-461`); break en terminal (`:289`).
- **Anthropic** (`anthropic.ts`): termina en `message_stop` **con evidencia del mensaje** (`:324-331`, evidencia `:328-329`).
- **OpenAI-compatible** (`openai-compatible.ts:258-306`): admite `finish_reason` y una ventana de gracia de hasta 2 s (`TERMINAL_GRACE_MS`, `timeouts.ts:33`) para usage tardío (`:300-303`); `[DONE]` sin `finish_reason` requiere salida previa (`:290-292`).
- **Rutas JSON**: reconocen errores del protocolo y descartan estados no terminales.
- **Pruebas**: `transport-robustness.test.ts:308-347` (terminales válidos con socket abierto ×3 adaptadores; ticks no terminales inválidos ×3), `:378-391` (terminal inválido en Responses), más EOF y SSE de error existentes. Servidores HTTP simulados, sin inferencias reales.

### 4.6 A06 — Límites y recursos

- **Plazos** (`packages/providers/src/timeouts.ts:23-33`): `DEFAULT_TRANSPORT_TIMEOUTS = { connectMs: 30_000, firstByteMs: 300_000, idleMs: 180_000 }`, techo total `MAX_GENERATION_MS = 6 h`, gracia terminal 2 s; `resolveTimeouts` permite ajuste **por adaptador** (opción `timeouts` en el constructor).
- **Cotas acumuladas**: 8 Mi de caracteres UTF-16 de texto+razonamiento SSE por inferencia (`MAX_GENERATED_CHARS`, `timeouts.ts:34`; chequeo por delta en los tres adaptadores), frame SSE 1 Mi (`sse.ts`, `MAX_SSE_FRAME_CHARS`), cuerpo JSON 16 Mi y texto de error HTTP 4 Ki (`http.ts`, `MAX_TEXT_READ_CHARS`).
- **Progreso efectivo**: el reloj de inactividad solo se re-armea con `text_delta`/`reasoning_delta` reales; heartbeats, pausas sin salida y mensajes administrativos no lo renuevan.
- **Liberación de recursos**: `dispose` aborta cuerpos abandonados (`timeouts.ts:162-170`); `readJsonCapped`/`readTextCapped` cancelan y sueltan locks (`http.ts:69-77,102-110`); `toByteStream` cancela en `return()` (`http.ts:196-206`).
- **Pruebas**: `transport-robustness.test.ts:330-364` (ticks sin progreso por adaptador, límite acumulado con frames pequeños vía `maxOutputChars` reducido en el adaptador de prueba, límite de un frame con conexión cerrada), plazos de conexión/prefill/inactividad y cancelación del cliente (`:212-232`). La entrega declara que no se simuló una inferencia real de 6 h (limitación de cobertura aceptable: el watchdog es una ruta determinista cubierta por pruebas de plazos reducidos).
- **Riesgo P2 asociado al plazo de encabezados**: ver §5.

### 4.7 A07 — Runs activos y terminales rápidas

- **Snapshot vivo separado del historial**: `messages.list` devuelve `active` (Run vivo con `needsReconciliation`) y `cancellations` bajo el mismo hilo (`conversation-runtime.ts:265-280`); cambio documentado en CONTRATOS-TECNICOS.md §2 (verificado en el diff).
- **Aplicación inmediata en el Renderer**: `ChatView.tsx:255-273` (`applySnapshot`) aplica el snapshot al recibirlo sin esperar el catálogo; adopción al montar (`:311-324`).
- **Caché por hilo y reanudación**: `apps/desktop/src/renderer/src/live-runs.ts:45-53` (`run.state` con `modelRef`; el Core emite modelRef también en resume, `conversation-runtime.ts:904`); `App.tsx:144,268-280,471-486` gestiona ref, limpieza en desconexión/reconexión y suscripción a `LIVE_RUN_TOPICS`.
- **Offsets sin duplicados**: `appendLiveDelta` (`live-runs.ts:80-86`) descarta deltas ya incluidos por offset; los deltas secuenciales encadenan (`offset === length`) y el solapamiento con el snapshot se deduplica.
- **Precedencia terminal frente a RPC tardías**: `sendChat` (`conversation-runtime.ts:493-496`) y `resumeRun` (`:569-571`) no reactivan un Run cuyo terminal ya se conoce; prueba de montaje rápido `ChatView.test.tsx:470-488` (terminal que corre contra el fetch de montaje → `messages.list` adicional, sin doble estado).
- **Sin contaminación entre hilos**: todos los handlers filtran por `matches()`; la caché está indexada por `threadId`; prueba de Run ajeno no adoptado (`ChatView.test.tsx:453-468`) y filtro de texto ajeno (`:423`).
- **Control Detener conservado**: la adopción setea `runIdRef` y fase streaming → `cmp-stop` disponible (`ChatView.test.tsx:426-451`: adopción a través de navegación + clic en Detener emite `run.cancel`); E2E `conversation.test.ts:467-495` (recarga + Detener).
- **Escenarios de concurrencia no inyectados** (órdenes RPC/evento y pérdida de frames IPC): ver §8.2 — limitación de cobertura, sin defecto demostrado.

### 4.8 A08 — Aviso de cancelación persistente

- **Con texto o razonamiento**: el parcial se persiste como mensaje `cancelled` con su runId (`conversation-runtime.ts:636-648`, `finalizeCancelled`; `tokenCount` nulo).
- **Sin fragmentos**: el marcador se deriva del Run cancelado y se proyecta asociado al mensaje disparador (`readConversation:268-271`: `cancellations = [{ runId, triggerMessageId }]`; `ChatView.tsx:730-731`: renderiza `stopped-run-<runId>` junto al mensaje disparador). No se crea ningún mensaje vacío (guarda `hasPartial`).
- **Exclusión del contexto de inferencia**: las cancelaciones son una proyección, no mensajes; `contextMessages` excluye mensajes `cancelled` (`conversation-runtime.ts:140-142`); la suite conserva la exclusión de parciales en el siguiente envío (test 2 de `conversation.test.ts`, rol del follow-up verificado).
- **Prueba E2E**: `conversation.test.ts:467-495` — detener antes del primer fragmento, reabrir la app y encontrar el marcador junto a un historial que solo contiene el mensaje de usuario (877 ms en la ejecución del auditor).

## 5. Pregunta específica: ¿puede el transporte cancelar prematuramente una inferencia válida si el proveedor demora los encabezados?

**Respuesta: sí en semántica, no en defecto.** La política documentada (ADR-046 y entrega A.2, línea 33) establece que el plazo de conexión cuenta «desde inicio HTTP hasta encabezados» (30 s por defecto) y que, si un motor demora los encabezados hasta terminar el prefill, **aplica el plazo de encabezados**. La semántica fue reproducida por este auditor con un servidor HTTP simulado y tiempos reducidos (script desechable `%TEMP%\opencode\cas-r1-a2-transport-sim.mjs` contra `packages/providers/dist`, verificado vigente): **4/4 casos PASS**.

1. Defaults efectivos: `connectMs=30000`, `firstByteMs=300000`, `idleMs=180000` ✓.
2. **Encabezados demorados más allá de `connectMs`** (el servidor responde `200` + cuerpo solo tras el plazo): el transporte aborta con `CasErrorCode.TIMEOUT` («provider did not respond within the connection deadline»), **0 eventos emitidos** y el socket queda liberado (verificado por cierre de conexión en el servidor). Esto confirma la cancelación de una inferencia que habría sido válida si el proveedor solo demora encabezados.
3. Caso positivo de control (encabezados a 150 ms, primer fragmento útil a ~2,15 s, dentro de la ventana reducida): la inferencia completa con éxito.
4. Primer fragmento útil fuera de `firstByteMs` (encabezados tempranos): `TIMEOUT` + liberación de recursos ✓.

La misma semántica está fijada por la prueba comprometida `transport-robustness.test.ts:212-232`. **Clasificación: riesgo sustentado mediante inspección (P2), condicional al comportamiento real del proveedor** — no es un defecto contra la política documentada, y la entrega declara explícitamente que «la latencia real de prefill de Basalt/Qwen4 no se verificó en esta entrega». Hechos relevantes para la decisión de Chris:

- El entorno Basalt/Qwen4 registra contextos de hasta 196.608 tokens y prefills superiores a 30 s. Si Basalt envía los encabezados HTTP **tempranamente** (comportamiento típico de servidores que preprocesan y luego transmiten en streaming), el plazo de 300 s para el primer fragmento cubre prefills de hasta 5 minutos y el riesgo no se materializa. Si Basalt demora los **encabezados** hasta terminar el prefill, el plazo de 30 s cancela la inferencia. Sin ejecutar inferencias reales (prohibido por las restricciones de esta revisión y por la propia entrega), no puede determinarse cuál de los dos comportamientos tiene Basalt; **debe quedar como verificación manual pendiente de Chris** (ya listada en «Pendientes» de la entrega).
- **Mitigaciones existentes**: `TIMEOUT` es retryable (`RETRYABLE_DOMAIN_ERROR_CODES`), por lo que la UI ofrece reintento; existe la opción `timeouts` por adaptador (`resolveTimeouts`), aunque la fábrica de producción (`provider-registry.ts:77-93`) **no** la cablea: en R1 no hay ajuste por UI ni por configuración de usuario. Evaluar los límites de producción: 30 s de conexión es razonable para TLS+TCP hacia un motor local; 300 s de prefill es generoso; 180 s de inactividad entre tokens es holgado; 6 h es un techo defensivo; 8 Mi de caracteres acumulados no limita respuestas reales de R1. **No hay restricciones arbitrarias ni adelanto de R2** (sin compactación; presupuesto y reserva de salida de R1 intactos, ADR-046 §límites). Si la verificación manual confirma que Basalt demora encabezados > 30 s, la corrección mínima (cablear `timeouts` o subir `connectMs` para adaptadores locales) es una decisión de R2/mantenimiento, no un defecto actual del código.

## 6. Resultados de pruebas y verificaciones ejecutadas por el auditor

| Verificación | Comando | Resultado |
|---|---|---|
| Suite completa | `corepack pnpm check` | **EXIT 0** — lint, typecheck, reglas de dependencias, licencias; Vitest: 65 archivos, **699 aprobadas, 1 omitida** (la omitida es la de credenciales reales `@live`, por diseño) |
| E2E | `corepack pnpm test:e2e` | **EXIT 0 — 21/21** (34,0 s), Electron local y perfiles temporales; incluyen conversación 10 (`:467`, 877 ms), 11 (`:497`, 11,3 s), 12 (`:528`, 596 ms) y core-host-recovery 14–18 |
| Simulación de transporte | `%TEMP%\opencode\cas-r1-a2-transport-sim.mjs` | **4/4 PASS** (§5) |
| Fuses | `tools/scripts/verify-fuses.mjs` sobre `release/R1-UX1-A2/win-unpacked/Chris Agent Studio.exe` | **6/6** |
| Empaquetado + H01 | `tools/scripts/verify-packaged.mjs` con `CAS_VERIFY_EXE` apuntando al A.2 | **13/13** (H01: renderer fijado en `app://local`, 0 solicitudes al origen hostil; arranque explícito con `node:sqlite`; cierre del árbol propio) |
| Integridad del núcleo | `tools/scripts/cas-r1-nucleo-integrity.mjs` | **70/70 original y 70/70 copia** de la carpeta principal |

Coincide con la tabla de verificaciones de la entrega (237/237 en Vitest local por archivos afectados queda cubierto por la suite completa; el auditor no la repitió por separado). La entrega declara que la primera prueba de acumulación con una escritura HTTP de varios MiB produjo una salida inesperada del worker de Windows y fue sustituida por un límite reducido en el adaptador de prueba manteniendo el límite de producción: verificado — la prueba comprometida usa `maxOutputChars` reducido con frames pequeños y servidor HTTP real (`transport-robustness.test.ts:350-364`), y la cota de producción sigue en 8 Mi (`timeouts.ts:34`).

## 7. Trazabilidad de los artefactos A.2

SHA-256 y tamaños recalculados por el auditor sobre `apps/desktop/release/R1-UX1-A2/` — **los cinco coinciden con la tabla de entrega**:

| Artefacto | Tamaño (bytes) | SHA-256 (verificado) |
|---|---:|---|
| `Chris Agent Studio Setup 0.0.1-R1-UX1-A2.exe` | 132.046.963 | `991BE61B…6EAF` ✓ |
| `…exe.blockmap` | 137.525 | `40EF1270…C796` ✓ |
| `win-unpacked/Chris Agent Studio.exe` | 250.777.088 | `956A587A…5B96` ✓ |
| `win-unpacked/resources/app.asar` | 18.168.613 | `E965CD2B…3AB2D1` ✓ |
| `builder-debug.yml` | 7.589 | `E88EC16A…E781` ✓ |

Los cinco archivos preexistentes en la raíz de `apps/desktop/release` (instaladores y blockmaps de R1 y R1-UX1) conservan sus tamaños originales (132.018.408 y 132.042.675) y no fueron modificados; el instalador A.2 no se ejecutó ni instaló (restricción respetada). El manifest de fuentes declarado (192 archivos, SHA-256 `68F5CAD5…C072`) **no fue recalculado** por este auditor (nota de cobertura P4; es salida de la propia herramienta de build de Codex).

## 8. Evaluación de los escenarios no reproducidos por Codex

La entrega declara con honestidad cuatro combinaciones que no indujo de forma determinista. Evaluación una por una:

### 8.1 Caída del hijo justo durante la transferencia del puerto (A04)

**Clasificación: limitación de cobertura sin defecto demostrado.** Mecánica analizada por inspección:

- La transferencia del `MessagePort` al frame del renderer es síncrona dentro del handler `ipcMain.handle`; en Node/Electron un solo hilo de eventos, por lo que el listener de `exit` del hijo **no puede intercalarse dentro** de la transferencia. Si el hijo muere después, el listener (que solo actúa sobre el hijo propio, `main/index.ts:283`) libera recursos y notifica al renderer con la sesión vigente.
- El preload invalida la conexión cuando la notificación de muerte lleva el mismo `sessionId` (`preload/index.ts:56-59,106-115`) y expone un error recuperable con reconexión explícita; un `postMessage` posterior a un hijo muerto queda guardado por `pending === null` (no hay rechazo huérfano).
- **No hay inferencia duplicada**: el hijo está muerto; retransferir el puerto no re-ejecuta nada. El escenario «puertos/rechazos artificialmente demorados» solo podría inducirse mediante inyección en el runtime de Electron, fuera del alcance de las pruebas E2E; los caminos equivalentes observables (attach reemplazado por otro, renderer cerrado, hijo no respondón, salida durante arranque y con trabajo activo) están cubiertos y pasan.

### 8.2 Órdenes RPC/evento y pérdida de frames IPC (A07)

**Clasificación: limitación de cobertura sin defecto demostrado.**

- El transporte Core↔Renderer es un `MessagePort` **ordenado y fiable**: no hay pérdida ni reordenación de frames en condiciones normales; el offset deduplica solapamientos (snapshot vs deltas) y encadena deltas secuenciales (`offset === length`). Una pérdida arbitraria de frames no es un estado alcanzable por el diseño del transporte.
- El único escenario teórico con impacto (delta perdido → `offset > length`) descartaría deltas posteriores hasta la recarga terminal: comportamiento degradado pero **conservador y autosanable** (el terminal recarga `messages.list`). No contamina otros hilos (filtro `matches()` + caché indexada por `threadId`).
- Las órdenes de entrega RPC/evento están cubiertas por pruebas representativas: terminal rápido contra fetch de montaje (`ChatView.test.tsx:470`), terminal que limpia el stream adoptado (`:490`), respuesta RPC tardía que no reactiva un Run terminal conocido (`conversation-runtime.ts:493-496,569-571` con sus pruebas de runtime). Exigir la matriz completa de órdenes teóricas no es necesario dada la invariante de orden del transporte.

### 8.3 Inferencia real de seis horas (A06)

**Clasificación: limitación de cobertura aceptable.** El watchdog de duración total es una ruta determinista (`MAX_GENERATION_MS`) cubierta por las pruebas de plazos con tiempos reducidos; simular 6 h reales no aportaría evidencia adicional proporcional.

### 8.4 Fallback automático ante addon `node:sqlite` realmente dañado (H05)

**Clasificación: limitación de cobertura declarada.** La equivalencia y el fallback están cubiertos por pruebas unitarias, y el arranque explícito con `node:sqlite` se verificó en el empaquetado (fase 6 de `verify-packaged`, 13/13 del auditor). Inducir un addon corrupto dentro del binario firmando/rompendo el artefacto está fuera del alcance y no es necesario: el camino de fallback está probado en unitarias.

## 9. Estado H01–H06

| Hardening | Estado verificado por el auditor |
|---|---|
| **H01** (origen del renderer) | **Verificado sobre el ejecutable A.2**: renderer fijado en `app://local`, 0 solicitudes al origen hostil en `verify-packaged` (13/13); además, la vigencia del frame emisor se revalida al completar el attach (`main/index.ts:394-409`). |
| **H02** (migraciones) | **Conservado**: migraciones atómicas con pruebas de rollback y desde R0 dentro de las 699; A.2 no añade migración — usa la revisión sobre `updated_at` y las proyecciones de Run existentes (verificado en `provider-repository.ts` y `readConversation`). |
| **H03** (identidad de transporte) | **Conservado**: identidades de extremo a extremo (sessionId/generación/frame) y reutilización/reemplazo del hijo propio; matices de cobertura en §8.1–8.2. |
| **H04** (despacho de métodos) | **Conservado**: despacho por propiedad propia y rechazo de métodos heredados/desconocidos (suite de protocol/core-host dentro de las 699, sin regresiones). |
| **H05** (node:sqlite) | **Verificado**: equivalencia y fallback en unitarias; arranque explícito con `node:sqlite` en el empaquetado (fase 6, PASS del auditor). Limitación declarada en §8.4. |
| **H06** (limpieza y cancelación) | **Verificado**: limpieza de listeners del cliente y watchdog cubiertos por pruebas; el E2E observó cancelación propagada al servidor simulado (`transport-robustness` y `conversation.test.ts` 10–12, todas PASS). |

Ningún hardening de R1/bloque A regresó en A.2: la suite completa (699 + 1 omitida) y el E2E (21/21) pasan íntegros en la ejecución del auditor.

## 10. Riesgos residuales clasificados por prioridad

| Prioridad | Riesgo | Clasificación | Acción propuesta |
|---|---|---|---|
| **P2** | Plazo de conexión de 30 s: si Basalt/Qwen4 demora los **encabezados** HTTP hasta completar el prefill (> 30 s en contextos de 196.608 tokens), el transporte cancela una inferencia válida con `TIMEOUT` retryable (§5). | Riesgo sustentado mediante inspección + prueba de semántica; **no** defecto contra la política documentada (ADR-046) | Verificación manual de Basalt/Qwen4 por Chris (pendiente ya declarado en la entrega). Si se confirma demora de encabezados: cablear la opción `timeouts` por adaptador o elevar `connectMs` para motores locales — decisión de R2/mantenimiento, no adelantar R2 ahora. |
| **P4** | `toDomainError` (`domain-errors.ts:136-146`) conserva mensajes arbitrarios del original; sin uso en producción (solo su test). Riesgo latente si se adopta para errores de terceros. | Informativo | Prohibir su adopción en rutas de terceros por convención, o sanear mensaje/causa en un mantenimiento menor. |
| **P4** | Coberturas no inducidas: mismo milisegundo en revisión (invariante SQL), 6 h reales, addon dañado, manifest de fuentes no recalculado, órdenes RPC teóricas y pérdida de frames IPC (§4.1, §8). | Limitación de cobertura sin defecto demostrado | Ninguna acción inmediata; las invariantes y pruebas representativas justifican el cierre. |

No se identificó ningún **defecto confirmado** en A01–A08. Los dos P1 de la segunda auditoría quedan cerrados.

## 11. Recomendación sobre el bloque B

**Estamos en condiciones de iniciar el bloque visual B (V2.4).** Fundamentos:

1. Sin defectos confirmados en las correcciones A.2; los dos P1 cerrados con evidencia de código, invariantes y pruebas representativas.
2. Suite completa verde en ejecución independiente: 699 aprobadas + 1 omitida (`pnpm check` EXIT 0) y E2E 21/21.
3. Trazabilidad de artefactos verificada (5/5 hashes A.2, instaladores previos intactos, núcleo 70/70 ×2, fuses 6/6, empaquetado 13/13 con H01).
4. Documentación consistente con el código (ADR-046 con los límites efectivamente implementados; CONTRATOS-TECNICOS y SEGURIDAD actualizados en el mismo cambio, conforme a la regla 4 de AGENTS.md).

Condicionantes: el inicio requiere la **aprobación explícita de Chris** de este informe (regla 1 de AGENTS.md). La verificación manual de Basalt/Qwen4 (riesgo P2 de §5) es prerrequisito de la **aprobación final de R1** y de la validación manual del motor, pero no bloquea el trabajo visual: V2.4 no requiere inferencias reales. Los items diferidos del bloque A (buscador modal, header adaptable, indicadores de foco, sistema de iconos, icono de Windows, alineación V2.3) pertenecen al alcance del bloque B y deben incorporarse allí.

## 12. Restricciones respetadas por este auditor

- No se modificó código fuente, documentación previa ni informes anteriores; el único archivo creado es este informe.
- No se inició la implementación visual V2.4.
- No se modificó la carpeta principal (`C:\Users\viole\source\repos\chris-agent-studio`) ni se integró `main`.
- No se utilizó Basalt para inferencias ni credenciales reales/perfiles personales.
- No se detuvieron motores externos; no se ejecutaron instaladores.
- No se realizaron commits, push, merge, rebase ni reset; no se modificó ninguna copia del núcleo experimental (integridad 70/70 ×2 verificada al final).
- Las simulaciones usaron servidores HTTP locales en `127.0.0.1` con tiempos reducidos y scripts desechables en `%TEMP%\opencode\`.

*Fin del informe. Se detiene la ejecución y se espera la aprobación de Chris.*