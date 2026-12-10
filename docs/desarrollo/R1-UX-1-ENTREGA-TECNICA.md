# R1-UX.1 — Consolidación técnica y funcional (Bloque A): entrega

Fecha: 2026-12-10. Rama: `feat/r1-real-conversations` (worktree `C:\Users\viole\source\repos\chris-agent-studio-r1`; base `6d3708a` + cambios en curso, sin commits por instrucción).
Autorización: Chris, 2026-12-10 (bloque A). Referencia obligatoria: `docs/arquitectura/auditorias/AUDITORIA-R1-2026-12-10.md` (Codex; solo lectura, no modificado). Consolidación visual diferida al siguiente bloque (Claude trabaja en la carpeta principal; ninguno de sus archivos fue tocado desde este worktree).
Detalle incremental: `docs/desarrollo/R1-UX-1-PROGRESO.md`. Este documento separa **comprobado** (evidencia automatizada de esta sesión) de **pendiente** (verificación manual o independiente).

## 1. Resumen ejecutivo

Los siete bloqueantes de la auditoría §3 (2×P1 + 5×P2) y las tres correcciones funcionales P2 de §4 están implementados y probados. H03 y H05 pasan de «Parcial» a cerrados; H01 incorporó la comprobación de liberación que Codex dejó pendiente (fase 7 de `verify-packaged.mjs`). Validación integral verde: `pnpm check` (65 archivos, 684 pasan, 1 skip), E2E 18/18, arnés CDP 20/20, fuses 6/6, empaquetado 13/13, integridad del núcleo 70/70 en ambas copias. Instalador diferenciado: `Chris Agent Studio Setup 0.0.1-R1-UX1.exe` (los anteriores no se tocaron). Los dos P3 de §4 quedan diferidos al bloque visual. **R1 no se declara aprobado**: la verificación final corresponde a Chris (manual con Basalt/Qwen4) y a un agente distinto del que implementó.

## 2. Matriz individual de resolución de hallazgos (auditoría Codex)

| # | Hallazgo | Resolución | Estado |
|---|---|---|---|
| 1 | P1 · Las credenciales guardadas pueden salir de su destino previsto | `assertCredentialTransport` (HTTPS obligatorio fuera de loopback; HTTP loopback preservado para Basalt local); `redirect: 'error'` en el transporte autenticado; revinculación obligatoria: el upsert que cambia `kind` u origen desvincula y borra credencial+blob en la misma transacción; `assertCredentialBinding` antes de cargar la clave | Resuelto y probado |
| 2 | P1 · Los errores de proveedor pueden devolver y persistir material sensible | Mensajes CAS generados con datos acotados (`MAX_ERROR_DETAIL_CHARS` 4096, `MAX_TRANSPORT_MESSAGE_CHARS` 200); lectura de cuerpos acotada; `healthCheck` de probes con `detail` seguro; errores SSE/JSON tipados solo por campos de protocolo; el texto remoto nunca se lee ni publica | Resuelto y probado |
| 3 | P2 · La exclusión de Runs por hilo tiene una carrera | `sendChat`/`resumeRun` re-verifican hilo, estado del Run y activos DENTRO de la transacción; migración `0004_r1_run_exclusion` con índice único parcial `(thread_id) WHERE status IN ('queued','streaming')`; duplicados heredados degradados a `discarded` (R1-UX1-D1) | Resuelto y probado |
| 4 | P2 · Un fallo de escritura terminal puede dejar el hilo ocupado hasta reiniciar | `record.finalized` solo tras escritura confirmada en las tres rutas; `handleTerminalWriteFailure`: compensación `markFailed` con mensaje fijo, limpieza best-effort, siempre `releaseRecord`, eventos INTERNAL; el error crudo solo va al log | Resuelto y probado |
| 5 | P2 · H03 permite reintentar sobre un puerto que Main aún considera ocupado | Identidad de sesión de transporte (`main/transport-session.ts`, puro), desenganche fire-and-forget `cas:bridge-detach` con token, `disposeRendererPort` explícito, attach que SIEMPRE reemplaza el canal (generaciones), sonda ping/pong al hijo vivo (5 s) y reinicio del hijo propio bloqueado; seam dev-only `CAS_CORE_HOST_ENTRY` | Resuelto y probado (H03 cerrado) |
| 6 | P2 · H05 pierde el fallback ante el fallo real de carga del binding | `probeBetterSqlite3Binding()` prueba la carga efectiva del addon (BD en memoria); fallback `auto` solo por indisponibilidad del binding; errores reales de apertura se propagan verbatim; seam `CAS_SQL_BACKEND` para verificar `node:sqlite` empaquetado | Resuelto y probado (H05 cerrado) |
| 7 | P2 · El transporte de inferencia deja respuestas válidas y fallos de SSE ambiguos | Despacho por Content-Type (`selectResponseFormat`), JSON acotado (16 MiB) y frames SSE acotados (1 MiB), EOF prematuro detectado, errores SSE tipados, watchdog de plazos conexión/primera-byte/inactividad 30/300/180 s (R1-UX1-D6, ADR-044), `TIMEOUT` vs `CANCELLED` (la cancelación del cliente siempre gana), reader liberado en toda ruta | Resuelto y probado |
| 8 | P2 (§4) · El modelo seleccionado no vuelve al reiniciar | Clave de ajustes `selectedModel` (`modelRefSchema`); restauración validada contra proveedor habilitado y modelo disponible; selección inválida → compositor inutilizable (`'-1'`, envío deshabilitado), nunca cambio silencioso (R1-UX1-D8) | Resuelto y probado |
| 9 | P2 (§4) · Desaparecen el parcial y el aviso de detención | Migración `0005_r1_message_status`; `finalizeCancelled` persiste el parcial como mensaje assistant `status: 'cancelled'` (`tokenCount: null`) dentro de la transacción; insignia «Generación detenida» en el historial; `contextMessages()` lo excluye del contexto de inferencia (R1-UX1-D7, enmienda de R1-D6) | Resuelto y probado |
| 10 | P2 (§4) · Volver a un hilo activo puede dejarlo sin streaming ni control de detención | Caché global de Runs activos (`live-runs.ts`, reductor puro con Zod); ChatView adopta Run en curso al montar (identidad, parcial, streaming, parada); identidad de hilo separada del buscador; reconciliación de terminales rápidas; sin mezclar respuestas entre conversaciones (R1-UX1-D9) | Resuelto y probado |
| 11 | P3 (§4) · Buscador inline abierto al navegar y selección simultánea | Diferido al bloque visual (modal global ya acordado con Claude) | Pendiente (fuera de alcance) |
| 12 | P3 (§4) · Foco prominente en contenedores completos | Diferido al bloque visual (`styles.css:95` regla global + `:focus-within` del compositor) | Pendiente (fuera de alcance) |

## 3. Estado actualizado de H01–H06

| Hito | Dictamen auditoría | Estado tras este bloque | Evidencia |
|---|---|---|---|
| H01 · Renderer e IPC | Cerrado por inspección; pendiente comprobación de liberación | **Cerrado (incluida la liberación)** | Fase 7 de `verify-packaged.mjs`: app empaquetada lanzada con `ELECTRON_RENDERER_URL` apuntando a un origen hostil local → renderer fijado en `app://local/index.html`, `status=ready`, 0 peticiones al servidor hostil |
| H02 · Migraciones atómicas | Cerrado por inspección | Sin cambios | `migrator.test.ts` (10); migraciones 0004/0005 forward-only con la misma protección `BEGIN IMMEDIATE` |
| H03 · Desconexión y recuperación | **Parcial** | **Cerrado** | Sub-bloque D: sesión de transporte + sonda + reinicio; unit 7; E2E `core-host-recovery` 5/5 (A–E, sin escrituras repetidas) |
| H04 · Despacho RPC | Cerrado por inspección | Sin cambios | `composition.test.ts` (métodos declarados/desconocidos/heredados) |
| H05 · SQLite y fallback | **Parcial** | **Cerrado** | Sub-bloque E: sonda de binding, fallback solo por disponibilidad; fase empaquetada `CAS_SQL_BACKEND=node-sqlite` (ready + `studio.db`) |
| H06 · Listeners de cancelación | Cerrado por inspección | Reforzado | La cancelación del cliente siempre gana la clasificación del transporte (D6); E2E: `clientAborts > 0` tras el stop; `transport-robustness.test.ts` |

## 4. Archivos modificados en este bloque

Agrupados por sub-bloque (detalle línea a línea en `R1-UX-1-PROGRESO.md`). Muchos archivos de R1 son sin seguimiento en git (paquetes nuevos); «modificado» = relativo a la base auditada.

- **A · P1 credenciales**: `packages/protocol/src/transport-security.ts` (+test), `packages/providers/src/security.ts` (+test), `packages/providers/src/http.ts`, adaptadores openai/openai-compatible/anthropic, `apps/desktop/src/core-host/composition.ts` (+test), `apps/desktop/src/core-host/provider-registry.ts` (+test), `redirect-security.test.ts`, `credential-security.test.ts`.
- **B · P1 errores**: `packages/providers/src/errors.ts` (+test), `anthropic.ts`, `openai.ts`, `openai-compatible.ts` (+tests).
- **C · P2 runs/terminal**: `packages/persistence/src/migrations.ts`, `migrations-r1.test.ts`, `migrator.test.ts`, `conversation-repositories.test.ts`; `packages/core/src/runtime/conversation-runtime.ts` (+test).
- **D · H03**: `apps/desktop/src/shared/ports.ts`, `apps/desktop/src/main/transport-session.ts` (+test, NUEVO), `apps/desktop/src/main/index.ts`, `apps/desktop/src/core-host/index.ts`, `apps/desktop/src/preload/index.ts`, `e2e/core-host-recovery.test.ts`.
- **E · H05**: `packages/persistence/src/better-sqlite3-driver.ts`, `factory.ts`, `factory-binding-fallback.test.ts` (NUEVO), `factory-init-error.test.ts`, `apps/desktop/src/core-host/index.ts` (seam), `tools/scripts/verify-packaged.mjs`.
- **F · transporte**: `packages/providers/src/timeouts.ts` (+test, NUEVO), `sse.ts` (+test), `http.ts` (+test), `errors.ts` (+test), `openai-compatible.ts` (+test), `transport-robustness.test.ts` (NUEVO), `openai.ts`, `anthropic.ts`, `index.ts`.
- **G · funcional**: `packages/protocol/src/methods.ts` (+test), `packages/protocol/src/threads.ts`, `packages/protocol/src/conversations.test.ts`; `packages/persistence/src/migrations.ts` (0005), `message-repository.ts`, `settings-repository.test.ts`, `conversation-repositories.test.ts`, `migrator.test.ts`, `migrations-r1.test.ts`; `packages/core/src/ports.ts`, `packages/core/src/runtime/conversation-runtime.ts` (+test); `apps/desktop/src/renderer/src/App.tsx`, `components/ChatView.tsx` (+test), `live-runs.ts` (+test, NUEVO); `packages/ui/src/i18n.ts`; `e2e/conversation.test.ts`; `tools/scripts/verify-packaged.mjs` (fase 7 H01).
- **Docs**: `docs/arquitectura/DECISIONES-TECNICAS.md` (ADR-045), `docs/desarrollo/R1-UX-1-PROGRESO.md`, este documento.

## 5. Pruebas específicas por hallazgo (recuentos reales)

Unit/integración (`pnpm check`): **65 archivos, 684 pasan, 1 skip**.

- Hallazgo 1: transport-security 10, providers/security 9, redirect-security 2 (dos orígenes simulados — la clave ficticia nunca llega al segundo), credential-security 6, provider-registry +1.
- Hallazgo 2: protocol/errors 6, providers/errors 25, anthropic/openai/openai-compatible con marcadores sensibles ficticios (ausencia verificada en respuesta RPC, eventos y filas persistidas).
- Hallazgo 3: 4 carreras en conversation-runtime (doble envío, doble reanudación con resolución detenida, borrado y descarte durante la espera) — una sola inferencia y una sola escritura válida en cada caso.
- Hallazgo 4: 3 inyecciones de fallo terminal (completed/cancelled/failed) + compensación fallida con reconciliación vía `cancelRun`.
- Hallazgo 5: transport-session 7 (unit); E2E core-host-recovery 5 (A–E).
- Hallazgo 6: factory-binding-fallback 2, factory-init-error 2 (+variante node).
- Hallazgo 7: timeouts 9, sse +4, http +8, providers/errors +6, openai-compatible +7, transport-robustness 9 (integración sobre el `nodeFetch` real con servidor `node:http`: JSON, Content-Type inesperado, error SSE + `[DONE]` sin éxito vacío, EOF prematuro, frame excesivo con conexión liberada, plazos por fase sin éxito falso, cancelación del cliente).
- Hallazgo 8: methods 12 (round-trip `selectedModel`), settings-repository 7 (reinicio), ChatView 3.
- Hallazgo 9: conversation-runtime 37 (parcial persistido una sola vez como `cancelled`, fuera del contexto del envío siguiente, parcial vacío sin mensaje), migrations-r1 5, migrator 10, conversation-repositories 24 (round-trip de estado), ChatView 2 (insignia).
- Hallazgo 10: live-runs 3, ChatView 6 (adopción, hilo ajeno, terminal rápida, limpieza, `run.state`).
- E2E: **18/18** — app-launch 7, conversation 3 (test 2 = ciclo completo stop → nuevo envío → navegación → reinicio), core-host-recovery 5, security 3.
- Arnés CDP desechable (perfil aislado + proveedor simulado, app compilada): **20/20**.

## 6. Resultados efectivos de las validaciones (2026-12-10)

| Validación | Resultado |
|---|---|
| `corepack pnpm check` | EXIT 0 — lint 0 problemas, typecheck 0, deps 0 violaciones, licencias OK, **65 archivos / 684 pasan / 1 skip** (3.5 s) |
| `corepack pnpm build` | EXIT 0 |
| `corepack pnpm test:e2e` | EXIT 0 — **18/18** (20.8 s) |
| Arnés CDP (`cas-r1-validate.mjs`, puerto 9334) | EXIT 0 — **20/20** |
| `package-win.mjs --win --config.artifactName=…R1-UX1.exe` | EXIT 0 — instalador 132,042,675 bytes + blockmap; instaladores anteriores sin tocar |
| `verify-fuses.mjs` | EXIT 0 — **6/6** fuses esperados |
| `verify-packaged.mjs` | EXIT 0 — **13/13** (incluye node:sqlite H05 y H01: `app://local` fijado, 0 hits al origen hostil) |
| Integridad núcleo (SHA-256, solo lectura) | **70/70 coinciden en ambas copias** |
| `git status --short` | 109 entradas (41 M + 68 ??, incluida esta entrega) — todas de R1/R1-UX.1; nada de la carpeta principal modificado desde este worktree |

## 7. Decisiones técnicas adoptadas

- **ADR-042** (R1-UX1-D4/D5): identidad de sesión de transporte y recuperación en la reconexión (H03). Módulo puro `transport-session.ts` (unit sin electron); sonda ping/pong por el canal de control utilityProcess↔parentPort con cota 5 s (≪ 15 s del handshake del preload); el reinicio solo alcanza al hijo que la app lanzó; seam `CAS_CORE_HOST_ENTRY` dev-only.
- **ADR-043**: sonda de disponibilidad del binding SQLite (`probeBetterSqlite3Binding`) + seam `CAS_SQL_BACKEND` (H05).
- **ADR-044** (R1-UX1-D6): plazos y límites del transporte de inferencia en los adaptadores — 30 s conexión / 300 s primer evento / 180 s inactividad, deliberadamente generosos por el prefill local con contextos extensos; `TIMEOUT` nunca persiste éxito; la cancelación del cliente siempre gana; los keep-alive no reactivan el plazo de inactividad.
- **ADR-045** (R1-UX1-D7/D8/D9): correcciones funcionales — generaciones detenidas persistidas como `cancelled` y fuera del contexto de inferencia (enmienda de R1-D6), `selectedModel` persistente con restauración validada, caché global de Runs activos con identidad de hilo separada del buscador.
- Decisiones no estructurales (registradas en PROGRESO §C): R1-UX1-D1 duplicados degradados a `discarded`; R1-UX1-D2 sin puerto `claimInterrupted` (re-verificación en transacción + índice único parcial bastan); R1-UX1-D3 si la compensación terminal también falla, el Run se reconcilia en el arranque o vía `cancelRun`.

## 8. Evidencia de las correcciones funcionales

- **(a) Modelo seleccionado**: round-trip en `methods.test.ts` y `settings-repository.test.ts` (reinicio); ChatView: proveedor deshabilitado y modelo eliminado → `cmp-model` `'-1'` y envío deshabilitado. E2E test 2: tras cerrar y reabrir la app con el mismo perfil, `cmp-model` habilitado y selección restaurada (≠ `'-1'`).
- **(b) Generaciones detenidas**: E2E test 2 — el parcial queda persistido como `cancelled` (insignia `stopped-<id>` visible, texto `chunk-0` en el historial, `tokenCount` null: nunca éxito completo) y permanece visible tras enviar otro mensaje (4 mensajes, estados `['complete','cancelled','complete','complete']`), tras cambiar de conversación y tras cerrar/reabrir la app. La segunda petición de completado al proveedor simulado no incluye rol assistant: el parcial queda fuera del contexto de inferencia (R1-D6 enmendada).
- **(c) Navegación entre conversaciones activas**: ChatView adopta el Run en curso al volver a un hilo (identidad, parcial, streaming, control de parada), no adopta Runs de otros hilos, reconcilia respuestas terminales rápidas que carrera el fetch de montaje y limpia la caché al aterrizar el terminal; `live-runs.ts` (reductor puro) 3 pruebas; la búsqueda no desmonta la conversación activa (`allThreads` separada del filtro).
- **Complementaria**: arnés CDP 20/20 sobre la app compilada con flujo real (alta de proveedor, descubrimiento, streaming, markdown, métricas, copia, temas, error de dominio) contra proveedor simulado. Basalt no fue modificado ni ejecutado: sin inferencias adicionales.
- **Pendiente de verificación manual (Chris)**: parada real con Basalt/Qwen4 confirmando parcial + aviso en uso; restauración de modelo y navegación con generación real en curso.

## 9. Verificación de integridad del núcleo experimental

Método: script desechable de solo lectura (`%TEMP%\opencode\cas-r1-nucleo-integrity.mjs`) que recalcula SHA-256 de los 70 archivos inventariados en `docs/arquitectura/auditorias/NUCLEO-E4-E5-HASHES.txt`:

- Original `D:\IA\Basalt-Coding-Test\agent-orchestrator`: **70/70 coinciden**.
- Copia `C:\Users\viole\source\repos\chris-agent-studio\agent-orchestrator`: **70/70 coinciden**.

Ninguna copia fue modificada, eliminada ni leída más allá del hashing.

## 10. Instalador de prueba diferenciado

- `apps/desktop/release/Chris Agent Studio Setup 0.0.1-R1-UX1.exe` (132,042,675 bytes, NSIS per-user, sin firma `CAS_SIGN=0`) + `.blockmap`.
- Artefactos anteriores intactos: `Chris Agent Studio Setup 0.0.1-R1.exe` (worktree) y `Chris Agent Studio Setup 0.0.1.exe` (carpeta principal).
- La verificación se ejecuta sobre `win-unpacked/` (lo que el instalador despliega): fuses 6/6 y empaquetado 13/13, incluida H01. El instalador NSIS en sí no se ejecutó (una instalación per-user afectaría el sistema; mismo criterio que bloques anteriores).

## 11. Limitaciones y pendientes

1. Los dos hallazgos P3 de §4 (buscador inline, foco) quedan diferidos al bloque visual, como autorizó Chris.
2. Verificación manual con Basalt/Qwen4 pendiente de Chris (parada real, modelo restaurado, navegación con generación activa).
3. Verificación independiente por un agente distinto del que implementó (regla de calidad de AGENTS.md) — pendiente de agendar.
4. Riesgos residuales aceptados: un proveedor sano pero extremadamente lento (>300 s al primer evento) recibirá `TIMEOUT` (configurable por opción `timeouts`); si la compensación terminal también falla (R1-UX1-D3), el Run queda activo en BD hasta la reconciliación (arranque o `cancelRun`).
5. `verify-packaged` valida el artefacto `win-unpacked`, no la ejecución del instalador NSIS (§10).
6. El E2E test 2 reinicia la app dentro del modo serial por diseño: es la única forma de probar la persistencia tras cerrar/abrir.

## 12. Comprobado vs pendiente

- **Comprobado (automatizado, esta sesión)**: filas 1–10 de la matriz (§2), estado H01–H06 (§3), resultados de validación (§6), integridad del núcleo (§9).
- **Pendiente de verificación manual o independiente**: §8 última viñeta y §11 puntos 2–3.
- **Fuera de alcance (diferido)**: §11 punto 1 (bloque visual); R2/R3 no iniciados.

---

Bloque A terminado. Sin commits (por instrucción). Se espera la autorización de Chris; la consolidación visual no inicia hasta que se confirme la finalización de Claude y se aprueben sus especificaciones definitivas.
