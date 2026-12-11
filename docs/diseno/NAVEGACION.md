# Navegación y organización de pantallas · Chris Agent Studio (V2)

> Estado: **aprobado (10 dic 2026)** como referencia visual y funcional. Ajustes finales y decisiones en `CHANGELOG-V2.md` (secciones 12–14). Prototipo vigente: `prototipos/claude-v2.3.html`, alineado con R0 (sección 12). Se conservan sin cambios `prototipos/claude-v2.html` (V2.2) y `prototipos/claude-v1.html`. Cambios resumidos en `CHANGELOG-V2.md`.

## 1. Cómo abrir el prototipo

1. Abrí `docs/diseno/prototipos/claude-v2.3.html` con doble clic (Edge o Chrome). No requiere internet, servidor ni instalación.
2. También se puede ver como Artifact dentro de Claude (versión publicada de forma privada).
3. Las preferencias (tema, idioma, modo, tamaños de paneles, borradores y si ya se completó el asistente) se guardan en `localStorage` si el navegador lo permite. Para empezar de cero: menú del perfil → *Restablecer preferencias* (vuelve a mostrar el asistente inicial).

## 2. Estructura de la ventana

```
┌ Navegación ───────┬ Header ─ logo · [Chat | Work | Code] (centrado) · actividad · autorizaciones · campana · buscar · tema · paneles · ─ □ ✕ ┐
│ ◧ ‹ ›             ├──────────── Área principal ─────────────┬─ Panel contextual (opcional) ─┤
│ Crear             │  Inicio / Conversación / Página         │  Artefacto · Archivos · Buscar │
│ Buscar            │                                         │  Git · Revisión · Navegador ·  │
│ Proyectos         │                                         │  Servidores · Checkpoints ·    │
│ Artefactos        │                                         │  Contexto y uso                │
│ Agentes           ├─────── Panel inferior (opcional) ───────┤                                │
│ Tareas            │  Terminal · Trabajos · Registros ·      │                                │
│ Más ▸             │  Procesos · Pruebas · Diagnóstico       │                                │
│ Proyectos y conv. │                                         │                                │
│ Perfil · ⚙        │                                         │                                │
└───────────────────┴─────────────────────────────────────────┴────────────────────────────────┘
```

**V2.2:** la barra lateral ocupa toda la altura de la ventana y lleva arriba los controles de plegar, atrás y adelante. El header empieza a su derecha. Con la barra plegada u oculta, esos controles pasan al header, que ocupa todo el ancho.

**V2.3 (vigente):** el header ya no lleva logo, selector central ni cambio de tema; el selector compacto de modos va arriba de la barra lateral, y Configuración es un modal. Ver la sección 12.

## 3. Navegación lateral

| Ítem | Destino | Visible |
|---|---|---|
| Crear | Menú: conversación, proyecto, agente, tarea, artefacto | Siempre |
| Buscar | Paleta de comandos (`Ctrl+K`) | Siempre |
| Proyectos | Lista y detalle de proyectos | Siempre |
| Artefactos | Biblioteca | Siempre |
| Agentes | Agentes, equipos y ejecución (indicador si hay agentes trabajando) | Siempre |
| Tareas programadas | Lista, plantillas e historial | Siempre |
| Más | Autorizaciones · Uso y costos · Plugins y conectores · Skills · Motores y proveedores · Memoria (**V2.3:** sin Configuración) | Menú; la sección actual aparece fijada debajo |
| Proyectos y conversaciones | Grupos plegables por proyecto: **Coordinador** primero (proyectos multiagente), luego hilos y conversaciones; *Blog personal* (un solo agente) y *Sin proyecto* | Siempre; icono de estado por conversación (trabajando, en espera, necesita aprobación, error, sin leer) y botón Detener al pasar el mouse |
| Perfil | Configuración, notificaciones, actividad, atajos, asistente de configuración, exportar e importar, idioma, opciones del prototipo (incluidas *Vista R0* y *Simular trabajo en paralelo*), acerca de | Pie |
| ⚙ (al lado del perfil) | Abre el **modal de Configuración** (V2.3, como R0-UX.3) | Pie |

### Barra de título (V2)

| Elemento | Qué muestra | Al hacer clic |
|---|---|---|
| Actividad | “N en curso” | Conversaciones activas con su estado y Detener, motores, trabajos en segundo plano, *Simular trabajo en paralelo* |
| Autorizaciones | Mano + contador de pendientes | Abre *Autorizaciones* |
| Campana | Contador de no leídas | Notificaciones con *Abrir* y *Marcar como leídas* |

Clic derecho sobre una conversación: renombrar, fijar, mover a proyecto, ramificar en hilo, exportar, archivar, eliminar. Sobre un proyecto o artefacto: menús equivalentes.

## 4. Modos

| Modo | Para qué | Qué cambia |
|---|---|---|
| Chat | Consultas, archivos, búsqueda, memoria | Sugerencias de conversación; paneles ocultos |
| Work | Investigación, documentos, automatización, artefactos | Sugerencias de trabajo; acceso al equipo; artefactos en el panel |
| Code | Repositorios, cambios, pruebas | Repositorio y rama en el inicio y la cabecera; **V2:** panel con Archivos (explorador + editor con pestañas), Buscar, Git, Revisión, Navegador, Servidores y Checkpoints; terminal y Trabajos en el panel inferior; plan antes de ejecutar |

En el prototipo, cambiar de modo dentro de una conversación abre la conversación de ejemplo de ese modo. En la app real el modo será una propiedad de cada conversación.

## 5. Pantallas

| Pantalla | Dirección (#) | Contenido principal |
|---|---|---|
| Inicio | `#inicio` | Logo, saludo serif según la hora, compositor central, sugerencias por modo |
| Conversación Chat | `#c-chat` | Plan de lanzamiento de Melodya: adjunto, razonamiento resumido, herramientas, tabla, código, artefacto, ramas 2/3, autorización de Slack, pregunta con opciones, compactación |
| Conversación Work | `#c-work` | Equipo Investigación: plan con progreso en vivo, conversación entre agentes, tabla de resultados, dos artefactos (incluida la Calculadora de VRAM interactiva) |
| Conversación Code | `#c-code` | Acelerar el checkout: exploración, código, checkpoint, 3 archivos cambiados, autorización para ejecutar pruebas, resultados, vista previa |
| Proyectos | `#proyectos` | Lista con conversaciones, hilos, repositorios y agentes |
| Proyecto | `#proyecto-melodya` | **V2:** pestañas *Coordinación* (conversación con el coordinador + tablero de hilos + entrega consolidada), *Conversaciones* y *Detalles del proyecto* (carpetas, repos, instrucciones, docs, memoria, permisos, agentes, pendientes y actividad). Proyectos de un solo agente abren directamente su conversación |
| Artefactos | `#artefactos` | Filtros por tipo (10 tipos) y cuadrícula con miniaturas |
| Agentes | `#agentes` | Pestañas Agentes, Equipos (diagrama), En ejecución (carriles por agente y comunicación) |
| Tareas programadas | `#tareas` | Tuyas, Plantillas, Historial; estado vacío; diálogo de creación; detalle con historial |
| Plugins y conectores | `#conectores` | Activos, Disponibles, Servidores MCP (locales/remotos), Plugins, Skills, Hooks, Extensiones |
| Motores y proveedores | `#motores` | Capas de ejecución; **V2:** Motores locales (gestionados, externos, no instalados, con capacidades), Proveedores en la nube, Modelos (estados y filtros), Recursos y límites (VRAM/RAM/disco, directorios, concurrencia, límites, configuración por modelo), Diagnóstico |
| Memoria | `#memoria` | **V2:** Contexto (presupuesto y reservas por conversación y agente), Memoria (global, proyecto, conversación, agente), Decisiones y resúmenes, Compactación |
| Autorizaciones **V2** | `#autorizaciones` | Pendientes por categoría, Reglas, Permisos por proyecto y agente, Historial |
| Uso y costos **V2** | `#uso` | Tokens, costo en la nube, uso local y solicitudes por agente, proyecto, conversación y modelo; topes y alertas |
| Configuración | Modal (`#ajustes` lo abre sobre la pantalla actual) | **V2.3:** no es una pantalla. «Implementado en R0»: Apariencia. «Proyectado · prototipo»: las otras 15 categorías de V2.2 |

## 6. Panel contextual

Se abre solo cuando hace falta y se cierra con ✕ o `Ctrl+Alt+B`.

- **Artefacto:** versión, vista previa ↔ código, copiar, exportar, abrir externamente.
- **Code:** Cambios (aceptar/rechazar por archivo o todo), Navegador (pestañas, barra de direcciones, `localhost:5173/5174/4000`), Archivos (marcas M/A), Servidores (API 4000, Backoffice 5174, Web 5173 con iniciar, detener y abrir).
- **Detalle:** editor de agente, detalle de tarea, detalle de conector, *Contexto y uso* de la conversación.
- **V2 · Tamaño:** cada panel (lateral, inferior y explorador) se oculta, se redimensiona arrastrando el borde y se maximiza con su botón; maximizado ocupa el área principal y el mismo botón lo restaura.

## 7. Atajos de teclado

| Atajo | Acción |
|---|---|
| `Ctrl+N` | Nueva conversación |
| `Ctrl+K` | Buscar y comandos |
| `Ctrl+B` | Mostrar u ocultar navegación (con espacio: abierta ↔ riel; en ventanas estrechas: abrir o cerrar superpuesta) |
| `Ctrl+Alt+B` | Panel contextual |
| `Ctrl+J` | Panel inferior |
| `Ctrl+1 / 2 / 3` | Modo Chat, Work, Code |
| `Ctrl+Shift+L` | Cambiar tema (claro → oscuro → automático) |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom de la aplicación (V2.3, como R0) |
| `Ctrl+,` | Abrir el modal de Configuración (función proyectada; R0 no tiene este atajo) |
| `Ctrl+Shift+E` | Motores y proveedores |
| `Ctrl+Shift+P` | Plugins y conectores |
| `Enter` / `Shift+Enter` | Enviar / nueva línea |
| `Esc` | Cerrar menú o diálogo; si no hay ninguno, detener la generación de la conversación abierta o cancelar el dictado |
| `Alt+← / Alt+→` | Atrás / adelante |
| `1–3` | Elegir opción de una pregunta |
| `?` | Ver atajos |

## 8. Recorrido sugerido para la revisión

1. Inicio en modo Chat → cambiar a Work y Code (`Ctrl+1/2/3`) y ver cómo cambian las sugerencias.
2. Abrir *Plan de lanzamiento de Melodya*: desplegar razonamiento y herramientas, elegir un tono, autorizar Slack, regenerar y navegar ramas, editar un mensaje.
3. Abrir *Comparativa de motores locales*: ver el plan avanzar, abrir la Calculadora de VRAM y alternar vista previa/código.
4. Abrir *Acelerar el checkout*: revisar el diff, autorizar las pruebas, abrir la vista previa, iniciar Backoffice, usar la terminal (`help`, `git status`, `npm test`).
5. Agentes → En ejecución: autorizar a Prisma, detener/reanudar agentes.
6. Tareas → Nueva tarea (Única, Recurrente, Por evento) → ver la diferencia *Esta computadora* vs *Remoto · próximamente*.
7. Motores: iniciar Ollama, abrir Parámetros de Basalt, configurar DeepSeek.
8. Memoria: compactar ahora y ver el historial.
9. Perfil → *Mostrar estados vacíos* y tema oscuro.

### Recorrido de lo nuevo en V2

1. Primera apertura: completar el **asistente** (idioma, tema, motores, proveedores, carpetas, permisos).
2. Inicio: probar el **dictado** (micrófono) y adjuntar varios archivos.
3. *Acelerar el checkout*: pedir “Agregá una prueba…”, **aprobar el plan**, revisar el checkpoint, abrir Archivos, Buscar, Git y Checkpoints; **maximizar** el panel; abrir *Trabajos* en el panel inferior.
4. Perfil → **Simular trabajo en paralelo**: ver cuatro conversaciones con estados distintos, la cola de turno, un error con Reintentar y las **notificaciones**. Detener una desde la lista.
5. Proyecto Chris Agent Studio → *Coordinador*: pedir algo y ver cómo **se crean hilos**, entrar a uno, volver, **pedir una corrección**, aceptar resultados y **preparar la entrega consolidada**. Ver *Detalles del proyecto*.
6. Barra de título → **Autorizaciones**: decidir solicitudes con las cuatro opciones, crear una regla, ver la matriz y el historial.
7. **Motores y proveedores**: comparar capacidades de Basalt, Ollama y llama.cpp; intentar detener llama.cpp (externo); cargar, descargar y bajar modelos; ajustar concurrencia y límites.
8. **Memoria**: presupuesto de contexto, memorias por ámbito, decisiones y compactación.
9. **Uso y costos**, Configuración → *Bandeja del sistema*, *Notificaciones*, *Datos y exportación* (exportar e importar).
10. Configuración → **Idioma** → English, recargar la página y comprobar que se mantiene; probar *Automático*.
11. Repetir con tema oscuro y con la ventana a 1366×768 y 1920×1080.

## 9. Decisiones de diseño adoptadas

1. Navegación con 6 ítems visibles y el resto en *Más*, con la sección actual fijada para no perderse.
2. Listas con separadores en lugar de grillas de tarjetas.
3. Botón primario en tinta; verde salvia reservado para enviar, foco, selección, progreso y estado activo.
4. Paneles secundarios ocultos por defecto y redimensionables.
5. Datos técnicos solo en Motores y Diagnóstico.
6. Capas explícitas Agente → Modelo → Motor/Proveedor → Lugar, y modelo alternativo por agente.
7. Tareas locales con insignia sólida y remotas con borde punteado (“próximamente”).
8. Autorizaciones en línea dentro de la conversación, con tres alcances.
9. Compactación visible pero discreta, siempre reversible.
10. **V2:** cada conversación tiene estado propio y se puede detener sin abrirla; el límite de concurrencia se expresa como “En espera de turno”, nunca como error.
11. **V2:** los proyectos multiagente se conversan con un coordinador; los hilos son conversaciones normales con una franja de contexto y siempre se puede volver al coordinador.
12. **V2:** los motores externos nunca se detienen sin autorización explícita.
13. **V2:** las autorizaciones se deciden en línea o en un centro único, con reglas que se evalúan de lo específico a lo general.

## 10. Limitaciones del prototipo

- Todos los datos son simulados; no se conectan servicios, no se ejecutan comandos ni se leen archivos (al adjuntar se usa solo el nombre).
- Las respuestas nuevas del agente son genéricas y marcadas como simuladas.
- Las ramas de respuesta cambian el contador, no el contenido.
- Varias acciones secundarias (exportar, mover a proyecto, editar proyecto) muestran un aviso en lugar de un flujo completo.
- El inglés traduce la interfaz mediante un diccionario; el contenido de ejemplo (conversaciones, memorias, decisiones, artefactos) queda en español a propósito.
- El coordinador siempre crea los mismos tres hilos (Investigación, Implementación, Revisión).
- Dictado, micrófono, Git, editor, búsqueda y exportación son simulados.
- Las fuentes dependen de las instaladas en Windows; en otros sistemas se usan alternativas similares.
- Dentro del visor de Artifacts de Claude, copiar al portapapeles puede estar bloqueado; se muestra el aviso igualmente.

## 11. Aprobación y decisiones

Chris aprobó V2 el 10 de diciembre de 2026 con dos ajustes finales: la barra lateral adaptable y la cabecera más grande (V2.1). Con eso se cierra la etapa inicial de diseño UI/UX; no habrá V3 ni rediseño general.

Decisiones funcionales confirmadas para el desarrollo real:
- **Coordinación:** modos manual, supervisado (predeterminado) y automático.
- **Concurrencia local:** poner en cola; nunca usar la nube como alternativa sin autorización previa.
- **Idioma:** interfaz automática según Windows; el idioma de respuesta es independiente y sigue inicialmente el idioma del usuario.
- **Autorizaciones:** se mantienen las categorías propuestas y el riesgo se determina por operación.
- **Arquitectura R3:** agentes propios y externos, integraciones con OpenCode, Codex y otros agentes compatibles, coordinador configurable, participantes por proyecto y conversación, separación de agentes, hilos y tareas, reasignación, edición y aprobación de instrucciones en modo supervisado, y motores locales administrados como función opcional.

Sigue pendiente para el desarrollo: el comportamiento del selector de modo (global o por conversación) y el alcance del servicio remoto de tareas.

## 12. V2.3 — Navegación vigente (alineada con R0)

Chris aprobó V2.3 el 10 de diciembre de 2026 con estos ajustes de cierre. Esta sección prevalece sobre las anteriores donde difieran.

**Estructura de la ventana:**

```
┌ Barra lateral ─────────────┬ Header (46 px, transparente, sin borde) ──────────────────────────────────────────┐
│ ◧ ‹ ›         [◯ ▭ </>]    │ [navegación y modos si la barra está en riel u oculta] · contexto de la pantalla  │
│ Crear · Buscar             │    · acciones contextuales · actividad/autorizaciones/notificaciones si hay · ─ □ ✕ │
│ Proyectos · Artefactos     ├────────────────────────────────────────────────────────────────────────────────────┤
│ Agentes · Tareas · Más ▸   │  Área principal                                                                    │
│ Proyectos y conversaciones │                                                                                    │
│ Perfil · ⚙ (Configuración) │                                                                                    │
└────────────────────────────┴────────────────────────────────────────────────────────────────────────────────────┘
```

**Configuración:**
- Se abre desde el acceso ⚙ del pie de perfil, como modal sobre la pantalla actual. También desde el menú de perfil, `Ctrl+,` y `#ajustes`, que son funciones proyectadas del prototipo.
- No es una ruta ni tiene ítem en la navegación principal ni en «Más».
- La pantalla, la conversación o el proyecto abiertos quedan detrás, atenuados, y se conservan al cerrar.
- Se cierra con Escape o con Cerrar, y el foco vuelve a quien lo abrió.
- Categorías a la izquierda (o un selector por debajo de 620 px del diálogo), contenido a la derecha con desplazamiento propio.

**Encabezado contextual de la conversación** (referencia visual para R1):
- La barra de conversación de V2.2 se integró en el header: ya no hay un segundo encabezado dentro del área principal.
- A la izquierda, en la ranura de contexto: la ruta del proyecto («‹ Coordinador /»), el título con su menú y las etiquetas (repositorio, rama, cambios en Code).
- A la derecha, antes de los controles globales: el estado de generación y las acciones (archivos, vista previa y terminal en Code; Equipo en Work; contexto y memoria; más opciones).
- En ventanas angostas se compacta por pasos:
  1. etiquetas secundarias;
  2. texto de actividad;
  3. ruta del proyecto;
  4. contador de autorizaciones;
  5. acciones de Code y Work;
  6. atrás y adelante;
  7. paneles;
  8. actividad y autorizaciones;
  9. contexto.
- El título siempre queda visible, recortado con puntos suspensivos.

**Vista R0** (opción del menú de perfil): muestra solo lo implementado en la app real. La vista proyectada (predeterminada) conserva el producto completo.

## 13. V2.4 — Navegación de R1 (buscador, proveedores, conversación)

- **Buscar** (barra lateral) y **Ctrl+K** abren el buscador global como modal sobre la pantalla actual. Ya no hay búsqueda en línea en la barra lateral. Enter abre el resultado activo; Escape cierra y devuelve el foco. Las acciones rápidas llevan a Nueva conversación (Ctrl+N), Configuración (Ctrl+,), Configuración › Proveedores y modelos y Cambiar tema (Ctrl+Shift+L).
- **Configuración › Proveedores y modelos**: lista → proveedor → modelo, y Agregar proveedor. Cada nivel tiene un enlace de vuelta; Escape sube un nivel y, en la lista, cierra Configuración. También se llega desde el selector de modelo del composer («Proveedores y modelos…») y desde los errores de una respuesta («Revisar proveedor»).
- **Conversación**: el menú del título ofrece Renombrar y Eliminar (y Atrás/Adelante cuando el header está en estado Mínimo). En ventanas angostas el selector de modo se vuelve un botón con menú (`DESIGN-SYSTEM.md` §17.1). El selector de modelo cambia la selección global «Modelo en uso» (vale para el próximo envío en cualquier conversación; no hay modelo por conversación). Escape detiene una generación en curso.
- **Barra lateral en R1**: funcionan Nueva conversación, Buscar y la lista «Conversaciones». En la app (Bloque B) las secciones de etapas posteriores se representan y se pueden recorrer como en la vista proyectada, con estado vacío honesto y operaciones deshabilitadas (`HANDOFF-R1-UX.md` §1 y §1.2). En el prototipo, la Vista R1 las muestra como la vista R0 de V2.3 solo como referencia del alcance funcional.
- **Vista R1 / proyectada**: opción del menú de perfil (solo prototipo).
