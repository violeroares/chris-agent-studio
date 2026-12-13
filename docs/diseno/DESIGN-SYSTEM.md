# Design system · Chris Agent Studio (V2)

> Estado: **aprobado (10 dic 2026)**, con los ajustes finales V2.1 de cabecera y barra lateral. Implementado en `prototipos/claude-v2.html` con HTML, CSS y JavaScript sin dependencias. V1 (`prototipos/claude-v1.html`) se conserva como referencia; los cambios de V2 están marcados con **V2** y resumidos en `CHANGELOG-V2.md`.
> Identidad, paletas y tipografía: ver `IDENTIDAD-VISUAL.md`.
> **Recursos gráficos (10 dic 2026, aprobado por Chris):** el sistema gráfico oficial es el **Chris Agent Studio Icon System 1.0.0** (`recursos-graficos/`, reglas en `recursos-graficos/ICON-SYSTEM.md`). En iconos, ilustraciones, logo e icono de aplicación **prevalece sobre este documento y sobre los prototipos V1, V2.2 y V2.3**, que se conservan sin modificar. Resumen en la sección 16.
> **Consolidación (10 dic 2026, autorizado por Chris en R0-UX.3):** las revisiones de diseño/usabilidad aplicadas a la app real después del prototipo V2.2 (R0-UX, R0-UX.2 y R0-UX.3) se documentan en la sección 15 de este archivo. Los prototipos históricos V1 y V2.2 se conservan sin modificar como referencia; `NAVEGACION.md` y `CHANGELOG-V2.md` describen el prototipo V2 (registro histórico) y no reflejan el estado vigente de la app.

## 1. Tokens

### Color (variables CSS por tema)

Los temas se aplican con una clase en `<body>`: `t-light` o `t-dark`. El modo *Automático* resuelve la clase según `prefers-color-scheme` (configuración de Windows).

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--bg` | `#FAF9F6` | `#20211F` | Fondo principal |
| `--side` | `#F1F0EC` | `#282926` | Barra lateral, barra de título, panel inferior |
| `--line` | `#E4E2DC` | `#343531` | Bordes y separadores |
| `--line2` | `#EEECE7` | `#2D2E2B` | Separadores de tabla suaves |
| `--ink` | `#242522` | `#EAE8E2` | Texto principal |
| `--ink2` | `#777970` | `#A5A59D` | Texto secundario de tamaño normal |
| `--ink2s` **V2** | `#6C6E65` | `#A5A59D` | Texto secundario pequeño (≤ 12,5 px): notas, metadatos, descripciones de menú, filas de configuración. Contraste 4,9:1 en claro y 6,5:1 en oscuro |
| `--ink3` | `#A3A49C` | `#76776F` | Decorativo, placeholders |
| `--acc` | `#537B64` | `#A0B49C` | Verde salvia: enviar, foco, selección, progreso |
| `--acc-soft` | salvia 11 % | salvia 13 % | Fondos de selección |
| `--surface` / `--raise` | `#FFFFFF` | `#262724` / `#2C2D2A` | Compositor, tarjetas, menús |
| `--hover` / `--press` / `--sel` | tinta 4,5 / 8 / 6,5 % | marfil 5 / 9 / 7,5 % | Estados de interacción |
| `--btn` / `--on-btn` | tinta / papel | marfil / carbón | Botón primario |
| `--ok`, `--warn`, `--err`, `--info` (+ `-soft`) | ver identidad | ver identidad | Estados |
| `--code-bg`, `--tok-*` | | | Bloques de código y resaltado |
| `--ill-ink`, `--ill-fill` | | | Ilustraciones |
| `--av1…av6` | | | Avatares de agentes |

### Espaciado (base 4)

`--s1` 4 · `--s2` 8 · `--s3` 12 · `--s4` 16 · `--s5` 20 · `--s6` 24 · `--s7` 32 · `--s8` 40 · `--s9` 56 px.
Páginas: ancho máximo 1080 px (820 px para lectura), margen lateral `clamp(20px, 4vw, 56px)`, 40 px arriba.
Conversación: columna de 780 px; compositor de 740 px.

### Radios

`--r-sm` 6 (controles pequeños) · `--r-md` 10 (botones, campos) · `--r-lg` 14 (tarjetas) · 16–18 (compositor y diálogos) · `--r-pill` 999.

### Elevación

Solo dos niveles: plano (bordes de 1 px) y flotante (`--shadow`, para menús, diálogos y toasts). Las tarjetas no llevan sombra.

### Movimiento

`--t-fast` 120 ms · `--t-med` 200 ms · `--ease` `cubic-bezier(.2,.7,.2,1)`. Reducido a 0 con `prefers-reduced-motion`.

### Layout de escritorio

| Zona | Tamaño | Comportamiento |
|---|---|---|
| Header del área principal | **46 px (V2.1–V2.2)**: empieza a la derecha de la barra lateral | Iconos de 20 px en áreas de 36 px separadas 4 px; selector de modo con botones de 30 px; controles de ventana de Windows de 46 px de ancho y alto completo. **V2.2:** selector de modo centrado respecto del área principal; compactación por pasos según el ancho del header (ver sección 13) |
| Navegación lateral `--sbw` | 264 px (200–420), **altura completa de la ventana (V2.2)** con fila superior de 46 px (plegar, atrás, adelante) | Redimensionable, doble clic restablece. **V2.1:** tres estados, descritos en la sección 12 |
| Panel contextual `--rpw` | 420 px (320 – ancho−420) | Oculto por defecto; se abre con artefactos, cambios, navegador, detalle de agente/tarea/conector |
| Panel inferior `--bph` | 240 px (120 – 70 %) | Oculto por defecto: terminal, registros, procesos, pruebas, diagnóstico (`Ctrl+J`) |

Por debajo de 1180 px el panel contextual flota sobre el contenido. **V2.1:** la navegación se oculta sola cuando el área principal quedaría por debajo de 680 px (ver sección 12). El contenido usa *container queries* sobre el área principal para adaptar filas y compositor sin depender del ancho de la ventana.

## 2. Iconos

> **Vigente: Icon System 1.0.0 (sección 16).** La lista de abajo es el set del prototipo V2 (línea base 0.9.0) y se conserva como registro. Cambian, entre otros: `plug` → `plugins` para la sección Plugins, `clock` → `tasks` para la sección Tareas, `chat`/`work`/`code` → `modeChat`/`modeWork`/`modeCode` en el selector de modo, `puzzle` → `plugins` y `memory` → `ram` (alias obsoletos). La fuente única es `recursos-graficos/icons/` + `manifest.json`.

Cuadrícula 24, trazo 1,6, redondeado. Clase `.ic` (18 px), `.sm` 15, `.xs` 13, `.lg` 22.

`plus, search, folder, projects, artifacts, agents, plug, skills, clock, chip, brain, sliders (configuración), more, chevD/R/L/U, sidebar, panelR, panelB, sun, moon, monitor, clip, image, up (enviar), stop, copy, edit, refresh, branch, check, x, alert, info, play, pause, ext, download, terminal, code, file, doc, globe, shield, user, chat, work, bolt, cloud, laptop, eye, history, filter, sort, trash, lock, server, pin, archive, grid, table, chart, diagram, app, md, keyboard, bell, disk, lang, update, pulse, tools, bulb (razonamiento), arrowR, reply (hilo), flag (checkpoint), flask (pruebas), link (hook), puzzle (plugin), cursor (computer use), queue, maximize, hand (autorización), compress (compactación)`.

Regla: un icono por concepto, siempre el mismo en toda la app (por ejemplo `bulb` = razonamiento, `compress` = compactación, `hand` = requiere autorización).

## 3. Componentes

| Componente | Clase | Notas |
|---|---|---|
| Botón primario | `.btn.pri` | Tinta; uno por vista como máximo |
| Botón secundario | `.btn.sec` | Superficie con borde |
| Botón fantasma | `.btn.ghost` | Acciones terciarias |
| Botón peligro | `.btn.danger` | Solo en confirmaciones destructivas |
| Botón icono | `.ib` | 32 px (28 en `.sm`); siempre con `aria-label` y tooltip. **V2:** 36 px con icono de 20 px en el compositor y la cabecera de conversación; 34 px con icono de 18 px en las acciones de mensaje |
| Enviar / detener | `.send` / `.send.stop` | Verde salvia ↔ tinta mientras genera. **V2:** 38 px |
| Segmentado | `.seg` | Modo, vistas, permisos (Preguntar/Permitir/Bloquear) |
| Pestañas | `.tabs` | Subrayado en tinta, sin cajas |
| Chips de filtro | `.chip` | Seleccionado en tinta |
| Interruptor | `.sw` (`role=switch`) | Salvia cuando está activo |
| Casilla / radio | `.chk` / `.radio` | |
| Campo / selector | `.inp` / `.sel` | 36 px, foco con anillo salvia |
| Insignia | `.tag` + `ok/warn/err/info/acc/dash` | `dash` = disponible en el futuro (remoto) |
| Indicador | `.dot` + `run/ok/warn/err` | `run` pulsa suavemente |
| Spinner / barra | `.spin` / `.bar` | |
| Avatar de agente | `.av` | Inicial serif sobre tono terroso |
| Fila de lista | `.li` | Patrón principal en lugar de tarjetas |
| Píldora del compositor | `.pill` | Modelo, agente, proyecto, razonamiento, herramientas |
| Compositor | `.cmp` | Adjuntos, arrastrar y soltar, anillo de contexto |
| Mensaje usuario | `.bubble` | Burbuja suave alineada a la derecha |
| Mensaje agente | `.msg` + `.agent-h` | Sin burbuja; acciones al pasar el mouse |
| Plegable | `.fold` | Razonamiento resumido, actividad de herramientas, conversación entre agentes |
| Bloque de código | `.code` | Cabecera con archivo y Copiar, resaltado propio |
| Tarjeta de artefacto | `.art-card` | Abre el panel contextual |
| Pregunta interactiva | `.card` + `.opt` | Atajos 1–3 y respuesta libre |
| Solicitud de autorización | `.perm` | **V2:** Permitir una vez / en esta sesión / Crear regla… / Denegar, con insignias de categoría y riesgo |
| Separador de compactación | `.compact` | Línea discreta con enlace al original |
| Diff | `.diff` | Aceptar o rechazar por archivo |
| Terminal | `.term` | Simulada |
| Menú / popover | `.pop` + `.mi` | Teclado: flechas, Esc |
| Diálogo | `.scrim` + `.dlg` | Foco atrapado, Esc cierra |
| Paleta de comandos | `.palette` | `Ctrl+K` |
| Toast | `.toast` | Abajo a la derecha, máx. 3, con “Deshacer” cuando aplica |
| Tooltip | `.tip` | 450 ms de demora, muestra atajo |
| Estado vacío | `.empty` | Ilustración + una frase + una acción |
| Capas de ejecución | `.layers` | Agente → Modelo → Motor/Proveedor → Lugar |
| Métricas | `.metric` | Solo en Motores y Diagnóstico |

## 4. Estados interactivos

| Estado | Tratamiento |
|---|---|
| Hover | Fondo `--hover`, sin cambio de tamaño |
| Presionado | `--press` |
| Seleccionado / actual | `--sel` + texto en `--ink` (`aria-current`, `aria-selected`, `aria-pressed`) |
| Foco de teclado | Anillo 2 px `--acc` con separación 2 px (`:focus-visible`) |
| Deshabilitado | 45 % de opacidad, cursor bloqueado |
| Cargando | `.spin` dentro del botón + texto en gerundio (“Conectando…”) |
| Ejecutando | `.dot.run` (pulso) + insignia “Ejecutando” |
| Esperando recursos | Insignia ámbar + motivo (“Cola de Basalt: 2/2”) |
| Requiere autorización | Icono mano + insignia ámbar + bloque `.perm` |
| Completado | Check verde, texto secundario |
| Detenido | Insignia neutra + “Reanudar” |
| Error | Insignia y bloque en `--err`, siempre con acción (“Reintentar”, “Actualizar clave”) |
| Vacío | Ilustración del Icon System 1.0.0 (grilla 96, extremos redondeados; la artesanal de V2 es histórica) + acción principal |
| Éxito | Toast breve; nunca modal |

## 5. Patrones de contenido

- **Información técnica bajo demanda.** La conversación muestra el nombre del modelo y motor en gris, solo bajo cada respuesta. Tokens por segundo, VRAM, colas y registros viven en *Motores* y en el panel *Diagnóstico*.
- **Razonamiento resumido.** “Pensó durante 14 s” plegado, con pasos en lenguaje natural; nunca texto de razonamiento crudo.
- **Compactación comprensible.** Anillo de contexto en el compositor (con porcentaje), línea “Conversación compactada…” y enlace al original.
- **Un agente por defecto.** Los equipos aparecen solo si el usuario los elige.
- **Confirmar antes de lo irreversible.** Eliminar, detener motores, restaurar checkpoints y cerrar con trabajo en curso piden confirmación; el resto se deshace con un toast.
- **Microcopia.** Español rioplatense neutro (“Escribí”, “Podés”), oraciones cortas, en mayúscula inicial. Todas las cadenas pasan por `t(clave)` con diccionarios `es` y `en` (ver sección 10).

## 6. Accesibilidad

- Navegación completa por teclado, enlace “Saltar al contenido”, foco visible, foco atrapado en diálogos, retorno de foco al cerrar.
- Roles ARIA: `switch`, `tab`, `menu`/`menuitem`, `dialog`/`alertdialog`, `separator` con flechas para redimensionar, `status` para toasts.
- Controles de al menos 28 px en barras densas y 34–36 px en formularios.
- Contrastes documentados en `IDENTIDAD-VISUAL.md`.
- Movimiento reducido respetado.

## 8. Componentes nuevos en V2

| Componente | Clase / función | Notas |
|---|---|---|
| Estado de conversación | `stIcon()`, `gstTag()` | Trabajando (punto salvia que pulsa), En espera de turno (reloj), Necesita tu aprobación (mano ámbar), Error (alerta roja), Terminó · sin leer (punto tinta). Mismo icono en la barra lateral, la cabecera, Actividad y notificaciones |
| Detener en la lista | `.cv-stop` | Aparece al pasar el mouse sobre una conversación en curso |
| Chips de adjuntos | `.file-chip` | Hasta 10 por mensaje, con icono por tipo, tamaño y quitar |
| Barra de dictado | `.rec-bar` | Onda, tiempo y transcripción en vivo; insertar o descartar |
| Anillo de contexto | `.ctx-ring` | 36 px; abre el popover de contexto con *Compactar ahora* |
| Bloque de plan | bloque `plan` + `.plan-steps` | Pasos numerados con archivos y comandos; Aprobar y ejecutar · Ajustar plan · Rechazar; estados Espera tu aprobación / Aprobado / Rechazado / En revisión |
| Bloque de espera | bloque `wait` | Motivo de la cola, posición y acción *Usar un modelo en la nube* |
| Bloque de error | bloque `err` | Causa en lenguaje claro + Reintentar · Cambiar modelo · Ver registros |
| Bloque de reanudación | bloque `resume` | Trabajo interrumpido con paso guardado; Reanudar · Descartar |
| Franja de hilo | `.th-strip` | Fija bajo la cabecera; resumen plegable con objetivo, agente, modelo, ubicación, permisos, archivos, resultados y acciones |
| Tarjeta de hilo | `.tcard` | Tablero del coordinador; estado, agente, modelo, ubicación, progreso y acciones |
| Entrega consolidada | bloque `deliver` (`.board`) | Contador de hilos terminados y acción *Preparar entrega* |
| Tarjeta de opción | `.opt-card` | Elecciones grandes (tipo de proyecto, permisos del asistente, diálogos) |
| Asistente | `.wiz` | 6 pasos con barra de progreso; Omitir · Atrás · Siguiente |
| Fila de modelo | `.mcat` | Estado del modelo, motor, tamaño, contexto, capacidades y acciones según el motor |
| Capacidades del motor | `.cap` | Lista con check/guion: iniciar/detener, cargar modelos, concurrencia, contexto configurable, caché KV |
| Presupuesto de contexto | `.budget` | Barra segmentada (instrucciones, memoria, archivos, conversación, libre, reservas) con leyenda |
| Stepper | `.lim` | Ajustes numéricos de concurrencia con − / + |
| Solicitud o regla en Autorizaciones | `.auth-it` | Patrón, alcance, decisión e interruptor |
| Matriz de permisos | `.perm-grid` | Global → proyecto → agente con *Heredar* |
| Tarjeta de uso | `.usage-row` | Tokens, costo, local y solicitudes |
| Notificaciones | `.ntf` + `.tb-bell` | Contador; lista con marcar como leídas |
| Pestañas del editor | `.ed-tabs` | Marca de modificado y cierre por pestaña |
| Maximizar panel | `.rp-max`, `.bp-max` | El panel ocupa el área principal; restaurar con el mismo botón |

## 9. Estados de concurrencia

| Situación | Dónde se ve | Acción |
|---|---|---|
| Una conversación genera mientras miro otra | Punto en la lista + contador en Actividad | Detener desde la lista o Actividad |
| El motor local alcanzó su límite | *En espera de turno* + posición en cola | Usar un modelo en la nube, esperar o detener |
| Un agente necesita permiso | Mano ámbar en la lista, contador en la barra de título, bloque en la conversación y en Autorizaciones | Las cuatro opciones de autorización |
| Falla el proveedor | Error rojo con causa | Reintentar, cambiar modelo, ver registros |
| Termina en segundo plano | *Terminó · sin leer* + toast con *Abrir* | Abrir marca como leída |
| La app se cerró trabajando | Toast al iniciar + bloque en la conversación + pestaña Trabajos | Reanudar o descartar |

## 10. Idiomas

- `t(clave)` con diccionarios `es` y `en` para navegación y componentes compartidos.
- En el prototipo, una capa de traducción (`MutationObserver`) traduce el resto de la interfaz al vuelo con un diccionario y patrones para textos con números (`3 cambios` → `3 changes`, `hace 20 min` → `20 min ago`), incluidos `aria-label`, `placeholder`, `title` y tooltips.
- No se traduce el contenido: mensajes, código, terminal, diffs, editor, campos de texto ni datos de ejemplo.
- Preferencia `cas.lang` = `es` · `en` · `auto` (sigue al sistema y reacciona a `languagechange`).
- Regla para la app real: ninguna cadena visible fuera de `t()`; formatos de número, fecha y moneda con `Intl` según el formato regional elegido.

## 12. Barra lateral adaptable (V2.1)

| Estado | Cuándo | Aspecto | Cómo se sale |
|---|---|---|---|
| Abierta | Hay espacio y la preferencia es abierta | Ancho `--sbw` personalizado | Botón de la cabecera o `Ctrl+B` → riel |
| Riel | Hay espacio y el usuario la plegó (`cas.sbCol = true`) | 56 px con iconos y tooltips | Botón o `Ctrl+B` → abierta |
| Oculta (automático) | Área principal < 680 px (vuelve con ≥ 728 px) | 0 px, `inert` | Agrandar la ventana o abrirla superpuesta |
| Superpuesta | Ventana estrecha y el usuario la abre | Ancho `--sbw` (máx. ancho − 56 px) sobre el contenido, sombra flotante y fondo atenuado | Clic afuera, `Esc`, navegar o el botón |

- El ocultamiento automático no modifica la preferencia manual, y el ancho personalizado se conserva.
- Transición de 200 ms con `--ease`. La barra superpuesta entra deslizándose y el fondo atenuado aparece con un fundido.
- Sin animación al cargar y con `prefers-reduced-motion`.
- Implementación: `S.sbNarrow` (automático), `S.sbOver` (superpuesta temporal) y `S.sbCol` (preferencia). Clases `.sb.hid`, `.sb.over` y `.sb.col`, más `.sb-scrim`.
- En la app real, el mismo cálculo se hace sobre el ancho de la ventana de Electron; la preferencia se guarda por usuario.

## 13. Distribución y cabecera (V2.1–V2.2)

```
┌─ Barra lateral ─┬─ Header del área principal ────── [Chat|Work|Code] ── actividad · … · ─ □ ✕ ┐
│ ◧  ‹  ›         │                                                                            │
│ Crear           │                                                                            │
│ Buscar          │   Área principal                                    │ Panel contextual     │
│ …               │                                                                            │
│ Perfil          ├─ Panel inferior ───────────────────────────────────┤                      │
└─────────────────┴────────────────────────────────────────────────────────────────────────────┘
```

- **Estructura:** `.app` (flex) → `#sb` (altura completa) + `#rzL` (separador continuo de 1 px) + `.win-main` (header `#tb` + `.body`).
- **Controles de navegación** (`navCtl()`):
  - se dibujan en `.sb-head` y en `.tb-left`, y las clases de `body` deciden cuáles se ven;
  - `sb-open`: en la barra;
  - `sb-rail`: plegar en el riel, atrás y adelante en el header;
  - `sb-hidden` / `sb-over`: los tres en el header.
- **Selector de modo:** posición absoluta calculada por `fitTB()` para quedar centrado en el área principal.
  - Pasos de compactación: `tb-c1` (nombre), `tb-cA` (etiqueta de Actividad), `tb-c2` (etiquetas del modo), `tb-c3` (tema y logo), `tb-c4` (atrás y adelante).
  - Tolerancia de corrimiento: 48 px. Sin superposiciones.

### Medidas de la cabecera

| Elemento | Medida |
|---|---|
| Altura | 46 px |
| Botón icono (`.tb .ib`) | 36 × 36 px, radio 8 px, icono de 20 px, trazo 1,6 (sin cambios) |
| Separación entre controles | 4 px |
| Actividad / Autorizaciones | 36 px de alto, texto de 13 px, icono de 20 px, punto de 8 px |
| Insignia de notificaciones | 8 px |
| Selector de modo | Contenedor con padding de 3 px; botones de 30 px, texto de 13 px, icono de 16 px |
| Logo | 20 px |
| Controles de ventana | 46 px de ancho × alto completo, glifo de 10 px con trazo de 1 px, cerrar `#C42B1C` |

### Logo de bienvenida (V2.1)
- Pantalla de inicio: 80 × 80 px, con 22 px de separación respecto del saludo.
- Se reduce a 64 px con 18 px de separación cuando el área principal mide ≤ 640 px o la ventana ≤ 720 px de alto.
- Se usa el mismo SVG sin modificar, en `currentColor`. El logo del header no cambia (20 px).

## 14. Implementación futura (React)

Mapeo sugerido: tokens → `tokens.css` con variables por tema; componentes → `Button`, `IconButton`, `Segmented`, `Tabs`, `Switch`, `Tag`, `StatusDot`, `ListRow`, `Composer`, `Message`, `Fold`, `CodeBlock`, `PermissionRequest`, `QuestionCard`, `DiffView`, `Terminal`, `Popover/Menu`, `Dialog`, `CommandPalette`, `Toast`, `Tooltip`, `EmptyState`, `ResizablePanel`. **V2:** `ConversationStatus`, `AttachmentChip`, `DictationBar`, `ContextRing`, `PlanBlock`, `QueueNotice`, `ErrorBlock`, `ResumeBlock`, `ThreadStrip`, `ThreadCard`, `DeliveryCard`, `OptionCard`, `SetupWizard`, `ModelRow`, `EngineCapabilities`, `ContextBudget`, `Stepper`, `RuleRow`, `PermissionMatrix`, `NotificationCenter`, `EditorTabs`, **V2.1:** `AdaptiveSidebar` (estados abierta, riel, oculta y superpuesta; altura completa con fila superior de navegación) y `TitleBar` (del área principal, con modo centrado, compactación por pasos y controles nativos de Windows). En Electron: ventana `frame:false` / `titleBarStyle:'hidden'` con `titleBarOverlay` para los controles nativos, y región arrastrable en el header y la fila superior de la barra. Iconos e ilustraciones → componentes SVG con `currentColor`.

## 15. Revisiones vigentes de la app real (R0-UX · R0-UX.2 · R0-UX.3)

Tras la aprobación de V2.2 (cierre de la etapa inicial de diseño; sin V3 ni rediseño general), Chris solicitó tres revisiones de diseño/usabilidad a partir de la prueba manual de v0.0.1. Esta sección consolida sus decisiones — el estado **vigente** de la app —; el detalle completo vive en `docs/desarrollo/R0-UX.md`, `R0-UX-2.md` y `R0-UX-3.md`. Los prototipos V1 y V2.2 se conservan sin modificar como referencia histórica.

### 15.1 R0-UX — Diseño y usabilidad (D1–D8)

- Logo de bienvenida 104 px (pasos responsivos 88/72 px); SVG original intacto.
- Selector Chat/Work/Code compacto (solo iconos, botones de 30 px, `aria-pressed`) en la cabecera de la barra lateral, con fallback en el encabezado cuando la barra está en riel/oculta/superpuesta; nombre de la app retirado del encabezado (queda el logo de 20 px como marca).
- Ancho mínimo de ventana 500 px (antes 960) con redimensionamiento nativo; estados automáticos de la barra lateral (abierta / riel / oculta < 680 px con histéresis / superpuesta con scrim).
- Separador funcional de la barra lateral: 200–420 px; arrastre a < 140 px pliega al riel; doble clic restablece 264; teclado ±16 px; `Ctrl+B` alterna.
- Selector de tema trasladado del encabezado a Configuración → Apariencia (Claro/Oscuro/Sistema; etiquetas «Sistema»/«System»); persistencia y sincronización del chrome nativo intactas (ADR-038).
- 8 ilustraciones SVG originales de estados vacíos (96 px; 80 px en contenedor ≤ 480 px) con tokens de tema (`--ill-ink`, `--ill-fill`); sin datos ficticios.
- Estados visuales diferenciados: anillo de foco `:focus-visible` de 2 px en acento; sin bordes de acento permanentes; ítem seleccionado con lavado neutro `--sel`; separador en hover `--ink3` y en arrastre `--acc`.
- Validación en la app real con arnés CDP temporal (36/36) + 26 capturas (`docs/desarrollo/capturas-r0-ux/`).

### 15.2 R0-UX.2 — Apariencia, tipografía y zoom (D1–D10)

- Barra superior integrada y contextual (`TopBar`): 46 px, transparente, sin franja propia, sin borde inferior y sin marca de la app; sigue siendo región de arrastre y anfitrión de los controles nativos de Windows; ranura `context` para contenido específico de pantalla (vacía en R0 — sin controles ficticios).
- 13 claves de settings sobre la tabla genérica por clave (tema, idioma, modo + 10 de apariencia): **sin migración SQL**; bases antiguas devuelven `null` → defaults documentados (`APPEARANCE_DEFAULTS`).
- Zoom de aplicación 80–150 % con presets 80/90/100/110/125/150 y atajos `Ctrl+=` / `Ctrl+-` / `Ctrl+0`; canal IPC `cas:window-set-zoom` + `casWindow.setZoom` → **ADR-039**; re-aplicado en el arranque. Los controles nativos de `titleBarOverlay` los dibuja Windows: no se ven afectados.
- Tipografía centralizada con fuentes del sistema (sin webfonts): `UI_FONT_STACKS` / `CODE_FONT_STACKS` como única fuente de verdad; variables `--f-ui` / `--f-response` / `--f-code` / `--code-size` escritas por `applyAppearance` (único escritor del documento).
- Configuración → Apariencia en 3 grupos (General / Accesibilidad / Código) con selects nativos, segmentos, preview tipográfico y «Restablecer apariencia»; notas honestas en UI: fuente de respuesta y ancho de conversación se aplican en R1; fuente y tamaño de código, en R9.
- Movimiento (system/normal/reduced) y contraste (system/normal/high con `HIGH_CONTRAST_OVERRIDES` + `paletteWithContrast`) persistidos y aplicados.
- Ancho y plegado de la barra lateral persistidos (resuelve la limitación de R0-UX-D4).
- Investigación del «borde verde» reportado: corresponde al anillo de foco por teclado (`:focus-visible`, accesibilidad, por diseño); en reposo no hay bordes de acento persistentes; sin cambio de estilos.

### 15.3 R0-UX.3 — Configuración como modal (D1–D9)

- Configuración como **modal amplio dentro del renderer existente** (sin segunda `BrowserWindow`): encabezado propio («Configuración» + botón de cierre), barra lateral interna de categorías, área de contenido con desplazamiento vertical independiente y fondo de la app atenuado. Referencia organizativa: la configuración por categorías de Claude Desktop, sin copiar su identidad visual.
- Apertura solo desde el acceso de configuración del perfil inferior de la sidebar; no es una ruta permanente de navegación ni tiene entrada permanente en la navegación principal; la pantalla, el modo y el proyecto abiertos se conservan detrás del modal.
- Apilado e inercia: scrim (z 40) → franjas de arrastre elevadas, top bar y cabecera de la sidebar (z 42, atenuadas con `filter: brightness(.82)`) → wrapper del modal (z 44, `pointer-events: none`; el diálogo `auto`). El cuerpo de la sidebar y los controles de la top bar quedan inertes; las regiones de arrastre y los controles nativos de Windows siguen funcionando.
- Foco y teclado: `role=dialog` + `aria-modal`; el foco entra al diálogo al abrir; Escape o el botón de cierre cierran; el foco se restaura a quien abrió; trampa de foco con envoltura en los bordes; la tablist de categorías navega con flechas; los atajos de aplicación quedan inertos con el modal abierto.
- **Registro extensible de categorías** (`settingsCategories.ts`): solo se listan categorías con contenido real — en esta etapa únicamente «Apariencia»; la estructura permite incorporar General, Proveedores y modelos, Agentes y motores, Contexto y memoria, Herramientas y permisos, Notificaciones, Almacenamiento, Aplicación de escritorio y Acerca de sin cambios estructurales. Sin categorías ficticias.
- Las preferencias reutilizan íntegro el sistema de R0-UX.2 (sin duplicación): secciones General / Accesibilidad / Código + restablecer; filas con nombre y descripción a la izquierda y control alineado a la derecha; separadores horizontales sutiles (`--line2`); espaciado con tokens; sin tarjetas grandes.
- Responsive: dos columnas en ventanas amplias; por debajo de 620 px del diálogo (container query) la nav interna se reemplaza por un selector de categorías (`<select>`); el mínimo de ventana sigue en 500 px; zoom 150 % verificado en la app real (los segmentos de preferencias se estrechan y ajustan; el preview tipográfico tiene `min-width` elástico).

### 15.4 Navegación vigente de la app (resumen)

- **Barra lateral** (altura completa): fila superior con controles de navegación (plegar/atras/adelante) + selector de modos compacto cuando está abierta; navegación principal (Crear, Buscar, Proyectos, Artefactos, Agentes, Tareas programadas, Más) **sin ítem de Configuración**; lista de proyectos y conversaciones; al pie, el perfil con el acceso de Configuración (abre el modal).
- **Barra superior**: 46 px integrada y transparente, región de arrastre; controles de navegación y selector de modos solo con la barra lateral en riel/oculta/superpuesta; ranura `context` para contenido futuro por pantalla; controles nativos de Windows arriba a la derecha.
- **Configuración**: modal (R0-UX.3), no una ruta.
- **Atajos vigentes**: `Ctrl+B` (barra lateral), `Ctrl+1/2/3` (modos), `Ctrl+Shift+L` (tema), `Ctrl+=` / `Ctrl+-` / `Ctrl+0` (zoom), `Escape` (modal/superpuesta), `Tab` (recorrido con trampa dentro del modal). La paleta de comandos (`Ctrl+K`), el panel inferior (`Ctrl+J`) y el resto de atajos del prototipo pertenecen a etapas futuras.

### 15.5 V2.3 — Decisiones de cierre (Chris, 10 dic 2026)

El prototipo `prototipos/claude-v2.3.html` refleja el estado vigente de §15.1–15.4 y estas cuatro decisiones. V1 y V2.2 se conservan sin cambios. El detalle está en `CHANGELOG-V2.md` §15 y en `VERIFICACION-V2.3.md`.

- **Encabezado contextual de conversación (referencia visual para R1).** La barra de conversación se integra en la barra superior, en la ranura `context`: hay un solo encabezado por pantalla.
  - Izquierda: ruta del proyecto, título con su menú (recortado con puntos suspensivos, siempre visible) y etiquetas.
  - Derecha, antes de los controles globales: estado de generación y acciones de la conversación.
  - Controles de 36 px con iconos de 20 px, igual que el resto de la barra.
  - En ventanas angostas se compacta por pasos, sin superposiciones; el orden está en `NAVEGACION.md` §12.
- **Botón secundario unificado con R0.** `.btn.sec`:
  - lavado neutro `--hover` sin borde, `--sel` al pasar el cursor y `--press` al presionar;
  - 45 % de opacidad deshabilitado.
  - Se conservan las variantes semánticas: `.pri` (tinta, acción principal), `.acc` (acento), `.ghost` (sin fondo) y `.danger` (error, acción destructiva).
- **Logo de bienvenida, reglas exactas de R0.** 104 px, con este orden de reglas, que define la prioridad:
  1. contenedor ≤ 760 px → 88 px;
  2. contenedor ≤ 560 px → 72 px;
  3. alto ≤ 720 px → 88 px;
  4. alto ≤ 560 px → 72 px.

  Las reglas de alto van después y, a igual especificidad, prevalecen. Con un área de 560 px o menos y un alto de 561 a 720 px, el logo mide 88 px.
- **Configuración desde el perfil.** El acceso ⚙ del pie de perfil abre el modal de §15.3; Configuración no figura en la navegación ni en «Más».

## 16. Sistema gráfico oficial: Chris Agent Studio Icon System 1.0.0 (10 dic 2026)

Aprobado por Chris como versión oficial. Rige todos los recursos gráficos de la app desde R1-UX.1. Documentación: `recursos-graficos/ICON-SYSTEM.md` (reglas), `recursos-graficos/manifest.json` (registro), `recursos-graficos/catalogo.html` (catálogo visual), `recursos-graficos/CHANGELOG.md`, `INVENTARIO-GRAFICO.md` (análisis) y `HANDOFF-ICON-SYSTEM.md` (integración en la app).

- **Prevalencia.** En iconos, ilustraciones, logo e icono de aplicación, el Icon System prevalece sobre las secciones 2, 4 («Vacío»), 13 y 15 de este documento y sobre los prototipos V1, V2.2 y V2.3. Los prototipos no se modifican: siguen siendo la referencia de la interfaz, no de los recursos gráficos.
- **Fuente única.** `recursos-graficos/icons/`, `illustrations/` y `branding/` son la geometría; `manifest.json`, la metadata. El código de la app se genera desde ahí.
- **Iconos.** Grilla 24, trazo 1,6, `currentColor`, extremos y uniones redondeados, mínimo 13 px; tamaños 13, 15, 16, 18, 20, 24 y 32. Un concepto, un icono (mapa semántico en el manifiesto). Los controles universales y los iconos de convención clara conservan su forma.
- **Modos.** `modeChat`, `modeWork` y `modeCode` forman una familia (cuerpo redondeado de radio 4,5 y marca interior; Code con los chevrones del logo). `chat` queda para conversación y `code` para bloques y archivos de código.
- **Secciones.** Tareas usa `tasks`; Plugins usa `plugins`; Conectores MCP sigue con `plug`; Memoria RAM del equipo usa `ram`.
- **Alias obsoletos** (solo en el manifiesto, se eliminan en 2.0.0): `memory` → `ram`, `puzzle` → `plugins`, `work` → `modeWork`. **Reservado:** `inbox`.
- **Estados.** Normal `--ink2`; hover `--hover` + `--ink`; seleccionado `--sel` + `--ink` (modo activo en `--acc`); deshabilitado 45 %; ejecución con punto salvia que pulsa (estático con movimiento reducido); error en `--err` con punto. El icono no cambia de forma con el estado.
- **Ilustraciones.** 12 en grilla 96 con extremos redondeados y tokens `--ill-ink`, `--ill-fill`, `--acc`, `--on-acc`: projects, artifacts, agents, tasks, plugins, skills, engines, memory, security, search, conversations y connectors. Se usan a 96 px (80 px en contenedores ≤ 480 px).
- **Marca.** Logo sin cambios (trazos 8/5); `logo-pequeno` (10/8) para 16–24 px. El logo de 20 px del encabezado sigue usando el logo principal salvo que la verificación visual de R1-UX.1 muestre que la variante pequeña mejora la lectura.
- **Icono de aplicación (Windows).** Oficial: **salvia** (`branding/app/`), con variante pequeña hasta 32 px y derivados en `branding/app/dist/` (PNG 16–256 e `icono-app.ico`). Las baldosas clara y oscura quedan en `branding/alternativas/` como variantes de marca no oficiales.
- **Accesibilidad.** Iconos decorativos con `aria-hidden`; botones de solo icono con `aria-label` y tooltip; el estado nunca se comunica solo con color.
- **Producción.** `historico/`, `propuestas/`, `branding/alternativas/`, el catálogo y los `.md` no se empaquetan.

## 17. Consolidación de R1: buscador, proveedores y modelos, conversación (V2.4, 10 dic 2026)

Especificación detallada para la app real: `HANDOFF-R1-UX.md`. Prototipo: `prototipos/claude-v2.4.html` (vista R1 predeterminada). V1, V2.2 y V2.3 se conservan sin cambios. No se agregan tokens, colores ni iconos: todo usa los tokens de este documento y el Icon System 1.0.0 (§16).

- **Buscador global.** Modal (`role="dialog"`) a 12vh del borde superior, ancho `min(680px,100%)`, radio 16, campo de 56 px con texto de 16 px, categorías en chips de 28 px, filas de 40 px con baldosa de 28 px, fila activa `--sel`, coincidencias en `--acc-soft`, pie de 36 px con atajos. ≤ 600 px: hoja casi completa sin pie. Combobox con `aria-activedescendant` y categorías como `tablist`. En R1: Todo y Conversaciones.
- **Proveedores y modelos.** Categoría de Configuración con tres niveles (lista, proveedor, modelo) y alta guiada. Estado de conexión con punto de 8 px y texto. Parámetros del proveedor (sección «Conexión») y del modelo («Parámetros del modelo», separada de la «Información descubierta») nunca se mezclan. Sin logotipos de terceros: `laptop`, `cloud` y `server` indican la ubicación.
- **Conversación.** Razonamiento plegable (borde izquierdo 2 px `--line`, alto máx. 320); código con los tokens `--tok-*`; métricas de 12 px con cifras tabulares y «≈» cuando no son exactas; nota de generación detenida en `--line2`; Razonar como pill con `aria-pressed`; selector de modelo agrupado por proveedor.
- **Foco.** Anillo `:focus-visible` de 2 px `--acc` solo en controles; nunca en regiones completas (área principal, lista de mensajes, paneles). En listas con desplazamiento, `outline-offset: -2px`.
- **Contraseñas y claves.** Mostrar/ocultar con `eye` y `aria-pressed`; el icono no cambia de forma (§16).

### 17.1 Header adaptativo de la conversación (R1-UX.1)

Reemplaza, para R1, la compactación por pasos de V2.3 (§13 y `NAVEGACION.md` §12, que siguen valiendo para la vista proyectada). Ancho mínimo de ventana: **500 px** (sin cambios).

**Prioridad (nunca se ocultan):** título de la conversación (recortado con «…»), acceso a la barra lateral (`sidebar`, 36 px) y controles nativos de Windows (3 × 46 px, siempre en el borde derecho).

| Estado | Contenido | Se elige cuando |
|---|---|---|
| **Amplio** | ← → (si la barra lateral está oculta o en riel) · selector Chat/Work/Code con icono y etiqueta · título ▾ · Renombrar (`edit`) y Eliminar (`trash`) a la vista · «Generando» | el título conserva al menos `min(ancho natural, 240 px)` |
| **Estrecho** | selector solo con iconos (3 × 30 px) · Renombrar y Eliminar pasan al menú del título · insignias de prototipo ocultas | el título conserva al menos `min(natural, 160 px)` |
| **Mínimo** | selector compacto: un botón con el icono del modo activo (`--acc`) + `chevD` que abre un menú (Chat, Work, Code con Ctrl+1/2/3) · ← → ocultos y disponibles en el menú del título (Alt+←/→) · «Generando» solo como punto con `aria-label` y tooltip | en cualquier otro caso |

- El selector de modo está en el header solo cuando la barra lateral está oculta o en riel; con la barra abierta vive en la barra (V2.3).
- **Menú del título** (siempre disponible, `aria-haspopup="menu"`): Renombrar, Eliminar y, en Mínimo con la barra oculta, Atrás y Adelante. Ninguna función queda sin acceso.
- **Algoritmo:** con un `ResizeObserver` sobre el header se prueba Amplio → Estrecho → Mínimo y se elige el primero en el que el título cumple su mínimo y el bloque izquierdo no desborda. La medición se hace con «Generando» reducido a su punto, para que empezar o terminar una respuesta no cambie el estado; la etiqueta se muestra después solo si no le quita al título su mínimo.
- **Mínimo extremo** (zoom alto en ventana chica, título < 96 px): se ocultan el estado de generación (sigue visible en el botón Detener y en la lista) y el `chevD` del selector compacto.
- Sin superposiciones: el bloque izquierdo es `flex: 1 1 auto; min-width: 0; overflow: hidden`, el derecho `flex: none`; el título es `flex: 0 1 auto; min-width: 0` con elipsis.

### 17.2 Foco sin contornos en contenedores

- Nunca `:focus` ni `:focus-within` con anillo en contenedores. Los que reciben foco por programa (área principal, lista de mensajes, barra lateral, header, cuerpo y panel de Configuración, diálogos, panel del buscador) llevan `tabindex="-1"` y `outline: none`.
- Controles: anillo `:focus-visible` de 2 px `--acc` (solo teclado). En filas dentro de listas con desplazamiento, `outline-offset: -2px`.
- Regiones desplazables que Chromium hace enfocables (bloques de código): sin anillo con el mouse; con teclado, anillo de 2 px hacia adentro.
- Las sombras de elevación de diálogos y paneles no son indicadores de foco y se mantienen.

## 18. Correcciones UX de cierre de R3 (11 dic 2026)

Autorizado por Chris exclusivamente para reflejar las correcciones de la aceptación de R3. No cambia identidad, tipografía, colores ni el sistema gráfico.

1. **Textos de herramientas y aprobaciones (UX-01).** La interfaz traduce las palabras fijas de la vista de la operación (título, etiquetas, Sí/No, «N → M líneas») con i18n (es, en). No se traducen rutas, comandos, nombres de herramienta del protocolo ni el contenido de los archivos.
2. **Estado de la conversación (UX-02).** Una conversación bloqueada por una solicitud de permiso muestra «Esperando aprobación» (etiqueta ámbar en la cabecera y punto ámbar en la lista), no «Generando». Una llamada aún sin ejecutar se rotula en infinitivo («Leer», «Ejecutar») y solo pasa a pasado («Leyó», «Ejecutó») cuando terminó.
3. **Conversaciones del proyecto (UX-03).** Usa el ancho de página de Aprobaciones y Reglas; el encabezado va a la izquierda y «Nueva conversación» a su derecha; filas y separadores ocupan todo el ancho.
4. **Detalles del proyecto (UX-04).** Dos columnas (1,2 fr / 1 fr, la derecha con mínimo de 320 px) con las rutas aprovechando el ancho y ajustándose sin desbordar; una sola columna bajo 940 px de contenedor.
5. **Escala de iconos (UX-05).** Glifos de encabezado, pestañas y acciones de 18 px; filas de lista de 16 px; zonas de interacción sin cambios. Solo iconos oficiales del Icon System 1.0.0.
6. **Textos vigentes (UX-06).** Nota de carpetas: «Los agentes pueden acceder a las carpetas asociadas según los permisos concedidos. Asociar una carpeta no autoriza automáticamente la lectura, escritura ni ejecución de comandos». La nota de política de herramientas del agente y la introducción de la página Herramientas dejan de decir que no existen.

## 19. V2.5: claridad y densidad (12 dic 2026)

Prototipo vigente: `prototipos/claude-v2.5.html` (V2.4 queda como referencia histórica). Los valores de esta sección sustituyen a los de §1 donde difieran. Se conservan logo, verde salvia e Icon System 1.0.0.

| Token | Claro | Oscuro |
|---|---|---|
| Contenido y paneles (`--bg`) | `#FFFFFF` | `#262626` |
| Barra lateral (`--side`) | `#F7F7F5` | `#202020` |
| Hover (`--hover`) | `#F0F0EE` | `#333333` |
| Bordes (`--line`) | `#E5E5E3` | `#3D3D3D` |
| Texto (`--ink`) | `#242424` | `#EEEEEB` |
| Secundario (`--ink2`) | `#70706D` | `#AAAAA6` |
| Acento (`--acc`) | `#537B64` | `#83AA91` |

`--ink2s` (secundario pequeño) es `#666663` en claro, para sostener el contraste sobre la barra lateral. La fuente única sigue siendo `packages/ui/src/tokens.ts`.

- **Tipografía:** respuestas 15–16px, interfaz 14px, barra lateral 13–14px, secundario nunca por debajo de 12px, título de pantalla 27px. Se respetan la fuente y el zoom elegidos.
- **Iconos y filas:** navegación ~18px, acciones ~16px, ficha de categoría 32px sin borde; filas de navegación ~34px y de contenido ~46px.
- **Superficies:** filas limpias con separadores suaves antes que tarjetas; sombra solo en capas flotantes y en el composer.
- **Acciones secundarias:** visibles al pasar el cursor y con el foco del teclado; donde no hay hover, siempre visibles. Las acciones importantes no dependen del ratón.

## 20. Referencia visual y de experiencia: Claude Code Desktop (CAS 0.0.5)

**Directiva vigente, también para los desarrollos futuros.** La referencia visual y de experiencia de CAS es Claude Code Desktop. Se reproduce con la mayor fidelidad posible su distribución, proporciones, densidad, espaciados, jerarquías, interacciones, animaciones y comportamiento. Si un componente ya está bien resuelto allí, se reproduce en lugar de inventar otro.

Reglas:

- Se conservan la identidad, el nombre, los colores de marca, el Icon System propio y las funciones específicas de CAS. No se usan recursos gráficos, código ni logotipos propietarios de Claude.
- Las referencias son las capturas que aporta el usuario y las de `referencias/`. Cuando falte una referencia concreta, no se le atribuye a Claude Desktop ningún detalle: se resuelve con el criterio de esta guía y se dice que es propio.
- Donde esta sección contradiga a las anteriores, vale esta.

| Elemento | Medida o comportamiento |
|---|---|
| Texto de interfaz y barra lateral | 14 px (`--fs-ui`); texto auxiliar 12,5 px (`--fs-meta`) |
| Filas de navegación | 32 px, iconos de 19 px |
| Lista de tareas | Contenedor con borde y radio 14; filas de 26 px; hecha = círculo lleno con marca y texto atenuado; en curso = arco girando y texto pleno; pendiente = círculo discontinuo; en espera, bloqueada, fallida y omitida con marca propia. Sin etiqueta de estado visible en cada fila (sigue disponible para lectores de pantalla); detalles bajo demanda |
| Actividad de herramientas | Nivel 1: una sola línea de texto, sin tarjeta, cerrada siempre por defecto, con contadores, errores y líneas +/−. Nivel 2: lista con separadores finos. Nivel 3: comando coloreado, salida con desplazamiento interno, diff |
| Archivos creados o cambiados | Tarjeta al final de la respuesta, una fila por archivo con sus líneas |
| Indicador de actividad | Cuatro puntos animados, tiempo transcurrido, tokens estimados (≈) y estado real; desaparece al terminar |
| Composer en una conversación | Una línea, radio 12, «+» a la izquierda, micrófono y detener/enviar a la derecha (el micrófono siempre inmediatamente a la izquierda de enviar/detener); agente y modo debajo a la izquierda, modelo y anillo de contexto a la derecha. En el inicio conserva la forma amplia |
| Panel de contexto | Porcentaje y total arriba, barra segmentada fina, leyenda densa, umbral, compactar, y el resto plegado |
| Confirmaciones | Ventana propia de CAS; nunca el cuadro de mensaje del sistema ni `window.confirm` |
| Movimiento reducido | Las animaciones se detienen sin perder la información del estado |

### 20.1 Escala del composer (CAS 0.0.7)

Referencia: capturas de Claude Code Desktop a la misma resolución que CAS, comparadas lado a lado. **El criterio es el dibujo visible, no la caja del SVG**: los glifos oficiales ocupan entre el 42 % (chevrón) y el 75 % de su `viewBox` de 24. Cambiar una medida exige repetir la comparación visual, no solo las pruebas.

| Elemento | Caja | Dibujo visible aprox. | Regla |
|---|---|---|---|
| Texto escrito y placeholder | 15 px | — | `--cmp-fs-input`; placeholder en `--ink2` |
| Selectores (proyecto, agente, permisos, modelo) | 14 px, color `--ink` | — | `--cmp-fs-select` |
| Adjuntar, herramientas, micrófono, flecha arriba | 21 px, trazo 1,75 | «+» 12 px, micrófono 15 px | `--cmp-ic` |
| Iconos de selectores | 19 px, trazo 1,9 | 12–14 px | `--cmp-ic-pill` |
| Chevrón (solo bienvenida) | 20 px, margen −5 px, trazo 1,5, `--ink2` | 8 × 4 px | `--cmp-ic-chev`; oculto en `.cmp-under.in-thread` |
| Flecha de retorno (conversación) | 20 px | 12,5 px | `--cmp-ic-return`, `ReturnArrow` |
| Botón de envío/detención | 28 × 28, radio 8 | — | `--cmp-btn`, `--cmp-btn-r` |
| Cuadrado de detención | 12 × 12, radio 3, `--ink`, sin contenedor | — | `.send.stop` |
| Anillo de contexto | 16 px, trazo 3 | 14 px | `.cmp-under .ctx-ring` |

Disposición:

- **Bienvenida:** columna de 660 px; caja de dos líneas (unos 104 px) con «+» y herramientas a la izquierda, micrófono y envío a la derecha. Los selectores van **debajo** de la caja: contexto a la izquierda, modelo a la derecha.
- **Conversación:** una línea (unos 46 px, radio 12); «+» a la izquierda, micrófono y envío/detención a la derecha. Debajo, agente y permisos a la izquierda; modelo y anillo de contexto a la derecha, sin chevrones.
- **Envío:** sin texto, glifo atenuado y sin fondo; con texto, fondo `--acc` y glifo `--on-acc`. Bienvenida usa la flecha arriba (`up`); conversación, la de retorno.
- **Foco:** borde suave (`--ink3` al 45 % sobre `--line`); el cursor señala el foco del texto.
- Los controles aún no disponibles (adjuntar, herramientas, dictado) se muestran atenuados pero legibles (opacidad 0,8).
- El anillo de contexto solo aparece cuando el modelo informa su ventana.

### 20.2 Dónde se dibuja el plan de trabajo (CAS 0.0.7)

Como en Claude Code Desktop, el plan acompaña al trabajo en vez de quedarse donde se creó. Durante una ejecución el orden es: mensaje de la persona → razonamiento, respuestas parciales y grupos de operaciones, en orden cronológico → **plan activo** → indicador de actividad → composer.

- **Plan activo con tareas por hacer:** último elemento de la conversación, también detenido, fallido, pausado o tras reiniciar. Es un único elemento que se actualiza en el sitio; ni fijo ni pegajoso.
- **Plan terminado o cerrado:** al final de la ejecución que lo modificó por última vez; la siguiente conversación continúa debajo.
- **Plan sustituido o abandonado:** donde se creó, como historial.
- El desplazamiento solo sigue al final si la persona ya estaba al final. La línea junto al composer (plan fuera de la vista) no cambia.
- Es una regla de presentación: el runtime de planificación y lo persistido no cambian.

### 20.3 Ajustes de CAS 0.0.9 (interfaz, contexto y razonamiento)

- **Plan de tareas (UX-01, UX-05):** el plan crece verticalmente con la conversación, sin altura máxima ni desplazamiento propio. Cuando una ejecución termina con todas sus tareas completadas, la tarjeta se pliega sola; si ya se había visto, la preferencia guardada decide después. El plan completo sigue disponible desde su tarjeta (y desde el indicador de actividad cuando está fuera de la vista). Ocultar o plegar no elimina: la persistencia, los estados y las evidencias se conservan íntegramente.
- **Panel de contexto (UX-03):** una sola línea — `% usado` a la izquierda y cantidades (`132,8 K / 262,1 K`) a la derecha —, sin símbolos ni leyendas largas. Debajo, la barra segmentada y el desglose; el umbral de compactación se informa solo desde su selector y la aclaración de estimación vive en una ayuda contextual discreta (`<details>`).
- **Separadores (UX-04):** el borde izquierdo del panel de contexto y el borde inferior del header son de 1 px, con el mismo color que los demás separadores, sin duplicados ni sombras. El inferior llega hasta el extremo derecho de la ventana, incluidos los controles de ventana, y solo se muestra con el panel derecho abierto.
- **Razonamiento en el composer (UX-02):** pastilla compacta junto al selector del modelo (`pill cmp-reasoning`), con el mismo lenguaje visual que los demás selectores; muestra solo los niveles admitidos por el modelo y se oculta por completo cuando no hay ninguno. La selección se recuerda por modelo y aplica a solicitudes posteriores. La pastilla permanece oculta hasta verificar las formas de esfuerzo de cada adaptador (backlog 0.0.9).
- Compatibilidad: ventanas pequeñas, modo claro y oscuro, español e inglés, y navegación por teclado (el selector es un `Menu` compartido).
