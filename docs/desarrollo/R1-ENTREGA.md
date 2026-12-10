# R1 — Entrega: Conversaciones reales (informe final)

**Fecha**: 2026-12-10 · **Rama**: `feat/r1-real-conversations` (worktree `chris-agent-studio-r1`) · **Base**: `6d3708a` (R0)
**Estado**: entregado para revisión de Chris. **Sin commits, push, tags ni releases** (restricción vigente). `main`, la carpeta principal y el núcleo experimental intactos.
Clasificación según AGENTS.md §8: [verificado] = hecho comprobado con comandos y resultados; [decisión] = adoptada dentro de la autonomía autorizada; [pendiente] = requiere acción de Chris.

## 1. Resumen

R1 implementa conversaciones reales sobre arquitectura y persistencia propias: proveedores openai-compatible (streaming SSE, cancelación que llega al cable, errores de dominio tipificados), hilos/mensajes/runs persistidos en SQLite (WAL, migraciones transaccionales), UI de conversación completa (composer, streaming en vivo, métricas de tokens exactas/estimadas, markdown con bloques de código, copiar), ajustes (apariencia + proveedores/modelos), runs interrumpidos con Reanudar/Descartar, errores de dominio con acciones, recuperación ante caída del Core Host y los seis hallazgos H01–H06 de la revisión independiente resueltos.

Verificación final [verificado]:

| Suite | Comando | Resultado |
|---|---|---|
| Unit + lint + typecheck + deps + licencias | `corepack pnpm check` | EXIT 0 — 56 archivos, **578 pruebas verdes, 1 skip**, 0 violaciones de dependencias (105 módulos/205 dependencias) |
| E2E (Playwright/Electron, app compilada) | `corepack pnpm test:e2e` | EXIT 0 — **16/16** (app-launch 7, core-host-recovery 3, security 3, conversation 3) |
| Arnés CDP (app compilada, perfil aislado) | `cas-r1-validate.mjs` (desechable, `%TEMP%`) | **20/20 checks** + 7 capturas |
| Fuses del empaquetado | `node tools/scripts/verify-fuses.mjs` | **6/6 OK** |
| App empaquetada end-to-end | `node tools/scripts/verify-packaged.mjs` | **10/10 PASS** |
| Motor real Basalt (sin inferencia) | `cas-r1-basalt-probe.mjs` (desechable, `%TEMP%`) | **5/5 checks** + 1 captura |

## 2. Matriz de resolución H01–H06

Los seis hallazgos quedaron **RESUELTOS** (clasificados contra el código actual de R1; detalle ampliado en `R1-PROGRESO.md` §Bloque 6).

| ID | Estado | Archivos principales | Pruebas | Resultado |
|---|---|---|---|---|
| H01 (P1) Renderer/IPC | **Resuelto** | `apps/desktop/src/main/index.ts` (URL Vite solo en desarrollo vía `app.isPackaged`; empaquetado fijado a `app://local`), `main/ipc-auth.ts` nuevo (`validateIpcSender`: webContents, marco principal y URL autorizada en `cas:bridge-attach`, `cas:window-set-chrome`, `cas:window-set-zoom`), revocación de puertos en `did-start-loading`/`render-process-gone` | `ipc-auth.test.ts` (10), `e2e/security.test.ts` (3), arnés CDP y `verify:packaged` (app compilada/empaquetada servida desde `app://`) | [verificado] 10/10 + 3/3; emisores no autorizados rechazados; canales revocados al morir el documento autorizado |
| H02 (P2) Migraciones atómicas | **Resuelto** | `packages/persistence/src/migrator.ts` (SQL + registro en una única transacción; verificación dentro de la sección protegida; rollback), `persistence/src/transaction.ts` | `migrator.test.ts` (7), `migrations-r1.test.ts` (3), upgrade desde base R0 con preferencias, `driver-equivalence.test.ts` (2 por driver) | [verificado] 10/10; fallo intermedio revierte; preferencias conservadas en ambos drivers |
| H03 (P2) Caída del Core Host | **Resuelto** | ADR-040: `shared/ports.ts` (`BRIDGE_DISCONNECT_CHANNEL`), `main/index.ts` (propaga la muerte del utility process), `preload/index.ts` (`invalidateBridge`, `onDisconnected`, handshake acotado 15 s), `protocol/client.ts` (`dispose`, esperas RPC acotadas 60 s), `renderer/App.tsx` + `ConnectionError.tsx` nuevo (estado recuperable, reconexión explícita con `bootNonce`, replay solo de lecturas) | `client.test.ts` (18, incluye rechazo de pendientes), `ConnectionError.test.tsx` (5), `e2e/core-host-recovery.test.ts` (3: caída en arranque, caída con solicitud en curso, runs interrumpidos tras reconexión) | [verificado] 18/18 + 5/5 + 3/3; sin repetir escrituras de resultado desconocido |
| H04 (P2) Despacho RPC | **Resuelto** | `apps/desktop/src/core-host/composition.ts` (`resolveHandler` con lista permitida / comprobación de propiedad propia; error tipificado `E_METHOD_NOT_FOUND`) | `composition.test.ts` (18, incluye método inexistente y propiedades heredadas) | [verificado] 18/18 |
| H05 (P2) Equivalencia de drivers | **Resuelto** | `node-sqlite-driver.ts` + `better-sqlite3-driver.ts` (WAL, claves foráneas y espera ante bloqueos equivalentes), `factory.ts` (distingue disponibilidad del backend de errores de apertura/inicialización; el fallback no oculta errores reales de almacenamiento) | `driver-equivalence.test.ts` (2 por driver), `factory-init-error.test.ts` (2), `factory-init-error-node.test.ts` (1) | [verificado] 4/4 + 3/3 |
| H06 (P3) Listeners de cancelación | **Resuelto** | `protocol/client.ts` (retiro de listeners en todos los caminos terminales; reutilización de señales; cancelación de la espera RPC distinguible de la cancelación del run) | `client.test.ts` (18), `e2e/conversation.test.ts` prueba 2 (la cancelación del run llega al proveedor: el servidor fake observa la desconexión del cliente) | [verificado] 18/18 + E2E 3/3 |

## 3. Bloque 6 — objetivos originales

- **Runs interrumpidos (Reanudar/Descartar)**: `runs.list` de solo lectura (decisión R1-B6-1), `run.state` como evento de adopción (R1-B6-2), banner en `ChatView` con acciones; el E2E de recuperación cubre el ciclo completo tras caída y reconexión.
- **Errores de dominio con acciones** (R1-B6-3/R1-B6-4): `AUTH_INVALID`/`AUTH_EXPIRED` → «Configurar proveedores»; retryables (`RATE_LIMITED`, `CONNECTIVITY`, `PROVIDER_UNAVAILABLE`, `TIMEOUT`, `E_TIMEOUT`, `E_TRANSPORT`) → «Reintentar»; `CONTEXT_OVERFLOW` solo texto. Verificado en E2E (prueba 3) y arnés CDP (`07-error-auth.png`).
- **Conservación de preferencias tras migrar**: cubierto por H02 (upgrade desde base R0 con preferencias existentes).
- **Accesibilidad**: skip-link, `aria-current`, `role=status/alert/log`, etiquetas asociadas, textos sr-only; verificado por pruebas de componentes y E2E.
- **Ventana estrecha / comportamiento adaptable**: E2E 500×700 (app-launch prueba 7) + overlay «Más» + columnas responsivas.
- `run.usage` no se consume en UI en R1 (R1-B6-7): las métricas finales viajan en `run.completed`/`run.failed`.

## 4. Bloque 7 — validación, empaquetado y entrega

### 4.1 E2E de conversación (`e2e/conversation.test.ts`, 3 pruebas seriales)

Perfil temporal aislado + servidor fake OpenAI-compatible en proceso: (1) flujo completo por UI real (alta de proveedor, sonda, descubrimiento, envío, streaming, métricas exactas, aserción del cable, persistencia y re-render al reabrir); (2) cancelación que llega al cable (`clientAborts > 0`) e historial limpio; (3) errores de dominio con su acción (401→`AUTH_INVALID`, 429→`RATE_LIMITED`). **3/3 verdes.**

### 4.2 Bugs de producción encontrados por la validación y corregidos [verificado]

1. **`nodeFetch` bloqueaba el body** (`packages/providers/src/http.ts`): el envoltorio eager de `toByteStream` tomaba un reader de inmediato → todo `json()`/`text()` fallaba con «Body has already been read»; afectaba sonda de salud y descubrimiento de modelos contra servidores reales (las pruebas unitarias inyectaban `fetchImpl` falso y no lo detectaban). Fix: body perezoso vía getter (un consumidor por respuesta). Regresión: `http.test.ts` +4 con `Response` reales (7/7). Detectado por el E2E de conversación (prueba 1).
2. **La denegación en bloque de permisos rompía el botón «Copiar»** (`main/index.ts`): `navigator.clipboard.writeText` necesita el permiso `clipboard-sanitized-write`; el handler de R0 denegaba todo en silencio (el `.catch` del renderer ocultaba el error). Fix (ADR-041): permitir solo `clipboard-sanitized-write`; `clipboard-read` y todo lo demás siguen denegados. Evidencia con logging diagnóstico temporal: con denegación, el clic dispara `request:clipboard-sanitized-write` → rechazo → sin feedback; con la excepción → «Copiado». SEGURIDAD.md §4 y ADR-041 actualizados en el mismo cambio.

### 4.3 Arnés CDP + capturas

Arnés desechable (`%TEMP%\opencode\cas-r1-validate.mjs`, precedente R0-UX) sobre la app compilada (`out/`, `app://local`, perfil aislado): **20/20 checks** — shell ready; proveedores por bridge (valida el fix `nodeFetch` en app real); UI de ajustes (lista + sonda «Conexión correcta»); hilo abierto; modelo seleccionado; envío desde el compositor; burbuja de streaming; markdown con bloque de código y lista; métricas «40 tokens · exactos»; etiqueta de modelo; cable (modelo + texto llegan al proveedor); botón copiar («Copiado», clic de confianza); tipografía baseline; preferencias aplicadas en vivo (serif Sitka + 960px + 15px) vía controles reales del modal; tema oscuro y restauración; `AUTH_INVALID` + acción. **7 capturas** en `docs/desarrollo/capturas-r1/` (77–122 KB): `01-inicio`, `02-ajustes-proveedores`, `03-streaming`, `04-conversacion`, `05-tipografia`, `06-tema-oscuro`, `07-error-auth`. La verificación de estilos fue programática (computados); la revisión visual de las imágenes queda para Chris.

### 4.4 Fuses, empaquetado e instalador de prueba

- [decisión R1-B7-1] Versión del proyecto mantenida en `0.0.1` (constante en raíz, paquetes, `APP_VERSION` y varias pruebas/arneses; subirla tocaría ~12 archivos sin beneficio funcional). El instalador de prueba se distingue por nombre de artefacto.
- `package:win` (sin firma, `CAS_SIGN=0`): `apps/desktop/release/win-unpacked/` + **`Chris Agent Studio Setup 0.0.1-R1.exe`** (125,9 MB, NSIS per-user, blockmap) — ruta del worktree, sin tocar el instalador R0 de la carpeta principal.
- `verify:fuses`: **6/6 OK** (runAsNode/NodeOptionsEnvironmentVariable/CliInspectArguments disabled; CookieEncryption/AsarIntegrityValidation/OnlyLoadAppFromAsar enabled).
- `verify:packaged`: **10/10 PASS** — arranque 348 ms; `app.info` «Chris Agent Studio v0.0.1 · protocol 1»; tema oscuro vía Settings real; SQLite creado por el Core Host empaquetado y persistencia tras reinicio; memoria informacional (453 MB working set, renderer heap 5,6 MB); árbol de procesos muere con el main (0 huérfanos); asar sin caniuse-lite; `.node` desempaquetados (8); renderer build presente.

### 4.5 Validación en aplicación real con Basalt — sin inferencia

- [decisión R1-B7-2] Basalt está compartido con OpenCode (cupo de 1 inferencia) y desde la app no puede confirmarse que esté libre → no se envió inferencia real. Arnés desechable (`cas-r1-basalt-probe.mjs`) sobre la app **empaquetada** (win-unpacked, fuses activos, perfil aislado): **5/5 checks** — app ready; alta del proveedor Basalt real; sonda de salud `{"ok":true,"latencyMs":22,"modelsFound":1}`; descubrimiento `["Qwen4-35B-A3B"]`; flujo por la UI de ajustes. Captura `08-basalt-real.png`. Solo `GET /models` (sin consumo de cupo). La conversación real queda como procedimiento manual (§7).

## 5. Decisiones técnicas tomadas (dentro de la autonomía autorizada)

- **ADR-040** (H01/H03): validación del emisor en todo límite IPC + propagación de desconexión del Core Host — [APROBADO] en `DECISIONES-TECNICAS.md`.
- **ADR-041** (botón «Copiar»): excepción acotada `clipboard-sanitized-write` en `setPermissionRequestHandler` — [APROBADO] en `DECISIONES-TECNICAS.md`; lectura del portapapeles sigue denegada.
- **R1-B6-1…R1-B6-7** y **R1-B7-1/R1-B7-2**: decisiones no bloqueantes documentadas en `R1-PROGRESO.md` (secciones Bloque 6 y Bloque 7).

## 6. Documentación actualizada en el mismo cambio que el código

- `docs/desarrollo/R1-PROGRESO.md`: progreso por bloque, matriz H01–H06, decisiones, problemas pendientes, plan y estado del bloque 7.
- `docs/arquitectura/DECISIONES-TECNICAS.md`: ADR-040 y ADR-041.
- `docs/arquitectura/SEGURIDAD.md`: §4 (preload ADR-037/038/039 + ADR-040; excepción portapapeles ADR-041).
- `AGENTS.md`: superficie mínima del preload, ADR-040 y entorno.
- `docs/desarrollo/capturas-r1/`: 8 capturas de evidencia (archivos nuevos, sin commitear).

## 7. Procedimiento manual pendiente para Chris [pendiente]

**Prueba de conversación real contra Basalt** (ejecutar cuando confirme que el motor está libre; no consume más que una inferencia pequeña):

1. Lanzar la app empaquetada: `apps\desktop\release\win-unpacked\Chris Agent Studio.exe` (o instalar `Chris Agent Studio Setup 0.0.1-R1.exe`; NSIS per-user, mismo appId que R0 — si ya tiene 0.0.1 instalado, el instalador hace upgrade/reinstalación; el instalador R0 de la carpeta principal no fue tocado).
2. Ajustes (nav «Ajustes») → categoría «Proveedores y modelos» → «Añadir proveedor»: kind `openai-compatible`, ubicación `local`, nombre libre, base URL `http://127.0.0.1:8080/v1`. Guardar.
3. Pulsar la sonda del proveedor (esperar «Conexión correcta») y «Descubrir modelos» (debe listar `Qwen4-35B-A3B`).
4. Cerrar ajustes → «Nueva conversación» → seleccionar el modelo en el compositor → enviar un mensaje corto → observar streaming en vivo, métricas de tokens exactas y markdown.
5. Probar «Detener» durante un stream largo (estado `chat-cancelled`, historial queda con el mensaje usuario).
6. Reiniciar la app → el historial debe persistir.
7. Opcional: tipografía/tema/anchos en Ajustes → Apariencia; error con proveedor mal configurado (p. ej. URL inválida → aviso con acción).
8. No modificar la configuración de Basalt ni de OpenCode durante la prueba.

**Revisión visual** de las 8 capturas en `docs/desarrollo/capturas-r1/` (la verificación programática ya está hecha; el juicio estético/UX es de Chris).

## 8. Limitaciones y notas [verificado]

- Riesgo de flake documentado en `e2e/core-host-recovery.test.ts` prueba 3 (timing de reconexión): gate autodiagnóstico (dos observaciones consecutivas de ambos runs `streaming`); ≥5 corridas completas verdes.
- Los arneses CDP son desechables (`%TEMP%`), no forman parte del repositorio; las capturas sí (evidencia versionable).
- Lecciones registradas para R2 (en `R1-PROGRESO.md` §7.2): la burbuja de streaming porta `.msg`/`.msg-assistant`; selects/textarea controlados de React exigen native setter + evento; el feedback de «Copiar» vive en el atributo `title`.
- `verify:packaged` no configura proveedor (no ejecuta inferencia); la validación con Basalt real de proveedores fue la sonda de §4.5.
- Electron descargó su zip de distribución durante el empaquetado (caché local); sin impacto en el repositorio.

## 9. Estado final y detención

- Worktree `chris-agent-studio-r1`, rama `feat/r1-real-conversations` sobre `6d3708a`: **38 archivos modificados + 56 rutas nuevas sin trackear** (código, pruebas, docs y capturas). Ningún commit creado.
- Restricciones cumplidas: sin cambios en `main`/carpeta principal, sin merge/rebase/push/tags/releases, núcleo experimental solo lectura, sin tocar configuración de Basalt/OpenCode, sin bases de datos personales (perfiles temporales aislados, eliminados), sin solicitudes pagas, sin iniciar R2.
- La verificación final de la etapa corresponde a un agente distinto del implementador (AGENTS.md §Calidad).

**R1 queda entregado. Me detengo aquí y espero la revisión y aprobación de Chris.**