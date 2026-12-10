# R0-UX — Revisión de diseño y usabilidad (posterior al prototipo V2.2)

Fecha: 2026-12-10. Contexto: primera prueba manual de Chris de Chris Agent Studio v0.0.1 — conforme con el resultado técnico de R0; solicitó una revisión de diseño/usabilidad antes de la aprobación definitiva de la etapa.

Alcance solicitado (7 frentes): logo de bienvenida, selector Chat/Work/Code, redimensionamiento de ventana, selector de tema, ilustraciones de estados vacíos, estados visuales/accesibilidad y validación en la app real.

Restricciones respetadas: sin R1; sin modificar la arquitectura aprobada; sin tocar ninguna copia del núcleo experimental; sin commits/pushes/tags/releases; sin instalar herramientas del sistema; arquitectura, seguridad, persistencia y contratos existentes intactos; `docs/diseno/` (hilo de diseño y prototipos) solo lectura — las decisiones nuevas se registran aquí como **revisión posterior al prototipo V2.2**.

## Decisiones R0-UX (revisión posterior al prototipo V2.2)

| ID | Decisión | Notas |
|---|---|---|
| R0-UX-D1 | Logo de bienvenida a 104×104 px | SVG original, proporciones y colores intactos (trazos de `Logo.tsx` sin cambios). Pasos responsivos: contenedor ≤760 px → 88 px; contenedor ≤560 px o alto de ventana ≤560 px → 72 px. El logo de otros componentes (header, 20 px) no se modifica. |
| R0-UX-D2 | Selector Chat/Work/Code compacto (solo iconos, botones de 30 px) en la cabecera de la barra lateral, junto a los controles de navegación | Tooltips (`title`), nombres accesibles y `aria-pressed`; estado activo con icono en acento (sin bordes verdes permanentes). Fallback compacto en el encabezado de la app cuando la barra lateral está en riel, oculta o superpuesta. Nombre de la app retirado del encabezado (queda el logo como marca). Sin superposición con los controles nativos de Windows (separador de 138 px del `titleBarOverlay`). |
| R0-UX-D3 | Ancho mínimo de ventana 500 px (antes 960) | Redimensionamiento nativo de Windows mantenido. Estados automáticos de la barra lateral según el área libre: abierta; riel (plegado manual, 56 px); oculta (automática cuando el área libre < 680 px, con histéresis de 48 px para salir); superpuesta con scrim en ventanas estrechas. Contenido reorganizable con desplazamiento vertical cuando corresponda. |
| R0-UX-D4 | Separador funcional de la barra lateral: 200–420 px | Arrastre a < 140 px pliega al riel; doble clic restablece 264 px; teclado ±16 px sobre el separador enfocado (`role="separator"`); Ctrl+B alterna. El ancho y el plegado viven en memoria en R0 (el esquema de settings solo persiste `theme\|lang\|mode`; esta revisión no cambia el esquema ni exige migración). |
| R0-UX-D5 | Selector de tema trasladado del encabezado a Configuración → Apariencia | Opciones Claro/Oscuro/Sistema conservadas. Persistencia (`settings.set theme`) y sincronización con el chrome nativo (ADR-038) intactas. Etiquetas es «Sistema» / en «System» (antes «Automático»/«Automatic»). Corrección de bug latente: un cambio del tema del SO ahora reaplica el tema efectivo (`watchSystemTheme` llamaba a un estado muerto). |
| R0-UX-D6 | Ilustraciones SVG originales de estados vacíos: 8 secciones, 96 px (80 px en contenedor ≤480 px) | Trazos orgánicos y formas sencillas con tokens de tema (`--ill-ink`, `--ill-fill`, acento). Los iconos funcionales de navegación siguen en 18–20 px y quedan diferenciados de las ilustraciones. Sin datos ficticios ni funcionalidad simulada; referencia visual: estados vacíos de Claude Desktop (sin copiar sus recursos). |
| R0-UX-D7 | Estados visuales diferenciados: selección, hover, foco por teclado y arrastre | Anillo `focus-visible` de 2 px en acento; separador en hover `--ink3` y en arrastre `--acc`; modo activo solo con icono en acento. Sin bordes de acento permanentes: escaneo de estilos computados con 0 coincidencias en ambos temas (excepciones intencionadas: avatar de perfil y lavados con alfa ≤ 13 %). |
| R0-UX-D8 | Validación en la app real con arnés CDP temporal + 26 capturas reales | Electron no expone `Browser.setWindowBounds` por CDP: el redimensionado real usa Win32 `MoveWindow`/`ShowWindow` (proceso DPI-aware). El arnés vive fuera del repo (`%TEMP%\opencode`); la regresión continua queda cubierta por las pruebas unitarias y E2E del repo. |

ADR-038 (ventana sin marco + `titleBarOverlay` + `casWindow.setTheme`) sigue vigente: cambió la ubicación del control de tema en la UI, no el mecanismo ni la sincronización del chrome nativo.

## Implementación por área

1. **Logo de bienvenida** — `apps/desktop/src/renderer/src/styles.css`: `.home .logo-big` a 104 px con pasos por `@container`/`@media`. `Logo.tsx` y `Home.tsx` sin cambios de trazado.
2. **Selector de modos** — nuevo `components/ModeSelector.tsx` (`.mseg`); `Sidebar.tsx` (en `sb-head`, visible en abierta/superpuesta); `Header.tsx` (fallback en riel/oculta/superpuesta); `styles.css`.
3. **Redimensionamiento** — `apps/desktop/src/main/index.ts` (`minWidth: 500`); `App.tsx` (máquina de estados estrecha/superpuesta con histéresis, scrim, separador funcional, gestión de foco: al abrir se enfoca el primer ítem habilitado, al cerrar vuelve al botón de plegar del encabezado); `sidebarState.ts` (funciones puras testeables: `computeNarrow`, `resolveSidebarState`, `clampSbw`, `SBW_MIN`/`SBW_MAX`); `styles.css` (`.sb.hid`, `.sb.over`, `.sb-scrim`, `@container` en la barra lateral).
4. **Tema** — nueva `components/SettingsPage.tsx` (ruta `settings`, sección «Apariencia» con testids `page-settings`, `appearance`, `theme-light|dark|auto`); `Header.tsx` (toggle retirado); `packages/ui/src/i18n.ts` (claves `appearance`, `resizeSidebar`; Sistema/System); `App.tsx` (corrección `watchSystemTheme`).
5. **Ilustraciones** — nuevo `components/Illustrations.tsx` (8 SVG originales); `PlaceholderPage.tsx` (ilustración por sección); `styles.css` (`.empty .ill`).
6. **Estados y accesibilidad** — `styles.css` (`focus-visible`, `.rz-v` hover/arrastre, `.mseg` activo, contraste en ambos temas, `prefers-reduced-motion`); `Sidebar.tsx` (`inert` cuando está oculta, `aria-expanded`, `data-state`); pruebas reescritas y nuevas.
7. **Validación** — evidencia abajo.

## Evidencia (hecho verificado, 2026-12-10)

| Prueba | Resultado |
|---|---|
| `pnpm check` (lint + typecheck + deps + licencias + unit) | PASS: EXIT 0 — 115 passed / 1 skipped (21 archivos); deps 0 violaciones (60 módulos, 93 dependencias); 254 licencias, 0 no permitidas |
| `pnpm test:e2e` | PASS: 7 passed — tema vía Settings → Apariencia con persistencia tras reinicio; shell R0-UX (selector de modos en la barra lateral con fallback en el encabezado al colapsar) |
| Arnés CDP sobre la app real compilada (`out/`) | PASS: 36/36 checks (detalle abajo) |
| `corepack pnpm package:win` | PASS: `Chris Agent Studio Setup 0.0.1.exe` regenerado con el código R0-UX |
| `verify:fuses` | PASS: 6/6 |
| `verify:packaged` | PASS: 10/10 — arranque 361 ms; «Chris Agent Studio v0.0.1 · protocol 1»; tema vía Settings t-light→t-dark; `studio.db` 4096 bytes; persistencia tras reinicio; 5 procesos / 441.3 MB / heap 3.9 MB; árbol 5→0 al matar main; asar sin caniuse-lite (1049 rutas); 8 `.node` unpacked; renderer presente |

### Detalle del arnés CDP (36/36)

- Pantalla de pruebas: 2195×1235 DIP a dpr 1.75 (físico 3841×2161); ancho útil 2195 → los anchos 1920 y 1366 son compatibles con la pantalla disponible.
- Matriz de anchos (solicitado → `innerWidth` real, estado de barra lateral): 1920→1907 abierta; 1366→1352 abierta; 1024→1011 abierta; 800→787 oculta; 650→637 oculta; 500→499 oculta (≈ minWidth 500). Maximizada: 2195 abierta. **0 desbordes horizontales y 0 superposiciones con los controles de ventana** en cada paso.
- Estados de barra lateral: abierta ↔ riel (plegado manual; el selector de modos pasa al encabezado) ↔ oculta (automática; `inert`; separador oculto) ↔ superpuesta (scrim). Cierre por Esc (el foco vuelve a `sb-toggle-header`), clic en el scrim y navegación.
- Modos: Work y Code desde la barra lateral (`aria-pressed=true`, subtítulo por modo); Chat desde el encabezado con la barra lateral oculta.
- Temas: Oscuro, Sistema (resuelto a claro en este SO) y Claro vía Settings → Apariencia. Escaneo de estilos computados: **0 bordes/fondos de acento permanentes** en claro y oscuro.
- Idiomas: `lang=en` vía el bridge real + recarga → `<html lang="en">`, «Projects», «Appearance»; restaurado a `auto` al final.
- Redimensionamiento continuo: 24 pasos de 499→1867 (~60 px): 0 desbordes, 0 superposiciones; transiciones automáticas oculta↔abierta en los umbrales (histéresis 680/728 del área libre).
- Separador: arrastre de puntero +95 px → 360 px; arrastre a < 140 px → riel; arrastre hasta 260 px → reexpande a 260 px; teclado +2×16 → 292 px; doble clic → 264 px.
- Foco por teclado: Tab → anillo `focus-visible` visible (2 px, `rgb(83,123,100)`) en los botones de modo.
- Logo: 104×104 a 1280 px de ventana; 72×72 a 499 px (paso por contenedor).
- Ajustes a 499 px: sin desborde horizontal; desplazamiento vertical disponible cuando el contenido lo requiere.

## Capturas reales (índice)

`docs/desarrollo/capturas-r0-ux/` — 26 PNG capturados de la app real (`Page.captureScreenshot`; resolución física a dpr 1.75). Nota: este agente no puede inspeccionar imágenes; la geometría, los estados y los estilos se verificaron programáticamente (métricas DOM y estilos computados vía CDP). La revisión visual queda para la prueba manual de Chris.

| Archivo | Contenido |
|---|---|
| 01-maximized-light-es-home | Ventana maximizada (2195), claro, es, bienvenida con logo 104 |
| 02-w1907-open-light-es | Ancho 1920 (real 1907), barra lateral abierta |
| 03-w1352-open-light-es | Ancho 1366 (real 1352), abierta |
| 04-w1011-open-light-es | Ancho 1024 (real 1011), abierta |
| 05-w787-hidden-light-es | Ancho 800 (real 787): oculta automática, controles en el encabezado |
| 06-w637-hidden-light-es | Ancho 650 (real 637): oculta |
| 07-w499-hidden-light-es | Ancho 500 (real 499): oculta, sin desborde |
| 08-rail-w1366-light-es | Riel (plegado manual) a 1352: selector de modos en el encabezado |
| 09-w650-hidden-light-es | Oculta a 637 (paso intermedio de la secuencia de overlay) |
| 10-w650-overlay-light-es | Superpuesta con scrim a 637 |
| 11-w1024-mode-work-light-es | Modo Work activo en la barra lateral (1011) |
| 12-w650-hidden-mode-chat-light-es | Modo Chat desde el encabezado con barra lateral oculta |
| 13-settings-dark-es | Settings → Apariencia, tema oscuro |
| 14-home-dark-es | Bienvenida en oscuro (persistencia tras recarga) |
| 15-settings-light-es | Settings → Apariencia, tema claro |
| 16-settings-dark-es-2 | Settings en oscuro (confirmación del escaneo de acentos) |
| 17-home-en-light | Bienvenida en inglés (cambio real vía settings + recarga) |
| 18-settings-en-light | Settings en inglés («Appearance») |
| 19-home-light-es-final | Bienvenida en español tras restaurar `lang=auto` |
| 20-focus-ring-tab-light | Foco por teclado (Tab): anillo `focus-visible` |
| 21-resize-drag-wider-light-es | Tras arrastrar el separador a ~360 px |
| 22-w500-settings-light-es | Settings a 499 px: sin desborde horizontal |
| 23-w500-overlay-light-es | Superpuesta a 499 px |
| 24-w500-home-light-es | Bienvenida a 499 px: logo 72 (paso por contenedor) |
| 25-home-1280-light-es | Bienvenida a 1280 px: logo 104 |
| 26-w1280-placeholder-artifacts-light-es | Sección Artifacts: ilustración original de estado vacío |

## Limitaciones registradas

- El ancho y el plegado de la barra lateral no persisten entre sesiones en R0 (solo en memoria); el esquema de settings persiste `theme|lang|mode`. Persistirlos exige una migración nueva — fuera del alcance de esta revisión (decisión R0-UX-D4).
- Ancho mínimo efectivo: `minWidth` de Electron = 500 DIP; la medición real vía Win32 dio 499 px (redondeo de MoveWindow a dpr 1.75). Dentro del rango solicitado (480–520).
- Validación en una sola pantalla (2195×1235 DIP @175 %); 1920/1366 compatibles. Alturas según área de trabajo (~854–860 DIP).
- El arnés de validación es un script temporal fuera del repo; no forma parte del tooling del repo (la regresión continua la cubren unitarias + e2e).
- Las capturas no fueron inspeccionadas visualmente por este agente (no puede leer imágenes); la verificación fue programática. Revisión visual pendiente en la prueba manual de Chris.
- El tema «Sistema» sigue al SO (en la máquina de pruebas resuelve a claro).
- Los eventos de puntero del arnés son sintéticos vía CDP; el comportamiento del separador con puntero real queda cubierto por la lógica compartida (`pointerdown/move/up` con captura) y la prueba manual.

## Pendiente / propuestas

- Aprobación definitiva de R0 por Chris tras la prueba manual con el instalador regenerado.
- Propuesta (no iniciada): persistir ancho/plegado de la barra lateral con una migración de settings en una etapa futura (R1+), cuando el esquema de settings crezca.
- Propuesta (no iniciada): icono de app/instalador propio y poda de prebuilds no-win32-x64 (diferidos desde R0.6 a la etapa de distribución).