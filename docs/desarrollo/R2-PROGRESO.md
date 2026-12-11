# R2 — Agentes, proyectos, contexto y memoria: progreso e implementación

Rama: `feat/r2-agents-projects-memory`, creada desde `main` = `ebb6533`. Autorización: Chris, 2026-12-11.
Alcance: `ROADMAP.md` §R2; RF-AGT-01, RF-CTX-01…06, RF-PROJ-01, 02, 10, 16, RF-CODE-01. Commit y push de la rama autorizados por Chris el 2026-12-11; el merge a `main` se autorizó después, por excepción expresa.

Este documento es el punto de recuperación tras cada compactación de contexto. Antes de repetir tareas, verificar el estado real de los archivos.

**Precaución**: nunca ejecutar la app de R2 contra el perfil instalado (las migraciones nuevas modificarían su base). Toda ejecución usa un perfil temporal (`--user-data-dir`).

## Fuera de alcance (etapas posteriores)

Herramientas y aprobaciones (R3), agentes externos (R4), coordinador, hilos y equipos (R5), ejecución paralela (R6), memoria de agente (R12). En la interfaz esos elementos conservan su estado «proyectado» de V2.4.

## Bloques

1. Contratos (`@cas/protocol`) y persistencia (migraciones y repositorios).
2. Context Manager en `@cas/core/context` (adaptado de E5; corrige A-02, A-03, A-04, A-07, A-08).
3. Runtime y Core Host.
4. Interfaz V2.4: agentes, proyectos, memoria, contexto.
5. Validación integral y aceptación.

## Decisiones (no bloqueantes)

- **R2-D1 — Umbral de compactación**: `entrada estimada + reserva de salida > 80 % de la ventana` (valor fijo en R2; ver «Decisiones, umbral y reservas»). Es la decisión vigente (ADR-048). `CONTEXTO-Y-MEMORIA.md` §4 proponía «75 % del presupuesto»; prevalece el criterio registrado después en R1-D10.
- **R2-D2 — Margen y estimación**: margen = `max(256, 3 % de la ventana)`; la entrada estimada por heurística se infla un 10 %. Estimador: 3 caracteres/token en texto, 2,5 en bloques de código, 1 por carácter CJK.
- **R2-D3 — Reserva por defecto**: sin límite configurado por el usuario, `min(salida máxima del modelo o 8.192, 25 % de la ventana)`. Un límite del usuario se respeta tal cual y solo se reduce si no cabe.
- **R2-D4 — Ventana desconocida**: no hay compactación preventiva (como en R1); si el proveedor responde `CONTEXT_OVERFLOW`, se compacta una vez y se reintenta.
- **R2-D5 — Puntos de control por id de mensaje** (A-04); el resumen del modelo es la fuente principal y las expresiones regulares de E5 no se portan (auditoría §4.4.5).
- **R2-D6 — Memoria sugerida**: sin herramientas (R3) el agente no puede escribir memoria; las sugerencias salen de las decisiones y restricciones que extrae la compactación en conversaciones de proyecto, y quedan `suggested` hasta que el usuario las aprueba.
- **R2-D7 — Selector de carpetas**: el diálogo nativo lo abre `main` a pedido del Core Host por el canal privado existente. El preload no gana superficies nuevas.

## Registro

### 2026-12-11 — implementación de los cinco bloques (sin commit)

| Bloque | Resultado |
|---|---|
| 1. Contratos y persistencia | Esquemas Zod de agentes, proyectos, memoria y contexto; migraciones `0006` y `0007`; repositorios con pruebas. |
| 2. Context Manager | `packages/core/src/context/`; reemplaza `context-budget.ts`. Pruebas con ventanas simuladas, incluida una conversación de 60 turnos sobre 196.608. |
| 3. Runtime y Core Host | Compactación preventiva y un reintento ante desborde; manejadores nuevos; diálogo de carpetas (ADR-047). |
| 4. Interfaz | Agentes, proyectos (carpetas, conversaciones, instrucciones, modelo y agente por defecto), memoria, presupuesto de contexto, historial de compactación, selector de agente y proyecto e indicador de contexto en el composer. |
| 5. Validación | Ver abajo. |

Se actualizaron tres pruebas de `ProjectedPage.test.tsx` que describían Proyectos y Agentes como pantallas sin función, y dos listas de migraciones esperadas.

### Validación

- `pnpm check`: verde; 83 archivos, 962 pruebas pasan, 1 omitida (previa).
- `pnpm build` y `pnpm test:e2e`: 39 pasan, 1 omitida (captura visual opcional). Incluye `e2e/workspace.test.ts` (agente, proyecto con carpeta y memoria sobreviven a un reinicio). Todas las ejecuciones usan perfiles temporales.

### 2026-12-11 — cierre de pendientes (sin commit)

| Pendiente | Resultado |
|---|---|
| RF-PROJ-10, documentación del proyecto | Implementada: documentos de texto en el detalle del proyecto (crear, editar, eliminar; persisten; se borran con el proyecto). Migración `0008`, métodos `projectDocs.*`. No se envían al modelo ni leen el disco (ADR-049). |
| Categoría «Proyectos» del buscador | Implementada con datos reales según V2.4: lista, búsqueda por nombre y descripción con fragmento resaltado, grupo en «Todo» con «Ver todo» y apertura del proyecto elegido. |
| Decisiones, umbral y reservas | No son alcance obligatorio de R2. Siguen deshabilitados, con una nota en pantalla. Ver abajo. |
| Preservación en la compactación | Verificada con `compaction-preservation.test.ts`: automática y manual conservan el historial completo, las instrucciones globales, del agente y del proyecto y las memorias aplicables (no las de otro proyecto), también después de reiniciar. |
| Aceptación con Basalt | Preparada: `docs/desarrollo/R2-ACEPTACION.md` y `tools/scripts/r2-acceptance.mjs` (perfil propio en `.acceptance/profile`). Sin ejecutar contra Basalt. |

Dos correcciones encontradas al preparar la aceptación, ambas con prueba:

- La compactación manual usaba el límite de 60 s por llamada; con una conversación larga la interfaz habría mostrado un error mientras el resumen seguía en curso. Ahora espera hasta 30 minutos.
- El resumen tenía 2.048 tokens de salida; con un modelo que razona, el razonamiento puede agotarlos sin dejar resumen. Ahora son hasta 8.192.

#### Decisiones, umbral y reservas

Referencias del alcance:

- `ROADMAP.md` §R2, «Alcance»: agentes, proyectos, memoria global y de proyecto y «Context Manager básico (presupuesto, reserva adaptativa de salida, compactación preventiva, historial intacto)». No menciona una vista de decisiones ni ajustes.
- `REQUERIMIENTOS-FUNCIONALES.md`, matriz R2 y fila «RF-CTX-01…05» (presupuesto, conteo, reserva adaptativa, compactación, historial intacto): ningún requisito pide configurarlos desde la interfaz, y ninguno describe una pestaña de decisiones.
- Aparecen en el diseño: `docs/diseno/CHANGELOG-V2.md` §6 («Reservas configurables»; «Decisiones, pendientes y resúmenes persistentes por proyecto») y `NAVEGACION.md` (pantalla Memoria). `CONTEXTO-Y-MEMORIA.md` §3–4 marca `minima_util` y el disparador como «configurable».
- El límite de salida del usuario, que §3 también menciona, ya se configura por proveedor desde R1.

**Ningún documento asigna una etapa posterior concreta** a la pestaña Decisiones ni a estos ajustes. Lo único relacionado con etapa explícita es la planificación de tareas pendientes, RF-PROJ-17 (R5). Asignarles etapa queda a decisión de Chris.

### Validación del cierre de pendientes

- `pnpm check`: verde; 84 archivos, 973 pruebas pasan, 1 omitida (previa).
- `pnpm build` y `pnpm test:e2e`: 39 pasan, 1 omitida (captura visual opcional). `e2e/workspace.test.ts` cubre además el documento de proyecto y la apertura del proyecto desde el buscador.
- Lanzador de aceptación: abre la compilación y crea su base en el perfil indicado. El modo de carga se probó con 4 mensajes contra un servidor simulado.

### 2026-12-11 — ajustes posteriores a la aceptación manual (sin commit)

Resultados de la aceptación: `R2-ACEPTACION.md`. Capturas antes y después: `docs/desarrollo/capturas-r2-ajustes/`.

| ID | Resultado |
|---|---|
| UX01 | «Disponible en R1» pasa a «Disponible» y «Configuración proyectada» a «En etapas posteriores» (es/en). Lo de etapas futuras sigue deshabilitado. |
| UX02 | «Nuevo agente» del buscador abre el diálogo de creación de la pantalla Agentes. «Nueva tarea programada» sigue deshabilitada (R5). |
| UX03–05 | Una sola escala en `projected.css`, sin tocar formas, trazo ni colores: glifo de acción en botón de icono 18 px (antes 13–15) dentro de un área de 30 px; encabezados de sección y pestañas 18 px; filas de lista 16 px. Alcanza a Agentes, Proyectos, Carpetas, Documentación, Memoria y a cualquier botón `.ib`. |
| UX04 | Entradas del menú Más: 18 px, igual que la navegación principal. |
| UX06 | Diagnóstico: el Markdown del modelo era válido (GFM, con fila separadora) y el renderer de R1 no soportaba tablas (limitación registrada en R1). Ahora las renderiza como `<table>` con alineación y barras escapadas. Sigue sin HTML ni `dangerouslySetInnerHTML`: el contenido de las celdas es texto. Una tabla a medio llegar por streaming se muestra con las filas recibidas. |
| UX07 | Causa: el `titleBarOverlay` usaba el color de la barra lateral (`--side`) pero los controles están sobre el área de trabajo (`--bg`). Ahora usa `--bg` (`chrome.ts`, con su prueba de paridad). Verificado en claro y oscuro, ventana normal y maximizada, y cambiando el tema en caliente. El realce al pasar el mouse lo dibuja Windows; no se puede personalizar y no se probó. Con el modal de ajustes abierto la franja de controles no se oscurece junto con el resto. |

#### Observaciones funcionales

- **F01 — sugerencias de memoria.** Se generan solo al compactar una conversación **de proyecto**, a partir de las decisiones y restricciones del resumen (hasta 5 por compactación, sin repetir las ya guardadas): `ContextManager.suggest`, ADR-048. Quedan `suggested` y no entran en el contexto. Probado en `compaction-preservation.test.ts`: sin compactación no hay sugerencias; sugeridas no se envían al modelo; aprobada entra en el contexto; rechazada (eliminada) no. Sin cambios de código. Mejora futura: calidad y relevancia de lo sugerido (en la prueba real aparecieron varias).
- **F02 — uso acumulado.** Los guiones eran un defecto de la interfaz: el panel tenía las dos cifras fijas en «—» aunque cada respuesta guarda su uso. Ahora `context.get` devuelve `usage` y el panel suma entrada y salida de las respuestas completadas. Con cifras estimadas muestra «≈». El costo sigue en «—» (no hay precios). No cuenta las llamadas de resumen de la compactación, porque no son respuestas de la conversación.
- **F03 — estimaciones.** Son legítimas. El total incluye 4 tokens de formato del mensaje de sistema y los separadores entre sus partes, que ninguna sección cuenta, y cada sección se redondea hacia arriba por separado (en la captura: 91 + 35 + 590 = 716 contra 719). Las cifras antes y después de un registro de compactación se calcularon en otro momento: antes de resumir, con el mensaje pendiente incluido, y después se derivan de lo quitado. Prueba que fija la tolerancia (≤ 12 tokens). No se tocó el algoritmo ni los umbrales.
- **F04 — compactación manual corta.** El resultado «nada que compactar» ya se manejaba en Memoria > Contexto, pero el botón del panel Contexto y uso lo ignoraba. Ahora ambos muestran «Esta conversación todavía no necesita compactarse.» como aviso, no como error, y no se crea registro ni se altera el historial.

### Validación de los ajustes

- `pnpm check`: verde; 84 archivos, 989 pruebas pasan, 1 omitida (previa).
- `pnpm build` y `pnpm test:e2e`: 39 pasan, 1 omitida.
- Pruebas nuevas: tablas Markdown (7), buscador (acción Nuevo agente), compactación y sugerencias (3), uso (host y panel), aviso de compactación innecesaria, tolerancia de estimaciones; paridad del color de ventana actualizada.
- Capturas del panel y de los controles de ventana con Playwright sobre una copia de los datos de aceptación; la original no se abrió.

### 2026-12-11 — cierre definitivo: hallazgos H1–H5 de la auditoría técnica (sin commit)

Contexto: la aceptación funcional y visual de R2 fue aprobada por Chris (ver «Resultados de la aceptación manual» en `R2-ACEPTACION.md`), con las correcciones UX01–UX07 y F01–F04 ya aplicadas. La auditoría técnica posterior (hecha por la misma sesión que implementó, por lo que no sustituye la verificación independiente) dejó cinco hallazgos; todos se resolvieron en una sola intervención.

| Hallazgo | Estado | Solución |
|---|---|---|
| H1 búsqueda global: no reabre proyecto ni «Nuevo agente» estando en la misma pantalla | Resuelto | Contador monótono (`App.tsx`): la `key` de `ProjectedPage` cambia siempre. Prueba E2E: Melodya→Beta→Melodya→Melodya y «Nuevo agente» abrir/cerrar/abrir, también desde Memoria. |
| H2 sugerencia rechazada reaparecía | Resuelto | Migración 0009 `memory_rejections`; `memory.delete` con `reject: true` (ADR-050). Pruebas: ámbito y proyecto, persistencia tras cerrar y reabrir la base, borrado con el proyecto, levantamiento por alta explícita, y compactación posterior en el Core Host. Eliminar una memoria activa no deja rechazo. |
| H3 acceso de carpetas decidido por el renderer | Resuelto | ADR-051: acceso fijado en `read` por el Core Host, `access` fuera del esquema, re-asociar no eleva, elección de un solo uso con caducidad, ligada a ruta canónica e identidad (volumen+id), rechazo de enlaces/junctions y de directorios reemplazados; migración 0010 normaliza a `read`. Pruebas negativas en `composition-r2.test.ts` y `folders.test.ts`. |
| H4 selector de carpetas: plazo de 60 s | Resuelto | Solo `projects.pickFolder` espera 30 min (`PICK_FOLDER_TIMEOUT_MS`); cancelar, cerrar, desconexión y errores siguen terminando la solicitud; el resto de métodos conserva los 60 s. |
| H5.1 memorias fijadas y presupuesto | Resuelto | La fijada se cuenta primero y nunca se omite; la no fijada recibe solo lo que queda; si instrucciones y fijadas no caben, `CONTEXT_OVERFLOW` con mensaje explícito y `details.cause='fixed_context'`, sin compactar en vano (ADR-052). Casos límite en `context-manager.test.ts` y `conversation-runtime.test.ts`. |
| H5.2 resúmenes como mensaje de sistema | Resuelto | El resumen va como dato delimitado en el mensaje de usuario, con advertencia de que no es instrucción ni concede permisos, sin poder cerrar su delimitador; el resumidor trata la transcripción como datos. Pruebas con contenido hostil. Instrucciones, memoria, persistencia e historial intactos. |
| H5.3 nombres de columnas de `compactions` | Resuelto sin migración | Mapeo y comentario en `CompactionRepository`; documentado en `MODELO-DATOS.md`. |
| H5.4 `MODELO-DATOS.md` | Resuelto | Campos reales de `memories` (`status`, `source_thread_id`, ámbitos `global`/`project`), `memory_rejections`, migraciones 0009 y 0010. |

#### Garantías de seguridad para comenzar R3

- Asociar una carpeta a un proyecto no autoriza operaciones de herramientas. R3 debe decidir lectura y escritura en `PolicyEngine` con aprobación ligada al `operationDigest`, y volver a canonizar y validar la ruta en cada operación.
- Ningún resumen, memoria ni respuesta del modelo concede permisos de ejecución; los resúmenes son datos delimitados y los permisos no dependen de instrucciones al modelo.
- El renderer no puede fijar el acceso ni inyectar rutas.

#### Limitaciones conocidas (no bloqueantes)

- El rechazo de sugerencias compara texto normalizado, no significado.
- La comprobación de identidad de carpeta cubre el intervalo entre elección y asociación.
- Que un modelo se deje influir por el contenido de un resumen es un riesgo inherente; se mitiga, no se elimina.
- La migración 0010 normaliza el acceso de carpetas ya registradas a `read` (la interfaz nunca ofreció escritura).

#### UX08 — rediseño del panel «Contexto y uso»

Incluido en esta misma entrega. Distribución compacta y detallada (porcentaje principal, tokens y ventana en la misma fila, barra segmentada fina con marca del umbral, desglose en tres columnas con reserva y espacio libre, formato interno cuando corresponde, umbral vigente, tiempos de actualización y de última compactación, consumo acumulado separado con total y costo «—», secciones desplegables de memorias y archivos). Mismo componente en el panel y en la vista expandida; sin categorías ni cifras ficticias; algoritmo de compactación intacto. Refinamiento visual posterior (sin card, K/M con tooltip, «<0,1 %», sin encabezados, chevrons oficiales, tokens hasta el umbral junto a *Compactar ahora*) aprobado por Chris, que autorizó expresamente registrar UX08 en `docs/diseno/CHANGELOG-V2.md`. Diseño oficial en `CONTEXTO-Y-MEMORIA.md`, `docs/diseno/CHANGELOG-V2.md` y ADR-053. Verificado con pruebas del panel y capturas sobre una copia de los datos de aceptación (panel y vista expandida; claro).

### Validación final del cierre

- `corepack pnpm check`: verde — graphics:check (101 iconos, 12 ilustraciones), lint, tipos, dependencias, licencias (254, 0 no permitidas) y **85 archivos, 1014 pruebas pasan, 1 omitida**.
- `corepack pnpm build`: correcto. `corepack pnpm test:e2e`: **40 pasan, 1 omitida**. `corepack pnpm graphics:check`: correcto.
- No se repitieron las pruebas manuales aprobadas ni la conversación extensa con Basalt; no se tocaron el perfil instalado ni `.acceptance/profile`.

### 2026-12-11 — cierre de R2 y aprobación definitiva

**Estado final: R2 aprobado por Chris** (aceptación funcional y visual completa, correcciones UX01–UX08, F01–F04 y hallazgos H1–H5 resueltos). Chris autorizó el commit y la publicación de la rama `feat/r2-agents-projects-memory`.

Resultados finales de validación:
- `corepack pnpm check`: verde; **86 archivos, 1033 pruebas aprobadas, 1 omitida** (incluye graphics:check, lint, tipos, dependencias y licencias).
- `corepack pnpm build`: correcto (también tras el último refinamiento visual).
- `corepack pnpm test:e2e`: última ejecución **40 aprobadas, 1 omitida**, **anterior al último refinamiento visual (UX08)**; no se repitió después.

**Cierre definitivo de R2 (2026-12-11).** Chris autorizó expresamente cerrar R2 e integrarlo a `main` **sin** realizar otra auditoría ni la verificación independiente. Es una excepción autorizada por el responsable del proyecto, válida exclusivamente para R2; la regla general de `AGENTS.md` no se modifica y la verificación independiente **no se realizó**. Siguiente trabajo: R3.

**Verificación independiente (AGENTS.md, «Calidad»): NO realizada (excepción anterior).** La auditoría de esta sesión la hizo el mismo agente que implementó R2 y no la sustituye; la aprobación funcional de Chris tampoco la reemplaza. R2 se integra a `main` solo por la excepción autorizada arriba.

## Pendiente

- Mejora futura: calidad y relevancia de las memorias sugeridas.
- **Verificación independiente por otro agente** (exigida por `AGENTS.md`): **no realizada**; R2 se integró a `main` por excepción expresa de Chris (ver el cierre definitivo).
- RF-PROJ-02: las carpetas se vinculan en solo lectura; la interfaz no ofrece permiso de escritura (se aplicará con R3).
- RF-AGT-01: herramientas, permisos y límites del agente dependen de R3 y posteriores.
- Pestaña «Decisiones» y ajustes de umbral y reservas: sin etapa asignada.
