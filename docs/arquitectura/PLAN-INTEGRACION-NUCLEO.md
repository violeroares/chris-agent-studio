# Plan de integración del núcleo experimental

Estado: **[PROPUESTA]** — Revisión 3 (2026-12-10). No se inicia E6 ni se modifica el núcleo; la alineación (D-09) se hace compartiendo documentos de contratos, no editando su código.

## 00. Resultado de la auditoría (2026-12-10)

**Auditoría independiente aprobada y cerrada por Chris** (D-18, 2026-12-10); estrategia de integración aprobada (ADR-035): [auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md](auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md).
- Copia idéntica al original (70/70 hashes; [inventario](auditorias/NUCLEO-E4-E5-HASHES.txt)).
- 144/144 reproducidas con TypeScript 7.0.2 (lockfile) y 5.9.3 (declarada); `npm ci` falla porque el lockfile está desincronizado.
- Sin bloqueantes para iniciar el desarrollo. Decisión por componente en la auditoría §6 (ADR-035): portar a los paquetes del monorepo en R1, R2, R6 y R17; no usar el núcleo como dependencia.
- Paridad: las 144 pruebas existentes. Defectos A-01…A-10: en su etapa, sin refactorización anticipada.
- Original (`D:`) y copia local se conservan intactos; la copia queda fuera del repositorio (`.gitignore`). TypeScript y lockfile: R0.
- Las secciones siguientes se conservan como registro del plan; la auditoría y estas decisiones prevalecen donde difieran.

## 0. Ubicación e inspección de solo lectura (revisión 3)

- **Copia para el producto**: Chris copió E4+E5 a `C:\Users\viole\source\repos\chris-agent-studio\agent-orchestrator`. **Original**: `D:\IA\Basalt-Coding-Test\agent-orchestrator` (comparado en solo lectura durante la auditoría).
- Con autorización de Chris, este hilo **inspeccionó la copia en solo lectura** (2026-12-10): estructura, `package.json`, `tsconfig.json`, documentación y exportaciones. No se modificó nada, no se instalaron dependencias, no se ejecutaron pruebas ni migraciones.

| Hallazgo | Detalle | Consecuencia para la auditoría |
|---|---|---|
| Tamaño | `src` ≈ 3.720 líneas (orquestador 617, `context-manager.ts` 755); 23 archivos de prueba; ≈ 8.539 líneas entre `src` y `test`; recuento estático de 144 llamadas `it`/`test` | Coincide con las 144 pruebas declaradas |
| Dependencias | Cero dependencias de producción; dev: `typescript ^5.9.3`, `@types/node ^24.10.1`. ESM, `engines node>=20` | Integración sencilla; bajo riesgo de licencias de terceros |
| **Anomalía de versiones** | El `ESTADO-ACTUAL.md` del núcleo dice que las 144/144 se verificaron con **TypeScript 7.0.2** y que el lock y `node_modules` tenían TS 7.0.2 y `@types/node` 26.6.11 ("invalid") frente a lo declarado en `package.json` | Reconciliar versiones antes de reproducir las pruebas; la verificación de 144/144 corresponde a TS 7.0.2 |
| Sin `node_modules` ni `dist` en la copia | Las pruebas no pueden ejecutarse sin instalar (no autorizado en esta etapa) | La reproducción se hace al autorizar la auditoría |
| **Licencia** | `package.json` declara `"license": "MIT"` | Contradice D-10 (licencia propietaria) si se integra tal cual: decidir al integrar |
| Instrucción obsoleta | El `HANDOFF.md` del núcleo prohíbe acceder a `C:\Users\viole\source\repos\chris-agent-studio`, donde ahora vive la copia | Actualizarla cuando Chris autorice tocar la copia |
| Limitaciones declaradas por el propio núcleo | Historial solo en memoria; adaptador OpenAI sin streaming, sin funciones y sin reintentos; concurrencia global, no por conversación; transcript de debate limitado a 12 mensajes; estimación de tokens `ceil(chars/3)`; orden de bloqueos global-local → motor → proveedor; resultado de 128K de E1 ausente; historial de E2 no recibido | Entradas directas del checklist (§4) |
| Igualdad copia ↔ original | **No verificable** sin acceso a `D:` | Chris compara hashes o autoriza la lectura del original |

Huellas SHA-256 de la copia (2026-12-10): `package.json` 68b6f1a7…c513 · `package-lock.json` d28fda1e…0831 · `README.md` 08d983ac…bca8 · `AGENTS.md` 5d1074ac…b3.

## 1. Estado declarado (informado por Chris)

| Etapa | Alcance | Estado | Tipo de evidencia |
|---|---|---|---|
| E0 | Instalación y configuración de Basalt | Finalizada | Declarada |
| E1 | Rendimiento y ventanas de contexto | Finalizada | Declarada |
| E2 | Integración con OpenCode | Finalizada | Declarada |
| E3 | Prueba de programación (calculadora, 6 pruebas) | Finalizada | Pruebas verificadas |
| E4 | Orquestador multiagente | Finalizada | 82 pruebas verificadas externamente |
| **E5** | **Context Manager** | **Finalizada como etapa experimental (2026-12-09)** | Verificado por Chris desde PowerShell: typecheck OK, build OK, **144/144 pruebas** (82 de E4 + 62 de E5); 85 enlaces internos de documentación comprobados; sin commits |
| E6 | Engine Lifecycle Manager | **No iniciada** | — |

Alcance declarado de E5: Context Manager; compactación preventiva y obligatoria; incremental y completa; resúmenes estructurados; conservación del historial original **en memoria**; persistencia de resúmenes, checkpoints, tareas y métricas; control de concurrencia por conversación y agente; reintentos ante desbordes; cancelación y eventos tipados; documentación completa con `AGENTS.md`, `HANDOFF.md` y evidencias. OpenCode y Basalt están detenidos.

## 2. Pruebas verificadas ≠ auditoría independiente

| Evidencia | Qué demuestra | Qué **no** demuestra |
|---|---|---|
| typecheck + build + 144/144 pruebas ejecutadas por Chris | Que el código compila y que las pruebas escritas por el mismo agente pasan en el equipo de Chris | Que las pruebas cubran los casos importantes; que el diseño sea seguro, mantenible o compatible con nuestros contratos; ausencia de errores de concurrencia no probados |
| Documentación con enlaces válidos | Coherencia formal de la documentación | Exactitud del contenido respecto del código |
| **Auditoría independiente** (pendiente) | Calidad del código y de las pruebas, riesgos, compatibilidad, licencia | — |

**Por lo tanto: E5 está finalizada como experimento, pero no está aprobada para integrarse al producto** hasta completar la auditoría y la decisión por componente.

Observación anticipada (a confirmar en la auditoría): "conservación del historial original **en memoria**" difiere de nuestro requisito de historial original **persistente en SQLite**; esa parte requerirá adaptación con seguridad.

## 3. Procedimiento (se mantiene)

```mermaid
flowchart LR
  A[1. Congelar copia<br/>ZIP + SHA-256 + inventario] --> B[2. Auditoría independiente]
  B --> C[3. Mapeo de contratos]
  C --> D{4. Decisión por componente<br/>adoptar / adaptar / reescribir}
  D --> E[5. Integración detrás de puertos]
  E --> F[6. Contrato + paridad]
  F --> G[7. Aprobación de Chris]
```

1. **Congelar** (D-15 actualizada): ya no hace falta un ZIP manual. La copia en `chris-agent-studio\agent-orchestrator` es la base de auditoría; se registra un inventario con SHA-256 de todos los archivos (sin instalar nada) y, si Chris lo autoriza, se compara con el original. La auditoría trabaja sobre la copia sin modificarla (o sobre una segunda copia temporal si hace falta instalar dependencias).
2. **Auditoría** (agente distinto del autor): checklist de §4. Informe en `docs/arquitectura/auditorias/NUCLEO-E4-E5-<fecha>.md`.
3. **Mapeo de contratos**: §5.
4. **Decisión por componente**: criterios de §6.
5. **Integración** solo detrás de puertos de `@cas/protocol`.
6. **Pruebas**: suites de contrato de Chris Agent Studio + pruebas de paridad portadas del núcleo.
7. **Aprobación** de Chris por componente.

## 4. Checklist de auditoría

- Inventario: paquetes, dependencias y sus licencias (compatibles con licencia propietaria, D-10), módulos nativos, tamaño.
- Reproducibilidad: reconciliar versiones de TypeScript (5.9.3 declarada vs. 7.0.2 usada); instalación limpia en una copia temporal y ejecución de las 144 pruebas; tiempos.
- Licencia del paquete (`MIT`) frente a D-10.
- Calidad de pruebas: ¿comportamiento o implementación? ¿Cubren cancelación, errores, concurrencia, recuperación? Mutaciones de muestra para comprobar que las pruebas detectan fallos.
- TypeScript estricto, ausencia de `any` en interfaces públicas, errores tipados.
- Portabilidad: Node puro, sin Electron, sin supuestos de Linux, rutas Windows.
- Concurrencia: semáforos justos, liberación en errores y cancelación, ausencia de fugas, control por conversación y agente.
- Contexto (E5): fórmula de presupuesto y reserva de salida (¿maneja el caso de 32k?), estimación de tokens, preservación de instrucciones y decisiones en resúmenes, idempotencia de compactaciones, comportamiento ante desborde real.
- Persistencia (E5): formato, transaccionalidad, recuperación tras corte, compatibilidad con SQLite propuesto, historial en memoria vs. persistente.
- Seguridad: ejecución de comandos, credenciales, logs con secretos, rutas.
- Documentación: coincidencia entre `HANDOFF.md`/`AGENTS.md` del núcleo y el código real.

## 5. Mapeo de contratos previsto

| Componente del núcleo | Puerto en Chris Agent Studio | Adaptación esperada |
|---|---|---|
| Registro de agentes/proveedores/motores | `AgentRepository`, `ProviderRegistry`, `EngineManager` | Persistencia SQLite; separar credenciales (SecretBroker) |
| Adaptador OpenAI-compatible con transporte inyectable | `ModelProvider` (`openai-compatible`) | `ModelEvent`, `classifyError()`, `HttpClient` común |
| Adaptadores simulados | `@cas/testing` (`FakeProvider`) | Unificar API |
| Planificación, concurrencia, semáforos (E4) + concurrencia por conversación y agente (E5) | Scheduler de cubetas (PROVEEDORES-Y-MOTORES.md §10) | Añadir cubetas de proveedor cloud, recursos locales y proyecto; adquisición atómica de varias cubetas |
| Cancelación y eventos tipados | `AbortSignal` y eventos de `@cas/protocol` | Mapear nombres; añadir `seq` |
| Coordinación | Coordinador y tareas persistentes (`@cas/core`, ORQUESTACION-MULTIAGENTE.md) | Tareas, `TaskBrief`/`TaskResult`, agentes externos y bandeja de aprobaciones son nuevos |
| **Debate** | Estrategia de equipo (R17) | Reutilizar la lógica de turnos/síntesis si está desacoplada |
| Context Manager (E5) | `ContextManager` | `ContextPlan`, reserva adaptativa, compactaciones en SQLite, historial persistente |
| Persistencia de resúmenes, checkpoints, tareas y métricas (E5) | `@cas/persistence` | Migrar a tablas `compactations`, `runs`, `metrics`; desambiguar "checkpoint" (en E5 probablemente de contexto/tarea; en la app, de archivos) |
| Engine Lifecycle Manager (E6, futuro) | `EngineManager` | PROVEEDORES-Y-MOTORES.md §9–§10 como especificación de referencia |

## 6. Criterios de decisión

- **Adoptar**: pasa la auditoría y las suites de contrato con cambios menores; dependencias aceptables.
- **Adaptar**: lógica sólida, interfaces distintas → capa `compat` y migración gradual.
- **Reescribir**: problemas de diseño (concurrencia, seguridad, persistencia) o coste de adaptación mayor; las pruebas del núcleo se usan como especificación.

## 7. Calendario relativo

- Inventario y auditoría de E4+E5: en paralelo con R0–R1 (no bloquea R0).
- Context Manager: R2. Scheduler: R6. Debate: R17. Gestión opcional de motores: R19, con E6 como aporte posible si se realiza y audita; si no, implementación propia.
- Si la auditoría no está lista a tiempo, R2 y R6 usan una implementación mínima propia detrás del mismo puerto y se integra el núcleo después.

## 8. Alineación sin modificar el núcleo (D-09)

Documentos a compartir con el hilo del núcleo cuando Chris lo decida: CONTRATOS-TECNICOS.md, CONTEXTO-Y-MEMORIA.md, PROVEEDORES-Y-MOTORES.md §9–§10, SEGURIDAD.md §7 (procesos) y ALMACENAMIENTO.md. Este hilo no escribe en la carpeta del núcleo.
