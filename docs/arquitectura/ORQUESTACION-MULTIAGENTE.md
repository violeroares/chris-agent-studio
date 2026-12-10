# Coordinación, delegación y trabajo multiagente

Estado: **[PROPUESTA]** — Revisión 3 (2026-12-10). Reescrito para reflejar la visión central: un agente principal conversacional que planifica, delega en agentes propios y externos, supervisa, audita y presenta resultados. Conserva de la revisión 2: contexto compartido explícito, aprobaciones solo humanas, leases, planificación aprobada, recuperación.

## 1. Modelo

- **Proyecto**: instrucciones, carpetas y repositorios, memoria, documentos, artefactos y un **equipo** (agentes habilitados).
- **Conversación principal**: el usuario habla con el **coordinador**.
- **Coordinador**: cualquier agente con la capacidad `canCoordinate` (propio, o externo si su adaptador lo declara). No está atado a un proveedor. Elegible por proyecto y por conversación.
- **Tarea**: unidad de trabajo delegada, con objetivo, agente asignado, instrucciones generadas, contexto, ámbito de escritura, dependencias y resultado estructurado.
- **Hilo de agente**: la conversación propia de cada tarea con su agente. El usuario puede abrirlo en cualquier momento.
- **Uso de un solo agente**: si no hay equipo, la app es un chat con un agente; nada multiagente aparece en la interfaz.

```mermaid
flowchart TB
  U((Usuario)) <--> C["Conversación principal<br/>Coordinador (configurable)"]
  C -->|TaskBrief| A1["Hilo: Arquitectura<br/>Claude · agente externo ACP"]
  C -->|TaskBrief| A2["Hilo: Backend<br/>OpenCode → Basalt · externo"]
  C -->|TaskBrief| A3["Hilo: Frontend<br/>DeepSeek · agente propio"]
  C -->|TaskBrief, dependsOn A2,A3| A4["Hilo: Auditoría<br/>Codex · externo"]
  A1 & A2 & A3 & A4 -->|TaskResult| C
  U <-.->|abrir, intervenir, reasignar| A2
```

Los roles del ejemplo son **intercambiables**: cualquier agente puede ocupar cualquier rol si tiene las capacidades necesarias.

## 2. Equipo y configuración

| Configurable por el usuario | Nivel |
|---|---|
| Coordinador (agente o modelo) | Proyecto; sobrescribible por conversación |
| Agentes delegables habilitados | Proyecto y conversación |
| Rol y especialidad de cada agente en el equipo | Proyecto |
| Herramientas y permisos de cada agente propio | Agente; restringible por proyecto |
| Política de sandbox para agentes externos (p. ej. `workspaceWrite` en Codex) | Agente |
| Límites: tareas simultáneas por proyecto (por defecto 3), por agente, presupuesto de tokens/coste/tiempo por tarea | Proyecto y agente |
| Modo de distribución | Proyecto y conversación |

### 2.1 Modos de distribución

| Modo | Qué hace el coordinador | Qué hace el usuario |
|---|---|---|
| **Manual** | Nada por su cuenta: el usuario crea tareas y elige agente | Asigna y lanza |
| **Supervisado** (por defecto) | Propone un **plan de distribución**: tareas, agente elegido y por qué, instrucciones generadas, dependencias, ámbitos de escritura | Aprueba, edita o rechaza antes de ejecutar |
| **Automático** | Distribuye y lanza sin pedir aprobación del plan | Interviene cuando quiere; las aprobaciones de operaciones siguen siendo humanas |

En todos los modos, aprobar un plan **no** aprueba operaciones N2 ni destructivas (SEGURIDAD.md).

## 3. Ciclo de coordinación

1. **Analizar** la petición; si hay decisiones abiertas, `user.ask` (consulta con opciones).
2. **Planificar**: dividir en tareas, identificar dependencias y contratos compartidos.
3. **Seleccionar agentes** entre los habilitados según rol, capacidades (`AgentCapabilities`), disponibilidad, límites del scheduler y coste estimado.
4. **Generar instrucciones** por agente (`TaskBrief`, §4) adaptadas a sus capacidades.
5. **Delegar** según el modo (§2.1).
6. **Supervisar**: eventos de progreso, aprobaciones pendientes, presupuesto.
7. **Recibir resultados** estructurados (`TaskResult`).
8. **Corregir**: pedir cambios al mismo agente (`tasks.message`) o reasignar.
9. **Auditar** de forma cruzada (§7) cuando el plan lo indique.
10. **Integrar y presentar** el resultado final; pedir autorización cuando haga falta (fusionar ramas, aplicar cambios).

## 4. Instrucciones generadas (TaskBrief)

Contrato en CONTRATOS-TECNICOS.md §18. Contiene: objetivo, criterios de aceptación, contexto seleccionado (no todo el historial), contratos compartidos (interfaces, esquemas, decisiones), ámbito de lectura y de escritura, restricciones, formato de resultado esperado y presupuesto.

- El coordinador genera el `TaskBrief` y la app lo **renderiza** al formato del agente: prompt de sistema + mensaje para agentes propios; `session/prompt` para ACP; `turn/start` para Codex.
- En modo supervisado, el usuario ve y puede editar el texto exacto que recibirá cada agente.
- El texto queda guardado con la tarea (trazabilidad y reasignación).

## 5. Contexto y memoria compartidos

- **Memoria del proyecto compartida no significa historial compartido.** Cada agente tiene su contexto independiente por tarea y conversación.
- El coordinador elige qué pasa a cada tarea: fragmentos de la conversación principal, resúmenes, documentos, decisiones, resultados de otras tareas.
- Los agentes no leen la conversación principal ni otros hilos salvo con herramientas explícitas (`tasks.read_result`) y permiso del proyecto.
- Los **contratos compartidos** (p. ej. el esquema de la API que define el arquitecto y consumen backend y frontend) son documentos versionados del proyecto; una tarea dependiente recibe la versión vigente.
- Lo que un agente devuelve de fuentes externas se marca **no confiable** (SEGURIDAD.md, inyección de instrucciones).

## 6. Trabajo simultáneo

| Aspecto | Diseño | Etapa |
|---|---|---|
| Tareas independientes | En paralelo, sujetas al scheduler | R6 |
| Tareas dependientes | DAG (`dependsOn`); la dependiente espera y recibe los `TaskResult` de sus predecesoras | R5 (simple) / R6 |
| Asignación y reasignación | Reasignar conserva el `TaskBrief`, el historial y los archivos tocados; el nuevo agente recibe un resumen del intento anterior | R6 |
| Comunicación entre agentes | **A través del coordinador** (mensajes, resultados, contratos). Sin canal directo agente↔agente en H1/H2 (evita bucles y fugas de contexto) | R5 |
| Ámbitos de escritura | Cada tarea declara rutas de escritura (globs). Dos tareas simultáneas con ámbitos solapados no se lanzan a la vez sin aprobación | R6 |
| Conflictos de archivos | Leases por ruta + verificación de hash antes de escribir; en agentes externos, comprobación de cambios fuera del ámbito al terminar el turno | R6 |
| Ramas y worktrees | En repositorios Git: un worktree y una rama por tarea, fusión con aprobación | R9 |
| Límites de recursos | Cubetas del scheduler: motor (Basalt: 1 inferencia), proveedor cloud, recursos locales, proyecto, conversación, agente externo (sesiones simultáneas) | R6 |
| Cancelación | Individual (`tasks.cancel`) y global (por proyecto o toda la app). Pausa solo si el agente la declara (`canPause`); si no, "cancelar y reanudar después" | R6 |
| Recuperación de errores | Clasificación del error → reintento con backoff, reasignación o escalado al usuario; las herramientas no idempotentes sin resultado confirmado piden confirmación | R6 |
| Varios proyectos a la vez | Cada proyecto con su coordinador; el scheduler es global | R6 |
| Aprobaciones humanas | Bandeja por proyecto y global; el coordinador **nunca** aprueba por el usuario | R3 |

## 7. Auditoría cruzada y correcciones (R7)

- El plan puede incluir tareas de auditoría: un agente distinto del autor revisa el resultado (diff, documento, decisión) con los criterios del `TaskBrief` original.
- La auditoría devuelve un `TaskResult` con hallazgos clasificados; el coordinador decide (o pregunta) si devolver correcciones al autor o reasignar.
- Límite de rondas de corrección por tarea (por defecto 2) antes de escalar al usuario.
- Debate, votación y consenso entre varios agentes: V1 (R17), reutilizando E4 si la auditoría lo permite.

## 8. Intervención directa del usuario (R6)

- Tablero de tareas activas en el proyecto y en la conversación principal.
- Abrir el hilo de cualquier agente: instrucciones recibidas, respuestas, eventos de herramientas, progreso, archivos modificados, aprobaciones pendientes.
- Escribir en el hilo: instrucciones adicionales o correcciones (Codex: `turn/steer` durante el turno; ACP: siguiente prompt; agentes propios: mensaje).
- Pausar (si se soporta), cancelar, reasignar.
- Volver a la conversación principal sin perder estado; el coordinador recibe un aviso de la intervención.

## 9. Herramientas del coordinador

| Herramienta | Efecto |
|---|---|
| `tasks.plan({tasks[]})` | Propone un plan de distribución (en modo supervisado requiere aprobación) |
| `tasks.spawn({brief, agentId, dependsOn?, budget?})` | Crea y lanza una tarea |
| `tasks.message({taskId, text})` | Instrucciones adicionales o correcciones |
| `tasks.status({taskIds?})` | Estado, progreso, aprobaciones pendientes |
| `tasks.await({taskIds, timeoutMs})` | Espera sin ocupar ranura de modelo |
| `tasks.read_result({taskId})` | Lee un `TaskResult` |
| `tasks.reassign({taskId, agentId, note})` | Reasigna |
| `tasks.cancel({taskId} \| {scope:'project'})` | Cancela |
| `tasks.audit({taskId, auditorAgentId, criteria})` | Lanza una auditoría cruzada |
| `user.ask({question, options})` | Consulta al usuario |

Sustituyen a `threads.*` de la revisión 2 (mismo concepto, nombre alineado con "tarea").

## 10. Ciclo de vida de una tarea

`draft → planned → (approved) → queued → running ⇄ waiting_approval ⇄ waiting_dependency ⇄ paused → completed | failed | cancelled | interrupted`. Reasignar crea un nuevo intento enlazado al anterior.

## 11. Recuperación tras cerrar la aplicación

Estado persistido en cada transición. Al reabrir, las tareas `running` pasan a `interrupted`; el usuario elige **Reanudar todas / Revisar una a una / Descartar**. Los agentes externos se reanudan con su mecanismo oficial (`session/load` o `session/resume` en ACP, `thread/resume` en Codex) si el adaptador lo declara; si no, la tarea se reinicia con un resumen del intento anterior.

## 12. Relación con el núcleo experimental

El scheduler y los semáforos de E4, el control de concurrencia por conversación de E5 y la estrategia de debate de E4 son candidatos para R6 y R17, **según la auditoría** (PLAN-INTEGRACION-NUCLEO.md). Las herramientas del coordinador, las tareas persistentes y la bandeja de aprobaciones son responsabilidad de `@cas/core`; los adaptadores de agentes externos, del módulo `agents/` de `@cas/tools` (ADR-031).
