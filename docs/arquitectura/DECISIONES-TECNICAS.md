# Decisiones técnicas (ADR)

Formato: contexto → decisión → alternativas → consecuencias. Estado de cada ADR: **[APROBADO]**, **[PROPUESTA]** o **[PENDIENTE]**. Nuevas decisiones se añaden al final con el siguiente número; nunca se reescriben ADR aprobados: se reemplazan con uno nuevo que los sustituye.

---

### ADR-001 — Stack base: Electron, React, Vite, TypeScript estricto, Node.js, SQLite — **[APROBADO]**
Contexto: app Windows distribuible con navegador integrado, procesos hijos y núcleo TypeScript existente. Alternativas: Tauri (menor consumo, pero sin navegador controlable equivalente y requiere *sidecar* Node), .NET/WinUI (reescritura total del núcleo). Consecuencias: mayor consumo de memoria que Tauri, mitigado con la topología de procesos (ADR-002) y medición desde E1.

### ADR-002 — Topología: main delgado + Core Host en `utilityProcess` + renderer aislado — **[APROBADO 2026-12-09 (D-01), sujeto a validación técnica en R0]**
Contexto: evitar bloqueo de UI, aislar fallos y habilitar un futuro servidor. Alternativas: todo en `main` (más simple, peor aislamiento); Core Host como proceso Node independiente (requiere distribuir Node aparte); worker threads en `main` (plan B). Consecuencias: un salto de IPC adicional (latencia despreciable con `MessagePort`); hay que validar módulos nativos en `utilityProcess` (R0).

### ADR-003 — Monorepo con pnpm workspaces, 1 app + 8 paquetes, sin Turborepo/Nx inicial — **[APROBADO 2026-12-09 (D-02, D-07)]**
Alternativas: npm/yarn workspaces; Nx/Turborepo desde el inicio. Consecuencias: configuración mínima; se añade Turborepo si CI supera ~10 min.

### ADR-004 — Protocolo propio `Studio Protocol` independiente del transporte, validado con Zod — **[PROPUESTA]**
Alternativas: tRPC sobre IPC (acopla a su runtime), `ipcRenderer.invoke` directo (difícil de portar a WebSocket, superficie amplia). Consecuencias: código propio pequeño de RPC/eventos; reutilizable para web, móvil y servidor.

### ADR-005 — Arquitectura hexagonal: `core` depende solo de puertos — **[PROPUESTA]**
Consecuencias: pruebas con dobles, integración gradual del núcleo experimental, portabilidad a servidor. Coste: más interfaces explícitas.

### ADR-006 — SQLite con better-sqlite3 en el Core Host detrás de interfaces — **[APROBADO CONDICIONALMENTE 2026-12-09 (D-03)]**
Condición: validar en R0 compatibilidad con Electron 45, `utilityProcess` y la app empaquetada en Windows, y comparar con `node:sqlite` (ver MODELO-DATOS.md §1). Si falla, ADR nuevo que lo sustituya.
Hechos: `node:sqlite` es *release candidate* desde Node 24.15 (API puede cambiar); better-sqlite3 es madura pero nativa. Consecuencias: necesidad de rebuild/prebuild para Electron; repositorios aíslan el cambio futuro.

### ADR-007 — Agente desacoplado del modelo (`ModelRef` resuelto por Run) — **[PROPUESTA]**
Consecuencias: cambio de modelo sin pérdida de historial; los agentes declaran requisitos de capacidades, no modelos.

### ADR-008 — Solo integraciones oficialmente autorizadas; API keys hasta la beta — **[APROBADO 2026-12-09 (D-05)]**; ampliado por ADR-020
Hechos verificados: Anthropic prohíbe a terceros usar OAuth de planes de consumidor, incluido el Agent SDK con esas credenciales; OpenAI ofrece *Sign in with ChatGPT* con uso del plan a apps de código abierto y a socios comerciales aprobados. Consecuencias: MVP con API keys y servidores compatibles; agentes externos y OAuth oficial de OpenAI evaluados después, con revisión de términos.

### ADR-009 — Context Manager con reserva de salida adaptativa y compactación preventiva no destructiva — **[PROPUESTA]**
Consecuencias: el sistema no depende de configurar `max_tokens` a mano por proveedor; historial original siempre disponible.

### ADR-010 — Empaquetado con electron-builder + NSIS por usuario + electron-updater — **[APROBADO 2026-12-09 (D-06)]**
Alternativas: Forge + Squirrel, MSIX. Consecuencias: requiere firma de código (D-08) para buena experiencia con SmartScreen.

### ADR-011 — Secretos con `safeStorage` (DPAPI) en SQLite; sin keytar — **[PROPUESTA]**; precisado por ADR-019
Contexto: keytar está archivado; `safeStorage` es la API oficial de Electron. Riesgo residual: malware en la misma sesión de usuario. **[PENDIENTE]** confirmar estado de keytar (irrelevante si se adopta este ADR).

### ADR-012 — Plugins ejecutados fuera del Core Host, en proceso aislado — **[PROPUESTA]**
Consecuencias: más complejidad de RPC; a cambio, los plugins no acceden a la base ni a secretos.

### ADR-013 — Conflictos de archivos: ámbitos de escritura + leases + hash en H1 (R6), git worktrees por tarea en H2 (R9) — **[PROPUESTA]**; ajustado en la revisión 3 (antes worktrees en V1)

### ADR-014 — MCP: objetivo especificación 2026-07-28 con compatibilidad 2025-11-25; stdio en la beta (R11), remoto en V1 (R15); sin Sampling/Roots — **[PROPUESTA]**

### ADR-015 — i18n con i18next; temas por *design tokens* CSS definidos por el hilo de diseño — **[PROPUESTA]**

### ADR-016 — Sin telemetría por defecto — **[PROPUESTA]**

### ADR-017 — Identificadores ULID con prefijo de tipo — **[PROPUESTA]**

### ADR-018 — Pruebas: Vitest + Playwright (Electron) + fast-check; suites de contrato compartidas — **[PROPUESTA]**

---

### ADR-019 — SecretBroker en main: `safeStorage` asíncrono, Core Host sin acceso directo — **[PROPUESTA]**
Hechos verificados: `safeStorage` es solo del proceso main; su API síncrona se retira en Electron 46. Decisión: main cifra/descifra con la API asíncrona y atiende al Core Host por un canal privado. Consecuencias: un salto IPC por uso de secreto; el secreto transita en memoria entre procesos propios (nunca al renderer).

### ADR-020 — `ExternalAgentAdapter` separado de `ModelProvider`; autenticación evaluada por combinación agente×modo — **[PROPUESTA]**
Contexto: aprobación de D-05 y requisito de no asumir que ejecutar un CLI oficial autoriza su modo de autenticación. Consecuencias: contrato propio (CONTRATOS-TECNICOS.md §12); implementación en H1 (R4, cliente ACP; ADR-031); SIWC y Claude Code con suscripción solo con autorización explícita del proveedor.

### ADR-021 — Niveles de confianza de ejecución N1/N2/N3 — **[PROPUESTA]**
Contexto: un proceso separado con cwd restringido no es un sandbox. Decisión: clasificar toda ejecución y mostrarlo; N3 (aislamiento real) fuera de la beta. Consecuencias: mensajes de aprobación honestos; riesgos aceptables definidos por fase (SEGURIDAD.md §13).

### ADR-022 — Aprobaciones ligadas a `operationDigest` y diario de operaciones — **[PROPUESTA]**
Consecuencias: una aprobación no se reutiliza para una operación distinta; recuperación segura de operaciones no idempotentes.

### ADR-023 — Terminación de árboles de procesos con Windows Job Objects — **[PROPUESTA]**
Respaldo `taskkill /T` aceptable solo en H1. Implementación a decidir al implementar R3 (básica) y R14 (completa).

### ADR-024 — Ubicaciones de almacenamiento configurables por categoría con migración verificada — **[PROPUESTA]**
Ver ALMACENAMIENTO.md. Modelos externos nunca se mueven ni borran.

### ADR-025 — Roadmap con hitos H1 (MVP técnico interno), H2 (beta distribuible) y V1; Chat, Work y Code como pilares de la beta — **[PROPUESTA]**; sustituye el alcance de D-04 de la revisión 1. **Etapas reorganizadas por ADR-030 (revisión 3)**
Consecuencias: beta más tardía pero representativa del producto; cada pilar en etapas propias (ROADMAP.md).

### ADR-026 — Primer motor administrado: llama-server; Basalt como segundo — **[SUSTITUIDO por ADR-032 (D-13 revisada, 2026-12-10)]**

### ADR-027 — Firma de código preparada por etapas (hook configurable, sin compras) — **[APROBADO 2026-12-09 (D-08)]**

### ADR-028 — Licencia propietaria inicial, con verificación de licencias de dependencias, motores y modelos — **[APROBADO 2026-12-09 (D-10)]**
Consecuencias: lista permitida de licencias en CI; motores y modelos no se redistribuyen; SIWC por vía de código abierto no aplica (PROVEEDORES-Y-MOTORES.md §4.2).

### ADR-029 — Alineación con el núcleo por documentos, sin modificar su código — **[APROBADO 2026-12-09 (D-09)]**

### ADR-030 — Roadmap de la revisión 3: entregas pequeñas y ejecutables; coordinación y agentes externos en H1 — **[APROBADO 2026-12-10 (D-11)]**
Contexto: la visión central (agente principal que planifica, delega, supervisa y audita sobre agentes propios y externos) quedaba en V1; Chris prioriza una app real utilizable cuanto antes y desarrollo incremental.
Decisión: H1 = R0 app que abre → R1 chat utilizable → R2 agentes propios y proyectos → R3 herramientas y aprobaciones → R4 primer agente externo (ACP + OpenCode) → R5 coordinador y delegación → R6 trabajo simultáneo e intervención → R7 auditoría cruzada y segundo agente externo. H2 = R8–R14. V1 = R15–R19. Los spikes separados de R0 se sustituyen por validaciones integradas en la primera app.
Consecuencias: la visión se valida en H1; Work, Code completo, artefactos y distribución esperan a H2; las decisiones no bloqueantes se toman al implementar.

### ADR-031 — Cliente ACP genérico como adaptador principal de agentes externos — **[PROPUESTA]**
Contexto: OpenCode (`opencode acp`), Claude (`claude-agent-acp`), Codex (`codex-acp`) y Gemini CLI hablan ACP v1; OpenCode reutiliza su configuración y credenciales sin que la app las vea.
Decisión: un `AcpAgentAdapter` con perfiles por agente; Codex app-server como adaptador nativo adicional cuando haga falta (`turn/steer`, sandbox). Los adaptadores viven en el módulo `agents/` de `@cas/tools`, junto al ProcessSupervisor que lanza sus procesos (respeta D-02: 8 paquetes); se separará en un paquete propio solo si el código lo justifica.
Consecuencias: añadir un agente ACP es configuración + suite de contrato, no código nuevo; las limitaciones (un prompt por sesión en OpenCode, extensiones en borrador) se declaran como capacidades.

### ADR-032 — Independencia del motor; gestión de motores opcional y sin motor preelegido — **[APROBADO 2026-12-10 (D-13)]**; sustituye ADR-026
Contexto: la app no es un motor de inferencia y debe funcionar sin GPU; Chris pide priorizar la conexión con motores y agentes existentes.
Decisión: los motores se usan como externos (conexión, detección, health, límites) desde R1/R6. La gestión administrada (iniciar/detener) pasa a V1 (R19), opcional, sin elegir llama-server ni Basalt como obligatorio. Sin descargas ni instalación de motores en H1/H2.
Consecuencias: menos alcance en H2; el usuario inicia sus motores; E6 del núcleo deja de estar en el camino crítico.

### ADR-033 — Coordinador configurable, modos manual/supervisado/automático y delegación con `TaskBrief`/`TaskResult` — **[PROPUESTA]**
Decisión: cualquier agente con `canCoordinate` puede coordinar; roles independientes del proveedor; equipos por proyecto y conversación; modo supervisado por defecto; comunicación entre agentes a través del coordinador; contexto compartido explícito; aprobaciones de operaciones siempre humanas (ORQUESTACION-MULTIAGENTE.md, CONTRATOS-TECNICOS.md §17–§19).

### ADR-034 — Base de auditoría del núcleo: copia en `chris-agent-studio\agent-orchestrator` con inventario SHA-256 — **[APROBADO 2026-12-10 (D-15)]**
Decisión: sin ZIP manual; inventario de hashes de la copia; comparación con el original si Chris lo autoriza; la auditoría no modifica la copia (PLAN-INTEGRACION-NUCLEO.md §0, §3).

### ADR-035 — Integración del núcleo E4+E5: portar por componente, no depender del paquete — **[APROBADO 2026-12-10]**
Contexto: auditoría del 2026-12-10 (copia idéntica al original; 144/144 reproducidas con TS 5.9.3 y 7.0.2; sin bloqueantes).
Decisión: cada componente se reutiliza, adapta o reimplementa según la tabla de la auditoría (§6) y se lleva a su paquete en la etapa indicada (R1, R2, R6, R17) con sus pruebas como paridad. `agent-orchestrator/` no entra al monorepo como paquete y queda como referencia hasta R6.
Consecuencias: sin duplicación de funcionalidades; los defectos A-01…A-10 se corrigen en el código portado y en su etapa, sin refactorizar el núcleo por adelantado; las 144 pruebas son la referencia de paridad. Ambas copias del núcleo (original en `D:` y copia local) se conservan intactas y no se modifican ni eliminan; la copia queda excluida del repositorio por `.gitignore`. La versión de TypeScript y la consistencia del lockfile se resuelven en R0. El producto es propietario y respeta las licencias de terceros.

### ADR-036 — Migraciones SQLite embebidas como constantes TypeScript en `@cas/persistence` (R0-D4) — **[APROBADO 2026-12-10 — decisión de implementación R0 no bloqueante, documentada por instrucción de Chris]**
Contexto: R0 requiere «una migración y un dato persistido» (HANDOFF §4.3.5). Las migraciones deben funcionar en desarrollo y en la app empaquetada (asar es un filesystem virtual de solo lectura: leer `.sql` externos en runtime es frágil y exige resolución de rutas adicionales); `@cas/persistence` debe permanecer mínimo y tipado.
Decisión: el SQL de cada migración vive como constantes TypeScript ordenadas en `packages/persistence/src/migrations.ts`; el `Migrator` las aplica de forma idempotente dentro de una transacción y registra la versión en `schema_migrations`. Sin carga de archivos en runtime ni dependencias de migración externas.
Alternativas: archivos `.sql` leídos en runtime (rompe en asar salvo `asarUnpack`, más resolución de rutas); librerías de migración (drizzle/knex: peso innecesario en R0 y dependencias que el allow-list de licencias debería reevaluar).
Consecuencias: migraciones tipadas y empaquetadas con el código; versionado explícito y orden garantizado por el array; pruebas cubren orden e idempotencia (`migrator.test.ts`). Etapas futuras agregan entradas nuevas y nunca editan migraciones ya aplicadas.

### ADR-037 — `casBridge` expone funciones proxyeadas en lugar del `MessagePort` crudo (R0) — **[APROBADO 2026-12-10 — decisión de implementación R0 no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: la arquitectura aprobada (ARQUITECTURA-GENERAL, Transporte Desktop) entrega al renderer un extremo de un `MessageChannelMain` creado por `main`, a través del preload, y SEGURIDAD.md define el preload como «solo `casBridge.connect()`, `platform`, `appVersion`». Validación empírica con Electron 45: `contextBridge.exposeInMainWorld` **no puede pasar un `MessagePort` al main world** (solo funciones, valores primitivos, arrays y objetos anidados; el resto se copia/congela), por lo que exponer el puerto directamente deja el bridge colgado sin error visible. Además, `webContents.postMessage` solo transfiere el puerto si este va exclusivamente en la lista de transferencia (embeberlo produce `An object could not be cloned`); el renderer lo recibe por `event.ports[0]`.
Decisión: el preload conserva el `MessagePort` en su isolated world y expone `window.casBridge` como funciones proxyeadas: `connect(): Promise<void>`, `send(data)`, `onMessage(handler): () => void`, `close()`. El main world nunca recibe el puerto crudo ni `ipcRenderer`. El handshake main→renderer usa `ipcRenderer.invoke(attach)` (interno del preload) + `event.sender.postMessage(canal, null, [port])`. La topología `MessageChannelMain` (R0-D3) y los envelopes del Studio Protocol no cambian.
Consecuencias: conforme a SEGURIDAD.md y ARQUITECTURA-GENERAL (el renderer solo conoce `casBridge`); `StudioTransport` del renderer es un adaptador fino sobre esas cuatro funciones; los fallos del bridge se propagan como errores tipados en vez de colgar; E2E valida la ruta completa renderer→preload→main→core-host→respuesta y la persistencia tras reinicio. Etapas futuras agregan métodos/validaciones sin alterar esta forma de API.

### ADR-038 — Ventana sin marco con `titleBarOverlay` nativo y superficie mínima `casWindow.setTheme` en el preload (R0) — **[APROBADO 2026-12-10 — decisión de implementación R0 no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: el diseño V2.2 aprobado (DESIGN-SYSTEM §13/§14 y prototipo `claude-v2.html`) especifica ventana sin marco nativo (`frame: false`, `titleBarStyle: 'hidden'`) con cabecera propia de 46 px y los controles nativos de ventana (minimizar/maximizar/cerrar) en la región derecha. ARQUITECTURA-GENERAL asigna las ventanas al proceso `main`; el renderer no puede tocar el chrome nativo sin acceso a Node (prohibido por SEGURIDAD.md). La letra de SEGURIDAD.md define el preload como «solo `casBridge.connect()`, `platform`, `appVersion`», por lo que cualquier superficie adicional exige ADR.
Decisión: `main` crea la ventana con `frame: false`, `titleBarStyle: 'hidden'`, `titleBarOverlay: { height: 46, color, symbolColor }` y `backgroundColor` por tema. Las regiones `.tb` (header) y `.sb-head` (cabecera del sidebar) son arrastrables (`-webkit-app-region: drag`) con sus botones `no-drag`. Se añade el canal IPC `cas:window-set-chrome` (`WINDOW_SET_CHROME_CHANNEL` en `shared/ports.ts`): `main` valida la preferencia con `settingsValueSchemas.theme`, re-aplica `setTitleBarOverlay`/`setBackgroundColor` y, con preferencia `auto`, escucha `nativeTheme.on('updated')`. El preload expone una segunda superficie mínima: `window.casWindow.setTheme(preference): Promise<void>` (una sola función; el valor se revalida en `main`). `casBridge` no cambia. La resolución de tema (light/dark/auto → paleta efectiva) vive en el renderer usando los tokens de `@cas/ui` como única fuente de verdad; `main` mantiene constantes de paleta locales para el chrome nativo (no arrastra i18next/React al bundle del main) con paridad garantizada por pruebas (`chrome.test.ts` compara contra `LIGHT_PALETTE`/`DARK_PALETTE` de `@cas/ui`).
Alternativas: controles de ventana HTML propios (requiere API de minimize/maximize/close en el preload — más superficie expuesta, y DESIGN-SYSTEM prefiere los controles nativos); exponer `ipcRenderer` al renderer (incompatible con SEGURIDAD.md); `titleBarStyle: 'hiddenInset'` (solo macOS).
Consecuencias: la desviación de la letra de SEGURIDAD.md queda registrada aquí (superficie `casWindow` mínima, una función, valores validados en `main`, sin Node en el renderer); reversible (restaurar el marco nativo no toca el Studio Protocol ni el bridge); el tema de los controles nativos sigue el tema de la app incluida la preferencia `auto`; el E2E valida que el toggle de tema persiste (`settings.set theme=dark`) y que la chrome se recolorea tras reinicio. Enmienda (2026-12-10, R0-UX): el control de tema se trasladó del encabezado a Settings → Apariencia; el mecanismo (`settings.set theme`, `casWindow.setTheme`, sincronización del chrome nativo) y esta decisión no cambian; el E2E y `verify:packaged` validan el nuevo flujo (ver `docs/desarrollo/R0-UX.md`).

### ADR-039 — Zoom de aplicación: canal IPC `cas:window-set-zoom` y superficie mínima `casWindow.setZoom` en el preload (R0-UX.2) — **[APROBADO 2026-12-10 — decisión de implementación no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: R0-UX.2 añade preferencia de zoom de aplicación (preset 80–150 %) que debe persistir (`settings.set zoom`) y aplicarse al arrancar. El zoom de página (`webContents.setZoomFactor`) vive en el proceso `main` (ARQUITECTURA-GENERAL: ventanas y `webContents` son del main); el renderer no puede aplicarlo sin acceso a Node (prohibido por SEGURIDAD.md). El mismo patrón que ADR-038 (`casWindow.setTheme`) ya estaba aprobado para controles que el renderer no puede tocar directamente.
Decisión: se añade el canal IPC `cas:window-set-zoom` (`WINDOW_SET_ZOOM_CHANNEL` en `shared/ports.ts`): el renderer propone un preset documentado en percent; `main` lo revalida contra el esquema del protocolo (`settingsValueSchemas.zoom` vía `resolveZoomFactor` en `main/zoom.ts`, testeado) y aplica `webContents.setZoomFactor(factor)` a la ventana principal. El preload añade una segunda función a la superficie mínima existente: `window.casWindow.setZoom(percent): Promise<void>`. `casBridge` (Studio Protocol) no cambia. El valor persistido se re-aplica en el arranque del renderer (efecto sobre `appearance.zoom`). Los presets viven en el contrato (`ZOOM_LEVELS` en `@cas/protocol`); los atajos Ctrl+= / Ctrl+- / Ctrl+0 son del renderer y recorren los presets con clamp.
Alternativas: zoom vía CSS `transform: scale` (rompe layout/foco/scroll; no es zoom de aplicación); `webContents.setVisualZoomLevelLevels` (zoom visual de Chromium, distinto del factor de página y menos predecible entre DPI); exponer `ipcRenderer` o Node al renderer (incompatible con SEGURIDAD.md).
Consecuencias: misma forma que ADR-038 (superficie mínima, valores revalidados en `main`, sin Node en el renderer); reversible; el zoom escala todo el `webContents` (texto, iconos, controles y espaciado) mientras los controles nativos de `titleBarOverlay` los dibuja Windows y no se ven afectados; verificado en la app empaquetada con arnés CDP (factor medido = baseline/1.25 a 125 %, persistencia tras recarga y tras reinicio real) y por E2E/unit tests (ver `docs/desarrollo/R0-UX-2.md`).

### ADR-040 — Validación del emisor en todo límite IPC y propagación de desconexión del Core Host (R1, hallazgos H01/H03) — **[APROBADO 2026-12-10 — criterios adicionales de aceptación de R1 incorporados por instrucción de Chris]**
Contexto: la revisión independiente de R0 (hallazgos H01 y H03) detectó que (a) `ELECTRON_RENDERER_URL` podía fijar el Renderer también empaquetado y los handlers de attach/tema/zoom no verificaban el documento emisor, y (b) la caída del Core Host podía dejar solicitudes pendientes y al Renderer esperando indefinidamente sin ningún estado recuperable.
Decisión: (1) el Renderer empaquetado queda fijado al origen autorizado `app://local`; la URL del servidor Vite solo se honra en desarrollo (`app.isPackaged`); un módulo puro `main/ipc-auth.ts` (`validateIpcSender`) valida en cada handler IPC (`cas:bridge-attach`, `cas:window-set-chrome`, `cas:window-set-zoom`) la identidad del `webContents`, el marco principal y la URL autorizada del documento emisor; los puertos del bridge se revocan al morir el documento autorizado (`did-start-loading`, `render-process-gone`). (2) `main` propaga la muerte del Core Host por el canal `cas:bridge-disconnected` (`BRIDGE_DISCONNECT_CHANNEL`): el preload invalida la sesión (cierra el puerto, rechaza un handshake pendiente y notifica a `casBridge.onDisconnected(reason)`), `StudioClient.dispose(reason)` rechaza las solicitudes RPC pendientes con `E_TRANSPORT` y el Renderer muestra un panel de error recuperable con reconexión explícita (`bootNonce`); la reconexión solo repite lecturas (arranque: `app.info`, `settings.get`), nunca escrituras de resultado desconocido. El handshake del bridge queda acotado (15 s en el preload) y las esperas RPC también (`DEFAULT_REQUEST_TIMEOUT_MS` = 60 s en `@cas/protocol`).
Alternativas: validar solo en el handler de attach (deja los demás canales IPC sin garantía); reconexión automática con replay de solicitudes (repite escrituras de resultado desconocido — prohibido por MODELO-DATOS §10/SEGURIDAD T14); matar el Renderer ante la caída del Core Host (pierde el estado de la conversación, innecesario).
Consecuencias: superficie del preload alineada con ADR-037/038/039 más `casBridge.onDisconnected` (notificación, sin capacidad de acción); SEGURIDAD.md y AGENTS.md actualizados en el mismo cambio; pruebas negativas de autorización (`ipc-auth.test.ts`), de limpieza de pendientes (`client.test.ts`, H06) y E2E de recuperación (`e2e/core-host-recovery.test.ts`: caída en el arranque, caída con solicitud en curso y runs interrumpidos tras la reconexión).

### ADR-041 — Excepción acotada `clipboard-sanitized-write` en `setPermissionRequestHandler` (R1, botón «Copiar» de mensajes) — **[APROBADO 2026-12-10 — decisión de implementación no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: el botón «Copiar» de los mensajes (UX aprobada de R1: i18n `copyMessage`/`copied`, prueba unitaria con clipboard stubbeado) usa `navigator.clipboard.writeText` en el renderer. La política de R0 (`setPermissionRequestHandler` deniega todo, SEGURIDAD.md §4) hace que Chromium rechace en silencio esa solicitud de permiso: el botón nunca muestra «Copiado» en la app real. El defecto lo encontró el arnés CDP de R1 (clic de confianza vía CDP con la ventana enfocada: sin la excepción, `writeText` se rechaza y el feedback no aparece).
Decisión: el handler de solicitudes de permiso deniega todo salvo `clipboard-sanitized-write`; la lectura del portapapeles (`clipboard-read`) y cualquier otro permiso siguen denegados. No se amplía la superficie del preload ni se expone Node o el `clipboard` de `main` al renderer.
Alternativas: exponer un `copy` vía preload/`casWindow` (amplía la superficie mínima del preload, IPC + contrato + pruebas nuevas para una conveniencia); `document.execCommand('copy')` (deprecado, depende de selección de texto y activation frágil); dejar el botón sin feedback (inaceptable: la UX aprobada promete «Copiado»).
Consecuencias: SEGURIDAD.md §4 actualizado en el mismo cambio; evidencia: arnés CDP de R1 (feedback «Copiado» con clic de confianza sobre la app compilada). Ninguna prueba asertaba la denegación en bloque, así que la suite existente no cambia. Riesgo residual aceptado: un renderer comprometido podría escribir (no leer) en el portapapeles; impacto bajo y acotado, consistente con la postura de denegar todo lo demás.

### ADR-042 — Identidad de sesión de transporte y recuperación en la reconexión (R1-UX.1, auditoría Codex, cierre de H03) — **[APROBADO 2026-12-10 — decisión de implementación no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: la auditoría independiente de R1 (AUDITORIA-R1-2026-12-10.md, hallazgo P2 «H03 permite reintento contra un puerto que Main sigue considerando ocupado») detectó que el preload cerraba su extremo (`close()`/`invalidateBridge()`) sin avisar a `main`, que no cerraba explícitamente su propio extremo al disposear y que un attach posterior encontraba `rendererPort !== null` y retornaba sin transferir puerto: la reconexión contra un Core Host vivo pero con la sesión muerta entraba en timeout (15 s) de forma perpetua. Con un hijo vivo pero bloqueado (bucle de eventos sin respuesta), `startCoreHost` retornaba temprano y la reconexión tampoco podía reiniciarlo.
Decisión: cada attach autorizado instala una sesión de transporte nueva con identidad propia (`main/transport-session.ts`, módulo puro unit-testeable como `ipc-auth.ts`): el puerto se publica con su `{ sessionId }` (`BridgePortData`); el preload devuelve el token en un desenganche fire-and-forget (`cas:bridge-detach`) y `main` libera la sesión solo con token coincidente (validando además el emisor, H01); `disposeRendererPort` cierra explícitamente el extremo viejo; un attach reemplaza siempre el canal anterior (nunca retorna temprano) y su generación supersede attaches solapados. La reconexión sondea la viabilidad del hijo vivo por el canal de control (`ping`/`pong` utilityProcess↔parentPort, cota 5 s ≪ 15 s del handshake): sin respuesta, `main` reinicia el proceso que él lanzó (desenchufando antes su listener de `exit`: una muerte planeada nunca anuncia desconexión); `reattachDepth` evita que una muerte durante la recuperación emita el aviso de desconexión que invalidaría la sesión en reconstrucción. La reconexión sigue repitiendo solo lecturas (ADR-040); el hijo sano sobrevive al desenganche del renderer para una reconexión rápida. Seam dev-only `CAS_CORE_HOST_ENTRY` para el E2E del hijo bloqueado (jamás empaquetado).
Alternativas: avisar la muerte del preload por el propio bridge (imposible: el puerto ya está muerto); reiniciar el hijo en cada desenganche (pierde el estado en memoria de un hijo sano y encarece la reconexión); sonda por el bridge (contaminaría el protocolo Studio Protocol con mensajes que no son envelopes).
Consecuencias: superficie IPC +1 (`cas:bridge-detach`, validada como el resto, ADR-040); `casBridge` sin cambios (renderer intacto); pruebas: `transport-session.test.ts` (7), E2E «transport session recovery» (reemplazo de canal con hijo vivo; hijo vivo sin respuesta reiniciado con contador de forks y log de métodos — sin escrituras repetidas). El informe de auditoría queda superado en este punto por la implementación.

### ADR-043 — Sonda de disponibilidad del binding SQLite y seam de verificación `CAS_SQL_BACKEND` (R1-UX.1, auditoría Codex, H05) — **[APROBADO 2026-12-10 — decisión de implementación no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: la auditoría detectó que better-sqlite3 resuelve el addon nativo dentro del constructor (`getBinding`), de modo que la importación del módulo prueba nada: con un binario ausente/corrupto el fallo aparece en `new BetterSqlite3(...)`, la factoría lo clasificaba como «failed to initialize the database» y el modo `auto` no hacía fallback — la app podía quedar sin iniciar aunque `node:sqlite` estuviera disponible. A la inversa, un fallo real de apertura (archivo corrupto, permisos) no debe enmascararse con el fallback.
Decisión: `probeBetterSqlite3Binding()` (BD en memoria desechable) prueba la carga efectiva del binding sin tocar la base objetivo; la factoría lo ejecuta tras la importación: fallo de importación o de sonda = problema de disponibilidad (único caso con fallback en `auto`; petición explícita = «backend is unavailable»), fallo del constructor sobre la ruta real = error de almacenamiento que se propaga verbatim. Seam de soporte/verificación `CAS_SQL_BACKEND` (`better-sqlite3` | `node-sqlite`) en el Core Host: valores ausentes/inválidos conservan `auto` (ADR-003/ADR-006); permite verificar `node:sqlite` dentro del Electron empaquetado (fase dedicada en `verify-packaged.mjs`: ready + `studio.db` creado), ya que `auto` siempre prefiere el addon.
Alternativas: sonda por importación estática (no distingue binding roto — el hallazgo original); abrir la base real como sonda (confundiría fallo de apertura con fallo de binding y enmascararía errores de almacenamiento); corromper el addon en la copia empaquetada para verificar (invasivo y frágil frente al seam).
Consecuencias: clasificación H05 ahora distinguible y probada (`factory-binding-fallback.test.ts`: binding roto con importación sana → fallback; `factory-init-error.test.ts`: binding sano con apertura fallida → se propaga); `verify-packaged.mjs` +2 comprobaciones; ninguna ampliación de la superficie de seguridad (el seam fija un backend legítimo, no omite validaciones).

### ADR-044 — Plazos y límites del transporte de inferencia en los adaptadores de proveedor (R1-UX.1, auditoría Codex) — **[APROBADO 2026-12-10 — decisión de implementación no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: la auditoría detectó que «el Run solo suministra al proveedor su señal de cancelación, sin un plazo de espera inicial o de inactividad. Un servidor que deja la conexión abierta puede mantener ocupado el hilo hasta que se cancele manualmente»; además el despacho de respuestas se guía por presencia de body (todo JSON normal acababa en el parser SSE), los errores SSE compatibles sin `choices`/`usage` se ignoraban (posible «éxito vacío» tras `[DONE]`) y ni frames ni cuerpos tenían cota de tamaño.
Decisión: los plazos viven en cada adaptador (`TransportTimeouts`, opción `timeouts`): conexión 30 s, primer evento 300 s e inactividad 180 s — deliberadamente generosos porque «los modelos locales pueden tener tiempos de prefill elevados con contextos extensos»; acotan el silencio patológico, no la generación lenta pero sana. Un `StreamWatchdog` combina la señal del cliente con los plazos: el abort del cliente propaga y cancela plazos (siempre gana la clasificación `CANCELLED`); un plazo disparado aborta el transporte y produce `TIMEOUT` (retryable, mensaje CAS generado por fase) — el Run falla y nunca persiste éxito. Dispatch por `Content-Type` (`selectResponseFormat`): `event-stream`→SSE, `json`→ruta JSON acotada (`readJsonCapped`, 16 MiB), otros tipos→`PROVIDER_UNAVAILABLE`; sin `Content-Type` se conserva la conducta heredada (presencia de body) para servidores locales sin headers. Errores SSE/JSON se tipan solo por campos de protocolo (`mapProtocolError`); el texto remoto nunca se lee ni publica (ADR de P1(b)). Frames SSE acotados a 1 MiB (`MAX_SSE_FRAME_CHARS`). Todo exito libera el reader (`finally` + `dispose()`), y la prueba de regresión exige servidor simulado real (`node:http`) sobre el adaptador real de `fetch`: JSON, error SSE + `[DONE]`, EOF prematuro, frame excesivo con conexión liberada, plazos por fase sin evento `stop` y cancelación del cliente como `CANCELLED`.
Alternativas: plazos en el runtime (contaminaría `@cas/core` con política de transporte y dificultaría overrides por proveedor); un solo timeout global de Run (imposible de acertar: prefill local de minutos vs inactividad de segundos); dejar el despacho por presencia de body (conserva el defecto de la auditoría); leer el body de error completo para clasificar (sin cota, buffer ilegítimo).
Consecuencias: `pnpm check` verde (64 archivos, 669 pasan, 1 skip); +43 pruebas nuevas en `@cas/providers` (timeouts 9, sse 4, http 8, errors 6, openai-compatible 7, transporte-robustez 9); el runtime no cambia (la señal del Run sigue siendo la única entrada de cancelación); riesgo residual aceptado: un proveedor sano pero extremadamente lento (>300 s al primer evento) se interrumpirá — configurable por opción `timeouts` si un perfil lo requiere.

### ADR-045 — Correcciones funcionales de R1-UX.1: generación detenida, modelo persistente y navegación activa (R1-UX1-D7/D8/D9) — **[APROBADO 2026-12-10 — decisión de implementación no bloqueante, dentro del alcance de autonomía autorizado por Chris]**
Contexto: las pruebas manuales con Basalt (Qwen4) detuvieron correctamente la inferencia, pero el texto parcial y el aviso de detención desaparecían del historial. Esas pruebas y la auditoría dejaron además dos defectos de usabilidad: la selección de modelo no sobrevivía al reinicio y no se podía navegar entre conversaciones con una generación activa sin perder la identidad del Run.
Decisión (R1-UX1-D7, enmienda de R1-D6): el parcial producido antes de un stop se persiste como mensaje assistant `status: 'cancelled'` (migración `0005_r1_message_status`; `tokenCount: null`) y queda en el historial visual con insignia «Generación detenida» (`stopped-${id}`, i18n `generationStopped`); `contextMessages()` lo excluye del contexto de inferencia y nunca se convierte en respuesta completa exitosa; un parcial vacío no escribe mensaje. En A.2 toda cancelación conserva una indicación histórica derivada del Run cancelado y su `triggerMessageId`. El marcador visual no se incorpora al contexto ni crea una respuesta vacía.
- R1-UX1-D8: la última selección global válida de modelo se persiste en la clave de ajustes `selectedModel` (`modelRefSchema`); al arrancar se restaura solo si el proveedor sigue habilitado y el modelo continúa disponible — si no, el compositor la marca inutilizable (`cmp-model` `'-1'`, envío deshabilitado) en lugar de cambiarla en silencio. `SettingsRepository` es genérico por clave: sin migración SQL.
- R1-UX1-D9: caché global de Runs activos por hilo (`renderer/src/live-runs.ts`, reductor puro `applyLiveRunEvent` validado con Zod) para que ChatView recupere identidad del Run, texto parcial, streaming y control de parada al navegar; la identidad de la conversación activa (`allThreads`) queda separada del filtrado del buscador; las respuestas terminales rápidas que carrera el fetch de montaje se reconcilian con `reloadMessages()`; la caché se limpia en desconexión/reconexión (el estado se re-lee de persistencia).
Alternativas: persistir el parcial como mensaje `complete` (convertiría una cancelación en éxito y violaría R1-D6); solo aviso transitorio sin persistencia (repetiría el defecto observado con Basalt); restaurar el modelo por orden del catálogo tras el reinicio (cambiaría la selección del usuario en silencio); Run vivo por instancia de ChatView (perdería identidad al navegar y arriesgaría mezclar respuestas entre conversaciones).
Consecuencias: `messages` +1 columna (`status TEXT NOT NULL DEFAULT 'complete'`, compatible con BD existentes); `messageDtoSchema.status` obligatorio (todo dato que cruza procesos queda tipado); protocolo/persistencia/runtime/renderer cubiertos por pruebas (runtime 37, ChatView 30, live-runs 3, methods 12, settings-repository 7, conversation-repositories 24, migrations-r1 5); E2E de conversación reescrito para validar el ciclo completo stop → nuevo envío → navegación → reinicio; `pnpm check` verde (65 archivos, 684 pasan, 1 skip).

### ADR-046 — Consolidación técnica R1-UX.1 A.2

- El vínculo de credenciales comprueba la revisión vigente después del cifrado asíncrono dentro de la transacción. Las actualizaciones de proveedor avanzan esa revisión de manera monótona, se invalidan adaptadores en caché y se valida la revisión antes de admitir un Run. Un Run que ya inició conserva su destino original.
- Una excepción arbitraria del transporte o de almacenamiento no se usa como texto de usuario. Los límites RPC descartan detalles de errores internos, la finalización conserva códigos con mensajes propios y el logger registra operación e identificadores.
- El attach IPC correlaciona intento del preload, generación del documento, sonda del hijo y sesión del puerto. Un puerto tardío se cierra. La desconexión identifica la sesión y el reemplazo se limita al hijo que posee Main.
- Un Run cuya compensación no pudo persistirse se anuncia como no confirmado. La interfaz puede reconciliar el Run y sus pasos con el comando de detención existente, sin reinvocar el proveedor. La lectura de conversación incluye snapshot activo y marcadores derivados para cancelaciones vacías.
- OpenAI Responses requiere el terminal de su protocolo. Anthropic termina en message_stop. OpenAI-compatible acepta finish_reason y conserva hasta 2 s para usage tardío; DONE sin finish_reason requiere salida previa. Las excepciones de protocolo producen estados tipados.
- Límites de inferencia: 30 s hasta encabezados, 300 s de prefill sin primer fragmento útil, 180 s sin nuevo texto o razonamiento y 6 h de transporte total. Los heartbeats no cuentan como progreso. Límite de 8 Mi caracteres UTF-16 acumulados de salida SSE, 1 Mi caracteres por frame y 16 Mi caracteres por cuerpo JSON (4 Ki caracteres para clasificar error HTTP). Los límites de transporte no restringen la ventana de contexto de 196.608 tokens ni se aplican a futuras tareas de agente. La estimación y reserva de tokens siguen en R1; la compactación queda en R2. Los tiempos de fase siguen admitiendo ajuste por adaptador.

### ADR-047 — Selector de carpetas de proyecto a través de `main` (R2-D7)

Contexto: RF-PROJ-02 permite vincular carpetas. Una ruta enviada por el renderer permitiría a contenido comprometido conceder cualquier carpeta.
Decisión: el Core Host pide el diálogo nativo a `main` por el canal de control (`pick-folder` / `folder-picked`); `main` abre `dialog.showOpenDialog`. El Core Host canoniza la ruta (`realpath`) y solo acepta en `projects.addFolder` rutas devueltas por ese diálogo en la sesión actual (`PERMISSION_DENIED` en otro caso). El preload no cambia.
Consecuencias: no se pueden vincular carpetas escribiendo la ruta. En R2 la concesión solo se registra (acceso de lectura); su aplicación llega con las herramientas y `PolicyEngine` (R3). Endurecido en ADR-051.

### ADR-048 — Context Manager de R2 (R2-D1…D6)

Decisión: implementación propia en `@cas/core/context`, adaptada de E5 sin sus defectos auditados (A-02, A-03, A-04, A-07, A-08). Compacta cuando `entrada estimada + reserva de salida > 80 %` de la ventana (sustituye el «75 % del presupuesto» de `CONTEXTO-Y-MEMORIA.md` §4, según R1-D10). Margen `max(256, 3 %)`, heurística inflada un 10 %. Con ventana desconocida no hay compactación preventiva; ante `CONTEXT_OVERFLOW` se compacta una vez y se reintenta. El historial nunca se modifica: la tabla `compactions` registra el rango cubierto por id de mensaje. Las decisiones y restricciones extraídas en conversaciones de proyecto quedan como memoria `suggested` hasta que el usuario las aprueba.
Consecuencias: el umbral y la reserva no son todavía configurables desde la interfaz. El resumen puede usar hasta 8.192 tokens de salida (o un cuarto de la ventana), porque en los modelos con razonamiento ese texto cuenta dentro del límite. La compactación manual espera hasta 30 minutos, no los 60 s por defecto de una llamada.

### ADR-049 — Documentación del proyecto como texto propio de la aplicación (RF-PROJ-10)

Decisión: en R2 un documento de proyecto es un título y un texto Markdown (hasta 200.000 caracteres) guardados en `project_docs`, que se crean, editan y eliminan desde el detalle del proyecto. No se leen archivos del disco ni se envían al modelo.
Motivo: leer archivos es R3. Enviar los documentos al modelo no está especificado y consumiría presupuesto de contexto sin que el usuario lo controle.
Consecuencias: se desvía de `path_or_blob, kind` de `MODELO-DATOS.md`; vincular archivos y usar los documentos como contexto quedan para cuando existan las herramientas.

### ADR-050 — Rechazo persistente de memorias sugeridas (cierre R2, H2)

Decisión: rechazar una sugerencia (`memory.delete` con `reject: true`, solo válido para `status='suggested'`) la elimina y registra su contenido normalizado en `memory_rejections` por ámbito y proyecto; el Core Host no vuelve a proponer ese contenido en compactaciones posteriores, tampoco tras reiniciar. Eliminar una memoria activa no deja rechazo. Agregar ese contenido de forma explícita levanta el rechazo.
Consecuencias: el rechazo no es memoria ni entra al contexto. La normalización es textual (mayúsculas y espacios), no semántica: un resumen que reformule la idea puede volver a proponerla.

### ADR-051 — Carpetas de proyecto: solo lectura en R2 y autorización de un solo uso (cierre R2, H3)

Decisión: el Core Host fija el acceso en `read`; `projects.addFolder` ya no acepta `access` (el esquema estricto lo rechaza) y volver a asociar una ruta no eleva su acceso. La elección del diálogo (`PickedFolders`) queda ligada a la ruta canónica y a la identidad del directorio (volumen e id de archivo), caduca a los 10 minutos, se gasta al asociar y se rechaza con `PERMISSION_DENIED` si la ruta enviada no es exactamente la canónica elegida (un enlace simbólico o una junction no sirve) o si el directorio se reemplazó entre la elección y la asociación. La migración 0010 normaliza a `read` lo ya registrado.
Garantía para R3: asociar una carpeta a un proyecto **no autoriza** ninguna operación de herramientas. El acceso de escritura, y cualquier lectura por herramienta, se decide en `PolicyEngine` con aprobación del usuario ligada a la operación; ningún resumen, memoria ni respuesta del modelo concede permisos.
Límite conocido: la comprobación de identidad cubre el intervalo entre elección y asociación; las herramientas de R3 deberán volver a canonizar y validar la ruta en cada operación.

### ADR-052 — Los resúmenes del modelo son datos, no instrucciones (cierre R2, H5.1 y H5.2)

Decisión: el mensaje de sistema contiene solo lo que escribe el usuario (instrucciones globales, del agente y del proyecto, y memoria aprobada). El resumen de compactación, que escribe un modelo, viaja como contexto de referencia delimitado (`<conversation_summary>`) dentro del primer mensaje de usuario, con una advertencia de que no es instrucción ni concede permisos; no puede cerrar su propio delimitador. El resumen sigue persistiendo, y la recuperación y el historial original no cambian. El resumidor recibe la orden de tratar la transcripción como datos. La memoria fijada siempre se envía y se cuenta antes que el resto; la memoria no fijada recibe solo lo que queda de la ventana. Si instrucciones y memoria fijada no dejan sitio, la solicitud falla con `CONTEXT_OVERFLOW` y un mensaje que las nombra (`details.cause = 'fixed_context'`), sin compactar en vano y sin descartar memoria.
Consecuencias y límites: es una mitigación, no una garantía: un modelo puede dejarse influir por texto del resumen. Por eso la seguridad no depende de él: los permisos se aplican en `PolicyEngine`.

### ADR-053 — Panel «Contexto y uso» compacto y detallado (UX08)

Decisión: el plan de contexto (`context.get`) añade `compactionThresholdPercent` (80 %, o `null` sin ventana declarada) y `lastCompactionAt`, ambos aditivos con valor por defecto `null`. El panel los muestra junto al desglose; la frescura de las cifras se toma del momento en que el renderer leyó la respuesta. No cambia el algoritmo de compactación ni se inventan cifras: sin datos de precio el costo es «—».
Consecuencias: ajustar el umbral y las reservas desde el panel sigue deshabilitado («Ajustar presupuesto» es un control marcado como próximo).

### ADR-054 — Paquete `@cas/tools` y composición de herramientas (R3)

Decisión: las herramientas nativas (archivos, búsqueda, terminal), `PathGuard`, el clasificador de comandos, `ProcessSupervisor` y los puntos de control viven en `packages/tools` (puede usar E/S de Node). El `ToolHost`, el `PolicyEngine`, las reglas de permiso, el enmarcado de resultados y los puertos viven en `@cas/core` sin E/S: reciben las herramientas por inyección (`ToolDefinition`). `apps/desktop/src/core-host/tools-service.ts` es la raíz de composición. Los contratos (`ToolDefinition`, DTOs, métodos, esquemas Zod) están en `@cas/protocol`.
Consecuencias: `@cas/core` sigue sin importar `electron` ni módulos de E/S; `pnpm deps:check` lo verifica.

### ADR-055 — Autorización: política por defecto «preguntar», reglas solo del usuario (R3)

Decisión: `evaluatePolicy` devuelve `deny` si no hay carpeta concedida vigente, la ruta sale de ella o se necesita escritura sobre una carpeta de solo lectura; `ask` por defecto (incluso lecturas) y para operaciones sensibles; `allow` solo si existe una regla creada por el usuario (de sesión en memoria por conversación, o «siempre» persistida por proyecto). Asociar una carpeta a un proyecto concede lectura, no operaciones. Las reglas las crea únicamente el Core Host a partir del `rulePattern` de la propia aprobación; el renderer envía solo `approvalId` y la decisión (esquemas `.strict()`). Las operaciones sensibles, los comandos destructivos y las que no son de solo lectura sobre N2 no admiten regla persistente.
Consecuencias: ninguna salida del modelo, memoria, resumen o archivo puede conceder permisos.

### ADR-056 — Aprobación ligada a `operationDigest`, de un solo uso (R3)

Decisión: `operationDigest = sha256(canonicalJson({tool, version, trust, operation}))`. Una aprobación `allow_once` vale solo para ese digest, expira a los 10 minutos y se consume de forma atómica. Tras la aprobación y justo antes de ejecutar, el `ToolHost` vuelve a preparar la operación y a evaluar la política; si el digest cambió (archivo modificado, ruta que ahora resuelve a otro destino) la operación se rechaza con `OPERATION_CHANGED`.
Consecuencias: no hay reutilización de aprobaciones; la ventana TOCTOU residual se documenta en SEGURIDAD §5.

### ADR-057 — Diario de operaciones y recuperación (R3)

Decisión: cada llamada escribe una fila de intención antes de ejecutar y una de resultado después (`tool_journal`). Es «incierta» si hay intención sin resultado o resultado `unknown`. Solo las N1 se reconcilian (hash del archivo); una N2 interrumpida nunca se adivina: queda `failed`/incierta y se muestra al usuario para resolverla. Al arrancar: aprobaciones pendientes → canceladas, llamadas pendientes → canceladas, en ejecución → `unknown`.

### ADR-058 — Puntos de control antes de escribir (R3)

Decisión: cada escritura de la herramienta de archivos guarda antes una instantánea de los archivos afectados (modo `files`); el terminal que puede modificar guarda una de la carpeta (modo `folder`). Límites: 5.000 archivos, 200 MB, 20 MB por archivo; retención de 50 por proyecto. Si no se puede crear el punto de control, la escritura se rechaza. La restauración es una operación explícita del usuario y se audita.
Consecuencias: el punto de control es parcial en carpetas grandes (se informa con la advertencia `checkpoint_partial`).

### ADR-059 — Terminal N2 sin contención (R3)

Decisión: `terminal.run` es N2: corre con los permisos completos del usuario, sin aislamiento de sistema de archivos ni de red. Restringir el directorio de trabajo a una carpeta concedida **no** es un sandbox y la interfaz lo dice. Se lanza con `ProcessSupervisor` (tiempo máximo 120 s por defecto, 600 s tope, salida capturada ≤ 1 MB, concurrencia 4, cancelación con `taskkill /T /F` sobre el árbol que la app lanzó). Nunca se detienen procesos que la app no lanzó. No hay Job Objects en R3 (PV-16 parcial): si el Core Host muere, el árbol puede sobrevivir.

### ADR-060 — Búsqueda de texto en JavaScript (cierra PV-12)

Decisión: `fs.search` es una búsqueda literal en JavaScript sobre el árbol validado por `PathGuard` (archivos ≤ 1 MB, binarios omitidos, límites de resultados). No se empaqueta ripgrep. Consecuencias: sin expresiones regulares en R3; menos rendimiento en árboles enormes.

### ADR-061 — Capacidad de herramientas por modelo (R3)

Decisión: un modelo recibe herramientas solo si `toolCallingSupport` lo permite: ajuste del usuario → capacidades declaradas → proveedores `openai`/`anthropic` → si no, `unknown` y no se ofrecen hasta que el usuario lo active por modelo (`models.setToolCalling`). Una llamada de un modelo al que no se ofrecieron herramientas se ignora.

### ADR-062 — Resultados de herramientas como datos no confiables (R3)

Decisión: el resultado se entrega al modelo entre `<<tool-result TOKEN tool=… status=…>>` y `<<end-tool-result TOKEN>>` con un token aleatorio de 24 hex por llamada, tope de 24.000 caracteres (se guarda ≤ 8.000), y el prompt de sistema declara que su contenido es dato. Es una mitigación, no una garantía; la seguridad no depende de ella (ADR-055).

### ADR-063 — Confirmación nativa para elevar a escritura (R3)

Decisión: subir una carpeta de proyecto de lectura a escritura exige un diálogo nativo de `main` (canal de control del Core Host: `confirm-write-access` / `write-access-confirmed`); bajar a lectura no. El renderer no puede omitirlo. El preload no gana superficies.

### ADR-064 — Bucle de herramientas dentro de la ejecución (R3)

Decisión: `ConversationRuntime` itera hasta `MAX_TOOL_ROUNDS = 25` rondas y `MAX_TOOL_CALLS_PER_ROUND = 8`, con guarda de contexto al 95 % de la ventana. Los mensajes de herramienta viven solo durante la ejecución; la tabla `tool_calls` es la auditoría. La cancelación (`AbortSignal`) llega a la herramienta y al proceso hijo.

### ADR-065 — Transcripción persistida como parte del historial (R3.1)

Estado: **aprobado** (2026-12-11), implementado en E2. Sustituye la regla de ADR-064 de que los mensajes de herramienta viven solo durante la ejecución.

Decisión: lo que el modelo produce y recibe en una ejecución (turnos, llamadas y resultados enmarcados) se guarda en SQLite local (`run_entries`), sin cifrado adicional, y forma parte del historial. Nunca se guardan credenciales, cabeceras ni cuerpos HTTP sin sanitizar. Borrar la conversación elimina sus filas de forma explícita (el borrado lógico no dispara cascadas y no garantiza eliminación física). Aislamiento: los resultados solo se reenvían dentro del mismo proyecto y agente y con la carpeta todavía concedida; si no, se sustituyen por una línea del host que mantiene los pares válidos. Las compactaciones de otro ámbito se ignoran. Antes de la migración se crea una copia consistente y verificada de la base; si falla, no se migra. Detalle: R3.1-DISENO.md §0 bis (B, C, D).

### ADR-066 — Sin límite visible de pasos; fusible y detección de bucles (R3.1)

Estado: **aprobado**, implementado en E3. No hay límite de rondas. Fusible interno de 500 inferencias por tramo (desde el envío o la última continuación), que cuenta cada llamada al modelo, incluidos el intento rechazado por desborde, su reintento y los resúmenes; no es configurable ni se muestra. Bucles: misma llamada con el mismo resultado sin cambios intermedios (aviso al 3.º, pausa al 5.º o tras 8 llamadas seguidas sin novedad); tras una compactación se permite releer una vez cada resultado, porque releer lo resumido es legítimo; las llamadas sin novedad siguen contando.

Decisión: se elimina `MAX_TOOL_ROUNDS`. Queda un fusible interno de 500 inferencias por tramo, renovado al continuar, no configurable ni visible, que pausa de forma recuperable. Sin presupuesto obligatorio de tiempo ni de costo. Los bucles se detectan por llamada, resultado y época de cambios; los umbrales son heurísticos y los avisos del host quedan fuera del hash. No se quita el límite antes de tener persistencia y compactación dentro del bucle.

### ADR-067 — Estados, motivo de parada, vigencia y errores de persistencia (R3.1)

Estado: **aprobado**. Implementado en E1: estado de mensaje `incomplete`, origen del error y freno provisorio a «Reanudar». En E2: motivo de parada persistido, vigencia de la continuación (última solicitud, mismo proyecto y agente) y descarte de la pausada al enviar. En E3: límite, bucle, desborde de contexto y fallo de almacenamiento terminan en `interrupted` con motivo; los errores transitorios del proveedor terminan, desde E5, en `interrupted` tras los reintentos (ADR-069). La cancelación no libera la conversación mientras una herramienta pueda seguir produciendo efectos. Enmienda ADR-045.

Decisión:
- `interrupted` se reutiliza con un motivo obligatorio; solo se puede continuar la última ejecución sin mensajes posteriores, y un mensaje nuevo la supera. No se continúa si cambió el proyecto, el agente o el modelo.
- El parcial de una ejecución fallida se conserva como mensaje `incomplete`: visible con su causa y excluido del contexto.
- Los errores declaran su origen (`details.source`: `provider`, `runtime`, `context`, `tool`, `storage`) con un mensaje fijo; el límite de pasos es `INTERNAL` con `reason: tool_round_limit`. La sanitización de R1 no cambia.
- Cancelar bloquea llamadas nuevas y mantiene la exclusión mientras algo pueda producir efectos.
- Si no se puede guardar, no se asume ningún estado: no se ejecutan herramientas, no se repite nada y se concilia después.
- Freno provisorio (hasta E2): no se reanuda una ejecución que tenga en el diario una operación no idempotente (incluye cualquier comando de terminal y las inciertas).

### ADR-068 — Compactación dentro de la ejecución (R3.1)

Estado: **aprobado**. E4a (compactación básica dentro de la ejecución) implementada; recorte de resultados y bloque de hechos del host implementados en E4b. Extiende ADR-048.

Decisión: antes de cada inferencia se mide la entrada completa, incluida la transcripción; al superar el 80 % se recortan resultados antiguos de lectura y, si no alcanza, se resume por un corte que nunca separa una llamada de su resultado. El pedido del usuario va literal y los hechos (archivos modificados, operaciones inciertas) los genera el host.

### ADR-069 — Reintentos y continuación por truncado (R3.1)

Estado: **aprobado**; implementado en E5 y aprobado (2026-12-12). Precisa ADR-044.

Decisión: hasta 3 reintentos de la inferencia actual para errores transitorios (uno para `TIMEOUT`), `Retry-After` hasta 120 s, cancelables. Las herramientas nunca se reintentan solas. Una respuesta truncada se continúa como máximo 2 veces; las llamadas de un turno truncado no se ejecutan.

Reintentos (`retry-policy.ts`, puro e independiente del proveedor):
- El intento inicial no es un reintento: una inferencia hace como máximo 4 solicitudes (1 + 3), más la que repite la compactación por desborde de E4a, que es otro mecanismo. `TIMEOUT` admite 1 reintento dentro de ese máximo.
- Un corte de conexión mientras llega la respuesta lo entrega el transporte sin tipar (`terminated`, `ECONNRESET`…): el motor lo nombra `CONNECTIVITY`. Un fallo desconocido del adaptador no se reintenta. El fallo del resumen que recupera un desborde se reintenta igual. Cada solicitud cuenta para el fusible de 500, igual que las de compactación.
- Se reintentan `CONNECTIVITY`, `PROVIDER_UNAVAILABLE`, `RATE_LIMITED` y `TIMEOUT` marcados como reintentables, y **además** los `INTERNAL` con estado HTTP 408, 500, 502, 503, 504 o 529: los adaptadores clasifican así cualquier estado no listado y no se modificaron.
- Espera 2, 8 y 20 s ±25 %. Si el proveedor pide más que cero y hasta 120 s, se espera exactamente eso. Si pide más, `interrupted` / `provider_wait` con la hora. Reintentos agotados: `interrupted` / `provider_transient`, o `provider_wait` si el proveedor había pedido una espera.
- `Retry-After` admite segundos o fecha HTTP: el transporte inyectado en la app (`retry-after-fetch.ts`, con reloj) convierte la fecha en segundos antes de que el adaptador la lea. Fecha vencida = sin espera pedida; valor inválido = ignorado.
- «Continuar» una pausa `provider_wait` antes de esa hora se rechaza, también tras reiniciar. La pausa restringe la reanudación de **esa ejecución**; no es un bloqueo del proveedor: un mensaje nuevo inicia otra solicitud.
- Lo que dijo el intento fallido se guarda en `run_steps` (`kind: 'error'`) **antes** de quitarlo de la respuesta; si no puede guardarse, no se reintenta (`persistence_error`). Antes de cada intento se vuelve a armar la solicitud con los permisos vigentes.
- `run.retrying` indica a la interfaz hasta dónde retroceder el texto en vivo.
- Un stream que termina sin evento `stop` es un fallo, no una respuesta.

Continuación:
- El máximo cuenta respuestas truncadas **seguidas**; una respuesta completa lo reinicia. «Continuar» tras `output_truncated` abre un tramo nuevo.
- Los fragmentos solo viajan mientras se está respondiendo (o continuando) esa solicitud. Con la respuesta completa van dentro de ella; llegado otro mensaje son parcial y quedan fuera, como fija ADR-067.
- Solo texto: se guarda como turno con la parte `truncated`. El pedido de continuar es una nota fija del host que se arma al ensamblar (sin contenido). Si el fragmento anterior no puede ir en la solicitud (permiso revocado, resumido), no se continúa: `output_truncated`.
- Las llamadas solo se ejecutan si la respuesta terminó con `end_turn` o `tool_use`. Con `max_tokens`, `content_filter` u `other` ninguna se ejecuta (`not_executed`) y los argumentos ilegibles se guardan como `{}`. Solo `max_tokens` permite hasta dos continuaciones automáticas. Con o sin llamadas, `content_filter` y `other` interrumpen con `content_filtered` y `abnormal_end` respectivamente. Se conserva el parcial visible sin reintentar. El motivo explícito prevalece ante una llamada malformada. La respuesta sin streaming de OpenAI-compatible informa su `finish_reason` igual que el stream; si no lo trae, se toma como terminada. Argumentos bien formados no prueban que la respuesta haya terminado.
- Qué entrega cada adaptador: interrupción de transporte, stream sin terminador y `response.incomplete` llegan como error o como razón no terminada. Se toma como terminada una respuesta que informa `stop`/`tool_calls`, que cierra con `[DONE]` (compatible) o `message_stop` (Anthropic), o un cuerpo JSON completo. No se exige `finish_reason`. Límites: PV-26.
- Un resumen solo sustituye historial si su stream termina con `end_turn`; si se corta se reintenta como cualquier inferencia, y si termina truncado o filtrado no se guarda. Cada solicitud de resumen respeta el fusible de 500.
- La parte `final` une los fragmentos de la solicitud y el último texto; su procedencia es la de esa solicitud, que los incluye. Una respuesta vacía (solo razonamiento) repite la misma solicitud y cuenta.

### ADR-070 — Guarda de repetición de operaciones con efectos (R3.1)

Estado: implementado en E3; presentado para aprobación. Extiende ADR-056 sin relajarlo. **Desvío del diseño:** se eliminó la excepción «hubo otra escritura entre ambas», porque una escritura no relacionada no demuestra que repetir sea seguro.

Decisión: antes de una operación que escribe (`classification.needsWrite`), si el diario de la conversación muestra que la misma ya se realizó (en la misma ejecución, en una no completada o ante el mismo pedido) o que su resultado es incierto, se pide confirmación («Permitir una vez»), aunque exista una regla permanente. La guarda solo endurece.

---

## Registro de decisiones de Chris (2026-12-09)

| ID | Decisión | Resultado |
|---|---|---|
| D-01 | Core Host en `utilityProcess` | Aprobado, sujeto a validación técnica |
| D-02 | 1 app + 8 paquetes | Aprobado |
| D-03 | better-sqlite3 | Aprobado condicionalmente (validar en Windows empaquetado; evaluar `node:sqlite`) |
| D-04 | Alcance MVP | Revisar → ADR-025 |
| D-05 | Solo mecanismos oficiales | Aprobado; ampliar investigación → ADR-020 |
| D-06 | electron-builder + NSIS + electron-updater | Aprobado |
| D-07 | pnpm + GitHub privado | Aprobado como decisión; **no** autoriza crear Git ni repositorio |
| D-08 | Firma | Aprobado por etapas → ADR-027 |
| D-09 | Alinear contratos con el núcleo | Aprobado sin modificarlo → ADR-029 |
| D-10 | Licencia propietaria | Aprobado → ADR-028 |

## Registro de decisiones de Chris (2026-12-10, revisión 3)

| ID | Decisión | Resultado |
|---|---|---|
| D-11 | Roadmap revisado | **Aprobado** (2026-12-10): roadmap de la revisión 3 (ADR-030) |
| D-12 | Solicitud de *Sign in with ChatGPT* como socio | **Aprobado posponer**, sin excluir integraciones oficiales futuras |
| D-13 | Primer motor administrado | **Aprobado revisado** (2026-12-10) → ADR-032: gestión de motores opcional, no condiciona el funcionamiento |
| D-14 | Aislamiento N3 | **Aprobado posponer condicionalmente**: niveles de confianza y límites explícitos, y riesgos requeridos cerrados antes de distribuir (SEGURIDAD.md §13) |
| D-15 | Congelado del núcleo | **Aprobado** (2026-12-10) → ADR-034: la copia es la candidata a integración, previa auditoría |
| D-16 | Autorizar R0 (Git, GitHub, dependencias) | **Pendiente** hasta terminar la revisión del prototipo visual V2 |
| D-17 | Consulta formal a Anthropic | **Aprobado posponer**; seguir investigando mecanismos oficiales |
| D-18 | Auditoría del núcleo | **Aprobada y cerrada** (2026-12-10): auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md; estrategia de integración aprobada (ADR-035) |

## Decisiones aprobadas por Chris previas a esta etapa

- Nombre, eslogan, logo, estética, verde salvia, temas, paneles plegables (hilo de diseño). **[APROBADO]**
- Stack propuesto (ADR-001). **[APROBADO]**
- Proceso por etapas, documentación en `docs/`, pruebas automatizadas y aprobación antes de cada etapa. **[APROBADO]**
- Windows Desktop primero; web, móvil y servidor remoto en el futuro, sin implementarlos ahora. **[APROBADO]**

### ADR-071 — Formato de la transcripción y datos propios del proveedor (R3.1)

Estado: implementado en E2; presentado para aprobación.

Decisión: `run_entries.content_json` es una lista ordenada y versionada de partes (`text`, `reasoning`, `tool_call`, `tool_result`) en el orden en que las emitió el modelo. Una parte de tipo desconocido se conserva sin modificar y no se envía. El razonamiento visible se guarda solo para mostrarlo. Los datos opacos de protocolo (bloques firmados, ítems cifrados) no se implementan: caben como partes nuevas, sin migración, y solo un adaptador que los entienda podrá reenviarlos; nunca se tratan como instrucciones ni entran a un resumen, y una compactación o un cambio de ámbito debe descartarlos de los turnos retenidos.

Se agrega, respecto del diseño aprobado, la columna `compactions.scope_json`: la condición B exige que un resumen construido con resultados de herramientas lleve la huella de su ámbito (proyecto, agente y carpetas), y las columnas previstas no permitían guardarla. NULL = resumen de mensajes visibles, con el comportamiento de R2.

### ADR-072 — Dependencias de acceso de la historia y registro del host (R3.1, E4b)

Estado: **aprobado** (2026-12-12). Extiende ADR-065.

Contexto: el texto y los argumentos de un turno pueden repetir cualquier contenido que el modelo hubiera visto, aunque la llamada no se atribuya a una carpeta. Atribuir solo los resultados dejaba salir ese contenido tras revocar el permiso.

Decisión:
- Cada turno guarda, en una parte `access` que nunca se envía, las carpetas y grupos de herramientas de los que dependía **todo** lo que había en la solicitud que lo produjo. La dependencia se acumula: lo visto en un turno marca los siguientes.
- Cada resultado guarda la carpeta de la que salió. Si no puede nombrarse una (la llamada falló antes, o es un comando, que no está confinado a su carpeta), depende de **todas** las carpetas alcanzables en ese momento.
- Si falta alguna dependencia vigente: se omiten el texto intermedio, los argumentos (`{}`) y el resultado, conservando el par llamada–resultado. Un turno sin `access` se trata como no autorizado. Los resúmenes sin la marca `complete` se ignoran.
- El **registro del host** (`<host-record>`) se arma desde `tool_calls` y el diario, no desde el modelo: ejecutada, fallida, no ejecutada, resultado desconocido y decisiones manuales («marcada como hecha/descartada por el usuario, no verificada»). Se envía cuando hay un resumen vigente o algo sin resolver, como dato en el turno del usuario. Lo que exige permisos revocados solo se cuenta. Lista hasta 50 sin resolver y 40 resueltas y dice cuántas omite.

La respuesta final se guarda aparte (parte `final`); la narración entre herramientas pertenece a su turno y sigue sus permisos, también al cambiar de proyecto o agente. Sin ese registro, el mensaje visible solo se envía si todos sus turnos están autorizados.

Las respuestas finales y las memorias derivadas se rigen por ADR-074.

### ADR-073 — Recorte de lecturas antiguas, límite de transcripción y carga incremental (R3.1, E4b)

Estado: **aprobado** (2026-12-12).

Recorte: al superar el umbral preventivo, las lecturas idempotentes exitosas de más de 1.000 caracteres, anteriores a las dos últimas rondas con herramientas, se reemplazan **en la solicitud** por una línea; después, si hace falta, se resume. La transcripción y el diario no cambian. Solo actúa si se conoce la ventana del modelo. Tras un recorte nuevo, el detector de bucles permite releer una vez.

Límite: 64 Mi caracteres de transcripción por ejecución, sumando las continuaciones. Estimación: una llamada corriente ocupa 1–12 mil caracteres (4.000 llamadas ≈ 4–48 M); el incidente de 40 operaciones, menos de 0,5 M; el extremo teórico (4.000 llamadas con argumentos de 256 KiB) superaría 1 GiB. Al alcanzarlo, la ejecución se detiene (`storage_limit`), no se ejecuta nada más y no puede continuarse; un mensaje nuevo abre otra ejecución. Se cuentan caracteres del JSON de `run_entries`, no bytes: **no son 64 MiB de disco** (UTF-8, índices y páginas de SQLite ocupan otra cantidad). El límite no abarca el diario, `tool_calls`, los mensajes ni los puntos de restauración, que crecen aparte.

Cuando algo no cabe en lo que queda, **se guarda entero** y el límite se aplica al paso siguiente:
- Una respuesta del modelo que lo supera queda registrada con sus llamadas; esas llamadas **no se ejecutan** y se anotan como `not_executed`, cada una con su resultado.
- El resultado de una operación ya ejecutada se guarda completo, aunque se pase. Antes de ejecutar, la intención ya está en el diario; después, el resultado.
- Por eso puede excederse a lo sumo por el turno en curso (sus argumentos, su texto y hasta 8 resultados).

El usuario ve el motivo `storage_limit` («La ejecución alcanzó el máximo de actividad que puede guardar y se detuvo. No se ejecutó nada más.») y no puede continuar esa ejecución. Después puede consultar el texto parcial, la actividad de herramientas con sus resultados, el diario y los puntos de restauración; un mensaje nuevo abre otra ejecución, que ve lo anterior según sus permisos. No se borra nada: no hay pérdida silenciosa de evidencia.

El recorte no permite eludir el detector de bucles: cada resultado puede releerse una vez «gratis» tras salir del contexto, y las repeticiones siguientes cuentan como estancamiento (regresión en `e4b-privacy.test.ts`: una lectura idéntica se detiene con 10 llamadas como máximo).

Rendimiento: el gestor de contexto conserva en memoria las entradas ya leídas (nunca cambian) y pide solo las posteriores; el alcance, los permisos, las compactaciones y el motivo de cada ejecución se leen y aplican en cada solicitud. Se descarta al terminar la ejecución; guarda como máximo cuatro conversaciones. Medido con 499 lecturas: 998 filas leídas frente a 249.500, y 2,7 s frente a 4,5 s en total.

### ADR-074 — Procedencia de respuestas y memorias (R3.1, E4b)

Estado: **aprobado** (2026-12-12). Reemplaza, en lo que hace a la respuesta final, lo que R3.1-DISENO §2 heredaba de R2.

Principio: **conservar algo en el historial no autoriza a volver a ponerlo frente a un modelo.** La revocación no borra conversaciones, mensajes, resultados ni memorias: impide nuevas exposiciones automáticas. No puede retirar lo que ya se envió a un proveedor.

Decisión:
- La **memoria de un proyecto** (manual o derivada) que estaba en la solicitud marca la respuesta, el resumen y lo sugerido con ese proyecto (`projectIds`): al cambiar de proyecto, salir de él o borrarlo, no se envían. La memoria global no marca nada. No hay memoria de agente (R12) y cambiar de agente no lo afecta.
- Al completar una ejecución se guarda en `runs.access_json` la dependencia de **toda** la solicitud que produjo la respuesta: turnos, respuestas anteriores, resumen, registro del host y memorias enviadas. No se analiza el texto.
- Si falta alguna dependencia, la respuesta se ve en el historial pero en la solicitud va una nota del host en su lugar, para mantener la alternancia. Se omite entera.
- Todo resumen nuevo guarda su alcance. Si no depende de nada, sirve en cualquier parte.
- Una memoria **escrita por el usuario** no cambia: vale por su ámbito. Una **derivada** (sugerida desde una compactación) hereda en `memories.access_json` la dependencia de lo resumido; aprobarla o editarla no la quita. Si no se envía, sigue listada en la interfaz.
- **Sin registro** (filas anteriores): no depende de herramientas solo si hay evidencia: la conversación no había llamado ninguna y no existía una memoria aprobada, derivada de herramientas o de origen desconocido, que pudiera haber recibido. Una memoria solo llega a su proyecto, así que cuentan las de los proyectos en los que estuvo la conversación (`threads.project_id` y `runs.project_id`). Sin evidencia no se envía.
- Una respuesta sin registro que sí pasa esa prueba queda ligada al proyecto en que se ejecutó. Antes de que una conversación cambie o pierda su proyecto, las ejecuciones que no lo habían registrado lo anotan. La interfaz publicada nunca cambió el proyecto de una conversación existente (solo el agente); la excepción es borrar el proyecto, que desde ahora también lo anota.
- La migración `0015_r3_1_provenance` solo agrega las dos columnas. Se separa de `0014` para no modificar una migración ya escrita.

Límites de la garantía:
- Los **mensajes del usuario** se envían siempre, aunque pegue o repita contenido de un archivo: lo que escribe voluntariamente es parte de su mensaje y no se intenta inferir su procedencia (decisión aprobada).
- Las **instrucciones** activas son siempre las del proyecto y el agente vigentes: se leen en cada solicitud. Las respuestas anteriores pueden conservar referencias a instrucciones previas como parte del historial de la conversación. Las instrucciones **no** tienen las garantías de revocación de las memorias privadas y las herramientas (limitación aceptada).
- En un proyecto con memoria, toda respuesta queda ligada a él aunque no la haya usado: no se puede determinar la utilización individual (exclusión amplia aceptada).
- Si un proyecto se cambió **antes** de esta versión mediante una llamada IPC (la interfaz no lo permite), o se borró, lo anterior no puede reconstruirse.
- Las memorias escritas a mano también, aunque el usuario haya copiado en ellas una respuesta.
- La evidencia para filas antiguas no puede considerar memorias ya borradas.
- La atribución es por carpeta y grupo de herramientas, y es amplia: puede omitir respuestas que no citaban nada sensible.

Consecuencias: tras actualizar, las conversaciones que usaron herramientas dejan de aportar sus respuestas anteriores al contexto, y las memorias derivadas de ellas dejan de enviarse. La interfaz no lo señala.

### ADR-075 — Cierre ordenado y cancelaciones sin guardar (R3.1, endurecimiento)

Contexto: el Core Host se mataba sin avisar. No terminaba los procesos que había lanzado, y una cancelación cuyo guardado fallaba podía volver tras reiniciar como ejecución reanudable.

Decisión:
- Al salir —incluido cerrar la ventana— `main` pide al Core Host que cierre (mensaje de control `shutdown`) y espera hasta 5 s antes de matarlo.
- El cierre guarda primero lo que sabe (cancelaciones pendientes; las ejecuciones en curso como `interrupted` / `app_restart`, con su texto parcial), **cierra la base** y solo entonces aborta y termina los procesos (`taskkill /T`). Nada de lo detenido puede registrar un resultado que no vio: el siguiente arranque lo trata como tras una caída (herramientas sin resultado: reconciliadas o inciertas).
- Una cancelación que no se pudo guardar se reintenta cada segundo y al cerrar. Mientras nada se pueda escribir, la conversación sigue ocupada.

Límites:
- Si la base no admite escrituras hasta que el proceso muere, la cancelación se pierde y la ejecución vuelve como interrumpida.
- La compactación preventiva que falla por un resumen truncado solo se registra: mientras la petición quepa, cada turno puede volver a intentarlo (2 peticiones).
- Si Windows apaga o mata la app, o el cierre tarda más de 5 s, es una caída.
- N2 no cambia: `taskkill /T` no alcanza procesos desacoplados (PV-16). No hay Job Object ni N3.

### Enmienda E8.1 a ADR-069, ADR-072 y ADR-074 — Solicitudes con permisos vigentes

Decisión aprobada por Chris (2026-12-12). El motor vuelve a obtener la oferta al planificar cada inferencia, también después de esperar o compactar. Usa esa misma oferta para estimar, formar el preámbulo y enviar las definiciones. Cada ruta del preámbulo incorpora su carpeta a la procedencia aunque el modelo no invoque herramientas. Esto puede excluir una respuesta entera al revocar una sola de varias carpetas. Las solicitudes de resumen no ofrecen herramientas y comprueban el ámbito antes de cada envío y antes de guardar.

Una llamada excluida lleva un identificador sintético único en la solicitud, nombre neutro, argumentos vacíos y resultado de omisión. Se conserva la pareja al convertirla a texto para Anthropic y se mantienen las identidades originales en almacenamiento. La revocación afecta solicitudes futuras y no retira lo transmitido. La oferta no concede permisos ni sustituye la decisión de la política al ejecutar.

Una finalización explícitamente anómala usa el motivo abierto `abnormal_end` de `RunDTO.stopReason` y la columna existente. Un cierre válido sin motivo informado conserva el criterio de PV-26. Continuar manualmente no ejecuta las llamadas interrumpidas ni aprueba otras nuevas.

### ADR-076 — Encuadre del icono de Windows (preparación de E9)

Chris autorizó aprovechar el margen transparente sin rediseñar la marca. Los SVG oficiales llevan una baldosa de 240 unidades centrada en 256. El generador usa `viewBox="8 8 240 240"` en memoria para Windows. Así la baldosa crece un 6,67 % por eje, el máximo sin cortar sus bordes. Se conservan trazos, colores, proporciones y esquinas. El árbol de diseño queda intacto.

El ICO original define el directorio de tamaños. En lugar de copiar sus píxeles, `graphics:generate` y `graphics:check` usan el Electron fijado por el repositorio, sin iniciar Studio, con ventana oculta y perfil temporal. Para 16, 20, 24 y 32 px usan `icono-app-pequeno.svg`, y para 40, 48, 64 y 256 px usan `icono-app.svg`. Se versiona el ICO generado en `apps/desktop/build/icon.ico`. Si cambia el rasterizador, revisar visualmente el resultado antes de actualizar su huella de prueba.

El desarrollo, el ejecutable y las superficies NSIS siguen apuntando al mismo ICO. Tras empaquetar, comprobar el ejecutable y el instalador con `tools/scripts/verify-windows-icons.mjs`. Este ajuste no cambia la identidad de Windows ni la ubicación del perfil.

### ADR-077 — Omisión de resultados por presupuesto real (R3.1, E10.2)

Fecha: 2026-12-12. Estado: aprobada por Chris para implementación; pendiente de validar con Basalt.

Contexto: en la primera ejecución real (E10), la omisión se decidía con el tamaño del historial **sin recortar**, que solo crece. Superado el umbral, quedaban enteras solo las dos últimas rondas para siempre: 469 de 542 resultados omitidos, 392 relecturas de archivos ya leídos y ninguna compactación.

Decisión: se decide con la solicitud efectiva; se omite lo mínimo, por tandas estables y con protección del pedido actual y el previo (la referencia es la poda de OpenCode 1.18.22); lo que no se puede omitir se resume; la estimación se calibra con el consumo informado. Detalle en `R3.1-DISENO.md` §6 y §8.

Consecuencias: un pedido único muy largo ya no se recorta: se resume, con el costo de las solicitudes del resumidor. El razonamiento sigue sin reenviarse; se evaluará después de medir esta política. La privacidad no cambia: nunca se genera aviso para un resultado retenido, así que no revela rutas revocadas.

### ADR-078 — Perfil propio para ejecuciones de desarrollo (V2.5, DEV-01)

**Decisión.** Solo la aplicación empaquetada usa `%APPDATA%\Chris Agent Studio`. Toda ejecución sin empaquetar (`pnpm dev`, `preview`, E2E) usa `%APPDATA%\Chris Agent Studio Dev`, salvo que reciba otra ruta absoluta con `--user-data-dir` o `CAS_PROFILE_DIR`; una ruta dentro del perfil instalado se descarta. Base de datos, secretos (la clave DPAPI vive en el `Local State` del perfil), cachés, registros y puntos de control cuelgan de `userData`, así que quedan separados sin copiar nada. La interfaz marca la ejecución con «Desarrollo» (`app.info.development`).

### ADR-079 — Retención y resumen por contenido (V2.5: A-01, A-02, A-03, A-06)

- Un resultado solo está **sustituido** si herramienta, argumentos, contenido y procedencia (carpetas y grupo) coinciden con uno posterior. Una lectura tras un cambio del archivo es información distinta y sigue la regla ordinaria.
- El ahorro de una omisión se estima sobre el contenido real y el tamaño se vuelve a medir al alcanzar el objetivo.
- El aviso ya enviado conserva su modalidad; solo deja de remitir a una copia posterior si esa copia ya no está en la solicitud.
- El resumidor recibe los resultados completos mientras caben en seis solicitudes; si no, los largos conservan principio (60 %) y final y declaran cuántos caracteres faltan (mínimo 4000). El tamaño de cada solicitud se ajusta a la densidad de tokens del contenido. Los archivos nombrados por las llamadas se añaden al resumen de forma determinista.

### ADR-080 — Consumo parcial y consumo del resumidor (V2.5: A-04)

`threadUsage` distingue `exact` (estimado o no) de `complete` (si falta alguna cifra). Cada solicitud al resumidor, termine o no en un resumen, se registra en `summarizer_usage` (migración `0016`, aditiva). La interfaz marca un total incompleto con «≥» y una nota. **Límite:** los resúmenes anteriores a esta versión no quedaron registrados y no se cuentan.

### ADR-081 — Plan visible igual al efectivo y umbral único (V2.5: A-05, B-07)

`context.get` aplica `floorInputTokens` y `trimmedTokensBefore` de la ejecución viva cuando coinciden conversación, proveedor y modelo; solo lee. Así la fila «ajuste por conteo del proveedor» aparece cuando corresponde. El DTO publica `compactionThresholdTokens` (la misma función que decide compactar, reserva ya descontada) y `safetyMarginTokens`; la interfaz no recalcula el umbral. Tras terminar o pausar la ejecución no hay mínimo: la cifra vuelve a ser la estimación calibrada.

### ADR-082 — Modos y matriz de permisos (V2.5: UX-04, UX-06)

**Modos:** `ask` (Preguntar siempre, por defecto: igual que antes), `develop` (lecturas, ediciones en carpetas con escritura y comandos de solo lectura confinados, sin preguntar) y `full` (además, cualquier comando no destructivo). **Matriz:** `read`, `write`, `command_read`, `command`, con `allow`/`ask`/`deny` o heredado, en tres niveles (global, proyecto, agente; tabla `permission_settings`, migración 0017).

**Precedencia:** una denegación de cualquier nivel gana. Si no, lo más estricto entre proyecto y agente; si no, el valor global; si no, el del modo. El modo es el del proyecto o el global, y un agente solo puede volverlo más estricto. Todo lo decide `PolicyEngine`; la configuración forma parte de la huella de alcance, así que un cambio durante una operación la revalida.

**No se puede saltar en ningún modo:** carpetas no concedidas o de solo lectura, archivos sensibles (siempre preguntan), comandos destructivos (detección heurística), repetir una operación ya hecha o incierta.

**Confinamiento:** un comando de solo lectura solo se autoaprueba (fuera de `full`) si no usa rutas absolutas, unidades, `..`, `~` ni nombres sensibles. Residual: un enlace o *junction* dentro de la carpeta puede apuntar fuera. Los comandos N2 usan los permisos de Windows del usuario; la carpeta no es un sandbox.

**Ampliar** (subir de modo, permitir, retirar una restricción) requiere diálogo nativo en `main`; restringir no. Se descartó un modal propio para esto: un renderer comprometido podría confirmarlo por el usuario.

**Sin cambios, pendiente de decisión de Chris:** ADR-055 sigue vigente (un comando que escribe no admite regla reutilizable). Reutilizar aprobaciones de `pnpm test` o similares debilitaría esa garantía; hoy la vía es el modo `full`.

### ADR-083 — Herramientas nativas antes que la terminal (V2.5: AG-01) y aprobaciones (UX-03, UX-05)

El preámbulo de herramientas y la descripción de `terminal.run` piden usar `fs.*` para leer, buscar, listar y editar, y reservar la terminal para lo demás. Es una instrucción al modelo, no un bloqueo: los comandos legítimos siguen disponibles.

UX-03: la confirmación de escritura sigue siendo el diálogo nativo de `main`; un modal propio pasaría la decisión a un renderer que no es frontera de confianza. UX-05: las reglas reutilizables siguen siendo exactas (una vez, conversación, siempre por proyecto, denegar); las familias de comandos y los comandos que escriben quedan pendientes de decisión (ADR-082).

### ADR-084 — Actividad de herramientas en orden y razonamiento plegado (V2.5: UX-10, UX-11, UX-13, UX-14)

Cada llamada guarda `textOffset`: la longitud de la respuesta cuando el modelo la pidió (migración 0018, aditiva). La interfaz parte la respuesta en esos puntos y agrupa las llamadas consecutivas; las conversaciones anteriores, sin posición, muestran un único grupo al principio. El grupo es una línea que resume lo que de verdad se ejecutó, está plegado salvo que haya una aprobación pendiente, respeta lo que el usuario abrió y tiene altura máxima. No se muestran «+N −N»: no hay un dato fiable de líneas añadidas y quitadas. El razonamiento está plegado también mientras llega; no se cambia lo que se guarda ni lo que se envía al proveedor.

## ADR-085 — Umbral de compactación elegible, solo hacia abajo

**Contexto.** UX-16/UX-27 piden elegir cuándo compactar. El umbral vigente (80 % de la ventana, descontada la reserva de salida) es el que garantiza que la solicitud siga cabiendo.

**Decisión.** Ajuste `compactionThreshold` (50, 60, 70 u 80 %), global para la aplicación y guardado en `settings`. El motor lo recorta a `[50, 80]` y lo aplica en el mismo cálculo para compactar y para omitir resultados antiguos; la reserva y los márgenes no cambian. Sin valor elegido rige el 80 %. El renderer no recalcula: muestra los campos del plan.

**Consecuencias.** No se puede subir por encima de la política. No es por conversación ni por modelo; si hace falta, el ajuste puede pasar a esos ámbitos sin migración de datos.

## ADR-086 — Títulos locales, organización y bifurcación de conversaciones

**Contexto.** UX-12 pide titular tras el primer intercambio; con proveedores locales en serie una inferencia extra retrasa la tarea activa, y pedirla a otro proveedor enviaría texto sin autorización. Editar o reintentar un mensaje no puede reescribir lo ya hecho.

**Decisión.** (1) El título se deriva localmente del primer mensaje (`deriveTitle`), solo mientras la conversación conserve el título de relleno (`threads.auto_title`); renombrar lo apaga. (2) Fijar y archivar son columnas aditivas (migración 0019); escribir en una conversación archivada la devuelve a la lista. (3) «Editar» y «Bifurcar» crean una conversación nueva en el mismo proyecto y agente con los mensajes hasta ese punto; cada respuesta conserva su `run_id`, y `answerAccess` aplica el acceso de ese run, así que una carpeta revocada sigue excluyendo su contenido. No se copian entradas de herramientas ni se repite ninguna operación.

**Consecuencias.** Los títulos son literales, no resúmenes. La bifurcación muestra solo texto, sin las tarjetas de herramientas del original. Un título generado por modelo y las secciones personalizadas quedan para más adelante, con consentimiento explícito para el primero.

## ADR-087 — Git en la interfaz: mirar siempre, cambiar solo a petición

**Contexto.** UX-08: Code mostraba «Sin repositorio» y «Sin rama» como texto fijo; nunca se consultaba Git.

**Decisión.** `GitService` (`@cas/tools`) ejecuta `git` por ruta absoluta (nunca buscado en la carpeta), bajo `ProcessSupervisor`, sin hooks, sin `fsmonitor` ni diffs externos. El renderer nombra proyecto y carpeta, no rutas. Cambiar de rama o crear worktrees exige acceso de escritura, que no haya nada ejecutándose en el proyecto y una acción explícita; nunca se usa `--force`. El destino de un worktree se elige en el diálogo del sistema.

**Consecuencias.** Sin commit, stage, push ni descarte desde la interfaz. Los filtros `clean`/`smudge` que un repositorio tenga configurados siguen pudiendo ejecutarse al calcular estado o cambiar de rama (riesgo residual). El worktree creado no se añade solo al proyecto ni es un aislamiento de seguridad.

## ADR-088 — Perfil local y avatar

**Contexto.** E10: nombre, nombre preferido, avatar opcional y saludo, sin exponer rutas al renderer ni meter el perfil en el contexto del modelo.

**Decisión.** Contratos `profile.*`; los nombres se guardan en `settings` (`userProfile`). El avatar se elige en un diálogo nativo abierto por `main`, que comprueba tamaño del archivo (≤ 10 MB), firma PNG/JPEG y dimensiones leídas de la cabecera antes de decodificar, recorta al centro y reduce a 256 px; el Core Host guarda solo esa miniatura en `profile/avatar.png` junto a la base, con escritura atómica. El renderer la recibe como data URL. Sin nombre, la interfaz es neutra.

**Consecuencias.** Las instalaciones existentes dejan de saludar como «Chris» hasta que se configure el nombre. No hay WebP (el decodificador de Electron no lo admite) ni onboarding. El perfil no se envía a ningún modelo.

## ADR-089 — Plan de trabajo del agente y cola de mensajes

**Contexto.** E11: tareas visibles que sobrevivan a pausas, reinicios y compactación sin progreso inventado; y mensajes escritos mientras el agente trabaja.

**Decisión.** Herramienta `plan.update` (lista completa; sin argumentos, lee), ofrecida junto a las demás herramientas y sin permiso porque solo escribe estado de la app; tabla `thread_plans` (migración 0020). Solo el agente cambia estados. Las instrucciones de sistema llevan únicamente el número de tareas abiertas, nunca sus títulos (texto del modelo). La cola vive por conversación en el almacenamiento local del renderer (máx. 10). Enter y Ctrl+Enter encolan durante una ejecución; no hay «interrumpir y enviar». Solo una ejecución terminada con éxito y vista en pantalla libera el siguiente mensaje: tras detener, pausar, fallar, reiniciar o mover la conversación de proyecto, se queda hasta que la persona lo envíe.

**Consecuencias.** El plan no existe en conversaciones sin herramientas (modelo sin soporte o proyecto sin carpetas). La cola no se envía sola si la conversación no está abierta.

## ADR-090 — Biblioteca de artefactos

**Contexto.** E12 (UX-22): una biblioteca real sin confundir archivos modificados con resultados, y sin editores simulados.

**Decisión.** Tabla `artifacts` (migración 0021). Solo se crea un artefacto a propósito: herramienta `artifact.save` (sin permiso, no escribe archivos) o «Guardar como artefacto» en una respuesta. Tipos: documento, código y datos, siempre texto que se muestra y nunca se ejecuta. El proyecto se deriva de la conversación de origen; si esta se elimina, el artefacto se desvincula y conserva el proyecto (ADR-091; hasta la migración 0024 quedaba enlazado a la conversación borrada). Mismo título en la misma conversación actualiza el artefacto.

**Consecuencias.** Sin versiones, exportación a archivo, vista HTML aislada ni búsqueda global de artefactos (quedan en R10).

## ADR-091 — Eliminación efectiva de conversaciones y administración de lo que queda (E11.1a)

**Contexto.** Eliminar una conversación solo la ocultaba: el contenido seguía en la base, una escritura tardía podía añadirle más, y el título de un plan escrito en un proyecto podía llegar al modelo en otro. ADR-090 afirmaba que sus artefactos quedaban sin vínculo y no era así.

**Decisión.**
1. **Purga en una transacción.** Las filas que sostienen estados, fechas, consumo y registros de acceso se conservan y se vacían; las que solo son contenido se borran. El inventario por tabla y columna (`conversation-inventory.ts`) tiene una prueba que falla si aparece una columna sin clasificar.
2. **Garantía en SQLite.** Disparadores descartan o vacían lo que se escriba después en una conversación eliminada, lo haga quien lo haga (0023, 0024). `secure_delete`, optimización del índice de memoria y checkpoint del WAL. No se promete borrado forense.
3. **Procedencia del plan.** Cada título guarda dónde se escribió (0022). Si alguno no es visible en el ámbito actual, el plan no se lee ni se escribe; lo leído hace que el turno dependa de esas carpetas y grupos, también varios grupos (`toolGroups` en el resultado).
4. **Lo que decide la persona.** Las memorias aprobadas y los puntos de restauración se conservan salvo que se pida otra cosa; las sugerencias, sus rechazos y el plan se van. Los artefactos quedan desvinculados en su proyecto.
5. **Borrados anteriores.** No se limpian solos. Ajustes → Datos los cuenta y los limpia al confirmar, tras una copia verificada de la base y de los puntos que se eliminen (0026, `backups\pre-purge-…`). Si la copia falla no se borra nada.
6. **Copias.** La copia previa a cualquier migración pendiente es general, sin lista. Ninguna copia caduca ni se borra sola.
7. **Archivos pendientes.** Un punto eliminado cuyos archivos no se pueden borrar queda registrado (0025) y se reintenta al arrancar.
8. **Rechazos.** Se guardan como HMAC con una clave del perfil (misma base): no hay texto, pero sigue siendo un derivado; pueden vaciarse.

**Consecuencias.** Se conservan nombres de herramienta, códigos de error, rutas de carpeta, registros de acceso y la lista de operaciones de resultado desconocido (sin descripción: aparecen como «—»). Las bifurcaciones, los archivos del usuario, las copias anteriores, los rechazos sin procedencia conocida y lo ya enviado a un proveedor no se tocan.

## ADR-092 — Planes de trabajo como historial de eventos (E11.1b–f)

**Contexto.** E11.1: varios planes por conversación, con subtareas, historial, seguimiento en la cronología y continuidad tras interrupciones, sin progreso inventado. Sustituye a ADR-089 en lo relativo al plan (`plan.update` de lista completa y `thread_plans`).

**Decisión.**
1. **Almacén.** Solo `plans` (cabecera) y `plan_events` (0027). El estado de tareas, dependencias y evidencias se obtiene reproduciendo los eventos; no hay tablas `plan_tasks`, `plan_dependencies` ni `plan_evidence` como preveía la propuesta §4.2. Una sola fuente de verdad para estado, historial y bifurcación. `tool_calls.plan_id`/`plan_task` registran las operaciones hechas mientras una tarea estaba en curso.
2. **Herramientas.** `plan.create`, `plan.update` y `plan.get`, solo escriben estado de la app: sin permiso, también sin carpetas (igual `artifact.save`), y se pueden desactivar por agente. Las de archivos y terminal siguen exigiendo carpeta. Los campos de cada elemento se escriben además en la descripción de la herramienta y se repiten ante argumentos inválidos: algunas plantillas de modelos locales solo conservan el nivel exterior del esquema.
3. **Contexto.** Instrucciones fijas en el mensaje de sistema; nada variable en él. Una nota con claves y estados, sin textos, se añade al último mensaje del usuario al empezar una ejecución (si el plan venía de antes) y tras compactar.
4. **Ámbito.** Cada texto guarda la procedencia con la que se escribió; un plan con algún texto no visible en el ámbito actual es opaco para el modelo. La persona lo ve siempre.
5. **Bifurcación.** Cada plan se copia tal como estaba en el punto elegido (eventos de las ejecuciones cuya respuesta se copia y anteriores al corte), con ids nuevos, `origin_plan_id` y la procedencia de cada texto. Las operaciones observadas no se copian.
6. **Interfaz.** Una tarjeta por plan en el punto donde se creó; la actividad sale de la ejecución y la aprobación reales. Las llamadas de plan no se muestran como filas. Un indicador de una línea junto al composer solo cuando la tarjeta no está a la vista.

**Consecuencias.** Leer un plan cuesta reproducir como mucho 500 eventos. `thread_plans` se conserva sin uso. El número de un plan nuevo revela que hubo otro antes, aunque sea opaco. Las definiciones de herramientas de plan ocupan más de lo estimado (~1.000 tokens frente a ~440). Un modelo sin soporte de herramientas no tiene plan.


## ADR-093 — Autoridad por inferencia y restricción de ámbito de lo derivado (auditoría 0.0.4)

**Contexto.** La auditoría independiente del candidato `14a1303` (CAS-004-01 a 04) reprodujo cuatro fallos en los cambios de ámbito: una respuesta en curso podía usar herramientas no ofrecidas y permisos concedidos después; un plan podía registrarse con un proyecto distinto del que produjo sus textos; lo contestado a partir de un plan seguía enviándose en otro proyecto; y la nota de recuperación sobrevivía a la revocación.

**Decisión.**
1. **Oferta por inferencia.** Cada petición conserva las herramientas y el ámbito con que se ofrecieron. Una llamada solo se ejecuta si esa petición ofreció la herramienta; nunca con más carpetas, acceso, política ni permisos que entonces (se toma lo más estricto entre aquello y lo vigente), y no se ejecuta si la conversación cambió de proyecto o de agente. La política vigente se sigue evaluando al ejecutar, y las reglas reutilizables son las vigentes.
2. **`within`.** El registro de acceso admite `within: [{ projectId, agentId }]`: aquello solo puede volver a enviarse en ese proyecto y con ese agente (`null` es un valor, «sin proyecto» o «sin agente»). Lo llevan los resultados de las herramientas de planes y se propaga a la respuesta, al resumen, al contexto reconstruido y a las memorias sugeridas.
3. **Nota.** Se vuelve a tomar cuando cambia el ámbito y desaparece si el plan deja de ser visible.

**Consecuencias.** Lo conversado después de leer o escribir un plan deja de enviarse al modelo si la conversación cambia de proyecto o de agente, incluido el paso de «sin proyecto» a un proyecto; la persona lo sigue viendo. Es la misma frontera que ya tenía el plan. No hay migración: el dato vive en las columnas JSON de acceso existentes. Los registros anteriores sin `within` no quedan restringidos por él.

**Otras correcciones de la auditoría.** Un nombre de archivo sensible escrito en un comando exige aprobación individual en cualquier modo y no crea regla (ADR-055; es detección por nombre, la terminal sigue siendo N2). Un plan con 500 eventos admite el evento que lo cierra o sustituye (máximo 501). El límite de 25 cambios es del lote completo. Con subtareas sin completar el porcentaje nunca es 100. Una escritura que la base descarta no se informa como éxito.

## ADR-094 — Lo que se guarda de una aprobación siempre se puede volver a leer (E0, 0.0.5)

**Contexto.** En CAS 0.0.4 un comando de más de 2.000 caracteres se guardaba en `approvals.view_json` y `tool_calls.view_json` y después no superaba el esquema al leerlo: la lista de aprobaciones y la conversación dejaban de cargar y la aprobación quedaba huérfana.

**Decisión.** El límite de la vista y de la regla de comando es el mismo que el de la herramienta (`MAX_COMMAND_CHARS`, 8.000): la persona aprueba el texto completo, sin recortes. Se valida al escribir, y una operación que no cabe en la vista falla sin ejecutarse. Al leer, una fila ilegible no oculta a las demás: una aprobación pendiente ilegible se cancela (nunca se permite) y una llamada ilegible se muestra sin vista.

**Consecuencias.** Las filas largas escritas por 0.0.4 vuelven a ser legibles sin migración.

## ADR-095 — Clasificación de comandos por segmentos y repeticiones sin efecto (E6, 0.0.5)

> **Sustituida por ADR-108** en lo que decide cuándo preguntar.

**Contexto.** En el dogfooding de 0.0.4, cualquier `;`, `|`, paréntesis o comilla convertía una consulta en «escritura»: pedía permiso, activaba la protección contra repeticiones y, por coincidencia de palabras, marcaba como sensible o destructivo un simple patrón de búsqueda.

**Decisión.**
1. `shell-parse` lee solo lo que puede seguir con certeza (palabras, comillas, `;`, `|`, saltos de línea, `( … ).Propiedad`, redirecciones que descartan). Variables, subexpresiones, bloques, `&`, redirecciones a archivo y comillas tipográficas dejan el comando como **desconocido**, tratado como escritura.
2. Un comando es de solo lectura si **todos** sus segmentos son consultas conocidas (lista cerrada de cmdlets, alias y subcomandos de Git; `-c`, `--output`, `--ext-diff`, `-O` quedan fuera).
3. El texto buscado (`Select-String -Pattern`, `findstr`, `git grep`, `git log --grep/-S/-G`) no cuenta como archivo sensible ni como borrado. Las rutas sí.
4. Las verificaciones conocidas (pruebas, lint, typecheck, build) y las escrituras que dejan el archivo como está se pueden repetir sin volver a preguntar, salvo resultado incierto. Las verificaciones siguen requiriendo el permiso de «comandos que escriben»: en modo Desarrollo se preguntan.
5. Los procesos hijos llevan `NoDefaultCurrentDirectoryInExePath` para que `cmd` no ejecute un `git.bat` de la carpeta.

**Consecuencias.** La matriz de modos no cambia. La clasificación sigue siendo una ayuda: la terminal es N2, no un sandbox; un comando permitido (p. ej. `git status`) puede ejecutar lo que la configuración del repositorio indique.

## ADR-096 — Plazos, falta de memoria y detalle técnico de proveedores (E1, 0.0.5)

**Contexto.** El plazo de 30 s hasta las cabeceras cancelaba a Ollama mientras cargaba el modelo o leía el contexto (HTTP 499 y 500 a los 30 s). Basalt rechazaba por falta de RAM y CAS insistía.

**Decisión.**
1. El plazo de cabeceras es 300 s en locales (límite propio de `fetch` en Node) y 120 s en nube. «Espera máxima sin respuesta» por proveedor (30–3.600 s) gobierna primer fragmento e inactividad; las cabeceras no pasan de 300 s. Un servidor inalcanzable sigue fallando al momento.
2. Un mensaje de falta de memoria es `ENGINE_OUT_OF_MEMORY`: no se reintenta y la ejecución queda pausada (`engine_oom`).
3. Excepción a «nada remoto se publica»: solo para proveedores **locales**, un extracto ≤ 140 caracteres, sin claves, tokens, credenciales de URL, correos ni nombre de usuario, visible como «Detalles técnicos». No entra en el contexto del modelo.

**Consecuencias.** Un proveedor que cierre el flujo sin explicar el motivo sigue viéndose como fallo transitorio. No se distingue «cargando» de «procesando» porque la API compatible no lo informa.

## ADR-097 — Reanudar con el modelo elegido y cierre de ejecuciones (E2, 0.0.5)

**Contexto.** Reanudar usaba siempre el proveedor original aunque la pantalla mostrara otro. Una ejecución continuada tiene varias respuestas y las posiciones de sus operaciones son relativas a cada una: al dibujarlas todas en la última, partían palabras («rsiones.»).

**Decisión.**
1. `run.resume` admite `modelRef`. La tarjeta pausada dice con qué modelo se pausó y, si el del compositor es otro, ofrece «Reanudar con …» junto a «Reanudar». Nunca se cambia solo. La ejecución pasa a registrar el modelo elegido.
2. Se rechaza (`model_incompatible`) un modelo sin herramientas si la ejecución ya las usó; el contexto se comprueba como antes.
3. Cada respuesta dibuja las operaciones y planes de su propio tramo (por fecha).
4. Al cerrar una ejecución no queda ninguna decisión de aprobación abierta. Lo registrado como en curso se deja para la reconciliación.
5. Una respuesta completada sin texto se dice expresamente.

**Consecuencias.** El historial no guarda qué modelo produjo cada tramo aparte del `modelRef` de cada mensaje. Las tareas de un plan siguen mostrando solo lo que el agente declaró.

## ADR-098 — Presupuesto, progreso y cancelación de la compactación (E3, 0.0.5)

**Contexto.** Con un modelo de Ollama sin ventana declarada se suponían 8.192 tokens para todo: entradas de unos 3.000 tokens y salida de 2.048. Un modelo que razona gasta ese límite antes de escribir el resumen; el reintento usaba el mismo límite y la compactación fallaba después de muchas solicitudes, sin progreso ni forma de cancelar.

**Decisión.**
1. Con ventana desconocida, la entrada se trocea para 8.192, pero la salida pide 4.096 (o la configurada, máximo 8.192). Con ventana declarada no cambia: un cuarto, máximo 8.192.
2. Si la respuesta se corta, un solo reintento con más margen y pidiendo menos texto. Si vuelve a cortarse, se abandona sin guardar nada.
3. Más de 32 partes se rechaza antes de gastar (`summary_too_long`).
4. `compaction.state` informa parte y total; `context.cancelCompact` detiene la compactación manual.
5. Las definiciones de las herramientas de planificación se envían sin límites de longitud y rango; la app los sigue validando al recibirlas.

**Consecuencias.** Un servidor que rechace 4.096 tokens de salida con una ventana menor mostrará su propio error. El número de partes sigue siendo alto mientras la ventana no se declare (E4).

## ADR-099 — Motor local: capacidades, contexto y modelos cargados (E4 y E5, 0.0.5)

**Contexto.** De Ollama solo se usaba la API compatible con OpenAI: no se sabía la ventana real del modelo ni qué había cargado.

**Decisión.**
1. Si el servidor responde a la API nativa de Ollama, se leen de ella las capacidades, la ventana máxima, la cuantización y los modelos cargados. La ventana efectiva es la del modelo cargado o el `num_ctx` de su definición; nunca la máxima.
2. Por modelo se pueden fijar ventana, salida máxima, temperatura, top_p y keep_alive (`models.setParameters`). Lo que no se fija no se envía.
3. Carga y descarga manual (`models.load`, `models.unload`); descargar un modelo que una ejecución o compactación está usando se rechaza (`model_in_use`).

**Consecuencias.** Otro motor local se añade con un cliente que ofrezca lo mismo. Falta validar con un Ollama real.

## ADR-100 — «Enviar ahora» cede el turno en un límite seguro (E7, 0.0.5)

**Decisión.** `run.yield` pide a la ejecución que termine después del paso en curso, sin cortar ninguna operación ni cambiar el formato del historial; el mensaje sale a continuación desde la cola. `withdraw` retira el pedido si el mensaje se quita antes. Intro envía ahora; Ctrl+Intro pone en cola.

## ADR-101 — Confirmaciones en ventana propia (E8, 0.0.5)

**Contexto.** Los permisos sensibles se confirmaban con el cuadro de mensaje de Windows, fuera del diseño de la app.

**Decisión.** `main` abre una ventana modal propia, sin preload, sin script y sin canal hacia la interfaz; su contenido es HTML generado y escapado por `main`, con CSP `default-src 'none'`. Los botones son enlaces a una dirección reservada que `main` cancela y lee. Cerrar, Escape o un fallo equivalen a «no». El texto de escritura refleja el permiso efectivo. La autoridad sigue en `main`.

**Consecuencias.** El renderer no puede contestar por el usuario. Se descartó un modal dentro de la interfaz por eso mismo.

## ADR-102 — Sugerencias de continuación sin consultar al modelo (E10, 0.0.5)

**Decisión.** Se derivan en la interfaz de lo registrado: última operación fallida, plan con tareas abiertas, archivos cambiados (y código sin ningún comando ejecutado). Como máximo tres, solo con la conversación en reposo y nunca si la respuesta termina preguntando. Al elegir una se envía como mensaje normal, con los mismos permisos.

**Consecuencias.** Independiente del proveedor y sin tokens adicionales, a cambio de no proponer nada que no se deduzca de operaciones o planes.

## ADR-103 — Sugerencias de inicio por especialidad del agente (0.0.5)

**Decisión.** En modo Chat, la pantalla de bienvenida elige sus cuatro sugerencias según el rol del agente seleccionado (`AgentDTO.role`, texto libre): un catálogo local (`agent-suggestions.ts`) con reglas de detección textuales, sin acentos ni mayúsculas, sobre el rol normalizado. Hoy hay una especialidad (`dev`); cualquier otro rol o ninguno conserva las generales. Al seleccionarse una se envía como mensaje normal, igual que las anteriores. Las de Work y Code no cambian.

**Consecuencias.** Sin solicitudes adicionales al modelo y sin cambios de protocolo ni de persistencia. La detección es textual y deliberadamente simple: un rol ambiguo recibe las sugerencias generales, que nunca dejan de estar disponibles. Incorporar otra especialidad es una entrada nueva en el catálogo, con sus pruebas.

## ADR-104 — Confianza en el espacio de trabajo, por carpeta concedida (0.0.6)

**Decisión.** Cada carpeta de un proyecto guarda si el usuario confía en ella (`project_folders.trusted`, migración 0028). Se pregunta al añadirla, en la ventana propia de `main` (sin preload ni scripts), con la ruta completa, el aviso de que la terminal corre sin sandbox y la guía de seguridad incluida en la aplicación. Confiar concede lectura y escritura; el modo de permisos, aparte, decide cuándo se pregunta. Una carpeta sin confianza queda fuera del alcance de las herramientas (se filtra en `ToolScopePort`), de la restauración de puntos y de Git: se deniega con las reglas que ya existían, sin un sistema de autorización paralelo. Retirar la confianza es inmediato; volver a darla se confirma. Las carpetas concedidas antes de la migración quedan confiables con el acceso que tenían. Referencia: la confianza de espacio de trabajo de Claude Code Desktop.

**Consecuencias.** Una carpeta nueva se añade con escritura (antes, solo lectura): es lo que dice el diálogo, y en modo «Preguntar», el predeterminado, cada operación sigue pidiendo aprobación. La confianza es por proyecto y carpeta, no por ruta: la misma ruta en otro proyecto vuelve a preguntar. El texto en español del diálogo es el que dictó el usuario (voseo), distinto del español neutro del resto de la interfaz.

## ADR-105 — La protección contra repeticiones no es la política de aprobación (0.0.6)

> **Sustituida por ADR-108.** El Repeat Guard ya no existe.

**Contexto.** En Acceso completo, CAS 0.0.5 pedía confirmar ediciones reaplicadas tras revertirlas y pruebas vueltas a ejecutar: la guarda de repetición pesaba sobre el modo, comparaba ediciones por su resultado sin mirar el archivo, trataba un comando que terminó con error como incierto y no reconocía lo envuelto en `cmd /c`.

**Decisión** (sustituye la tabla de R3.1-DISENO §5 y amplía ADR-070 y ADR-095):

1. **Archivos.** `fs.write_file` y `fs.edit` se comprueban contra el hash actual (`stateBound`): no preguntan por repetición. Escribir lo que ya está no hace nada; una inserción que ya se hizo (mismo `oldText`/`newText`, todavía presente) devuelve «sin cambios» en vez de duplicarla.
2. **Comandos.** Solo habla la última ejecución de la misma operación. Se repite sin preguntar lo que deja lo mismo que la primera vez: consultas, verificaciones, instalar dependencias, formatear, `git add` y cambiar de rama. Cualquier otro comando que ya terminó bien se confirma antes de ejecutarse otra vez, porque no se sabe si duplica un efecto. También se confirma lo interrumpido sin resultado conocido, incluido lo detenido por su límite de tiempo. Terminar con error es un resultado conocido. Las verificaciones (pruebas, lint, tipos, build) no preguntan.
3. **Clasificación.** `cmd /c`, `powershell -Command` y `bash -c` se leen como lo que ejecutan, además del resto de la línea (solo `cmd` puede contar como consulta). Git se analiza en cualquier parte del texto, también con opciones globales, `git.exe` o redirecciones; borrar o forzar ramas, etiquetas, worktrees y referencias pregunta. Es un reconocimiento textual: un script, un alias o una línea construida con variables pueden no reconocerse. Publicar (`npm publish`, `gh pr create|merge`, `gh release`, `docker push`…) pide aprobación en todos los modos. `npm run format` deja de contar como destructivo.
4. **Cambio de rama.** `git switch` y `git checkout` de una rama, o para crearla, no preguntan: git ya se niega a pisar trabajo local. Preguntan las formas forzadas o que descartan (`-f`, `-C`, `-B`, `-m`, `--discard-changes`, `.`, `--`) y un `checkout` cuyo argumento existe como archivo o carpeta, o que no se puede comprobar.

**Consecuencias.** Volver a ejecutar un script propio (`node script.js`, `npm run dev`) después de que terminó bien pide una confirmación, aunque el código haya cambiado. Un comando que terminó con error se repite sin preguntar: si había hecho parte de su trabajo, esa parte puede duplicarse. Tras un corte o una cancelación, un comando que no sea verificación ni consulta todavía puede pedir confirmación una vez. Sigue siendo una ayuda, no una garantía de «exactamente una vez», y la terminal sigue sin sandbox.

## ADR-106 — Ajustes visuales de 0.0.6 según Claude Code Desktop

> **0.0.7:** las medidas del composer las sustituye `DESIGN-SYSTEM.md` §20.1, y la ubicación del plan de trabajo está en §20.2.

**Decisión.** El encabezado lleva línea inferior de 1 px solo con el panel derecho en su borde; el separador vertical es el del redimensionador, también de 1 px. Sin texto, el botón de enviar no se ve y conserva su sitio; con texto es una flecha de retorno sin fondo; mientras corre, un cuadrado pequeño sin bloque. La flecha no está en Icon System 1.0.0: es un glifo local (`ReturnArrow.tsx`) hasta que el sistema de diseño la incorpore. En la actividad de herramientas, solo se recorta el texto del comando; hay filtros de creaciones, ediciones y comandos y las búsquedas muestran qué se buscó. El grupo «Conversaciones» no se dibuja vacío. La columna del composer de bienvenida mide 880 px para que quepan los cuatro nombres.

**Consecuencias.** `docs/diseno/` no se modificó: estas reglas quedan aquí hasta que el hilo de diseño las recoja.

## ADR-108 — Permisos según Claude Code: modos, reglas y nada más que pregunte (0.0.8)

**Contexto.** En el perfil de dogfooding (copia aislada), 9 de las 10 aprobaciones pedidas desde 0.0.6 las generó el Repeat Guard y 1 la detección de comandos destructivos, todas en «Acceso completo» y en una carpeta de confianza; en todo el historial, 38 de 49 fueron `repeat_done`. Dos capas preguntaban por encima del modo elegido: la historia de la conversación y listas de palabras.

**Referencias estudiadas** (documentación pública; código clonado solo para lectura, sin ejecutarlo ni copiarlo):

| Producto | Qué se tomó | Qué no |
|---|---|---|
| Claude Code (documentación de permisos, escritorio y seguridad) | Modos Manual, Aceptar ediciones y Omitir permisos; reglas denegar → preguntar → permitir; las reglas de denegar y preguntar siguen valiendo sin preguntas; disyuntor ante borrado de rutas críticas; aprobación recordada por comando exacto | Modos Auto (requiere un modelo clasificador) y Plan; `dontAsk`; aislamiento de la herramienta de escritura fuera de carpetas (CAS lo deniega) |
| Codex (`openai/codex`, Apache-2.0) | Separar política de aprobación y aislamiento del SO | Depender de un sandbox que CAS no tiene en Windows |
| OpenCode (MIT) | Reglas por patrón evaluadas en un único lugar; la detección de bucles no es autorización | «La última regla gana» |
| Cline (Apache-2.0) | Aprobación automática por tipo de herramienta | Marcar riesgo según lo que diga el modelo |

**Decisión.**

1. **Un solo lugar decide** (`PolicyEngine`, función pura): concesión de carpeta → regla *denegar* → borrado crítico → regla *preguntar* → modo `bypass` → regla *permitir* → modo. Nada más interviene: ni historial, ni repetición, ni listas de comandos peligrosos.
2. **Modos.** `manual` (predeterminado): lee y ejecuta consultas confinadas; pregunta para editar y para los demás comandos. `acceptEdits`: además edita con las herramientas de archivos. `bypass` («Acceso completo»): no pregunta; solo lo detienen las reglas *denegar*/*preguntar* y el borrado de una unidad, del perfil de usuario, del sistema o de la carpeta de trabajo entera. Activarlo se confirma en una ventana de `main`, con el riesgo escrito.
3. **Reglas.** `Read`, `Edit`, `Terminal`, con detalle opcional (`Terminal(git push *)`, `Edit(dist/**)`, `Read(*.env)`). Denegar y preguntar miran también cada tramo de una línea compuesta; permitir exige cubrir todos los comandos de la línea. «Permitir siempre» guarda en la capa del proyecto el comando exacto, o `Edit`/`Read`. Un archivo sensible (`.env`, claves) solo se permite una vez, salvo una regla que lo nombre.
4. **Capas.** Global y proyecto conceden; el agente, y cualquier delegación futura (`effectivePermissions(layers, ...restricciones)`), solo restringen: bajan el modo y suman *denegar*/*preguntar*. Delegar nunca amplía.
5. **Límites duros, que deniegan y no preguntan:** carpeta no concedida o sin confianza, carpeta de solo lectura, rutas protegidas de `PathGuard`.
6. **Fiabilidad, separada de la autorización.** Una edición ya aplicada no se aplica dos veces. Un comando idéntico cuyo resultado quedó realmente desconocido (cierre o caída) no se ejecuta en el primer intento: se informa al modelo para que verifique, y si lo vuelve a pedir se ejecuta. La recuperación nunca reejecuta sola. `LoopGuard` sigue deteniendo bucles sin preguntar.
7. **Trazabilidad.** `tool_calls.authorized_by` guarda qué permitió o negó cada llamada.

**Eliminado.** `repeat-guard`, `permission-rules` y la tabla `permission_rules`; la matriz por capacidad (`overrides`); los modos `ask`/`develop`/`full`; la confirmación obligatoria de comandos destructivos, publicaciones y archivos sensibles en todos los modos; las listas de comandos destructivos, de publicación y repetibles.

**Migración 0030.** `ask` → `manual` más la regla *preguntar* `Read` (antes preguntaba al leer); `develop` → `acceptEdits`; `full` → `acceptEdits` con una marca, y la interfaz ofrece activar Acceso completo: no se amplía nada sin que la persona lo pida. La matriz se traduce a reglas. Las reglas guardadas antes se descartan. Sin configuración, el modo pasa a ser `manual`, que **no pregunta al leer** carpetas concedidas; es el único cambio que relaja el valor predeterminado anterior.

**Garantías y límites.** La terminal se ejecuta con los permisos del usuario de Windows y sin sandbox. Las reglas de comandos y el disyuntor de borrado son lectura de texto: evitan errores, no contienen a un proceso. Las herramientas de archivos sí están confinadas a las carpetas concedidas. No hay modo Auto. Las reglas de sesión se pierden al reiniciar.

**Preparado para equipos de agentes** (no implementados): permisos efectivos por agente, herencia que solo restringe, reglas por proyecto, revocación inmediata, decisión registrada por llamada y aprobaciones por ejecución, que no bloquean otras ejecuciones.

## ADR-107 — Adjuntos multimodales: contenido administrado, envío real y honestidad (0.0.8)

**Contexto.** La 0.0.8 necesitaba que la persona pueda adjuntar imágenes y documentos a las conversaciones, que los modelos compatibles interpreten su contenido y que todo quede integrado con persistencia, contexto y runtime, tomando como referencia la experiencia de Claude Code Desktop. El trabajo había quedado parcialmente implementado (migración 0029, repositorio de adjuntos, extracción y servicio en el Core Host); esta decisión completa el diseño y cierra las preguntas abiertas.

**Referencias estudiadas** (documentación pública; código solo para lectura): Claude Code Desktop (composer con botón `+`, pegado y arrastrar y soltar, vista ampliada de imágenes), OpenAI (content parts `image_url` en data URL), Anthropic (bloques `image` con `source.base64`), Ollama/Basalt (campo `images` y `input_modalities`).

**Decisión.**

1. **Almacenamiento administrado por hash.** Los bytes viven en un blob store administrado (`BlobStore`) fuera de SQLite; la base de datos solo guarda metadatos, hash de contenido (`sha256`) y asociaciones mensaje/conversación (migración 0029). Deduplicación natural por hash, huérfanos y temporales con limpieza; nada de binarios grandes en SQLite.
2. **El Core Host decide todo sobre el contenido.** El renderer solo envía bytes reales (`attachments.stage`) o pide el diálogo nativo (`attachments.pick`, que main abre y devuelve contenido, nunca rutas). Límites de cantidad, tamaño total y tipo se revalidan contra el contenido real; un archivo rechazado se cuenta y se informa (`skipped`), nunca se guarda. Un diálogo cancelado es un resultado vacío, no un error.
3. **Inspección por contenido, nunca por nombre.** El inspector sniffa los bytes (PNG/JPEG/WebP/GIF, TXT, Markdown, JSON, CSV, XML, YAML, código, logs, PDF, DOCX). Lo que no se puede extraer se informa honestamente: no se afirma que se interpretó contenido no extraíble.
4. **El texto extraído son datos no confiables.** El contenido de documentos se enmarca como datos (`UNTRUSTED_FRAME` en el contexto), no como instrucciones privilegiadas. Adjuntar un archivo no concede confianza sobre su carpeta de origen.
5. **Envío multimodal real.** Un módulo compartido (`packages/providers/src/multimodal.ts`) arma el contenido por adaptador: openai-compatible usa content parts con `image_url` en data URL (verificado en vivo contra Basalt/Qwen4-35B-A3B con una imagen PNG sintética: el modelo describió correctamente un círculo blanco sobre fondo rojo); anthropic usa bloques `image` con `source.base64`; openai usa `input_image`. Las rutas locales nunca se envían como sustituto del contenido.
6. **Capacidad diferenciada, sin descartar en silencio.** El soporte de visión se distingue en confirmado/desconocido/incompatible según lo que declare el proveedor o el catálogo; cuando el modelo no admite imágenes no se descartan en silencio: se conserva el adjunto y se informa. Los adjuntos se preservan al cambiar de modelo.
7. **Contexto y tokens honestos.** La estimación de contexto cobra las imágenes (~160 tokens fijos por imagen) sin contar la cadena Base64 como texto conversacional; la compactación preserva las referencias y no duplica adjuntos en reintentos (los ids `pending` del hilo se ligan una sola vez).
8. **Interfaz según Claude Code Desktop.** Botón `+` del composer, Ctrl+V solo para archivos de imagen (el pegado de texto no se interfiere), arrastrar y soltar, miniaturas y chips con nombre y tamaño, quitar antes del envío, envío posible sin texto. Las imágenes del historial se abren en una vista ampliada que se cierra con Escape. Composer anclado, desplazamiento único, tema claro/oscuro, i18n es/en neutro y accesibilidad de teclado.
9. **Seguridad.** Tipos y tamaños validados contra bytes reales; blob store hash-addressed (sin path traversal); límites en ZIP; contenido enmarcado como no confiable; los logs no llevan contenido de adjuntos. El sistema de permisos no se modificó.

**Integración en 0.0.9.** Los adjuntos de mensajes anteriores viajan también en las peticiones posteriores (`docs/desarrollo/ADJUNTOS-EN-TURNOS-ANTERIORES.md`), y se corrigieron tres fallos que impedían el envío real desde la aplicación.

**Garantías y límites.** GIF animados se muestran con su primer cuadro (limitación declarada en la interfaz). Documentos escaneados o predominantemente visuales se informan como sin texto extraíble. La capacidad de visión declarada por el proveedor es lo que CAS supone; una declaración incorrecta del proveedor se refleja en el fallo del proveedor, no se oculta.

## ADR-109 — Razonamiento por proveedor y modelo: capacidades explícitas y honestidad (0.0.9)

**Contexto.** La 0.0.9 necesitaba permitir elegir el razonamiento de las solicitudes sin asumir que todos los proveedores admiten lo mismo. Los adaptadores existentes son heterogéneos: Anthropic envía `thinking: { type: 'enabled', budget_tokens }`; OpenAI (Responses) traduce el presupuesto a `reasoning: { summary: 'detailed' }`; OpenAI-compatible solo lee deltas de razonamiento y no envía parámetros; Ollama deriva la capacidad de `thinking`. No existía una representación común, ni persistencia de la elección, ni una fuente honesta de qué ofrece cada modelo.

**Decisión.**

1. **Modelo de datos explícito.** `packages/protocol` define `REASONING_EFFORTS` (`off|low|medium|high`), `ModelReasoningCapabilities { supported, efforts, budget }` y `ReasoningSettings { effort?, budgetTokens? }` (estricto). El presupuesto de tokens y los niveles de esfuerzo son dimensiones independientes: no todo proveedor que admite razonamiento admite niveles.
2. **Capacidades calculadas, nunca simuladas.** El Core Host traduce los overrides y las capacidades del catálogo a `modelReasoningCapabilities(kind, stored)`: Anthropic declara presupuesto por solicitud sin niveles; OpenAI declara soporte sin niveles ni presupuesto; el resto no declara nada. `run-engine` solo envía un esfuerzo que el resolvedor del proveedor liste dentro de `reasoning.efforts`, y solo manda budget cuando `reasoning.budget` es verdadero.
3. **Persistencia de la elección.** La elección del run viaja en `runs.reasoning_settings_json` (migración aditiva 0031). Al reanudar un run se conserva la elección almacenada; una elección nueva solo se guarda si el proveedor la admite (filtrado en el Core Host con `keepReasoningSettings`, que devuelve `null` cuando no hay nada admisible: «valor por defecto del proveedor»).
4. **Interfaz honesta.** El selector del composer (`ReasoningPill`, UX-02) muestra únicamente niveles admitidos y se oculta por completo cuando el modelo no ofrece razonamiento configurable. Mientras no exista una fuente verificada de niveles por adaptador, la lista devuelta está vacía: la UI no ofrece lo que el runtime descartaría. La selección se recuerda por modelo (localStorage) y aplica a solicitudes posteriores sin alterar una ejecución en curso.
5. **Adjuntos con extracción registrada (E8).** El servicio de adjuntos registra `extractedChars`/`transformed` al preparar el archivo, con los bytes ya en mano; la composición expone la resolución de partes del runtime como seam verificable (`attachmentParts`). Las pruebas de integración (`attachments-integration.test.ts`) recorren inspección por bytes, registros honestos y partes de modelo (DOCX como texto, escaneado informado, imagen solo con visión).

**Actualización (2026-12-13).** Hay niveles donde el propio motor lo declara: un proveedor local compatible cuyo `/props` se identifica como Basalt y admite esfuerzo ofrece `off`, `low` y `high` (en Qwen4 `medium` equivale a `high`), y el adaptador envía `reasoning_effort` (`off` como `none`). La detección ocurre al actualizar los modelos. OpenAI y Ollama no ofrecen niveles. En Anthropic no se envía `thinking` cuando la petición lleva herramientas: exigiría devolver los bloques de razonamiento, que CAS no guarda.

**Garantías y límites.** CAS no envía parámetros incompatibles ni simula soporte: lo que el proveedor no declara, no se ofrece. La elección de razonamiento de un run en curso no se modifica; la del composer aplica a lo siguiente. La contabilidad de tokens de razonamiento sin duplicar queda registrada en el backlog (0.0.9), junto con la verificación pendiente de las formas de esfuerzo por adaptador que activaría el selector completo.

## ADR-110 — Prefijo estable, métricas del motor y caché por proveedor (rendimiento)

**Contexto.** Un servidor local reutiliza la caché KV solo mientras cada petición prolonga la anterior. Basalt, además, guarda por hueco tres puntos de reanudación (fin del sistema y las dos últimas peticiones): cualquier cambio anterior obliga a releer casi todo. CAS reescribía texto ya enviado.

**Decisión.**

1. **Lo ya enviado no se reescribe.** El registro de operaciones del host (al inicio de la conversación) se genera una vez por resumen y alcance; las operaciones posteriores se ven en los turnos. Se regenera si cambia lo que está sin resolver (resultado desconocido), el resumen o los permisos.
2. **La nota de la aplicación se queda donde se envió.** Cada petición del usuario conserva su nota en las peticiones siguientes; nunca se le añade ni se le quita después. Un cambio de alcance la descarta.
3. **Los adjuntos ocupan el lugar de su mensaje** en todas las peticiones de la ejecución (antes se duplicaban en la primera y desaparecían desde la segunda).
4. **Anthropic pide caché** (`cache_control` en la última herramienta, en el sistema y al final de la conversación).
5. **Contrato de uso único:** `inputTokens` es toda la entrada; `cachedInputTokens`, `cacheCreationInputTokens` y `reasoningOutputTokens` son partes de las cifras y solo aparecen si el proveedor las informa.
6. **Métricas del motor**, solo números e identificadores, desactivadas salvo que alguien las pida (`CAS_PERF_LOG=<archivo>`, una línea JSON por petición y por compactación).
7. **Lecturas sin pérdidas silenciosas:** `fs.read_file` corta en una línea e indica `startLine` para continuar.

**Descartado.** Ejecutar herramientas en paralelo (las lecturas tardan milisegundos y el coste está en las peticiones al modelo; se pide agrupar llamadas en una respuesta). Devolver el razonamiento al historial (la plantilla lo admite, pero aumenta el contexto; con los puntos de reanudación de Basalt omitirlo solo cuesta reprocesar la última respuesta). Resumir con el prefijo de la conversación (ahorraría una lectura por compactación; cambia el contrato del resumidor).

**Límites.** La nota y el registro fijados viven en memoria: tras reiniciar la aplicación se regeneran y la primera petición relee. La omisión de resultados antiguos y la compactación siguen invalidando la caché, a propósito y por lotes. Los adjuntos de peticiones anteriores se vuelven a enviar con los mismos bytes; ocupan contexto hasta que se compacta.

**Preparación para equipos de agentes** (no implementados). Falta, antes de ellos: un planificador de peticiones por proveedor (límite de concurrencia; un servidor con un hueco no admite alternar conversaciones sin pagar la relectura), identificador de sesión hacia el proveedor para la afinidad de hueco, presupuesto de tokens por equipo, y reparto de resultados por referencia en lugar de copiar historiales. Las cachés por conversación del `ContextManager` (4 transcripciones, 32 estados) habrá que dimensionarlas por agentes activos.

**Ampliación de ADR-110 (2026-12-13).** `fs.edit` admite `moreEdits` (hasta 7 cambios más del mismo archivo, todos o ninguno; una operación, un `operationDigest`). Las métricas opcionales cubren además herramientas, coste de los resúmenes y duración de cada ejecución; el archivo de `CAS_PERF_LOG` se limita a 10 MB más el anterior. Un lote solo se acepta si la aprobación muestra todos sus cambios enteros. Sobre la nota del plan hay tres excepciones al punto 2: las peticiones sin herramientas no la llevan; una petición nueva sin plan lo dice si antes se envió una nota; y al reanudar, la petición que fue sin nota o diciendo que no había plan toma la vigente.

## ADR-111 — Motor único de agentes sobre las bibliotecas oficiales de Pi — [APROBADO 2026-12-13 (encargo directo)]

**Contexto.** CAS 0.0.9 lleva su propio motor de agentes en `@cas/core` (`ConversationRuntime`, `run-engine`, `ContextManager`, reintentos, guarda de bucles) con adaptadores HTTP propios en `@cas/providers` y un `ToolHost` en el Core Host. El encargo de 0.0.10 es reemplazarlo íntegramente por un motor construido sobre las bibliotecas oficiales de Pi (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, fijadas en `1.10.0`), conservando CAS como producto independiente y todas las capacidades de la 0.0.9.

**Decisiones.**

1. **Paquete nuevo `@cas/pi-engine`.** Aloja la integración con Pi porque `@cas/core` no puede importar E/S de Node y Pi hace fs/child_process. Dentro del paquete solo se permite dependecer de `@cas/protocol` (misma regla que las demásfeature packages); todo lo específico de CAS entra por puertos inyectados desde el Core Host: sumidero de eventos, política, alcance/carpetas, aprobaciones, clasificación de operaciones, secretos, directorios de datos y resoluciones de proveedor/planes/artefactos.
2. **Pi embebida, sin selector ni respaldo.** Las bibliotecas se usan como dependencias de CAS (no hay CLI externo ni servidor, ningún selector de motor y ningún retorno al runtime antiguo). Se añaden adaptadores pequeños solo donde hace falta; no se construyen abstracciones redundantes sobre Pi.
3. **Interoperación de módulos.** Los paquetes de Pi son ESM-only y exigen Node >= 22.19.0; los paquetes de CAS son CJS (`module: Node16`). La carga se hace con `import()` dinámico desde CJS: TypeScript Node16 lo preserva en la salida (verificado), y el entorno lo cumple (Node del sistema 24.15.0; Electron 45.7.0 trae Node 24.23.0, verificado con `ELECTRON_RUN_AS_NODE`). En el bundle del Core Host, `@cas/pi-engine` queda externalizado (es dependencia de `apps/desktop`) y Node resuelve Pi en tiempo de ejecución desde `node_modules`.
4. **Persistencia.** D1 establece perfiles limpios con marcador por entorno. No se importa historial ni se purgan perfiles. SessionManager mantiene la rama del modelo por conversación. SQLite conserva mensajes de interfaz, ejecuciones, permisos, actividad y resumen. Las migraciones de esquema se conservan. Al borrar, se espera la cancelación y se exige retirar el JSONL antes de eliminar el índice.
5. **Autorización.** tool_call delega en PiOperationAuthorizer y PolicyEngine. El digest vincula parámetros y estado previo. Tras aprobar se vuelven a comprobar identidad y permisos. La operación nativa recibe el permiso ligado a su ejecución.
6. **Proveedores.** ModelRuntime toma el modelo de SQLite. D2 permite OpenAI-compatible local sin clave, sin enviar credenciales artificiales. Se comprueba el destino al enviar y se rechazan redirecciones. D3 desactiva CacheWarmer. Se conserva la caché normal del proveedor.
7. **Eventos.** AgentSessionEvent alimenta Studio Protocol. Se separan uso informado, ausencia de datos y estimaciones del panel.
8. **Herramientas.** Pi aporta las fábricas nativas. CAS aporta PathGuard, comprobación de escritura, diario y restauración. ProcessSupervisor controla los procesos N2 con permisos del usuario. grep queda bajo supervisión. plan y artifact son herramientas de producto.
9. **Ejecución.** D4 mantiene la cola de CAS y usa finishTurn para ceder. Pi gestiona streaming, cancelación y reintentos. CAS persiste estados y detecta observaciones repetidas.
10. **Compactación.** D5 utiliza session_before_compact y generateSummaryWithUsage para una petición de resumen con metadatos opcionales. session_compact vincula la entrada al registro del producto. Las sugerencias requieren aceptación.
11. **Modelo.** La selección de modelo e instrucciones vigentes forman parte de la configuración efectiva. El esfuerzo se adapta al modelo.
12. **Auditoría.** D6 autoriza R0–R5 en conjunto. La evaluación independiente y la prueba secuencial de Chris quedan pendientes.
13. **Privacidad.** La sesión JSONL conserva marcadores cas-scope por ejecución. La proyección de Pi se coteja por identidad de entrada, contenido y alcance registrado en SQLite. La falta de procedencia o correlación bloquea la solicitud. En turnos revocados se sustituyen también entradas de usuario y adjuntos. El historial visible se conserva. El control se aplica en agent.transformContext y se revalida al enviar. La compactación usa la misma proyección autorizada, incluido el resumen anterior.

**Alternativas descartadas.** Mantener los dos motores con selector (duplica superficie y mantenimiento; el encargo es motor único); ejecutar el CLI de Pi como subprocess o en modo RPC (proceso externo, acoplo frágil, sin control fino de permisos); portar Pi a CJS (inviable: es ESM-only de terceros).

**Consecuencias.** Se elimina el código del motor viejo (runtime, context-manager, retry-policy, loop-guard, adaptadores HTTP de `@cas/providers` para streaming, ejecución de `ToolHost`) una vez sustituido. Riesgos gestionados: integridad de las sesiones nuevas, paridad de permisos (gate único sobre Pi), y la restricción de inferencia concurrente única de servidores como Basalt (las pruebas de inferencia real son secuenciales y las ejecuta Chris). La arquitectura permite equipos de agentes futuros mediante sesiones independientes, sin equipo de agentes en esta etapa.

## ADR-112 — Cronología de la conversación sobre Pi

CAS conserva las posiciones de los bloques de texto y razonamiento de Pi en el JSON del mensaje visual. Son referencias dentro del texto existente. El diario vincula cada herramienta con la posición de la respuesta y publica los cambios reales de estado. Al recargar, la vista lee esos datos sin volver a ejecutar operaciones. Los mensajes sin posiciones mantienen la presentación histórica. Pi conserva la sesión y controla la inferencia y la compactación. La preferencia de umbral se traduce a la reserva del disparador nativo. La reserva de respuesta del panel se calcula por separado.

## ADR-113 — Dos modos principales: Chat y Code; Work se integra en Chat y en los proyectos compartidos (0.0.15, E1) — [APROBADO 2026-12-15 (decisión de producto)]

**Contexto.** CAS 0.0.14 definía tres modos (Chat, Work y Code) como perfiles sobre el mismo runtime (ADR-025). La revisión de producto de 0.0.15 reduce los modos principales a dos: **Chat** (conversaciones generales) y **Code** (sesiones de desarrollo). Las funcionalidades de Work se integran en Chat y en los proyectos compartidos. Esta primera etapa (E1) cubre la separación funcional de modos, la navegación, el historial y la compatibilidad con los datos existentes; los entornos reutilizables, la biblioteca unificada, los paneles nuevos, los coordinadores y los equipos de agentes quedan para etapas posteriores.

**Decisiones.**

1. **Un único motor, sin duplicar.** Los dos modos comparten el mismo runtime, las sesiones Pi y la persistencia (Pi SDK FIRST). El modo es un perfil de interfaz y de clasificación de conversaciones, no un motor ni un almacenamiento aparte.
2. **Clasificación de datos existentes, sin reescribirlos.** La columna `threads.mode` conserva `'chat' | 'work' | 'code'`: `'work'` queda como valor **legacy** (lo leen las conversaciones creadas por 0.0.14 y anteriores). El renderer las clasifica en Chat mediante `classifyThreadMode` (`'work'` y `'chat'` → Chat; `'code'` → Code), así ninguna conversación se pierde ni se duplica y los casos heredados siguen accesibles. No hay migración SQL de reescritura.
3. **Esquemas tolerantes con lo persistido.** `threadModeSchema` y `settingsValueSchemas.mode` aceptan `'work'` como legacy para que las filas y preferencias antiguas sigan parseando; el renderer solo escribe `'chat'` o `'code'`. Una preferencia `'work'` restaurada abre Chat.
4. **Historial lateral por modo con última vista.** La barra lateral muestra las conversaciones clasificadas del modo activo. Cada modo recuerda su última vista (ruta, conversación y proyecto abiertos) en memoria de sesión: cambiar de modo restaura lo que ese modo mostraba. Cambiar de modo nunca cancela, reinicia ni interrumpe agentes, subagentes ni sesiones: la caché de ejecuciones en vivo y el Core Host siguen vivos.
5. **Proyectos compartidos.** La interfaz de proyectos es la misma en ambos modos y lista todas las conversaciones del proyecto (sin filtrar por modo). Abrir un proyecto no cambia el modo: la barra lateral conserva la navegación del modo activo. Las conversaciones nuevas creadas dentro de un proyecto se crean con el modo activo.
6. **Diferenciación funcional Chat/Code.** Code conserva el contexto de repositorio, las acciones de paneles (archivos, navegador, terminal), las pestañas Code del panel derecho y sus sugerencias. Chat conserva las sugerencias generales por rol de agente y el panel de contexto. Las cadenas y el catálogo de sugerencias de Work permanecen en i18n para su integración posterior en Chat. Los controles de programación (repositorio, rama y acciones de paneles) corresponden a las **sesiones de Code** y viven fuera del espacio de proyectos: dentro de la vista embebida de un proyecto el subheader no se renderiza nunca, sea cual sea la sesión abierta; dentro de la vista de proyecto la cabecera, la conversación, el compositor y el panel Hilos/Contexto son idénticos en ambos modos y solo cambia la navegación lateral; el texto del compositor sigue al tipo de vista (sesión de Code → texto de código; vista general del proyecto → texto general).
7. **Atajos.** `Ctrl+1` Chat, `Ctrl+2` Code. Work deja de tener atajo.
8. **Adjuntos de mensajes en cola.** Al abrir el perfil, el renderer comunica al Core Host qué adjuntos pendientes pertenecen a mensajes en cola. El Core Host conserva esos registros y limpia los borradores abandonados. La reconciliación solo alcanza adjuntos que ya estaban pendientes al arrancar el Core Host.

**Alternativas descartadas.** Migrar `threads.mode` de `'work'` a `'chat'` con SQL (reescribe datos históricos y pierde la procedencia; la clasificación en lectura es suficiente y reversible); mantener Work como modo oculto (superficie doble sin decisión de producto);
filtrar la lista de conversaciones de un proyecto por modo (los proyectos son compartidos y su interfaz es única).

**Consecuencias.** El selector de modos, el encabezado y la pantalla de bienvenida muestran dos entradas. Las conversaciones legacy de Work aparecen en el historial de Chat. `docs/diseno/NAVEGACION.md` (hilo de diseño, no editable) y los prototipos V2.4/V2.5 conservan la descripción histórica de tres modos; la evidencia de captura V2.4 (`CAS_CAPTURE_V24`) queda como referencia histórica. La verificación final de la etapa la hace un agente distinto del que implementó.

## ADR-114 — La pestaña Contexto administra los recursos del proyecto: tres categorías honestas, fijados como referencias y copias administradas (0.0.16)

**Contexto.** El espacio del proyecto (ADR-113) mostraba en la pestaña Contexto una lista plana de documentación e hilos. El encargo directo de Chris (2026-12-15, rama `feat/dogfooding-0.0.16`) la convierte en un área real de administración de los recursos compartidos del proyecto, con referencia visual de Claude Desktop: archivos, documentación, artefactos, carpetas vinculadas y fijados, con persistencia real y visores honestos. Restricciones del encargo: Pi SDK FIRST para todo lo relativo al acceso del agente (sin mecanismos paralelos al motor); no ampliar permisos ni explorar rutas fuera del alcance autorizado; no cargar automáticamente el contenido de las carpetas al contexto del modelo; reutilizar servicios, componentes, modelos, permisos y visores existentes; sin cuotas inventadas, funciones simuladas ni datos fabricados; sin coordinadores, equipos, entornos reutilizables ni biblioteca global de recursos en esta etapa.

**Decisiones.**

1. **Tres categorías que nunca se mezclan.** Carpetas concedidas (se exploran en su sitio a través de `PathGuard`; nunca se copian ni se mueven), archivos incorporados (el contenido se copia al store de blobs administrado por la app, deduplicado por `sha256`) y recursos gestionados por la app (documentación `project_docs` y artefactos). Cada fila muestra su categoría real: una carpeta nunca parece un archivo copiado y un archivo incorporado nunca parece una referencia externa.
2. **Fijados como referencias, nunca como copias.** `project_pins` guarda una referencia (`resource_key` única por `(project_id, resource_key)` vía `projectResourceKey`) a un recurso existente: carpeta, archivo de una carpeta concedida, documentación o archivo incorporado. Fijar no copia, no mueve ni concede acceso; si el recurso deja de existir, el pin se limpia solo (`deleteFor`, sanado en el listado).
3. **Contenido, nunca rutas, a través del puente.** `projectFiles.pick` usa el `FilePicker` nativo (el mismo mecanismo que los adjuntos, ADR-107): el contenido llega al Core Host y se guarda en `project-blobs` bajo `dataDir`; las rutas del diálogo no cruzan el bridge. `protectedRoots = [dataDir]` impide que una carpeta concedida alcance los datos de la app (base de datos, secretos, blobs).
4. **Disponibilidad ≠ consumo de tokens.** Explorar o fijar una carpeta no carga su contenido al contexto del modelo; nada de la pestaña se envía a la inferencia. Los límites viven en `PROJECT_RESOURCE_LIMITS` (protocolo): 20 MB por archivo incorporado, 8 archivos por selección, preview de 2 MB o 200 000 caracteres y 500 entradas por listado. Los excedentes se reportan (`skipped`, `truncated`), nunca se simulan.
5. **Visores honestos.** `projectResources.preview` devuelve una unión discriminada `text | image | none{reason}`: texto real (Markdown renderizado con el visor existente), imagen o «nada» con motivo localizable (demasiado grande, sin soporte o copia desaparecida). No hay previsualizaciones fabricadas ni contenido truncado sin aviso.
6. **Superficie nueva sin tocar lo aprobado.** Ocho métodos en `@cas/protocol` (`projectPins.list|add|remove`, `projectFolders.entries`, `projectResources.preview`, `projectFiles.list|pick|remove`) con esquemas Zod estrictos; migración aditiva `0035_project_resources` (tablas `project_files` y `project_pins`); repositorios que validan con los esquemas del protocolo. Los flujos Chat/Code y los proyectos aprobados no se modifican.
7. **Reutilización antes que duplicación.** La UI reutiliza `Menu`, `ProjectedDialog`, `MarkdownBody`, `formatBytes`, `relativeTime`, `PathGuard`, `BlobStore`, `FilePicker` y los diálogos de documentación existentes. El CSS sigue las variables de tema (claro/oscuro) y los iconos solo del catálogo generado (`icons.generated.ts`).
8. **Carpetas vinculadas con administración explícita.** El clic en una fila de carpeta abre Ajustes del proyecto → Entorno (donde se vinculan y quitan); la acción explícita «Explorar archivos» navega dentro del panel vía `projectFolders.entries` (`PathGuard`, symlinks omitidos, lecturas acotadas, siempre dentro de la carpeta concedida).

**Alternativas descartadas.** Copiar el contenido de las carpetas concedidas al espacio del proyecto (duplica datos, rompe la procedencia y amplía la superficie de escritura); fijar archivos copiándolos (un pin no es una propiedad; la referencia conserva una única fuente de verdad); cargar listados de carpetas al contexto del modelo (disponibilidad ≠ consumo, y el encargo lo prohíbe); inventar cuotas o previsualizaciones simuladas (los límites son reales y se reportan).

**Consecuencias.** La pestaña Contexto es superficie de administración real con persistencia (SQLite + blobs) y visores fieles. Borrar un proyecto limpia sus filas (cascade SQL) y los blobs que ya nadie referencia (`dropForProject` envuelve `projects.delete`). La verificación de esta entrega fue acotada (typecheck por ámbitos, ESLint de los ficheros tocados y pruebas focalizadas; sin `pnpm check` completo ni inferencia real, por instrucción); la verificación final de la etapa corresponde a un agente distinto del que implementó.
