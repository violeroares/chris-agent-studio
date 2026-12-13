# CAS 0.0.4 — Entrega de las correcciones de la auditoría independiente

Candidato auditado: `14a1303ad4b606f3661815c249477cbd8fddc659` (verificado: coincidía y el árbol estaba limpio). Rama `feat/dogfooding-improvements`.

El informe de Codex llegó con el trabajo ya empezado; desde ese momento se usó como referencia de archivos y escenarios. Las regresiones de CAS-004-01 a 04 siguen sus reproducciones.

Este documento no declara aprobada la versión. `AGENTS.md` pide que la verificación final la haga un agente distinto del que implementó, y esa verificación no se ha hecho.

## 1. Estado de los hallazgos

| ID | Sev. | Estado | Corrección |
|---|---|---|---|
| CAS-004-01 | P0 | Corregido | Cada inferencia conserva las herramientas y el ámbito que ofreció. Una herramienta no ofrecida se rechaza; una llamada nunca usa más carpetas, acceso o permisos que su petición; si cambió el proyecto o el agente, no se ejecuta. La política vigente se sigue evaluando |
| CAS-004-02 | P1 | Corregido | La escritura incompatible se rechaza antes de generar el evento; la procedencia incluye además los proyectos de la memoria presente en la petición |
| CAS-004-03 | P1 | Corregido | Nueva restricción `within` (proyecto y agente) en los accesos: resultados de planes, respuestas, resúmenes, contexto reconstruido y memorias sugeridas |
| CAS-004-04 | P1 | Corregido | La nota se vuelve a tomar al cambiar el ámbito y desaparece si el plan deja de ser visible |
| CAS-004-05 | P1 | Corregido | Un archivo sensible nombrado en un comando exige aprobación individual en los tres modos y no genera regla |
| CAS-004-06 | P1 | Corregido | Un plan lleno admite el evento que lo cierra o sustituye (501 como máximo) |
| CAS-004-07 | P2 | Corregido | Planes y artefactos comprueban que la base guardó; si no, no hay éxito ni evento |
| CAS-004-08 | P2 | Corregido | Con subtareas sin completar nunca se muestra 100 % (tampoco al lector de pantalla) |
| CAS-004-09 | P2 | Corregido | El límite de 25 es del lote completo (`changes` + `add` + `remove`) |
| CAS-004-10 | P2 | Corregido | Al arrancar se borran las colas de conversaciones que ya no existen |
| CAS-004-11 | P2 | Corregido | Se vuelve a comprobar escritura y actividad después del selector |
| CAS-004-12 | P3 | Diferido por decisión | Se medirá con el uso |
| CAS-004-13 | P3 | Aceptado por decisión | Limitación documentada |

## 2. Regresiones antes y después

| Archivo de pruebas | Hallazgos | Antes | Después |
|---|---|---|---|
| `core-host/audit-004.test.ts` | 01–04 | 7 fallan, 4 pasan (controles) | 11 pasan |
| `core-host/audit-004-terminal.test.ts` | 05 | 4 fallan por el defecto | 5 pasan |
| `core-host/audit-004-plans.test.ts` | 06–09 | 8 fallan, 2 pasan (controles) | 10 pasan |
| `components/message-queue.test.tsx` | 10 | 1 falla (no existía la reconciliación) | pasa |
| `core-host/git-handlers.test.ts` | 11 | 2 fallan (la operación llegaba a Git) | 2 pasan |

Notas:
- En 05 la quinta prueba (órdenes ordinarias) fallaba antes por un error de la propia prueba, no del producto.
- CAS-004-10 no se reprodujo interrumpiendo Electron, igual que en la auditoría.
- Una prueba existente de `plan-service` cambió su expectativa: el acceso de un plan incluye ahora `within`.

## 3. Validación final

| Comprobación | Resultado |
|---|---|
| `pnpm check` | Código 0. 154 archivos; 1810 pruebas pasan, 1 omitida |
| `pnpm build` y `pnpm test:e2e` | 50 pasan, 2 omitidas |
| Perfil totalmente nuevo (app compilada, carpeta temporal vacía, dos arranques) | 27 migraciones hasta `0027_work_plans`, `integrity_check` ok, 0 errores de claves foráneas |
| Matriz de permisos por la app completa (`audit-004-matrix.test.ts`) | Cada modo pregunta solo lo que le corresponde; planes y artefactos no preguntan; lo no preguntado se ejecuta |
| Cambios de ámbito durante una inferencia, procedencia de planes, terminal sensible, planes llenos | Cubiertos por las regresiones de la tabla anterior |

Todo se ejecutó con perfiles, bases y carpetas temporales. No se repitieron experimentos de migración histórica.

Matriz verificada (operaciones que piden aprobación):

| Modo | Pregunta por |
|---|---|
| Preguntar siempre | leer, escribir, comandos (de lectura o escritura) y lo sensible |
| Desarrollo | comandos que escriben y lo sensible |
| Completo | solo lo sensible |

## 4. Archivos y componentes

28 archivos en los commits de corrección, más este informe.

| Componente | Archivos |
|---|---|
| Motor y herramientas | `core/src/tools/tool-host.ts`, `core/src/runtime/run-engine.ts` |
| Contexto y planes | `core/src/context/{history,context-manager}.ts`, `core/src/plan/plan-service.ts` |
| Contratos y persistencia | `protocol/src/{transcript,plan}.ts`, `persistence/src/{plan-repository,artifact-repository,row-helpers}.ts` |
| Terminal | `tools/src/{command-classifier,path-guard,terminal-tool}.ts` |
| App | `core-host/{git-handlers,tools-service}.ts`, `renderer/{App.tsx,components/message-queue.tsx,components/plan/PlanCard.tsx}` |
| Documentación | ADR-093, `MODELO-DATOS.md`, `SEGURIDAD.md` |

No hay migraciones nuevas ni se modificó ninguna existente.

## 5. Commits

| Commit | Contenido |
|---|---|
| `9c4aebc` | CAS-004-01 a 04 |
| `afbaed6` | CAS-004-05 |
| `f9c2720` | CAS-004-06 a 09 |
| `ccc0f1e` | CAS-004-10 y 11 |
| `c1b55e0` | Prueba de 11 con identificadores válidos |
| `03712c8` | ADR-093 y documentación |
| `f6df13d` | Prueba de la matriz de permisos |

A estos se suma el commit de este informe. Sin push, merge, release ni instaladores. El worktree `chris-agent-studio-dev` sigue en `506cab3`, sin tocar. No se accedió al perfil real ni a la aplicación instalada.

## 6. Riesgos residuales

1. **Aislamiento más estricto (consecuencia de 03).** Después de usar un plan en una conversación, si cambia de proyecto o de agente, lo conversado desde entonces deja de enviarse al modelo. Incluye pasar de «sin proyecto» a un proyecto. La persona lo sigue viendo.
2. **Terminal (05).** La detección es por nombre escrito. `git diff` sin rutas, una búsqueda recursiva o un nombre construido por el propio comando pueden mostrar un archivo sensible sin preguntar en modo Completo. La terminal sigue sin ser un sandbox (N2).
3. **Más preguntas en un caso concreto.** En modo Completo, un comando que nombre un archivo como `secrets.ts` ahora pregunta, igual que ya hacían las herramientas de archivos.
4. **Datos sin `within`.** Lo escrito por compilaciones anteriores no queda restringido por la regla nueva. Con la instalación limpia no aplica.
5. **Memorias con varias procedencias.** La auditoría recomendó probar combinaciones de memorias, bifurcaciones y cambios encadenados; no hay una prueba específica con `within`.
6. **No verificado:** modelos reales (Qwen4, Basalt, nube), compactación real (E10.2), lector de pantalla, instalador empaquetado.
7. **Backlog anterior:** la primera solicitud a un modelo Ollama sin cargar puede fallar. No interfirió con esta validación.
8. **Observación de la auditoría:** E4 modificó dos documentos de `docs/diseno/`, carpeta protegida. Conviene confirmar que entraba en la autorización del diseño V2.5.

## 7. Validaciones manuales necesarias para publicar

1. **Versión e instalador.** La app sigue declarando `0.0.3`. Falta autorizar el cambio a `0.0.4`, generar el instalador y verificar el paquete.
2. **Instalación limpia** (cuando decidáis) y prueba corta: un proyecto con carpeta de escritura en modo Desarrollo; una tarea con plan sin aprobaciones repetidas; `type .env` sobre un archivo ficticio debe preguntar.
3. **E10.2 real** con Qwen4 y Basalt: una tarea larga que llegue a compactar y continúe con el plan y las decisiones previas.

Opcional, con credenciales propias: un proveedor en la nube con una conversación que use planes.

## 8. Cierre de la auditoría (2026-12-13)

Resultado comunicado por Chris: Codex verificó de forma independiente `b310c46ab6dd19e720502211e0a8e95d51835811` con veredicto **apto para validación final**: seis bloqueantes resueltos, diez de once hallazgos corregidos completamente, 301 pruebas independientes sin fallos, matriz de permisos verificada y ningún bloqueante nuevo. La auditoría técnica queda cerrada. Sustituye a la nota inicial sobre la verificación pendiente.

- **Residual de CAS-004-08**, corregido después (`a9c6681`): el porcentaje alternativo contaba tareas distintas en el numerador y en el denominador. Con una principal y dos subtareas completadas y una fallida, ahora da 75 %.
- **Diferidos:** CAS-004-12 (medir con el uso) y CAS-004-13 (limitación aceptada), anotados en `BACKLOG.md`.
- **E10.2 no está cerrada:** falta la validación real con modelos.
