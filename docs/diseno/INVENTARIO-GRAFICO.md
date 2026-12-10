# Inventario gráfico · Chris Agent Studio

Fecha: 10 dic 2026 · Base: prototipo V2.3 aprobado (`prototipos/claude-v2.3.html`) y la app R0 (`apps/desktop/src/renderer/src/components/`, leída sin modificar).
Catálogo visual: [`recursos-graficos/catalogo.html`](recursos-graficos/catalogo.html) · Manifiesto: [`recursos-graficos/manifest.json`](recursos-graficos/manifest.json).

> **Estado (10 dic 2026): oficial, Chris Agent Studio Icon System 1.0.0.** Chris aprobó la propuesta gráfica completa y autorizó cerrar la versión 1.0.0 (§14). Las propuestas se promovieron a sus ubicaciones definitivas y los originales están en `recursos-graficos/historico/0.9.0/`. En recursos gráficos, el Icon System prevalece sobre los prototipos V1, V2.2 y V2.3, que no se modificaron. Las secciones 1 a 13 describen el análisis sobre la línea base 0.9.0 y se conservan como registro: las rutas `propuestas/…` e `illustrations/r0|v23|v2-artesanales/` que citan ahora están en `historico/`. Integración en la app: [`HANDOFF-ICON-SYSTEM.md`](HANDOFF-ICON-SYSTEM.md).

## 1. Resumen

| Grupo | Cantidad | En R0 | Observación |
|---|---|---|---|
| Iconos funcionales | 99 | 27 definidos (22 usados, 5 sin uso) | Un solo set lineal: 24×24, trazo 1,6, extremos redondeados |
| Ilustraciones vigentes | 10 | 8 | 8 de R0 (grilla 96) + 2 de V2.3 (grilla 120) |
| Ilustraciones históricas | 10 | 0 | Conjunto artesanal de V2 con filtro de trazo irregular, reemplazado en V2.3 |
| Marca | logo + 2 variantes + 2 láminas | logo | El logo es el único recurso con el trazo orgánico definido en la identidad |
| Otros gráficos del prototipo | 4 | 0 | Controles de ventana, anillo de contexto, chevron del select, puntos de estado |
| Propuestas | 23 iconos (14 de la ronda 1 y 9 de la ronda 2) · 4 ilustraciones · 8 variantes de R0 · logo pequeño · 3 iconos de app (+3 pequeños) | — | En `recursos-graficos/propuestas/`, sin aplicar |

**Clasificación de los 99 iconos:** 5 propios · 34 estándar adaptados · 60 estándar sin adaptar (de ellos, 45 se recomienda mantenerlos por ser controles universales) · 12 duplicados o choques semánticos a revisar.

### Hallazgo principal

La identidad «orgánica y dibujada a mano» hoy vive solo en el **logo** (arco en C abierto, chevrones con uniones redondeadas). En el resto:

- **Iconos funcionales:** son un set geométrico consistente (grilla, trazo, extremos y radios uniformes) pero de lenguaje genérico, muy cercano a los sets de código abierto tipo Lucide/Feather. No hay rastros de copia literal: los trazados son propios, con trazo 1,6 y proporciones propias. Su rasgo distintivo es la consistencia, no la forma.
- **Ilustraciones:** el estilo artesanal con filtro `#rough` (IDENTIDAD-VISUAL §6) se abandonó en V2.3 y en R0. Las 8 de R0 son formas orgánicas limpias, con tokens de tema, que funcionan bien en claro y oscuro. Ya no se ven «dibujadas a mano».
- **Coherencia entre iconos e ilustraciones:** se apoya en motivos compartidos, como el destello de cuatro puntas en skills, projects y memory, y los nodos en agents. No se apoya en el trazo.

Propuesta de criterio (a aprobar): mantener los iconos funcionales precisos y llevar a ellos un **único rasgo del logo**, el *arco abierto*, solo en las formas circulares de alta visibilidad: search, clock, info, refresh y history. Además, redondear las únicas esquinas vivas (alert). Las ilustraciones conservan el lenguaje de R0, con extremos redondeados en todo el conjunto.

## 2. Convenciones de la biblioteca

**Estructura**

```
docs/diseno/recursos-graficos/
  branding/            logo.svg (currentColor), logo-tema-claro.svg, logo-tema-oscuro.svg
  icons/               99 SVG, uno por icono, con el nombre del código (IC / icons.tsx)
  illustrations/
    r0/                8 ilustraciones vigentes de R0 (grilla 96)
    v23/               seguridad.svg, busqueda.svg (dibujo V2 sin filtro, grilla 120)
    v2-artesanales/    10 ilustraciones históricas con filtro #rough embebido
  propuestas/          todo lo NO aprobado, con sufijo -propuesta
    icons/  illustrations/  illustrations/r0-extremos-redondeados/  branding/
  manifest.json        registro único: metadata, estado, versión, alias y mapa semántico
  ICON-SYSTEM.md       reglas del sistema: versionado, mantenimiento y uso
  CHANGELOG.md         historial de versiones del sistema
  catalogo.html        catálogo interactivo autocontenido
```

**Iconos.** `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.6"`, `stroke-linecap="round"`, `stroke-linejoin="round"`, sin fondo. Los trazados son copia literal del prototipo y de R0. Los nombres son los del código, para que `Icon name="…"` y el archivo coincidan.

**Ilustraciones.** Fondo transparente. Colores con variables CSS y valor de respaldo (`var(--ill-ink, #2B2C29)`, `var(--ill-fill, #ECEAE3)`, `var(--acc, #537B64)`, `var(--on-acc, #FFFFFF)`): insertadas en línea siguen el tema; como `<img>` usan los valores del tema claro.

**Marca.** `logo.svg` reproduce exactamente `Logo.tsx`. Las variantes claro y oscuro usan `#242522` y `#EAE8E2`, que son la tinta de cada tema. El original de `referencias/` (`#292a28`) no se tocó.

## 3. Iconos funcionales

Ubicación común: prototipo V2.3, objeto `IC` (`03-core.js`, embebido en `claude-v2.3.html`). Los marcados R0 están además en `components/icons.tsx` (copia literal verificada: 27/27 idénticos). Archivo de biblioteca: `recursos-graficos/icons/<nombre>.svg`.

Variantes y tamaños comunes:

- `.ic` 18 px en listas y menús; `.sm` 15; `.xs` 13; `.lg` 22.
- 20 px en la cabecera y el compositor, en áreas de 36 px.
- 16 px en el selector de modo.
- Mínimo legible: 13 px.


### Navegación (14)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `plus` | Nueva conversación, agregar elemento | R0 (usado) | Estándar sin adaptar | mantener | Control universal: la forma estándar es la más legible. |
| `search` | Buscar (barra lateral, paleta, listas) | R0 (usado) | Estándar sin adaptar | proponer | Lupa genérica; candidata al rasgo de arco abierto del logo. |
| `projects` | Sección Proyectos | R0 (usado) | Propio | mantener | Tarjetas apiladas: construcción propia. |
| `artifacts` | Sección Artefactos | R0 (usado) | Estándar adaptado | revisar | Casi idéntico a copy (dos rectángulos superpuestos). |
| `agents` | Sección Agentes, participantes, delegación | R0 (usado) | Propio | mantener | Tres nodos enlazados: metáfora propia del producto. |
| `plug` | Plugins (navegación) y Conectores MCP | R0 (usado) | Estándar adaptado | revisar | Un icono para dos conceptos: Plugins y Conectores. |
| `skills` | Sección Skills | R0 (usado) | Propio | mantener | Destellos de cuatro puntas, el mismo motivo que las ilustraciones. |
| `clock` | Tareas programadas, en espera de turno, recurrente | R0 (usado) | Estándar adaptado | revisar | Un icono para tres conceptos: tareas, espera y recurrencia. |
| `chip` | Sección Motores de inferencia | R0 (usado) | Estándar adaptado | mantener |  |
| `brain` | Memoria, contexto | R0 (usado) | Propio | mantener | Dos hemisferios con trazo propio. |
| `sliders` | Configuración, parámetros del motor | R0 (usado) | Estándar sin adaptar | mantener | Comparte uso con parámetros del motor; aceptable por contexto. |
| `chevR` | Avanzar, abrir grupo | R0 (usado) | Estándar sin adaptar | mantener |  |
| `chevL` | Atrás | R0 (usado) | Estándar sin adaptar | mantener |  |
| `arrowR` | Ir, continuar | Solo prototipo | Estándar sin adaptar | mantener |  |

### Modos Chat / Work / Code (3)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `code` | Modo Code, bloque de código | R0 (usado) | Estándar sin adaptar | mantener | Usado en el selector de modo de R0. |
| `chat` | Modo Chat, conversación | R0 (usado) | Estándar adaptado | proponer | Globo genérico; el más visible del selector de modo. |
| `work` | Modo Work | R0 (usado) | Estándar adaptado | mantener |  |

### Conversaciones (13)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `clip` | Adjuntar archivo | Solo prototipo | Estándar sin adaptar | mantener |  |
| `image` | Imagen adjunta, artefacto de imagen | Solo prototipo | Estándar sin adaptar | mantener |  |
| `up` | Enviar mensaje | Solo prototipo | Estándar sin adaptar | mantener | Control universal del compositor. |
| `stop` | Detener la generación | Solo prototipo | Estándar sin adaptar | mantener | Excepción documentada: relleno sólido. |
| `branch` | Bifurcar conversación, rama | Solo prototipo | Estándar adaptado | mantener |  |
| `chat` | Modo Chat, conversación | R0 (usado) | Estándar adaptado | proponer | Globo genérico; el más visible del selector de modo. |
| `history` | Historial, puntos de restauración | Solo prototipo | Estándar sin adaptar | proponer | Mismo lenguaje que refresh. |
| `pin` | Fijar conversación | Solo prototipo | Estándar sin adaptar | mantener |  |
| `archive` | Archivar | Solo prototipo | Estándar adaptado | mantener |  |
| `bulb` | Razonamiento | Solo prototipo | Estándar sin adaptar | mantener |  |
| `reply` | Hilo, responder | Solo prototipo | Estándar sin adaptar | mantener |  |
| `flag` | Checkpoint, tarea única | Solo prototipo | Estándar sin adaptar | mantener |  |
| `mic` | Dictado | Solo prototipo | Estándar sin adaptar | mantener |  |

### Proyectos (1)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `projects` | Sección Proyectos | R0 (usado) | Propio | mantener | Tarjetas apiladas: construcción propia. |

### Agentes (1)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `agents` | Sección Agentes, participantes, delegación | R0 (usado) | Propio | mantener | Tres nodos enlazados: metáfora propia del producto. |

### Herramientas y conectores (15)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `folder` | Carpeta, archivos del proyecto, conectores de archivos | R0 (definido, sin uso) | Estándar adaptado | mantener | Definido en R0 pero sin uso. |
| `plug` | Plugins (navegación) y Conectores MCP | R0 (usado) | Estándar adaptado | revisar | Un icono para dos conceptos: Plugins y Conectores. |
| `terminal` | Terminal | Solo prototipo | Estándar adaptado | mantener |  |
| `code` | Modo Code, bloque de código | R0 (usado) | Estándar sin adaptar | mantener | Usado en el selector de modo de R0. |
| `globe` | Búsqueda web, idioma | Solo prototipo | Estándar sin adaptar | mantener |  |
| `server` | Servidor local, MCP | Solo prototipo | Estándar adaptado | mantener |  |
| `app` | Artefacto HTML, navegador | Solo prototipo | Estándar adaptado | mantener |  |
| `tools` | Herramientas del agente | Solo prototipo | Estándar adaptado | mantener |  |
| `flask` | Pruebas | Solo prototipo | Estándar adaptado | mantener |  |
| `link` | Hook, enlace | Solo prototipo | Estándar sin adaptar | mantener |  |
| `puzzle` | Plugin (según DESIGN-SYSTEM §2) | Solo prototipo | Estándar adaptado | revisar | Definido como plugin, pero Plugins usa plug en la navegación. |
| `cursor` | Uso del ordenador | Solo prototipo | Estándar sin adaptar | mantener |  |
| `commit` | Commit (Git) | Solo prototipo | Estándar sin adaptar | mantener |  |
| `layers` | Capas, ámbitos | Solo prototipo | Estándar sin adaptar | mantener |  |
| `wand` | Asistente de configuración, sugerir con IA | Solo prototipo | Estándar sin adaptar | mantener |  |

### Archivos y carpetas (11)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `folder` | Carpeta, archivos del proyecto, conectores de archivos | R0 (definido, sin uso) | Estándar adaptado | mantener | Definido en R0 pero sin uso. |
| `image` | Imagen adjunta, artefacto de imagen | Solo prototipo | Estándar sin adaptar | mantener |  |
| `download` | Descargar, exportar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `file` | Archivo genérico | Solo prototipo | Estándar adaptado | mantener | doc es file con renglones: variante, no duplicado. |
| `doc` | Documento | Solo prototipo | Estándar adaptado | mantener |  |
| `table` | Artefacto de tabla | Solo prototipo | Estándar adaptado | mantener |  |
| `chart` | Artefacto de gráfico | Solo prototipo | Estándar sin adaptar | mantener |  |
| `diagram` | Artefacto de diagrama | Solo prototipo | Estándar adaptado | mantener |  |
| `app` | Artefacto HTML, navegador | Solo prototipo | Estándar adaptado | mantener |  |
| `md` | Markdown | Solo prototipo | Propio | mantener | Rótulo M↓ dibujado con el trazo de la casa. |
| `upload` | Subir, importar | Solo prototipo | Estándar sin adaptar | mantener |  |

### Configuración e interfaz (17)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `sliders` | Configuración, parámetros del motor | R0 (usado) | Estándar sin adaptar | mantener | Comparte uso con parámetros del motor; aceptable por contexto. |
| `more` | Más opciones (menús) | R0 (usado) | Estándar sin adaptar | mantener | Excepción documentada: trazo 2,6 para que los puntos se vean. |
| `chevD` | Desplegar, menú desplegable | R0 (definido, sin uso) | Estándar sin adaptar | mantener | Definido en R0 pero sin uso. |
| `chevU` | Plegar | R0 (definido, sin uso) | Estándar sin adaptar | mantener | Definido en R0 pero sin uso. |
| `sun` | Tema claro | R0 (usado) | Estándar sin adaptar | mantener |  |
| `moon` | Tema oscuro | R0 (usado) | Estándar sin adaptar | mantener |  |
| `monitor` | Tema según el sistema | R0 (usado) | Estándar adaptado | mantener |  |
| `x` | Cerrar, quitar, rechazar | R0 (usado) | Estándar sin adaptar | mantener | Control universal. |
| `user` | Perfil de usuario | R0 (definido, sin uso) | Estándar sin adaptar | mantener | Definido en R0 pero sin uso. |
| `filter` | Filtrar | Solo prototipo | Estándar sin adaptar | revisar | Casi igual a queue (tres líneas). |
| `sort` | Ordenar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `grid` | Vista en cuadrícula | Solo prototipo | Estándar sin adaptar | mantener |  |
| `keyboard` | Atajos de teclado | Solo prototipo | Estándar adaptado | mantener |  |
| `bell` | Notificaciones | Solo prototipo | Estándar sin adaptar | proponer | Campana genérica. |
| `lang` | Idioma | Solo prototipo | Estándar adaptado | mantener |  |
| `update` | Actualización disponible | Solo prototipo | Estándar sin adaptar | revisar | Muy cercano a download. |
| `wand` | Asistente de configuración, sugerir con IA | Solo prototipo | Estándar sin adaptar | mantener |  |

### Proveedores y motores (10)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `chip` | Sección Motores de inferencia | R0 (usado) | Estándar adaptado | mantener |  |
| `sliders` | Configuración, parámetros del motor | R0 (usado) | Estándar sin adaptar | mantener | Comparte uso con parámetros del motor; aceptable por contexto. |
| `cloud` | Proveedor en la nube | Solo prototipo | Estándar adaptado | mantener |  |
| `laptop` | Ejecución local, dispositivo | Solo prototipo | Estándar adaptado | mantener |  |
| `server` | Servidor local, MCP | Solo prototipo | Estándar adaptado | mantener |  |
| `disk` | Almacenamiento, base de datos | Solo prototipo | Estándar adaptado | mantener |  |
| `pulse` | Actividad, rendimiento | Solo prototipo | Estándar sin adaptar | mantener |  |
| `coin` | Costo, tokens facturados | Solo prototipo | Estándar sin adaptar | mantener |  |
| `gauge` | Rendimiento, velocidad | Solo prototipo | Estándar adaptado | mantener |  |
| `memory` | Memoria RAM del equipo | Solo prototipo | Estándar adaptado | revisar | Su nombre choca con la sección Memoria (brain). |

### Acciones de mensaje (12)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `plus` | Nueva conversación, agregar elemento | R0 (usado) | Estándar sin adaptar | mantener | Control universal: la forma estándar es la más legible. |
| `more` | Más opciones (menús) | R0 (usado) | Estándar sin adaptar | mantener | Excepción documentada: trazo 2,6 para que los puntos se vean. |
| `copy` | Copiar mensaje o código | Solo prototipo | Estándar sin adaptar | revisar | Casi idéntico a artifacts. |
| `edit` | Editar mensaje o elemento | Solo prototipo | Estándar sin adaptar | proponer | Lápiz genérico. |
| `refresh` | Regenerar respuesta, reintentar | Solo prototipo | Estándar sin adaptar | proponer | Dos flechas genéricas; candidato a un solo arco abierto. |
| `branch` | Bifurcar conversación, rama | Solo prototipo | Estándar adaptado | mantener |  |
| `ext` | Abrir fuera de la app | Solo prototipo | Estándar sin adaptar | mantener |  |
| `download` | Descargar, exportar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `eye` | Ver, solo lectura | Solo prototipo | Estándar sin adaptar | mantener |  |
| `trash` | Eliminar | Solo prototipo | Estándar sin adaptar | proponer | Papelera genérica de base recta. |
| `thumbUp` | Respuesta útil | Solo prototipo | Estándar sin adaptar | mantener |  |
| `thumbDown` | Respuesta no útil | Solo prototipo | Estándar sin adaptar | mantener |  |

### Estados de ejecución (12)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `clock` | Tareas programadas, en espera de turno, recurrente | R0 (usado) | Estándar adaptado | revisar | Un icono para tres conceptos: tareas, espera y recurrencia. |
| `stop` | Detener la generación | Solo prototipo | Estándar sin adaptar | mantener | Excepción documentada: relleno sólido. |
| `check` | Completado, aceptar | Solo prototipo | Estándar sin adaptar | mantener | Control universal. |
| `alert` | Error, advertencia | Solo prototipo | Estándar sin adaptar | proponer | Triángulo de esquinas vivas, el único polígono sin esquinas redondeadas. |
| `info` | Información; respaldo para nombres inexistentes | R0 (definido, sin uso) | Estándar sin adaptar | proponer | Definido en R0 pero sin uso; también es el icono de respaldo. |
| `play` | Ejecutar, reanudar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `pause` | Pausar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `bell` | Notificaciones | Solo prototipo | Estándar sin adaptar | proponer | Campana genérica. |
| `pulse` | Actividad, rendimiento | Solo prototipo | Estándar sin adaptar | mantener |  |
| `queue` | Cola de trabajos | Solo prototipo | Estándar sin adaptar | revisar | Casi igual a filter. |
| `hand` | Requiere autorización | Solo prototipo | Estándar adaptado | mantener | Mano abierta: icono clave de aprobaciones. |
| `inbox` | Bandeja (sin referencias en V2.3) | Solo prototipo | Estándar sin adaptar | revisar | Definido pero sin uso en ninguna pantalla. |

### Permisos y seguridad (4)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `shield` | Seguridad, permisos | Solo prototipo | Estándar adaptado | mantener |  |
| `eye` | Ver, solo lectura | Solo prototipo | Estándar sin adaptar | mantener |  |
| `lock` | Bloqueado, credenciales | Solo prototipo | Estándar adaptado | mantener |  |
| `hand` | Requiere autorización | Solo prototipo | Estándar adaptado | mantener | Mano abierta: icono clave de aprobaciones. |

### Memoria y contexto (4)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `brain` | Memoria, contexto | R0 (usado) | Propio | mantener | Dos hemisferios con trazo propio. |
| `disk` | Almacenamiento, base de datos | Solo prototipo | Estándar adaptado | mantener |  |
| `compress` | Compactación de contexto | Solo prototipo | Estándar sin adaptar | revisar | minimize es la mitad de compress. |
| `layers` | Capas, ámbitos | Solo prototipo | Estándar sin adaptar | mantener |  |

### Tareas y automatizaciones (7)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `clock` | Tareas programadas, en espera de turno, recurrente | R0 (usado) | Estándar adaptado | revisar | Un icono para tres conceptos: tareas, espera y recurrencia. |
| `play` | Ejecutar, reanudar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `pause` | Pausar | Solo prototipo | Estándar sin adaptar | mantener |  |
| `bolt` | Disparo por evento | Solo prototipo | Estándar sin adaptar | mantener |  |
| `flag` | Checkpoint, tarea única | Solo prototipo | Estándar sin adaptar | mantener |  |
| `listCheck` | Plan, lista de pasos | Solo prototipo | Estándar adaptado | mantener |  |
| `rocket` | Despliegue, publicar | Solo prototipo | Estándar sin adaptar | mantener |  |

### Ventana y paneles (5)

| Icono | Propósito | Estado | Clasificación | Recomendación | Observación |
|---|---|---|---|---|---|
| `sidebar` | Mostrar u ocultar la barra lateral | R0 (usado) | Estándar adaptado | mantener |  |
| `panelR` | Panel derecho | Solo prototipo | Estándar adaptado | mantener | Variante de sidebar (familia de paneles). |
| `panelB` | Panel inferior (terminal) | Solo prototipo | Estándar adaptado | mantener | Variante de sidebar (familia de paneles). |
| `maximize` | Expandir panel | Solo prototipo | Estándar sin adaptar | mantener |  |
| `minimize` | Contraer panel | Solo prototipo | Estándar sin adaptar | revisar | Medio compress. |

(Un icono aparece en cada categoría donde se usa.)


## 4. Ilustraciones

| Recurso | Propósito | Ubicación | Origen | Tamaño | Estado |
|---|---|---|---|---|---|
| `illustrations/r0/projects.svg` | Proyectos vacíos | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/artifacts.svg` | Artefactos vacíos | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/agents.svg` | Agentes vacíos | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/tasks.svg` | Tareas programadas vacías | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/plugins.svg` | Plugins y conectores vacíos | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/skills.svg` | Skills vacías | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/engines.svg` | Motores vacíos | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/r0/memory.svg` | Memoria vacía | R0: components/Illustrations.tsx · claude-v2.3.html → R0_ILL | R0-UX (Illustrations.tsx); copiada en V2.3 | 96 px; 80 px en contenedor ≤ 480 px | R0 (usado) |
| `illustrations/v23/seguridad.svg` | Sin solicitudes de autorización | claude-v2.3.html → ILL.shield | Dibujo V2 sin filtro, adaptado en V2.3 (17-r0.js) | 96 px en .empty (dibujada en grilla de 120) | Solo prototipo |
| `illustrations/v23/busqueda.svg` | Sin resultados de búsqueda | claude-v2.3.html → ILL.search | Dibujo V2 sin filtro, adaptado en V2.3 (17-r0.js) | 96 px en .empty (dibujada en grilla de 120) | Solo prototipo |
| `illustrations/v2-artesanales/reloj.svg` | Ilustración artesanal de V2 (clock) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/carpeta.svg` | Ilustración artesanal de V2 (folder) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/documento.svg` | Ilustración artesanal de V2 (doc) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/enchufe.svg` | Ilustración artesanal de V2 (plug) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/nodos.svg` | Ilustración artesanal de V2 (nodes) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/cerebro.svg` | Ilustración artesanal de V2 (brain) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/chip.svg` | Ilustración artesanal de V2 (chip) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/escudo.svg` | Ilustración artesanal de V2 (shield) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/lupa.svg` | Ilustración artesanal de V2 (search) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |
| `illustrations/v2-artesanales/destello.svg` | Ilustración artesanal de V2 (spark) | claude-v2.html (V2.2); en V2.3 reemplazada | V2 / V2.2 (03-core.js, ILL_G con filtro #rough) | 132 px en V2.2 | Histórico V2.2 |

Uso en pantalla (V2.3): Proyectos, Artefactos, Agentes, Tareas, Plugins/Conectores, Skills, Motores y Memoria usan las de R0. Autorizaciones usa `seguridad` y las búsquedas sin resultados usan `busqueda`. El asistente de configuración las muestra a 56 px. En R0, `PlaceholderPage.tsx` asigna una por sección.

## 5. Marca e identidad

| Recurso | Ubicación | Variantes | Tamaño recomendado | Estado |
|---|---|---|---|---|
| Logo | `referencias/logo-chris-agent-studio.svg` (original, `#292a28`) · R0 `Logo.tsx` · biblioteca `branding/logo.svg` | currentColor · claro `#242522` · oscuro `#EAE8E2` | Bienvenida 104/88/72 px · Acerca de 56 · mínimo 16 · margen libre 25 % | R0 (bienvenida) |
| Láminas de identidad | `referencias/chris-identidad-visual(-dark).svg/.png` | Claro y oscuro, 900×540 | — | Referencia (no se copia) |
| Icono de la aplicación | — | — | .ico 16–256 | **Falta** (propuesta) |
| Icono de bandeja | — | — | 16/20/24 monocromo | **Falta** |

## 6. Coherencia visual

| Criterio | Iconos funcionales | Ilustraciones R0 | Logo | Valoración |
|---|---|---|---|---|
| Grosor de trazo | 1,6 uniforme. Excepción: `more` 2,6 | 2,2–2,6 (2,4 contornos, 2,2 detalles) | 8 y 5 sobre 120 | Consistente. `more` es una excepción documentada |
| Terminaciones y uniones | Redondeadas | **Sin definir: extremos rectos y uniones en ángulo** | Redondeadas | **Inconsistente (I-03)** |
| Curvatura | Geométrica (arcos perfectos, radio 2) | Orgánica suave | Orgánica (curvas Bézier libres) | Los iconos no recogen la curvatura del logo |
| Proporciones | Área viva ~17×17 en 24. Algunos más chicos (`check`, `chevrones`) por diseño | Masa centrada con acento arriba a la derecha | — | Correcto |
| Espacio negativo | Holgado. `chip` y `memory` densos a 13 px | Amplio | Amplio | `chip`/`memory` justos en `.xs` |
| Alineación óptica | Correcta. `play` centrado geométricamente (leve desvío a la izquierda) | Correcta | Correcta | Menor |
| Legibilidad pequeña | Buena a 16–18 px. `md`, `coin`, `keyboard` y `chip` pierden detalle a 13 px | 80 px mínimo | **Chevrones de 0,67 px a 16 px** | Ver I-06 |
| Iconos ↔ ilustraciones | Motivos compartidos (destello, nodos, chip) | — | — | Coherencia semántica, no de trazo |
| Claro / oscuro | `currentColor`: correcto | Tokens: correcto | `currentColor`: correcto | Correcto. Excepción: chevron del select (I-08) |

### Inconsistencias

| Id | Inconsistencia | Recursos | Alternativa propuesta |
|---|---|---|---|
| I-01 | Iconos de lenguaje genérico, sin rasgos de la identidad | 60 estándar sin adaptar | Aplicar el arco abierto del logo solo a formas circulares de alta visibilidad. Mantener los controles universales (A) |
| I-02 | El estilo dibujado a mano (filtro `#rough`) desapareció en V2.3 y R0 | Ilustraciones | Decidir: **(a)** consolidar R0 como estilo oficial y actualizar IDENTIDAD-VISUAL §6 (recomendado), o **(b)** reintroducir un trazo irregular sutil en las ilustraciones (no en iconos) |
| I-03 | Las ilustraciones de R0 no definen `stroke-linecap`/`linejoin`: los extremos quedan rectos | 8 de R0 | Agregar `round` en la raíz del SVG (mismos trazados): `propuestas/illustrations/r0-extremos-redondeados/` |
| I-04 | Seguridad y búsqueda usan otra grilla (120) y otro trazo (2,6) | `v23/seguridad`, `v23/busqueda` | Redibujarlas en la grilla 96 con los trazos de R0: `seguridad-propuesta`, `busqueda-propuesta` |
| I-05 | `alert` es el único polígono con esquinas vivas | `alert` | `alert-propuesta` (radio 2) |
| I-06 | El logo a 16–24 px pierde los chevrones | Logo | `logo-pequeno-propuesta` (trazos 10/8 solo para ≤ 24 px) |
| I-07 | Excepciones de trazo y relleno | `more` (2,6), `stop` (relleno) | Mantener y documentar (convención de controles) |
| I-08 | Chevron de los `select` dibujado aparte: trazo 2, color `#777970` fijo | `.sel` (prototipo) | Usar `chevD` como máscara con `currentColor` |
| I-09 | `info` es el icono de respaldo silencioso: un nombre inexistente se dibuja como «info» sin aviso | `ic()` / `Icon` | Al implementar, registrar un aviso en desarrollo (no se cambió código) |

## 7. Duplicados y choques semánticos

| Recursos | Problema | Propuesta |
|---|---|---|
| `artifacts` ≈ `copy` | Dos rectángulos superpuestos casi iguales | `artifacts-propuesta`: tarjeta con imagen y destello |
| `plug` = Plugins y Conectores MCP | Un icono para dos secciones | Plugins → `plugins-propuesta` (pieza de rompecabezas, como la ilustración de R0). `plug` queda para Conectores |
| `puzzle` | DESIGN-SYSTEM §2 lo define como plugin, pero la navegación usa `plug` | Unificar en `plugins-propuesta` |
| `clock` = Tareas, en espera, recurrente | Tres conceptos | `tasks-propuesta` para la sección. `clock` (o `clock-propuesta`) para espera y recurrencia |
| `filter` ≈ `queue` | Tres líneas horizontales | `filter-propuesta` (embudo) |
| `minimize` ⊂ `compress` | `minimize` es la mitad de `compress` | Revisar al implementar: `compress` = compactación de contexto; `minimize` = contraer panel |
| `update` ≈ `download` | Flecha hacia abajo | Mantener (contexto distinto); vigilar |
| Icono `memory` (RAM) vs sección Memoria (`brain`) | El nombre confunde | Renombrar el icono a `ram` cuando se implemente |
| `ILL.cloud` → `ILL.plug` | Alias: Conectores reutiliza la ilustración de Plugins | `conectores-propuesta` |
| `inbox` | Definido, sin uso | Conservar en la biblioteca; no portar a la app hasta que haga falta |
| `sliders` = Configuración y parámetros del motor | Doble uso | Aceptable por contexto; mantener |

## 8. Iconos estándar encontrados

- **Estándar sin adaptar que conviene mantener** (45), porque son controles universales donde reconocer la acción importa más que la identidad: `plus, sliders, more, chevD, chevR, chevL, chevU, sun, moon, clip, image, up, stop, check, x, play, pause, ext, download, code, globe, user, bolt, eye, sort, pin, grid, chart, pulse, bulb, arrowR, reply, flag, link, cursor, maximize, mic, thumbUp, thumbDown, coin, upload, commit, layers, wand, rocket`.
- **Estándar sin adaptar con propuesta** (8): `search, info, alert, refresh, history, trash, edit, bell`. También tiene propuesta `chat`, que es adaptado pero es el más visible del selector de modo.
- **Estándar sin adaptar a revisar por duplicado** (7): `copy, filter, update, queue, minimize, compress, inbox`.

## 9. Propuestas (aprobadas y aplicadas en 1.0.0)

Ronda 1 y ronda 2: aprobadas por Chris el 10 dic 2026. Los archivos de propuesta se conservan en `recursos-graficos/historico/1.0.0-rc.1/propuestas/`; su versión final está en `icons/`, `illustrations/` y `branding/` (§14).


| Propuesta | Ronda | Reemplazaría a | Archivo | Motivo |
|---|---|---|---|---|
| `search-propuesta` | 1 | `search` | propuestas/icons/search-propuesta.svg | Lente como arco abierto arriba a la derecha, el mismo gesto del trazo en C del logo. El mango no cambia, así que se reconoce igual a 16 px. |
| `chat-propuesta` | 1 | `chat` | propuestas/icons/chat-propuesta.svg | Globo ovalado de curvatura continua, más cálido que el círculo perfecto, con la cola en el mismo lugar. |
| `clock-propuesta` | 1 | `clock` | propuestas/icons/clock-propuesta.svg | Esfera con el arco abierto del logo. Queda solo para «en espera» y «recurrente». |
| `tasks-propuesta` | 1 | `clock` | propuestas/icons/tasks-propuesta.svg | Nuevo icono para Tareas programadas: reloj abierto con tilde, como la ilustración de R0. Separa la sección del estado «en espera». |
| `info-propuesta` | 1 | `info` | propuestas/icons/info-propuesta.svg | Círculo con arco abierto, coherente con search y clock. |
| `alert-propuesta` | 1 | `alert` | propuestas/icons/alert-propuesta.svg | Triángulo con esquinas de radio 2, como el resto de los contenedores del set. |
| `refresh-propuesta` | 1 | `refresh` | propuestas/icons/refresh-propuesta.svg | Un solo arco abierto con flecha, que recuerda la C del logo, en lugar de dos flechas genéricas. |
| `history-propuesta` | 1 | `history` | propuestas/icons/history-propuesta.svg | Espejo de refresh con agujas: la misma familia. |
| `trash-propuesta` | 1 | `trash` | propuestas/icons/trash-propuesta.svg | Base y asa redondeadas, sin aristas vivas. |
| `edit-propuesta` | 1 | `edit` | propuestas/icons/edit-propuesta.svg | Lápiz con punta suave y un renglón de escritura: gesto de mano sin perder precisión. |
| `bell-propuesta` | 1 | `bell` | propuestas/icons/bell-propuesta.svg | Campana de silueta continua, con el borde inferior acampanado. |
| `artifacts-propuesta` | 1 | `artifacts` | propuestas/icons/artifacts-propuesta.svg | Tarjeta con imagen y destello, como la ilustración de Artefactos. Se distingue de copy, que hoy es casi idéntico. |
| `plugins-propuesta` | 1 | `plug` | propuestas/icons/plugins-propuesta.svg | Pieza de rompecabezas redondeada para la sección Plugins, igual que la ilustración de R0. plug queda solo para Conectores MCP. |
| `filter-propuesta` | 1 | `filter` | propuestas/icons/filter-propuesta.svg | Embudo con uniones redondeadas. Deja de confundirse con queue (tres líneas). |
| `modeChat-propuesta` | 2 | `chat` | propuestas/icons/modeChat-propuesta.svg | Modo Chat. Familia de modos: el mismo cuerpo redondeado (17 px de ancho, radio 4,5) con una marca interior distinta. Chat suma la cola y dos renglones. |
| `modeWork-propuesta` | 2 | `work` | propuestas/icons/modeWork-propuesta.svg | Modo Work. Mismo cuerpo que Chat y Code. El asa conserva la lectura de maletín y la tilde dice «trabajo que se completa por vos». |
| `modeCode-propuesta` | 2 | `code` | propuestas/icons/modeCode-propuesta.svg | Modo Code. Mismo cuerpo, con los chevrones enfrentados del logo adentro: el modo de código lleva la marca de la casa. |
| `bulb-propuesta` | 2 | `bulb` | propuestas/icons/bulb-propuesta.svg | Razonamiento: la lamparita conserva su silueta y suma, afuera, el destello de cuatro puntas de skills y de las ilustraciones (como el acento de las ilustraciones de R0). |
| `flag-propuesta` | 2 | `flag` | propuestas/icons/flag-propuesta.svg | Checkpoint: bandera con onda suave en lugar del corte en V genérico. |
| `wand-propuesta` | 2 | `wand` | propuestas/icons/wand-propuesta.svg | Asistente: la varita termina en el destello de la casa en lugar de cruces sueltas. |
| `update-propuesta` | 2 | `update` | propuestas/icons/update-propuesta.svg | Actualización: arco abierto (familia de info y refresh) con flecha. Se separa de download, que no tiene círculo. |
| `ram-propuesta` | 2 | `memory` | propuestas/icons/ram-propuesta.svg | Solo cambia el nombre: memory pasa a ram para no chocar con la sección Memoria (brain). memory queda como alias obsoleto. |
| `compress-propuesta` | 2 | `compress` | propuestas/icons/compress-propuesta.svg | Compactación de contexto: dos renglones que se juntan. Deja de ser la mitad de minimize y ya no parece un control de ventana. |
| `seguridad-propuesta` | 1 | `seguridad` | propuestas/illustrations/seguridad-propuesta.svg | Escudo de V2 llevado a la grilla 96 y a los trazos de R0 (2,4 / 2,2) con extremos redondeados. |
| `busqueda-propuesta` | 1 | `busqueda` | propuestas/illustrations/busqueda-propuesta.svg | Lupa de V2 en la grilla 96, con el mango y el brillo de acento de R0. |
| `conversaciones-propuesta` | 1 | — (nuevo) | propuestas/illustrations/conversaciones-propuesta.svg | Nueva: no hay ilustración para conversaciones vacías. Dos globos y un destello. |
| `conectores-propuesta` | 1 | — (nuevo) | propuestas/illustrations/conectores-propuesta.svg | Nueva: hoy Conectores usa la ilustración de Plugins. Enchufe con cable, del dibujo V2, en la grilla 96. |
| `logo-pequeno-propuesta` | 1 | `logo` | propuestas/branding/logo-pequeno-propuesta.svg | A 16 px los chevrones del logo miden 0,67 px de trazo y se pierden. Trazos 10 y 8 (en lugar de 8 y 5) solo para tamaños ≤ 24 px. |
| `icono-app-claro-propuesta` | 1 | — (nuevo) | propuestas/branding/icono-app-claro-propuesta.svg | Baldosa del color de la barra lateral con el logo en tinta. |
| `icono-app-oscuro-propuesta` | 1 | — (nuevo) | propuestas/branding/icono-app-oscuro-propuesta.svg | Baldosa del fondo oscuro con el logo claro. |
| `icono-app-salvia-propuesta` | 2 | — (nuevo) | propuestas/branding/icono-app-salvia-propuesta.svg | Nueva: baldosa de salvia (acento de la paleta) con logo blanco; destaca igual sobre barras claras y oscuras. |
| `r0-extremos-redondeados/*` | 1 | 8 ilustraciones de R0 | propuestas/illustrations/r0-extremos-redondeados/ | Mismos trazados con stroke-linecap/linejoin="round" (I-03) |

Decisiones de la primera revisión: Chris aprobó la dirección de las 14 propuestas y los extremos redondeados (10 dic). Quedan para la aprobación definitiva:

- la ronda 2 (§12);
- el icono de aplicación (se recomienda salvia);
- la publicación de 1.0.0.

Cuando se aprueben, el reemplazo en la app debe hacerse en una etapa propia. No debe hacerse dentro del worktree de R1.

## 10. Recursos pendientes

| Recurso | Situación | Respuesta |
|---|---|---|
| Icono de la aplicación (.ico 16–256, .png) | No existe | Propuesta `icono-app-claro/oscuro` |
| Icono de la bandeja del sistema | No existe (Configuración tiene «Bandeja del sistema») | Derivar de `logo-pequeno` tras aprobarlo |
| Logo para ≤ 24 px | Chevrones ilegibles a 16 px | Propuesta `logo-pequeno` |
| Ilustración: sin conversaciones | No existe | Propuesta `conversaciones` |
| Ilustración: sin conectores MCP | Alias de Plugins | Propuesta `conectores` |
| Ilustración: error o motor sin conexión | No existe | Pendiente de diseño |
| Ilustración: carpeta de trabajo vacía (Code) | No existe | Pendiente de diseño |
| Icono propio de Tareas | `clock` sobrecargado | Propuesta `tasks` |
| Logos de proveedores | Se usan nombre + `cloud`/`laptop` | No incluir marcas de terceros sin autorización de uso |

## 11. Convenciones para recursos nuevos

**Iconos funcionales**

1. Grilla 24×24 con área viva de unos 17×17 px (margen de 3,5 px). Trazo 1,6 con `currentColor`. Extremos y uniones redondeados. Sin relleno, salvo controles de reproducción justificados como `stop`.
2. Contenedores con radio 2 (1,5 en piezas chicas). Nada de esquinas vivas en polígonos cerrados.
3. Formas circulares de alta visibilidad: arco abierto arriba a la derecha, de unos 50°, como la C del logo (si se aprueba I-01). Controles universales (chevrones, x, +, ✓, flechas): forma estándar.
4. Un concepto, un icono. Antes de crear uno, buscar en el catálogo. Si el concepto ya existe, se reutiliza. Si la forma choca con otra, se registra en §7.
5. Verificar a 13, 16, 18, 20 y 24 px, en tema claro y oscuro.
6. Nombre en camelCase, en inglés y semántico, igual en `IC`, `icons.tsx` y la biblioteca. Agregarlo a `manifest.json` y al catálogo.

**Ilustraciones**

1. Grilla 96×96. Contorno 2,4, detalle 2,2 y acento 2,2–2,6. Extremos redondeados.
2. Colores solo con tokens: `--ill-ink` para trazos, `--ill-fill` para rellenos, `--acc` para un acento por ilustración y `--on-acc` sobre el acento. Nunca hexadecimales fijos.
3. Una forma principal rellena, un detalle a opacidad 0,5–0,75 y un acento de salvia (destello, tilde o punto). Sin texto y sin datos ficticios.
4. Uso a 96 px (80 px en contenedores ≤ 480 px). Decorativas (`aria-hidden`).

**Marca**

- Usar siempre los trazados exactos del logo, sin redibujar ni deformar. Margen libre del 25 % y tamaño mínimo de 16 px (con la variante pequeña si se aprueba).

**Proceso**

- Todo recurso nuevo entra primero como `-propuesta` en `propuestas/`. Pasa a su carpeta definitiva solo con la aprobación de Chris y después se porta a la app.

## 12. Segunda revisión (ronda 2)

### 12.1 Revisión de los 60 iconos estándar sin adaptar

| Decisión | Cantidad | Iconos |
|---|---|---|
| Mantener: control universal | 25 | `plus, x, check, chevD, chevR, chevL, chevU, arrowR, up, more, stop, play, pause, maximize, minimize, sort, download, upload, sun, moon, ext, clip, copy, grid, sliders` |
| Mantener: convención clara, sin ganancia de identidad | 21 | `eye, globe, user, pin, bolt, link, cursor, mic, thumbUp, thumbDown, coin, commit, layers, rocket, chart, pulse, reply, image, queue, inbox, code` |
| Propuesta ronda 1 (dirección aprobada) | 9 | `search, info, alert, refresh, history, trash, edit, bell, filter` |
| Propuesta ronda 2 (nueva) | 5 | `bulb` (destello de la casa), `flag` (onda suave), `wand` (destello), `update` (arco abierto), `compress` (renglones que se juntan) |

La justificación de cada «mantener» está en la ficha del icono del catálogo (campo «Por qué se mantiene»). El arco abierto se aplicó solo a círculos de alta visibilidad. Los demás rasgos (destello, onda, radio suave) se usan donde el concepto es propio del producto.

### 12.2 Modos Chat, Work y Code

Familia nueva (`modeChat`, `modeWork`, `modeCode`) con el mismo cuerpo redondeado (17 px de ancho, radio 4,5) y una marca interior por modo:

- **Chat:** cola y dos renglones.
- **Work:** asa de maletín y tilde.
- **Code:** los chevrones enfrentados del logo.

Se validaron en el selector compacto de R0 (30 px, icono de 18, activo en salvia) y en el segmentado con texto (16 px), en claro y oscuro, a 13–32 px. A 13 px la marca interior pierde detalle, pero la silueta común se sigue leyendo. El selector nunca usa menos de 16 px.

### 12.3 Duplicidades resueltas

El mapa semántico completo (25 conceptos) está en el catálogo y en `manifest.json → conceptos`. En resumen:

- `artifacts` ≠ `copy`;
- Plugins = `plugins` y Conectores = `plug`;
- Tareas = `tasks` y espera = `clock`;
- `filter` (embudo) ≠ `queue`;
- `compress` (compactación de contexto) ≠ `minimize` (panel);
- `update` ≠ `download`;
- el icono `memory` pasa a llamarse `ram`;
- los modos se separan de `chat` y `code`;
- `inbox` queda reservado.

### 12.4 Estados

El catálogo muestra normal, hover, seleccionado, deshabilitado, ejecución y error para los modos y los iconos de navegación, con los estilos exactos de R0 (`.ib`, `.ni`, `.mseg`). Ejecución y error siguen la convención del prototipo V2. El icono nunca cambia de forma según el estado: solo cambian el color, el fondo y el punto.

### 12.5 Icono de aplicación en Windows

Simulación del escritorio (48 px), la barra de tareas (24 px) y el menú Inicio (32 px), en Windows claro y oscuro:

| Variante | Baldosa / barra clara | Baldosa / barra oscura | Logo / baldosa | Resultado |
|---|---|---|---|---|
| Salvia `#537B64` | 4,1:1 | 3,4:1 | 4,8:1 | **Recomendada:** se distingue en ambos temas sin perder la marca |
| Oscuro `#20211F` | 13,9:1 | 1,0:1 | 13,5:1 | Se funde con la barra oscura |
| Claro `#F1F0EC` | 1,0:1 | 14,5:1 | 13,5:1 | Se funde con la barra clara |

Hasta 32 px se usa la variante pequeña (trazos 13/11), legible a 16 px.

### 12.6 Ilustraciones

Chris aprobó la dirección de extremos redondeados para el conjunto de R0 (`propuestas/illustrations/r0-extremos-redondeados/`). Pasan a `illustrations/r0/` con la versión 1.0.0.

## 13. Verificación

- Todos los SVG de la biblioteca se validaron como XML.
- El catálogo se probó en Chrome sin interfaz, sin errores de consola:
  - temas claro y oscuro;
  - búsqueda («memoria»: 5 iconos, 1 ilustración);
  - filtros por clasificación (60 sin adaptar, 12 a revisar), por estado (R0: 22 iconos, 8 ilustraciones) y por categoría;
  - tamaños 16–32;
  - ficha de detalle;
  - ventana de 760 px sin desbordes.
- Segunda revisión: el catálogo se volvió a probar sin errores de consola:
  - las nuevas secciones (sistema, modos, estados, mapa semántico, Windows);
  - el filtro «ronda 2» (9 propuestas);
  - fichas con 13 y 15 px;
  - 760 px y 390 px sin desbordes horizontales.
- Los iconos de R0 coinciden carácter a carácter con el prototipo (27/27).
- Los hashes de los prototipos V1, V2.2 y V2.3, de `referencias/` y de los componentes de R0 son iguales antes y después de este trabajo.

## 14. Consolidación de la versión 1.0.0 (10 dic 2026)

Chris aprobó definitivamente: las 14 propuestas de la ronda 1, los 5 reemplazos de la ronda 2, la familia de modos, la conservación justificada de los iconos universales y convencionales, el mapa semántico, los alias obsoletos y los reservados, las ilustraciones nuevas y los extremos redondeados de R0, el logo pequeño, el icono salvia para Windows (con su variante pequeña) y las convenciones de estados, tamaños, accesibilidad y mantenimiento.

### 14.1 Estado oficial

| Grupo | 1.0.0 | Ubicación |
|---|---|---|
| Iconos | 102 (101 vigentes + `inbox` reservado); 17 redibujados y 6 nuevos | `recursos-graficos/icons/` |
| Alias obsoletos | `memory` → `ram`, `puzzle` → `plugins`, `work` → `modeWork` (se eliminan en 2.0.0) | solo en `manifest.json` |
| Ilustraciones | 12, grilla 96, extremos redondeados | `recursos-graficos/illustrations/` |
| Marca | logo, logo-pequeno, logo-tema-claro, logo-tema-oscuro | `recursos-graficos/branding/` |
| Icono de Windows (oficial) | salvia + variante ≤ 32 px; PNG 16–256 e `icono-app.ico` | `recursos-graficos/branding/app/` y `app/dist/` |
| Alternativas de marca | baldosas clara y oscura (+ pequeñas), no oficiales | `recursos-graficos/branding/alternativas/` |
| Histórico 0.9.0 | 20 iconos, 8 ilustraciones de R0, 2 de V2.3, 10 artesanales de V2 | `recursos-graficos/historico/0.9.0/` |
| Propuestas revisadas | 23 iconos, 4 ilustraciones, 8 de R0 redondeadas, 7 de marca | `recursos-graficos/historico/1.0.0-rc.1/propuestas/` |

### 14.2 Movimientos de archivos

- `icons/{search, chat, clock, info, alert, refresh, history, trash, edit, bell, artifacts, filter, bulb, flag, wand, update, compress}.svg` (0.9.0) → `historico/0.9.0/icons/`; en `icons/` queda la versión 1.0.0 con el mismo nombre.
- `icons/{memory, puzzle, work}.svg` → `historico/0.9.0/icons/` (pasan a alias).
- Nuevos en `icons/`: `tasks`, `plugins`, `modeChat`, `modeWork`, `modeCode`, `ram`.
- `illustrations/r0/*`, `illustrations/v23/*` e `illustrations/v2-artesanales/*` → `historico/0.9.0/illustrations/` (mismas subcarpetas). `illustrations/` queda plana con las 12 vigentes.
- `propuestas/**` → `historico/1.0.0-rc.1/propuestas/**`. `propuestas/` queda vacía, con un README para propuestas futuras.
- Marca: `branding/logo-pequeno.svg`, `branding/app/` (salvia) y `branding/alternativas/` (claro y oscuro).
- Las carpetas que quedaron vacías no se pudieron borrar desde este entorno; Git no las versiona.

### 14.3 Impacto en la app (para R1-UX.1)

- R0 tiene 27 iconos: 21 siguen al día, 5 cambian de trazado (`search`, `artifacts`, `clock`, `info`, `chat`) y `work` pasa a `modeWork`.
- Nombres a migrar en R0: `NAV_MAIN` Tareas `clock` → `tasks`; `NAV_MORE` Plugins `plug` → `plugins`; `MODES` `chat`/`work`/`code` → `modeChat`/`modeWork`/`modeCode`.
- Las 8 ilustraciones de R0 suman extremos redondeados; se agregan `security`, `search`, `conversations` y `connectors`.
- El empaquetado hoy usa el icono genérico de Electron: se reemplaza por `icono-app.ico`.
- El detalle está en [`HANDOFF-ICON-SYSTEM.md`](HANDOFF-ICON-SYSTEM.md).

### 14.4 Documentos alineados

- `DESIGN-SYSTEM.md`: nota de prevalencia en el encabezado y en §2, fila «Vacío» de §4 y nueva §16 con el resumen del sistema oficial.
- `recursos-graficos/ICON-SYSTEM.md`, `CHANGELOG.md`, `manifest.json` y `catalogo.html` pasan a 1.0.0.
- Prototipos V1, V2.2 y V2.3, `referencias/`, `NAVEGACION.md`, `CHANGELOG-V2.md` y el resto de documentos de diseño: sin cambios.
