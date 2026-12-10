# Arquitectura general

Estado: Revisión 2 (2026-12-09). Topología **[APROBADO D-01, sujeto a validación técnica en R0]**; resto **[PROPUESTA]**. Fuentes consultadas el 2026-12-09/10 (ver final).

## 1. Evaluación del stack propuesto por Chris

| Tecnología | Veredicto | Justificación |
|---|---|---|
| Electron | **Mantener** | Única opción madura que da Chromium (navegador integrado, `WebContentsView`, vista previa de apps), Node en el mismo binario (procesos hijos, PTY, SQLite nativo) e instalador/actualizador probados en Windows. **[VERIFICADO]** Electron 45 es la última estable (45.6.1, 2026-12-03); se soportan las 3 últimas majors (45, 44, 43). |
| Tauri (alternativa evaluada) | Descartar por ahora | Menor consumo, pero WebView2 no permite un navegador controlable equivalente, el núcleo existente es TypeScript/Node (requeriría *sidecar* Node igualmente) y complica el reaprovechamiento del núcleo experimental. |
| React + Vite | **Mantener** | Ecosistema, compatibilidad con el prototipo UI y con `electron-vite`. |
| TypeScript estricto | **Mantener** | Contratos compartidos entre procesos y paquetes. |
| Node.js | **Mantener** | Se usa el Node embebido en Electron; el usuario final no instala Node. **[VERIFICADO]** el equipo de Chris ejecuta una app Electron 45.6.1 con Node 24.23.0. |
| SQLite | **Mantener** | Local, transaccional, FTS5, un solo archivo, backups simples. Acceso: ver ADR-006. |
| IPC seguro | **Mantener y endurecer** | Protocolo propio validado con esquemas sobre `MessagePort`, no `ipcRenderer` expuesto. |
| Monorepo con workspaces | **Mantener** | pnpm workspaces; sin Turborepo/Nx al inicio (ADR-003). |
| Instalador Windows | **Mantener** | electron-builder + NSIS por usuario + electron-updater (ADR-010). |
| i18n es/en, temas | **Mantener** | i18next + react-i18next; tokens CSS de diseño. |

Conclusión: **se adopta el stack propuesto sin cambios de tecnología base**, con precisiones sobre topología de procesos, acceso a SQLite y empaquetado.

## 2. Topología de procesos

```mermaid
flowchart LR
  subgraph Electron["Aplicación Electron"]
    M["Proceso main<br/>ventanas, menú, tray,<br/>notificaciones, updater,<br/>broker de puertos,<br/>SecretBroker (safeStorage)"]
    R["Renderer (React)<br/>sandbox + contextIsolation<br/>sin Node"]
    P["Preload mínimo<br/>expone casBridge.connect()"]
    C["Core Host<br/>(utilityProcess, Node)<br/>runtime de agentes,<br/>SQLite, contexto,<br/>motores, herramientas"]
    A["Artefactos / navegador<br/>WebContentsView aislados<br/>partición propia"]
  end
  subgraph Hijos["Procesos hijos supervisados por Core Host"]
    E1["Motores administrados<br/>llama-server, basalt…"]
    T["Terminales (ConPTY)"]
    MCP["Servidores MCP stdio"]
    DEV["Servidores de desarrollo"]
  end
  EXT["Motores externos<br/>Ollama, Strata, otros"]
  CLOUD["Proveedores cloud<br/>Anthropic, OpenAI,<br/>DeepSeek, OpenRouter"]

  R --- P
  P <-->|MessagePort<br/>Studio Protocol| C
  M -->|crea y entrega puertos| P
  M <-->|canal privado: control,<br/>salud y secretos| C
  C --> E1 & T & MCP & DEV
  C -->|HTTP local| EXT
  C -->|HTTPS| CLOUD
  M --> A
```

### Por qué un Core Host en `utilityProcess`

- **Aislamiento**: el `main` de Electron queda pequeño y siempre receptivo; un fallo del runtime (memoria, excepción nativa) no tumba ventanas, y `main` puede reiniciarlo.
- **Rendimiento**: SQLite síncrono, tokenización y E/S no bloquean ni la interfaz ni el bucle de eventos de `main`.
- **Portabilidad**: el Core Host es Node puro. El mismo código se ejecutará en el futuro como `apps/server` (servidor remoto) detrás de WebSocket, sin reescritura.
- `utilityProcess` es la API oficial de Electron para procesos hijos Node con soporte de `MessagePort` hacia renderers.

**[PENDIENTE]** Verificar en R0 (validación integrada en la primera app) que los módulos nativos (SQLite, `node-pty`) cargan en `utilityProcess` con Electron 45 y medir memoria. Plan B: ejecutar el Core Host dentro de `main` en *worker threads*, manteniendo el mismo protocolo.

### Secretos entre procesos

**[VERIFICADO]** `safeStorage` solo existe en el proceso main y su API síncrona se retira en Electron 46. Por eso `main` aloja un **SecretBroker** mínimo (cifrar/descifrar con la API asíncrona) al que solo el Core Host accede por un canal privado; el renderer nunca. Detalle en SEGURIDAD.md §12.

## 2b. Ubicación de ejecución, niveles de confianza y almacenamiento

- **Runtime del agente ≠ inferencia**: el bucle del agente, herramientas y permisos corren en el Core Host local; la inferencia puede ser un motor local (administrado o externo), un proveedor cloud o, en el futuro, un motor remoto. Ver PROVEEDORES-Y-MOTORES.md §10 y CONTRATOS-TECNICOS.md §13.
- **Niveles de confianza N1/N2/N3**: las herramientas implementadas por la app (N1) se distinguen de los procesos que corren con permisos del usuario (N2: terminal, MCP stdio, plugins, agentes externos). No hay aislamiento del SO (N3) antes de V1. Ver SEGURIDAD.md §1.
- **Almacenamiento configurable** por categoría y disco mediante `StorageManager`. Ver ALMACENAMIENTO.md.

## 3. Capas lógicas (arquitectura hexagonal)

```mermaid
flowchart TB
  UI["apps/desktop/renderer<br/>React + @cas/ui"] -->|Studio Protocol| API
  subgraph CORE["@cas/core (sin Electron, sin I/O directa)"]
    API["Servicios de aplicación<br/>ChatService, ProjectService,<br/>RunService, ApprovalService…"]
    DOM["Dominio<br/>Thread, Message, Run, Agent,<br/>ModelRef, Task, Permission"]
    ORQ["Orquestador<br/>scheduler, coordinador"]
    CTX["Context Manager"]
    POL["Motor de políticas<br/>permisos y aprobaciones"]
    API --> DOM & ORQ & CTX & POL
  end
  CORE -->|puertos| PORTS
  subgraph PORTS["Puertos (interfaces en @cas/protocol)"]
    P1[ModelProvider]
    P2[EngineManager]
    P3[Repositories]
    P4[ToolHost]
    P5[SecretStore]
    P6[Clock / IdGen / Notifier]
  end
  P1 --> PR["@cas/providers"]
  P2 --> EN["@cas/engines"]
  P3 --> PE["@cas/persistence"]
  P4 --> TO["@cas/tools"]
  P5 --> SS["apps/desktop main<br/>(SecretBroker / safeStorage)"]
```

Regla: **el núcleo depende de interfaces, nunca de implementaciones**. `apps/desktop/core-host` es la *raíz de composición* que conecta implementaciones concretas. Esto permite pruebas con dobles, sustituir el núcleo experimental por partes y crear `apps/server` más adelante.

## 4. Modelo conceptual

```mermaid
erDiagram
  PROJECT ||--o{ THREAD : contiene
  PROJECT ||--o{ PROJECT_FOLDER : vincula
  PROJECT ||--o{ MEMORY : tiene
  THREAD ||--o{ MESSAGE : "árbol de mensajes"
  THREAD ||--o{ RUN : ejecuta
  THREAD }o--|| AGENT : "responsable"
  RUN ||--o{ RUN_STEP : registra
  RUN_STEP ||--o| TOOL_CALL : "puede ser"
  TOOL_CALL ||--o| APPROVAL : "puede requerir"
  RUN }o--|| MODEL_REF : "usa (resuelto por ejecución)"
  MODEL_REF }o--|| PROVIDER : "pertenece"
  PROVIDER }o--o| ENGINE : "servido por (local)"
  THREAD ||--o{ COMPACTION : resume
```

- **Thread**: cualquier conversación. La conversación principal de un proyecto es un thread con `role = 'coordinator'`; los hilos especializados tienen `parent_thread_id`.
- **Run**: una ejecución del agente en respuesta a un turno. Es la unidad de cancelación, recuperación, presupuesto y auditoría.
- **Agent**: definición reutilizable (instrucciones, herramientas, requisitos de capacidades, preferencias de modelo). No contiene credenciales ni está atado a un proveedor.
- **ModelRef**: `{providerId, modelId, engineId?}` resuelto en cada Run.

## 5. Ciclo de una ejecución (Run)

```mermaid
sequenceDiagram
  participant UI as Renderer
  participant CH as Core Host
  participant CM as Context Manager
  participant SC as Scheduler
  participant PV as Provider adapter
  participant TH as ToolHost
  participant DB as SQLite
  UI->>CH: chat.send(threadId, contenido, modelRef?)
  CH->>DB: persistir mensaje usuario (tx)
  CH->>CH: crear Run (queued)
  CH->>SC: solicitar ranura (engine/provider bucket)
  SC-->>CH: ranura concedida
  CH->>CM: construir contexto(thread, modelo efectivo)
  CM-->>CH: prompt + maxOutput efectivo (o compactación previa)
  CH->>PV: stream(request, AbortSignal)
  PV-->>CH: deltas / tool_call / usage
  CH-->>UI: eventos run.delta (agrupados)
  CH->>TH: ejecutar herramienta (policy check)
  TH-->>CH: requiere aprobación
  CH-->>UI: approval.requested
  UI->>CH: approval.resolve(allow_once)
  TH-->>CH: resultado
  CH->>PV: continuar con resultado
  PV-->>CH: fin + usage
  CH->>DB: persistir pasos, uso, estado completed
  CH-->>UI: run.completed
```

Estados de Run: `queued → preparing → streaming ⇄ awaiting_tool ⇄ awaiting_approval → completed | failed | cancelled | interrupted`.

## 6. Modos como perfiles (los tres son pilares de la beta)

| Aspecto | Chat | Work | Code |
|---|---|---|---|
| Herramientas por defecto | memoria, artefactos, web (R8) | archivos (carpetas concedidas), web, artefactos, navegador, MCP, skills, tareas programadas | archivos, terminal, Git básico, diffs, pruebas, checkpoints, vista previa |
| Política por defecto | sin acceso a archivos | lectura libre en carpetas concedidas, escritura con aprobación | escritura con checkpoint, comandos con aprobación |
| Interfaz | conversación centrada | conversación + panel de progreso y archivos | conversación + archivos + diff + terminal |

Todos usan los mismos `Thread`, `Run`, `ToolHost`, `PolicyEngine` y `ContextManager`.

## 7. Comunicación interfaz ↔ núcleo

- **Studio Protocol** (`@cas/protocol`): mensajes JSON con sobre `{v, id, kind: 'request'|'response'|'event', method, payload}`, validados con Zod en ambos extremos.
- Requests/responses para comandos y consultas; **eventos** por suscripción (`run.*`, `thread.*`, `engine.*`, `approval.*`).
- Transporte Desktop: `MessageChannelMain` creado por `main`, un extremo al Core Host y otro al renderer vía preload. El renderer nunca recibe `ipcRenderer`.
- Transporte futuro: WebSocket sobre TLS con token de dispositivo (`apps/server`). Mismo esquema de mensajes.

## 8. Concurrencia

- Core Host: un único bucle de eventos Node; trabajo CPU-intensivo (tokenización masiva, indexado) en `worker_threads`.
- SQLite: una conexión de escritura serializada + conexiones de lectura (WAL).
- Scheduler con **cubetas de recursos** independientes: cada motor local tiene ranuras según su capacidad; cada proveedor cloud tiene su propio límite de concurrencia y de tasa. Una cola local llena nunca bloquea ejecuciones cloud.

## 9. Evolución prevista

| Futuro | Qué ya habilita la arquitectura |
|---|---|
| Servidor remoto propio | Core Host Node puro + protocolo independiente del transporte. |
| Web | Renderer React sin dependencias de Electron (solo `casBridge`). |
| Móvil | Cliente del protocolo; vistas reducidas. |
| Tareas sin Windows encendido | Campo `execution_location` en tareas; un servidor remoto ejecutaría las marcadas `remote`. |

## Fuentes (consultadas 2026-12-09/10)

- Electron, ciclo de soporte: https://endoflife.date/electron y https://releases.electronjs.org/
- Electron `utilityProcess` y seguridad: https://www.electronjs.org/docs/latest/api/utility-process y https://www.electronjs.org/docs/latest/tutorial/security (revalidar en R0).
