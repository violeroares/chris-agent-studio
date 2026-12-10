# HANDOFF R1-UX — Buscador, proveedores y modelos, conversación (V2.4)

Para: OpenCode (consolidación de R1). Fecha: 10 dic 2026. Estado: pendiente de aprobación de Chris.

Este documento traslada a la app real tres áreas especificadas en el prototipo V2.4. Es la referencia de implementación; el prototipo es la referencia visual. Si algo no está acá, no se improvisa: se pregunta.

## 0. Fuentes de verdad y orden de prevalencia

1. Este documento (`docs/diseno/HANDOFF-R1-UX.md`).
2. Prototipo `docs/diseno/prototipos/claude-v2.4.html`, con **Vista R1** activa (es la vista predeterminada; menú de perfil › Opciones del prototipo).
3. `docs/diseno/DESIGN-SYSTEM.md` (tokens, §15 R0-UX, §16 Icon System, §17 resumen V2.4).
4. `docs/diseno/recursos-graficos/` (Icon System 1.0.0: `manifest.json`, `icons/`, `illustrations/`) y `docs/diseno/HANDOFF-ICON-SYSTEM.md`.
5. `docs/arquitectura/CONTRATOS-TECNICOS.md` (§3 `ModelProvider`/`ModelInfo`/`ModelEvent`, §8 `CasErrorCode`). **No se modifica ningún contrato:** si un dato no existe en el contrato, el elemento visual se omite.

Los prototipos V1, V2.2 y V2.3 no se tocan y no prevalecen sobre esto.

### Aviso sobre la implementación real de R1

El diseño se hizo sin acceso a la interfaz real de R1 (el trabajo está en el worktree `chris-agent-studio-r1`, sin commits visibles desde la rama principal). Se basa en ROADMAP R1, RF-CHAT, RF-MOD y los contratos. **OpenCode debe mapear cada elemento a lo que R1 ya implementa** y, ante una diferencia (un dato que el contrato no ofrece, un flujo que R1 resuelve distinto), conservar el comportamiento de R1, aplicar el estilo de este documento y listar la divergencia en su informe.

## 1. Alcance R1 frente a lo proyectado

| Área | En R1 (implementar) | Proyectado (no implementar ni simular) |
|---|---|---|
| Buscador | Modal global; categorías **Todo** y **Conversaciones**; recientes; acciones rápidas: Nueva conversación, Abrir Configuración, Proveedores y modelos, Cambiar tema | Proyectos (R2), Code (R9), Artefactos (R10), Tareas programadas (R12) y sus acciones |
| Proveedores | Lista, alta, edición, eliminación, probar conexión, descubrir modelos, habilitar/ocultar modelos, modelo predeterminado, parámetros del proveedor, parámetros del modelo (solo los que el contrato de R1 admita) | Preferir locales, colas y concurrencia, costos, métricas del motor (R6); motores administrados (R19) |
| Conversación | Composer con selector de modelo, Razonar (si el modelo lo admite), enviar/detener; razonamiento plegable; Markdown y código resaltado; copiar; regenerar la última respuesta; detener con contenido parcial; métricas si están disponibles; error con acciones; título con Renombrar y Eliminar | Indicador de contexto (R2), adjuntos, herramientas, dictado, editar mensaje, ramas, exportar, fijar, archivar |

Regla: en R1 no aparece ningún control que no funcione. Lo proyectado solo existe en la vista proyectada del prototipo.

## 2. Buscador global

### 2.1 Apertura y cierre
- Se abre con el ítem **Buscar** de la barra lateral y con **Ctrl+K** (también desde el composer). Reemplaza la búsqueda en línea de la barra lateral.
- Fondo: el scrim de los diálogos (`#scrim`, oscurecido) sobre la pantalla actual, que se conserva sin cambios detrás.
- Foco inicial en el campo (autofocus). **Escape** cierra y devuelve el foco al elemento que lo abrió. Clic en el scrim cierra.
- Con Configuración abierta, Ctrl+K no actúa (los atajos globales quedan inertes, igual que en V2.3).

### 2.2 Medidas
| Elemento | Valor |
|---|---|
| Posición | arriba al centro, `padding-top: 12vh` |
| Panel | ancho `min(680px, 100%)`, alto máx. `min(560px, 100vh − 12vh − 16px)`, radio 16, `--raise`, borde `--line`, `--shadow` |
| Campo | alto 56; icono `search` 20 px `--ink2`; texto 16 px; placeholder `--ink3`; botón limpiar (`close`, 16) cuando hay texto; spinner 14 px durante la búsqueda |
| Categorías | chips de 28 px, radio pill, 12,5 px, icono 15 px, separación 4; seleccionada `--sel` + `--ink` + peso 500; contador 11 px `--ink3` cuando hay texto; borde inferior `--line2` |
| Grupo | 11,5 px, peso 600, `--ink2`; contador y «Ver todo» a la derecha (`--acc`) |
| Fila | alto mín. 40, radio `--r-md`, baldosa 28 px radio 8 con icono 16; título 13,5 px; subtítulo 12 px `--ink2`; fecha relativa 11,5 px `--ink3` |
| Fila activa | fondo `--sel`; la fecha se reemplaza por la tecla `Enter` |
| Coincidencia | `<mark>` con `--acc-soft`, radio 3 |
| Pie | alto 36: ↑ ↓ Navegar · Enter Abrir · Esc Cerrar (11,5 px). El selector «Estado (prototipo)» **no** va en la app |
| ≤ 600 px | hoja casi completa (margen 8, radio 14), sin pie, sin fecha relativa |

### 2.3 Contenido
- **Sin texto:** grupo «Recientes» (últimas conversaciones abiertas desde el buscador, completadas con las más recientes; 5 en Todo, 20 en Conversaciones) y grupo «Acciones rápidas».
- **Con texto** (debounce 120 ms): grupos por categoría; en Todo, 5 por grupo con «Ver todo» que cambia a la categoría; luego acciones que coinciden. Búsqueda por título y contenido (RF-CHAT-08); si coincide el contenido y no el título, el subtítulo es un fragmento con la coincidencia resaltada (36 caracteres antes, 60 después, con «…»).
- **Subtítulo de conversación:** nombre del modelo usado.
- Abrir una conversación la registra como reciente.

### 2.4 Estados
| Estado | Presentación |
|---|---|
| Cargando | 5 filas esqueleto de 40 px + spinner en el campo |
| Sin conversaciones (sin texto) | ilustración `conversations` 80 px, «Todavía no hay conversaciones», texto de ayuda, botón «Nueva conversación»; las acciones rápidas siguen debajo |
| Sin resultados | ilustración `search` 80 px, «Sin resultados para «q»», «Probá con otras palabras»; en una categoría, botón «Buscar en Todo» |
| Error | ilustración `search`, «No se pudo buscar», «El índice de búsqueda no respondió. Tus conversaciones no se modificaron.», botón Reintentar; `role="alert"` |

### 2.5 Teclado y ARIA
- Panel: `role="dialog"`, `aria-modal="true"`, `aria-label="Buscar"`; Tab queda atrapado en el panel.
- Campo: `role="combobox"`, `aria-expanded="true"`, `aria-controls` = lista, `aria-activedescendant` = fila activa. El foco **permanece en el campo** mientras se navega.
- Lista: `role="listbox"`; filas `role="option"` con `aria-selected`. Grupos `role="presentation"` (o `group` con `aria-label`).
- ↑/↓ mueven la fila activa (con desplazamiento `nearest`); Ctrl+Inicio/Ctrl+Fin van al primero/último; **Enter abre** la fila activa; el puntero sincroniza la fila activa al pasar.
- Tab desde el campo va a las categorías: `role="tablist"` con *roving tabindex*; ←/→ cambian de categoría y la aplican.
- Región `aria-live="polite"` con «N resultados» o «Sin resultados».

### 2.6 Iconos
`search`, `close`, `chat` (categoría y filas de conversación), `plus`, `sliders`, `cloud`, `moon`/`sun` (según el tema activo). Proyectados: `projects`, `artifacts`, `modeCode`, `tasks`.

## 3. Configuración › Proveedores y modelos

### 3.1 Ubicación
Categoría de Configuración (modal desde el perfil, §15 de DESIGN-SYSTEM). En R1 la navegación muestra el grupo «Implementado en R1»: **Apariencia** y **Proveedores y modelos** (icono `cloud`). La antigua categoría proyectada «Modelos y proveedores» se elimina; «Motores» sigue proyectada (R19).

Tres niveles dentro del panel: **lista → proveedor → modelo**, más el flujo **Agregar proveedor**. Cada nivel inferior tiene un enlace de vuelta (`chevL` + nombre del nivel superior, 28 px, 12,5 px `--ink2`). **Escape sube un nivel**; en la lista, cierra Configuración.

### 3.2 Lista
- Encabezado: título de la categoría + botón secundario «Agregar proveedor» (`plus`). Texto breve: qué es un proveedor.
- **Modelo predeterminado** (fila de ajuste): «Para conversaciones nuevas. Cada conversación recuerda el modelo con el que se usó por última vez.» Selector agrupado por proveedor (`optgroup`); los modelos de proveedores no utilizables aparecen deshabilitados.
- **Proveedores:** filas de 56 px, separadores `--line2`; baldosa 32 px radio 9 con icono de ubicación; nombre 13,5/500; subtítulo 12 px: «Local|Nube · protocolo · N de M modelos»; estado a la derecha; `chevR` `--ink3`.
- Iconos de ubicación (según `ModelProvider.location`): `laptop` local, `cloud` nube, `server` servidor remoto. **Sin logotipos de terceros:** los nombres se muestran como texto.

### 3.3 Estado de conexión
Punto de 8 px + texto 12 px (el estado nunca solo con color):

| Estado | Texto | Color |
|---|---|---|
| Conectado | Conectado | punto `--ok`, texto `--ink2` |
| Verificando | Verificando… | punto `--acc` que pulsa (estático con movimiento reducido) |
| Clave rechazada | Clave inválida | `--err` |
| Sin servidor | Sin conexión | `--err` |
| Falta la clave | Falta la clave | `--warn` |
| Desactivado | Desactivado | aro de 1,5 px `--ink3`, sin relleno |

### 3.4 Proveedor (detalle)
- Cabecera: baldosa + nombre (16/600) + estado; a la derecha «Probar conexión» (`pulse`, secundario) y menú `more` (Editar, Desactivar/Activar, Eliminar en `--err`).
- **Probar conexión:** el estado pasa a Verificando; resultado en una nota en línea (`.pv-note`): éxito `--ok-soft` con «Conexión correcta. Respondió en N ms y ofrece M modelos.»; error `--err-soft` con título, código `CasErrorCode` en etiqueta mono y acciones.
- **Sección «Conexión» = parámetros del proveedor.** Encabezado 12/600 `--ink2` + nota «Parámetros del proveedor: valen para todos sus modelos» + «Editar» (`edit`). Tabla clave/valor (columna de etiquetas 120–180 px, filas ≥ 40 px, separadores `--line2`): Ubicación, Protocolo, URL base (mono), Clave de API («••••••••91ab» + `lock` «Guardada cifrada en este equipo», o «No requiere»), Última verificación. *Tiempo de espera* y *Reintentos automáticos* se muestran solo si R1 ya los tiene como configuración del proveedor.
- **Sección «Modelos».** Encabezado con contador + nota «Los ocultos no aparecen en el selector» + «Descubrir modelos» (`refresh`). Filtro de texto si hay más de 6. Fila de 48 px: nombre 13,5; etiquetas de 20 px (`Predeterminado` en `--acc-soft`, `Nuevo` en `--info-soft` tras un descubrimiento, capacidades con icono 12 px: `bulb` Razonamiento, `eye` Visión, `tools` Herramientas); debajo, id mono 11,5 + «contexto 192K · salida 32K» (omitir lo que sea `null`); a la derecha «Ajustes» (abre el modelo) y un interruptor Visible/Oculto. El modelo predeterminado no se puede ocultar (interruptor deshabilitado con tooltip). Ocultos con texto `--ink3`.
- «Agregar modelo por ID» (`plus`, fantasma) para servidores que no listan modelos.
- **Descubrir:** filas esqueleto de 44 px mientras dura; al terminar, nota `--ok-soft` «Lista actualizada: N modelos, M nuevos» («ninguno nuevo» si no hay) y los nuevos marcados «Nuevo».
- **Eliminar proveedor:** confirmación en línea (no diálogo) que indica cuántas conversaciones usan sus modelos y que conservarán el historial.

### 3.5 Modelo
- Cabecera: nombre + etiqueta Predeterminado; debajo `proveedor / id` en mono.
- **«Información descubierta»** (solo lectura) con su fuente (`ModelInfo.source`: «API del proveedor», «propiedades del motor», «catálogo», «ajuste manual»): Ventana de contexto, Salida máxima, Capacidades. `null` → «No informado».
- **«Parámetros del modelo»** (editables) con la nota «Valores predeterminados para este modelo»: Nombre visible, Temperatura (deslizador + valor), Top P, Tokens máximos de salida (número + «Hasta N según el proveedor»), Razonamiento (valor inicial del botón Razonar; solo si el modelo lo admite), Ventana de contexto manual (anula la descubierta; `source = user_override`). **Implementar solo los que el contrato de R1 admite**; el resto se omite sin dejar huecos.
- Acciones al pie: «Usar como predeterminado» (secundario) y «Guardar» (primario, deshabilitado sin cambios).
- Diferenciación visual de los dos tipos de parámetros: secciones separadas, encabezado propio, nota que dice a qué se aplican, y ninguna mezcla de campos de proveedor en la vista de modelo ni a la inversa.

### 3.6 Agregar proveedor
1. **Tipo:** grilla `auto-fill minmax(200px,1fr)` de tarjetas (radio `--r-lg`, borde `--line`, hover borde `--ink3`): Servidor local compatible (`laptop`), Anthropic (`cloud`), OpenAI (`cloud`), DeepSeek (`cloud`), OpenRouter (`cloud`), Otro servidor compatible (`server`). Nota: «Los nombres de los servicios se muestran como texto: la app no usa logotipos de terceros.» Los tipos dependen de los adaptadores de R1 (OpenAI-compatible, Anthropic Messages, OpenAI Responses); un tipo sin adaptador no se muestra.
2. **Formulario:** Nombre; URL base (mono, prellenada, con la ayuda de puertos habituales para locales); Protocolo; Clave de API (obligatoria en nube, «(opcional)» en locales) con botón `eye` para mostrar/ocultar — `aria-pressed`, `aria-label` «Mostrar la clave»/«Ocultar la clave», estado activo `--sel`; **el icono no cambia de forma** (regla del Icon System, no existe `eyeOff`). Ayuda: `lock` «Se guarda cifrada con el almacén seguro de Windows y nunca se muestra completa» (SecretBroker/safeStorage en main).
3. **Probar conexión** antes de guardar; «Guardar proveedor» (primario) queda deshabilitado hasta una prueba correcta. Al guardar se descubren los modelos y se abre el detalle.

### 3.7 Estados globales
| Estado | Presentación |
|---|---|
| Cargando | lista con filas esqueleto de 44 px |
| Sin proveedores | ilustración `connectors` 96 px (80 en ≤ 480), «Todavía no hay proveedores», «Conectá un servidor local, como Basalt, o un proveedor en la nube con tu clave de API. Sin GPU, la app funciona solo con la nube.» y botón primario «Agregar proveedor» |
| Sin modelos utilizables | en el inicio, nota `--err-soft` «No hay modelos disponibles. Agregá o reconectá un proveedor para empezar a conversar.» con el botón «Proveedores y modelos»; en una conversación cuyo modelo no es utilizable, composer deshabilitado con el placeholder «El modelo no está disponible. Elegí otro o revisá el proveedor.» |
| Error de proveedor | estado en la fila + nota en el detalle (tabla §5.3) |

### 3.8 Ancho
El panel usa *container queries* (`container-type: inline-size`). Con el panel ≤ 560 px: tablas clave/valor y formulario en una columna, notas de sección debajo del título. Bajo 620 px de diálogo, las categorías pasan a un selector (comportamiento de V2.3).

## 4. Conversación

### 4.1 Encabezado
- Título de la conversación como botón (`chevD`) que abre el menú: **Renombrar** (`edit`) y **Eliminar** (`trash`, `--err`, con confirmación). En el estado Amplio, Renombrar y Eliminar también están a la vista como botones de 32 px.
- Durante la generación, etiqueta «Generando» con punto salvia a la derecha.
- Comportamiento adaptativo completo en §12.

### 4.2 Composer (R1)
- Igual que V2.3 (`.cmp`, radio, `focus-within` borde `--ink3`). Barra inferior: **selector de modelo** (pill 36 px, icono de ubicación + nombre, `chevD`, máx. 300 px con elipsis; bajo 640 px solo icono, con `aria-label` y tooltip) y **Razonar** (pill `bulb` con `aria-pressed`; activo `--acc` sobre `--acc-soft`; solo si el modelo tiene la capacidad). A la derecha, Enviar (salvia) que pasa a **Detener** (`stop`) durante la generación.
- No hay adjuntar, herramientas, dictado ni anillo de contexto en R1.
- Si el modelo actual no es utilizable: punto `--err` en la pill, composer deshabilitado y placeholder explicativo.

### 4.3 Selector de modelo (menú)
Agrupado por proveedor: encabezado (11,5/600) con estado a la derecha; ítems `menuitemradio` con check, nombre, etiqueta Predeterminado y una línea mono «contexto 192K · razonamiento». Proveedores no utilizables: texto «Sin modelos habilitados» / «Sin modelos descubiertos» o ítems con `aria-disabled`. Al pie: «Proveedores y modelos…» (`sliders`) abre Configuración en esa categoría. El cambio de modelo aplica a la conversación actual (RF de cambio de modelo en R1).

### 4.4 Mensajes
- **Usuario:** burbuja de V2.3. Acción al pasar o con foco: Copiar.
- **Asistente:** Markdown; acciones al pie siempre visibles en la última respuesta y al pasar en las demás: Copiar (`copy` → `check` «Copiado» 1,6 s), Regenerar (`refresh`, solo la última), luego la línea meta «Modelo · Proveedor» y las métricas.
- **Razonamiento** (`ModelEvent.reasoning_delta`): bloque plegable encima de la respuesta. Botón 28 px con `chevR` (rota 90° al abrir), `bulb` y texto: «Razonando… N s» en vivo (abierto mientras llega), «Razonó durante N s» al terminar (plegado), «Razonamiento interrumpido» si se detuvo. Cuerpo: borde izquierdo 2 px `--line`, 13,5 px `--ink2`, `pre-wrap`, alto máx. 320 con desplazamiento. `aria-expanded` en el botón.
- **Código:** bloque de V2.3 con cabecera: etiqueta de lenguaje (`code` + nombre, mono 12) y «Copiar». Resaltado con los tokens existentes `--tok-k` (palabras clave), `--tok-s` (cadenas), `--tok-c` (comentarios, cursiva), `--tok-n` (números), `--tok-f` (funciones) en ambos temas. Lenguaje desconocido → sin resaltado, sin error. Desbordamiento horizontal con desplazamiento dentro del bloque, nunca de la página. Fuente `--f-code`, `tab-size: 2`.

### 4.5 Generación
- En curso: razonamiento en vivo → texto que aparece progresivamente → bloques de código. Indicador «Generando» en el encabezado y en la fila de la barra lateral (punto). El botón Detener y **Escape** cancelan.
- **Detenida:** se conserva el contenido parcial; nota `.stopnote` (`--line2`, 12,5 px): `stop` «Detuviste la generación. Se conservó la respuesta parcial.» + «Regenerar» a la derecha. Las métricas se muestran con lo recibido y el tooltip indica «respuesta parcial».
- **Error** (`role="alert"`): tarjeta de error de V2.3 con `alert`, «Proveedor: título», código mono, explicación, «Tu mensaje quedó guardado.» y acciones Reintentar (`refresh`), Cambiar modelo, Revisar proveedor (abre el detalle del proveedor).

### 4.6 Métricas (si están disponibles)
- Línea 12 px `--ink2`, cifras tabulares, separador «·» `--ink3`: «412 tokens · 218,6 tok/s · 2,4 s». Con foco (tabindex 0) y tooltip/`aria-label` con el detalle: entrada, salida, tok/s, duración total y «respuesta parcial».
- Fuente: `ModelEvent.usage`. Si `usage.exact === false`, los tokens se prefijan con «≈ » y el tooltip dice «(estimado)».
- tok/s = tokens de salida ÷ (último token − primer token), en segundos. Duración = desde el envío hasta el final (o la detención).
- Cada valor ausente se omite con su separador; si no hay ninguno, no se muestra la línea. Bajo 640 px se oculta la duración.
- Formato con la configuración regional (es: «218,6»; en: «218.6»).

### 4.7 Indicador de contexto (preparado para R2, no visible en R1)
Anillo de 24 px del composer de V2.3 (`ctxRing`): trazo 2,4; pista `--line`; progreso `--acc` < 80 % y `--warn` ≥ 80 % (umbral de compactación). Se oculta si `ModelInfo.contextWindow` es `null`. Tooltip «Contexto: N % usado». No se implementa en R1.

### 4.8 Foco accesible
- Anillo `:focus-visible` de 2 px `--acc` (regla de V2.3) **solo en controles**. Nunca en regiones completas: `#main`, la lista de mensajes, el panel del buscador y su lista, y el cuerpo de Configuración no muestran anillo aunque reciban foco programático.
- En filas dentro de contenedores con desplazamiento (resultados del buscador, filas de ajustes) el anillo va hacia adentro (`outline-offset: -2px`) para no recortarse.
- El composer usa `focus-within` (borde `--ink3`), no anillo.
- Con el mouse no aparece anillo (`:focus:not(:focus-visible)` sin contorno).

## 5. Mapeo con contratos

### 5.1 `ModelProvider`
`location` → icono y texto de ubicación; `healthCheck` → Probar conexión y estado; `listModels` → Descubrir modelos.

### 5.2 `ModelInfo`
`displayName` (o el nombre visible del usuario) → nombre; `contextWindow`/`maxOutputTokens` → «contexto»/«salida» (formato 192K, 1M); `capabilities` → etiquetas y disponibilidad de Razonar; `source` → «Fuente: …».

### 5.3 `CasErrorCode` → mensaje y acción
| Código | Título | Acción principal |
|---|---|---|
| `AUTH_INVALID` | La clave de API fue rechazada | Cambiar clave |
| `CONNECTIVITY` | No se pudo conectar | Editar URL |
| `RATE_LIMITED` | Límite de solicitudes alcanzado | (Reintentar cuando corresponda) |
| `PROVIDER_UNAVAILABLE` | El proveedor no está disponible | Reintentar |
Otros códigos: título genérico «No se pudo completar la solicitud» + código visible.

## 6. Textos en inglés (claves principales)
Buscar → Search · Buscar en conversaciones o acciones… → Search conversations or actions… · Todo → All · Conversaciones → Conversations · Recientes → Recent · Acciones rápidas → Quick actions · Sin resultados para «q» → No results for “q” · Proveedores y modelos → Providers and models · Agregar proveedor → Add provider · Modelo predeterminado → Default model · Conectado → Connected · Verificando… → Checking… · Clave inválida → Invalid key · Sin conexión → Offline · Falta la clave → Missing key · Probar conexión → Test connection · Descubrir modelos → Discover models · Parámetros del proveedor → Provider parameters · Parámetros del modelo → Model parameters · Información descubierta → Discovered information · Usar como predeterminado → Set as default · Razonar → Reason · Razonando… → Reasoning… · Razonó durante N s → Reasoned for N s · Razonamiento interrumpido → Reasoning interrupted · Copiar/Copiado → Copy/Copied · Regenerar → Regenerate · Detuviste la generación. Se conservó la respuesta parcial. → You stopped the generation. The partial response was kept. · Tu mensaje quedó guardado. → Your message was saved. · Renombrar → Rename · Eliminar → Delete.

El prototipo muestra estos textos nuevos solo en español (limitación conocida); la app debe usar su sistema i18n (es/en).

## 7. Iconos usados (todos del Icon System 1.0.0)
`search`, `close`, `chat`, `plus`, `sliders`, `cloud`, `laptop`, `server`, `moon`, `sun`, `pulse`, `refresh`, `lock`, `eye`, `bulb`, `tools`, `copy`, `check`, `stop`, `edit`, `trash`, `more`, `chevL`, `chevR`, `chevD`, `alert`, `info`, `code`; modos `modeChat`/`modeWork`/`modeCode`; ilustraciones `search`, `conversations`, `connectors`. Proyectados: `projects`, `artifacts`, `tasks`.

**No se agregó ningún icono.** Se evaluó un «ojo tachado» para ocultar la clave y se descartó: el Icon System establece que el icono no cambia de forma con el estado; se usa `eye` con `aria-pressed`. No se usan logotipos de proveedores. Un icono faltante en el futuro sigue el proceso de `recursos-graficos/propuestas/`.

## 8. Ventanas
Validado a 500, 650, 800, 1024, 1366 y 1920 px: sin desplazamiento horizontal de página, buscador en hoja a ≤ 600, Configuración en una columna con selector de categorías, título visible, composer compacto. La insignia «Vista R1» del prototipo se oculta a ≤ 600 px (no existe en la app).

## 9. Elementos solo del prototipo (no implementar)
Insignia «Vista R1 · implementado», opción «Vista R1» del perfil, selectores «Estado (prototipo)» del buscador y de Proveedores, la alternancia éxito/error de «Probar conexión», los datos de ejemplo.

## 10. Criterios de aceptación
1. Ctrl+K y Buscar abren el modal con foco en el campo; Escape cierra y devuelve el foco; Enter abre la fila activa.
2. En R1 solo existen las categorías Todo y Conversaciones; ninguna categoría o acción proyectada es visible.
3. Búsqueda por título y contenido con resaltado; estados vacío, sin resultados, cargando y error implementados.
4. Navegación completa con teclado en buscador (combobox + tablist) y en Proveedores (Escape sube un nivel).
5. Lista de proveedores con estado textual; alta con prueba obligatoria; clave nunca visible completa ni registrada; descubrimiento, ocultar modelos y predeterminado funcionando.
6. Parámetros del proveedor y del modelo en vistas y secciones distintas; sin campos que el contrato no tenga.
7. Razonamiento plegable con los tres estados; código resaltado en ambos temas; copiar con confirmación.
8. Detener conserva el parcial y lo marca; métricas con «≈» cuando no son exactas y omitidas cuando faltan.
9. Errores con código y acciones de la tabla §5.3.
10. Anillo de foco solo en controles; ninguna región completa con contorno.
11. Claro y oscuro con los tokens existentes; sin colores nuevos.
12. 500–1920 px sin desplazamiento horizontal de página.
13. Solo iconos del Icon System 1.0.0, sin logotipos de terceros.
14. Informe de OpenCode con las divergencias respecto de R1 (ver aviso del §0).

## 11. Icono de la aplicación para Windows

Recursos listos en `docs/diseno/recursos-graficos/branding/app/` (inventario, rutas, contraste y pasos en su `README.md`): SVG maestro `icono-app.svg`, variante pequeña `icono-app-pequeno.svg` (16–32 px), PNG transparentes de 16 a 512 px en `dist/` y `dist/icon.ico` multirresolución (16–256 px). La integración en el empaquetado sigue `HANDOFF-ICON-SYSTEM.md` §8 y queda fuera de esta entrega: no se modificó código ni configuración de empaquetado.

## 12. Header adaptativo de la conversación

Problema en la app real: al reducir la ventana, las flechas, el título, editar/eliminar y el selector Chat/Work/Code compiten y se superponen. Especificación completa en `DESIGN-SYSTEM.md` §17.1; prototipo: `claude-v2.4.html`, Vista R1, cualquier conversación (el estado activo queda en `#tb[data-h1]`).

### 12.1 Estructura
```
<header #tb>
  .h1-left  (flex 1 1 auto, min-width 0, overflow hidden)
     nav: [sidebar 36] [← 36] [→ 36]        ← ← → solo si la barra está oculta o en riel
     modo: .h1-mseg (segmentado) | .h1-mbtn (compacto)
     .h1-conv: [título ▾ (flex 0 1 auto, min-width 0, elipsis)] [edit 32] [trash 32]
  .h1-right (flex none)
     [Generando]  [– □ ×  (3 × 46, nativos)]
```

### 12.2 Estados
| | Amplio | Estrecho | Mínimo |
|---|---|---|---|
| Título mínimo garantizado | min(natural, 240) | min(natural, 160) | el resto disponible |
| ← → | visibles | visibles | en el menú del título |
| Modo | icono + etiqueta | solo iconos | botón compacto + menú |
| Renombrar / Eliminar | botones visibles + menú | menú del título | menú del título |
| Generando | punto + texto | punto + texto si entra | punto (oculto en mínimo extremo) |

### 12.3 Implementación
1. `ResizeObserver` sobre el header (no sobre la ventana: el ancho depende de la barra lateral y del zoom). En cada cambio: aplicar Amplio, medir; si no cumple, Estrecho; si no, Mínimo. Medir con «Generando» reducido a su punto.
2. Cumple = el bloque izquierdo no desborda (`scrollWidth ≤ clientWidth + 2`) y el nombre del título mide al menos el mínimo del estado (`clientWidth ≥ min(scrollWidth, mínimo) − 2`). El nombre debe ser `display: block` para poder medirlo.
3. Mínimo extremo si el título queda por debajo de 96 px: ocultar «Generando» y el `chevD` del selector compacto.
4. Selector compacto: `button` con `aria-haspopup="menu"` y `aria-label="Modo: Chat. Cambiar modo"`; menú con `menuitemradio` y atajos Ctrl+1/2/3 (que siguen funcionando en todos los estados).
5. Menú del título: en Mínimo con la barra oculta agrega Atrás y Adelante arriba (con sus atajos), separados de Renombrar y Eliminar.
6. Al cerrar cualquier menú con Escape, el foco vuelve al botón que lo abrió.
7. Los controles de ventana son los nativos (`titleBarOverlay`): reservar su ancho con `env(titlebar-area-width)` o el valor equivalente y no escalarlos con el zoom de la app.

### 12.4 Foco
Ver `DESIGN-SYSTEM.md` §17.2. En resumen: ningún contenedor muestra anillo con el mouse; los controles muestran el anillo de 2 px solo con teclado; los bloques de código desplazables, anillo hacia adentro solo con teclado. Revisar en la app cualquier `:focus` o `:focus-within` con `outline`, `box-shadow` o borde salvia sobre contenedores y reemplazarlo por estas reglas.

### 12.5 Aceptación
1. Redimensionando de 1920 a 500 px (pasos de 20 px), con la barra abierta y en riel, zoom 90, 100, 125 y 150 %, claro y oscuro, español e inglés: ninguna superposición entre controles del header, nada fuera de la ventana, sin desplazamiento horizontal, cierre en el borde derecho.
2. El título siempre visible; el acceso a la barra lateral siempre visible; ninguna función sin acceso (todo lo oculto está en un menú o tiene atajo).
3. Los estados cambian en un solo sentido al achicar (salvo donde la barra lateral cambia de modo) y no cambian al empezar o terminar una generación.
