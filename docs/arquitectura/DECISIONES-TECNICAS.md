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
