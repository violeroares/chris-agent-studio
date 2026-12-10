# Auditoría independiente del núcleo experimental (E4 + E5)

Fecha: 2026-12-10. **Estado: aprobada y cerrada por Chris (2026-12-10)**; estrategia de integración aprobada (ADR-035). La recomendación §8.3 quedó decidida: la copia se conserva como referencia local excluida del repositorio por `.gitignore`, sin modificarla ni eliminarla. Auditor: hilo "Arquitectura definitiva y planificación" (Claude). El autor del núcleo fue otro agente (OpenCode con Qwen4), así que la revisión es independiente.
Autorización: D-18 (Chris, 2026-12-10).
Alcance: orquestador multiagente (E4) y Context Manager (E5), 70 archivos, ≈ 8.500 líneas de código y pruebas.

**No se modificó** el núcleo original ni su copia. No se inicializó Git ni se inició R0. Las dependencias se instalaron solo en copias temporales fuera de las carpetas de Chris, que se borraron al terminar.

## 1. Veredicto

**El núcleo es de buena calidad para un experimento y se puede usar como candidato de integración. No hay ningún problema que bloquee el inicio del desarrollo.**

- R0 y R1 no dependen del núcleo.
- Hay cinco problemas que deben resolverse **al integrar** cada componente, en R2 y R6. Ninguno exige reescribir el núcleo.
- La parte reutilizable es la de mayor valor: semáforos, presupuesto y compactación de contexto, cancelación, eventos y la suite de pruebas.
- La parte que se reimplementa es la que el producto ya define distinto: persistencia, adaptador de proveedor, registro y coordinación por tareas.

## 2. Integridad: copia frente a original

| Comprobación | Resultado |
|---|---|
| Archivos comparados | 70 (código, pruebas, configuración, documentación y evidencias). Se excluyeron `node_modules/`, `dist/` y los metadatos de Git |
| Hashes SHA-256 | **Los 70 coinciden.** La copia es idéntica al original |
| Inventario | [NUCLEO-E4-E5-HASHES.txt](NUCLEO-E4-E5-HASHES.txt) |
| Acceso al original | Solo lectura, autorizado por Chris |

## 3. Reproducibilidad y versiones de TypeScript

### 3.1 Qué encontramos

| Hecho | Detalle |
|---|---|
| `package.json` declara | `typescript ^5.9.3`, `@types/node ^24.10.1` |
| `package-lock.json` fija | `typescript 7.0.2`, `@types/node 26.6.11`, `undici-types 8.9.0` |
| `npm ci` con el lockfile tal como está | **Falla**: `lock file's typescript@7.0.2 does not satisfy typescript@5.9.3` (también falla para `@types/node` y `undici-types`). El lockfile no se regeneró después de cambiar `package.json` |
| Integridad del lockfile | Los valores `integrity` de `typescript`, `@typescript/typescript-linux-x64`, `@types/node` y `undici-types` coinciden con los del registro npm |
| Dependencias de producción | Ninguna |

Explicación probable: alguien instaló TypeScript 7 (por ejemplo, con `npm i typescript@latest`) y después volvió a escribir `^5.9.3` a mano en `package.json` sin reinstalar. Como no hay commits, no se puede confirmar.

### 3.2 Ejecución

Como `npm ci` no puede ejecutarse sin cambiar archivos, se instalaron versiones exactas con `npm install --no-save --package-lock=false`. Así no se modificaron ni `package.json` ni el lockfile; se verificó que quedaron idénticos.

| Escenario | Compilador | Typecheck | Build | Pruebas |
|---|---|---|---|---|
| A. Versiones del lockfile (el entorno que verificó Chris) | TS 7.0.2, @types/node 26.6.11 | OK | OK | **144/144** |
| B. Versiones declaradas en `package.json` | TS 5.9.3, @types/node 24.x | OK | OK | **144/144** |
| Repetición del escenario A | — | — | — | 6 ejecuciones secuenciales, 144/144 en todas |
| Carga concurrente | — | — | — | 8 suites en paralelo en 4 núcleos, 0 fallos |
| Cobertura (Node `--experimental-test-coverage`) | — | — | — | Alrededor de 95 % de líneas y 92 % de ramas en `src` |

Entorno de la reproducción: Linux, Node 22.23.5, npm 10.9.9. La verificación de Chris fue en Windows con Node 24.15.0. **Las 144 pruebas pasan en dos plataformas y con los dos compiladores.**

### 3.3 Conclusión

La discrepancia de versiones **no afecta al código**, que compila y pasa con las dos versiones, pero **sí rompe la instalación reproducible**.

No es bloqueante para el producto. El monorepo fijará su propia versión de TypeScript en R0. Al portar el código, se compila con esa versión y la suite del núcleo se usa como prueba de paridad.

## 4. Revisión por área

### 4.1 Calidad y mantenibilidad

- **A favor**:
  - TypeScript estricto (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
  - Cero `any` en las interfaces públicas.
  - Errores tipados (`InferenceError` con `kind`, `ContextBuildError`).
  - Comentarios que explican el porqué.
  - Funciones puras para el presupuesto (`computeBudget`, `decideCompaction`).
  - Interfaz `ContextStore` intercambiable.
  - Pruebas de comportamiento, no de implementación: cancelación, fugas, aislamiento de errores, estrés y concurrencia.
- **En contra**:
  - `orchestrator.ts` (617 líneas) mezcla registro, conversación, difusión, debate y recuperación de contexto.
  - `context-manager.ts` (755 líneas) concentra mucha lógica en un solo método `prepare`.
  - El emisor de eventos descarta en silencio los errores de los listeners, sin registro.
  - Algunas pruebas usan temporizadores reales. No fallaron bajo carga, pero son una fuente potencial de inestabilidad en CI.

### 4.2 Concurrencia

- `Semaphore`:
  - correcto: FIFO, entrega directa del cupo, cancelación que retira de la cola sin dejar entradas colgadas;
  - `release` sin `acquire` lanza un error;
  - `cancelAllWaiters` permite un cierre limpio.
  - **Reutilizable tal cual.**
- `ResourceScheduler`:
  - orden fijo global-local → motor → proveedor, que evita interbloqueos;
  - libera en `finally` en orden inverso.
  - Limitaciones frente a la arquitectura:
    1. **Retiene el cupo global local mientras espera el del motor** (bloqueo en cabeza de cola). Con `localConcurrency = 1` no se nota; con cubetas independientes sí.
    2. No hay cubetas por proyecto, conversación, recursos ni agente externo.
    3. No hay prioridades.
    4. `location: 'local' | 'cloud'` mezcla ubicación de inferencia con tipo de agente.
- Compactación: un mutex abortable por (conversación, agente), bien implementado, que libera su turno si se cancela mientras espera.
- `prepare` escribe el estado y llama a `store.save` **fuera** de ese mutex. Con un almacén asíncrono, dos guardados de la misma clave podrían completarse en desorden. Es un riesgo bajo, pero se corrige al pasar a SQLite (transacción por clave).

### 4.3 Cancelación y liberación de recursos

- Funciona:
  - las señales se propagan a la espera de cola, a la inferencia y a la compactación;
  - se comprueba la señal antes de adquirir, después de adquirir y después de inferir;
  - una respuesta que llega tras cancelar se descarta y no se agrega al historial;
  - `close()` es idempotente y espera a las tareas en vuelo.
- Las pruebas `no-leaks` y `resource-release` cubren semáforos y listeners.
- **Limitación importante para el producto: la cancelación solo existe por conversación.** `Conversation` tiene un único `AbortController` y, una vez cancelada, la conversación no se puede reutilizar. El producto necesita:
  - cancelar una tarea o una ejecución sin cancelar la conversación;
  - cancelar todo de forma global;
  - poder seguir conversando después de cancelar.
- Se resuelve dando a cada ejecución su propio `AbortController`, enlazado al de la conversación y al global. Es una adaptación localizada.

### 4.4 Gestión de contexto y compactación

**Lo que está bien:**
- Presupuesto con reserva de salida, razonamiento y margen.
- Umbral de compactación preventiva y compactación obligatoria.
- Estrategias incremental y completa, con límite de iteraciones y detección de compactaciones que no reducen.
- Instrucciones de sistema y de proyecto que nunca se compactan.
- Conteo marcado como `exact` o `estimate` y propagado.
- Recuperación ante desborde real, limitada a errores de contexto estructurados.
- Contexto independiente por (conversación, agente), que encaja con el contexto por agente y tarea de la revisión 3.

**Brechas respecto de CONTEXTO-Y-MEMORIA.md:**
1. **La reserva de salida es fija, no adaptativa.** Si `maxOutputTokens + margen ≥ ventana`, la configuración se rechaza. El caso de 32K que exige la arquitectura se resuelve con una reserva que se reduce hasta un mínimo útil; hay que añadirla.
2. **Los puntos de control dependen de índices.** `lastSummarizedIndex` es una posición en el arreglo del historial en memoria. Con historial persistente, ramas o mensajes borrados, debe ser un **identificador de mensaje**.
3. **El prompt del resumidor no está acotado**: incluye todo el tramo antiguo (o todo el historial en la estrategia completa). Si el resumidor tiene una ventana menor que la del agente, desborda. Hay que trocear el tramo según la ventana del resumidor.
4. **La estimación `ceil(chars/3)` no siempre es conservadora** (código, JSON, CJK). Conviene un estimador por tipo de contenido con margen, y usar el `usage` real devuelto por el proveedor para calibrarlo.
5. **Las secciones estructuradas del resumen se extraen con expresiones regulares en español** (decisión, pendiente, archivo…). Son útiles como complemento, pero frágiles e inútiles en inglés. El resumen del modelo debe ser la fuente principal.
6. El `Map` de entradas por (conversación, agente) **nunca se vacía**, por lo que la memoria crece con el uso. Hace falta desalojarlas al cerrar conversaciones.

### 4.5 Persistencia y recuperación

- El **historial de la conversación vive solo en memoria** (`Conversation.messageLog`). Tras reiniciar, se pierde.
- Solo persisten los estados de contexto (resúmenes, punto de control, tareas pendientes y métricas), mediante `ContextStore`.
- `FileContextStore`:
  - escritura atómica (archivo temporal + `rename`);
  - pone en cuarentena el JSON corrupto o de otra versión y arranca vacío.
  - Le falta `fsync` y reintentos de `rename` ante `EPERM`/`EBUSY` en Windows (antivirus, indexador).
  - La cuarentena descarta el estado en silencio, salvo por el evento.
- **Conclusión**: la interfaz `ContextStore` se conserva; la implementación se sustituye por SQLite (`@cas/persistence`). Ahí el historial persistente y los resúmenes comparten transacción. `FileContextStore` no se integra.

### 4.6 Compatibilidad con la arquitectura definitiva

| Concepto del producto | En el núcleo | Ajuste |
|---|---|---|
| `ModelProvider` con streaming, herramientas, `ModelEvent` y `classifyError` | `InferenceAdapter.infer()` con respuesta completa, sin streaming ni herramientas | Reimplementar la interfaz y mantener la semántica de cancelación |
| Studio Protocol, eventos con `seq` | `TypedEventEmitter` en proceso, sin `seq` | Mapear nombres; reutilizar las cargas útiles |
| Ejecuciones y tareas persistentes, `TaskBrief`/`TaskResult` | `sendMessage` (difusión) y `runDebate` | El concepto de tarea delegada no existe; se implementa en `@cas/core` |
| Cubetas independientes | Global-local, motor y proveedor | Adaptar el scheduler |
| Historial en SQLite con ramas | Arreglo en memoria | Reimplementar sobre repositorios |
| Taxonomía `CasErrorCode` | `InferenceErrorKind` (auth, rate_limit, context_overflow…) | Mapear; la clasificación HTTP es reutilizable |

### 4.7 Separación entre agentes propios y externos

- **El núcleo solo contempla agentes propios.** `InferenceAdapter` entrega inferencia y el bucle es del orquestador.
- No hay ningún concepto de agente externo, y **eso es correcto**: no mezcla ambos contratos.
- Lo único que hay que cambiar es `AgentDescriptor`, que fusiona agente, proveedor, motor y ubicación en un solo objeto. En el producto:
  - el agente (`AgentDefinition`) referencia un `ModelRef`;
  - la ubicación se resuelve por ejecución (`RunPlacement`).
- Los agentes externos (ACP, Codex) son un camino paralelo que comparte el scheduler, la cancelación y los eventos, pero no `InferenceAdapter`.

### 4.8 Defectos concretos encontrados

| ID | Defecto | Evidencia | Gravedad | Cuándo |
|---|---|---|---|---|
| A-01 | El adaptador OpenAI-compatible envía `role: "agent"` (rol inválido en la API de OpenAI; muchos servidores lo rechazan con 400) y presenta los mensajes de **otros** agentes como si fueran del agente actual | Sonda en la copia temporal: `[{"role":"agent","content":"hola"},{"role":"user","content":"p"}]`. Ninguna prueba lo cubre porque se usa fetch simulado | Alta si se reutiliza el adaptador; **no aplica** porque se reimplementa en R1 | R1 (el nuevo adaptador mapea a `assistant` y etiqueta a los demás agentes) |
| A-02 | Prompt del resumidor sin límite | §4.4.3 | Media | R2 |
| A-03 | Reserva de salida fija | §4.4.1 | Media | R2 |
| A-04 | Puntos de control por índice | §4.4.2 | Media | R2 |
| A-05 | Cancelación solo por conversación | §4.3 | Media | R2/R6 |
| A-06 | El scheduler retiene el cupo global mientras espera el del motor | §4.2 | Baja (alta con varias cubetas) | R6 |
| A-07 | Guardados de estado fuera del mutex | §4.2 | Baja | R2 (SQLite) |
| A-08 | Entradas de contexto que nunca se liberan | §4.4.6 | Baja | R2 |
| A-09 | Errores de listeners descartados sin registro | §4.1 | Baja | R1 (protocolo) |
| A-10 | Lockfile desincronizado y licencia `ISC` en la raíz del lockfile frente a `MIT` en `package.json` | §3, §5 | Baja (solo higiene) | Al portar |

## 5. Licencia y procedencia

- `package.json`: `"license": "MIT"`. La entrada raíz del lockfile dice **`ISC`**, el valor por defecto de `npm init`, lo que muestra que el lockfile es anterior al cambio.
- **No existe archivo `LICENSE`** ni cabeceras de copyright en el código. La declaración MIT es solo un campo de metadatos.
- **Procedencia**:
  - el código fue escrito por el agente de desarrollo de Chris (OpenCode con Qwen4) en su equipo;
  - no aparecen URLs, atribuciones ni marcas de código copiado de terceros;
  - el estilo es homogéneo y está comentado en español.
  - No se ejecutó una herramienta de detección de similitud de código; es una limitación de esta auditoría.
- **Dependencias**:
  - de producción: ninguna;
  - de desarrollo: TypeScript (Apache-2.0), `@types/node` (MIT), `undici-types` (MIT). No se distribuyen con el producto.
- **Conclusión**:
  - nada impide incorporar el código a un producto propietario (D-10);
  - al portarlo, el código pasa a regirse por la licencia del monorepo;
  - en el núcleo experimental, cambiar `"license"` a `"UNLICENSED"` cuando Chris autorice tocarlo. No es urgente porque el paquete no se publica.
  - Riesgo residual bajo: que el modelo haya reproducido fragmentos de su entrenamiento, algo común a todo código generado. Se mitiga con la herramienta de licencias del CI (R0) y la revisión de código de cada etapa.

## 6. Clasificación por componente

| Componente | Decisión | Justificación | Destino | Etapa |
|---|---|---|---|---|
| `semaphore.ts` | **Reutilizar** | Correcto, probado, sin dependencias | `@cas/core/scheduler` | R6 (o antes si hace falta) |
| `scheduler.ts` | **Adaptar** | El orden y la liberación son correctos; faltan cubetas, prioridades, adquisición sin retener y la separación agente/ubicación | `@cas/core/scheduler` | R6 |
| `context/budget.ts` | **Adaptar** (mínimo) | Funciones puras correctas; falta la reserva adaptativa | `@cas/core/context` | R2 |
| `context/config.ts` | **Adaptar** | Añadir la reserva mínima útil, `fitMaxTokens` del motor y límites del resumidor | `@cas/core/context` | R2 |
| `context/token-counter.ts` | **Adaptar** | Buena interfaz (`exact`/`estimate`); mejorar el estimador y el conteo por lotes | `@cas/core/context` | R2 |
| `context/context-manager.ts` | **Adaptar** | Núcleo valioso (mutex, iteraciones, cancelación, eventos, recuperación). Cambiar índices por ids, acotar el resumidor, sacar el guardado del flujo y desalojar entradas | `@cas/core/context` | R2 |
| `context/summary.ts` | **Adaptar** | Conservar el formato y la fusión de resúmenes; las expresiones regulares en español pasan a ser opcionales | `@cas/core/context` | R2 |
| `context/types.ts` | **Adaptar** | Tipos útiles; sumar ids de mensaje y versión de esquema | `@cas/protocol` | R2 |
| `context/store.ts`: interfaz e `InMemoryContextStore` | **Reutilizar** | La interfaz es el puerto correcto; el almacén en memoria sirve para pruebas | `@cas/protocol` y `@cas/testing` | R2 |
| `context/store.ts`: `FileContextStore` | **Reimplementar** (como SQLite) | El producto persiste en SQLite | `@cas/persistence` | R2 |
| `conversation.ts` | **Reimplementar** | Historial en memoria; el producto usa repositorios con ramas. Se conserva la API como referencia | `@cas/core` y `@cas/persistence` | R1 |
| `registry.ts` | **Reimplementar** | Trivial; el producto tiene repositorio de agentes y la definición unificada | `@cas/core` | R2 |
| `orchestrator.ts`: ejecución de un agente con contexto y recuperación (`runAgentTask`) | **Adaptar** | Buena base para el ejecutor de ejecuciones de agentes propios; añadir cancelación por ejecución y streaming | `@cas/core/runtime` | R1/R2 |
| `orchestrator.ts`: difusión (`sendMessage` a varios), `close`, `idle` | **Adaptar** | Útil para ejecutar en paralelo y cerrar limpio | `@cas/core` | R6 |
| `orchestrator.ts`: debate | **Adaptar más adelante** | Lógica de rondas y síntesis desacoplable; no se necesita en H1 | `@cas/core/teams` | R17 |
| Coordinación por tareas (delegación) | **No existe; implementar** | Concepto nuevo de la revisión 3 | `@cas/core` | R5 |
| `events.ts` | **Adaptar** | Reutilizar cargas y nombres; agregar `seq`, registro de errores de listeners y paso al protocolo | `@cas/protocol` | R1 |
| `errors.ts` | **Adaptar** | Mapear a `CasErrorCode`; conservar `kind` | `@cas/protocol` | R1 |
| `adapters/inference-adapter.ts` | **Reimplementar** como `ModelProvider` | Requiere streaming y herramientas; se conserva el contrato de cancelación | `@cas/protocol` y `@cas/providers` | R1 |
| `adapters/openai-compatible.ts` | **Reimplementar** | Sin streaming, herramientas ni reintentos, y con el defecto A-01. La clasificación HTTP y sus pruebas se usan como especificación | `@cas/providers` | R1 |
| `adapters/simulated-adapter.ts` | **Reutilizar** (adaptar la API) | Base del `FakeProvider` | `@cas/testing` | R1 |
| Suite de pruebas (144) | **Reutilizar** como paridad | Se portan junto a cada componente adoptado o adaptado | Cada paquete | R1–R6 |

Resumen: se reutilizan 4 componentes, se adaptan 12, se reimplementan 5 y hay 1 concepto nuevo. Ninguna funcionalidad queda duplicada: cada componente del núcleo tiene un único destino, y la carpeta `agent-orchestrator/` pasa a ser **referencia histórica** una vez portado lo necesario.

## 7. Qué bloquea y qué no

| Tema | ¿Bloquea R0? | ¿Bloquea R1? | Se resuelve en |
|---|---|---|---|
| Discrepancia de TypeScript | No | No | R0: el monorepo fija su versión (§8) |
| Defecto A-01 de roles | No | No (R1 escribe su propio adaptador) | R1 |
| Historial en memoria | No | No (R1 usa SQLite) | R1 |
| Reserva fija, índices y resumidor sin límite (A-02 a A-04) | No | No | R2, al portar el Context Manager |
| Cancelación por conversación (A-05) | No | No | R1 (ejecución propia) y R2 |
| Scheduler (A-06) | No | No | R6 |
| Licencia MIT | No | No | Al portar |
| Instrucción obsoleta en el `HANDOFF.md` del núcleo | No | No | Cuando Chris autorice tocar la copia, o al archivarla |

**No hay bloqueantes para comenzar el desarrollo.**

## 8. Recomendaciones

1. **Versión de TypeScript del monorepo**: decidir en R0 entre TS 5.9.x y 7.0.x, comprobando la compatibilidad de typescript-eslint, Vite/electron-vite y dependency-cruiser con TS 7. El código del núcleo compila con ambas, así que esta decisión no lo condiciona.
2. **Portar, no depender**: no incluir `agent-orchestrator` como paquete del monorepo. Llevar cada componente a su destino (§6) en la etapa indicada, con sus pruebas, y registrar en el commit el hash del archivo de origen (inventario §2). Así no se duplica funcionalidad ni se mantienen dos versiones.
3. **Copia en el repositorio**: cuando se inicialice Git en R0, decidir si `agent-orchestrator/` entra al repositorio como referencia de solo lectura o queda fuera (`.gitignore`). Recomendación: **fuera del repositorio**, conservada en disco hasta terminar R6, con el inventario de hashes como trazabilidad. Esta decisión no bloquea nada.
4. No invertir más esfuerzo en el núcleo experimental: E6 no es necesaria (ADR-032) y las correcciones se hacen en el código portado.

## 9. Limitaciones de esta auditoría

- Reproducción en Linux con Node 22. La de Windows con Node 24 es la que hizo Chris. Las pruebas de Windows específicas (rutas, `rename`) se cubrirán en el código portado.
- No se hizo análisis de similitud de código con fuentes públicas.
- No se ejecutó contra un motor real (Basalt). Las pruebas del núcleo usan adaptadores simulados.
- La revisión de código fue por muestreo profundo de los módulos críticos (semáforo, scheduler, orquestador, Context Manager, almacenes, adaptador OpenAI) y una lectura más ligera del resto.
