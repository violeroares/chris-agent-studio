# R0-UX.2 — Apariencia, tipografía, zoom y persistencia (posterior a R0-UX)

Fecha: 2026-12-10. Contexto: segunda revisión de diseño/usabilidad solicitada por Chris tras R0-UX y antes de la aprobación definitiva de R0. Frentes: barra superior integrada y contextual, persistencia de preferencias de apariencia (tipografía, zoom, ancho de conversación, movimiento, contraste, código), ampliación de Settings → Apariencia, investigación del «borde verde» reportado y validación en la app real con instalador regenerado.

Restricciones respetadas: sin R1; sin modificar la arquitectura aprobada; sin tocar ninguna copia del núcleo experimental; sin commits/pushes/tags/releases; sin instalar herramientas del sistema; arquitectura, seguridad y contratos existentes intactos; `docs/diseno/` solo lectura — las decisiones nuevas se registran aquí como **revisión posterior al prototipo V2.2** (mismo criterio que R0-UX); `DESIGN-SYSTEM.md` no se modifica.

## Decisiones R0-UX.2 (revisión posterior al prototipo V2.2)

| ID | Decisión | Notas |
|---|---|---|
| R0-UX.2-D1 | Barra superior integrada y contextual (`TopBar.tsx` sustituye a `Header.tsx`) | 46 px, transparente: sin franja propia, sin borde inferior, sin marca de la app. Sigue siendo región de arrastre de la ventana y anfitrión de los controles nativos (`titleBarOverlay`, arriba a la derecha). Ranura `context` para contenido específico de pantalla (título de conversación, proyecto, panel de contexto…): vacía en R0-UX.2 — las pantallas generales no añaden controles ficticios. Controles de navegación y selector de modos compacto solo cuando la barra lateral está en riel/oculta/superpuesta. |
| R0-UX.2-D2 | Preferencias de apariencia persistidas sin migración SQL | La tabla `settings` es genérica por clave: se añaden 10 claves nuevas (`uiFont`, `responseFont`, `zoom`, `chatWidth`, `motion`, `contrast`, `codeFont`, `codeFontSize`, `sidebarWidth`, `sidebarCollapsed`) a las 3 existentes (`theme`, `lang`, `mode`) = 13. Bases de datos antiguas devuelven `null` y el renderer aplica los defaults documentados (`@cas/ui` `APPEARANCE_DEFAULTS`). Verificado con una DB escrita por el build anterior (tema `dark`): el build nuevo abre la misma DB, conserva el tema, las claves nuevas quedan `null` y los defaults se aplican (test de paridad legacy en `@cas/persistence` + arnés). |
| R0-UX.2-D3 | Zoom de aplicación 80–150 % con presets y atajos | Presets `ZOOM_LEVELS` en el contrato: 80/90/100/110/125/150 % (default 100). Atajos Ctrl+= / Ctrl+- recorren presets con clamp y Ctrl+0 restablece 100. Nuevo canal IPC `cas:window-set-zoom` + `casWindow.setZoom(percent)` en el preload; `main` revalida contra el esquema del protocolo (`resolveZoomFactor`, testeado) y aplica `webContents.setZoomFactor`. El valor persistido se re-aplica en el arranque. → **ADR-039**. Los controles nativos de `titleBarOverlay` los dibuja Windows: no se ven afectados. |
| R0-UX.2-D4 | Tipografía centralizada con fuentes del sistema | Stacks en `@cas/ui` como única fuente de verdad: `UI_FONT_STACKS` (default/system/serif — solo fuentes del sistema, sin webfonts) y `CODE_FONT_STACKS` (default/system/consolas). `applyAppearance` escribe las variables `--f-ui` / `--f-response` / `--f-code` / `--code-size` (default 13 px) en el documento; `styles.css` las consume (cuerpo `var(--f-ui)`; bloque de código `var(--f-code)`/`var(--code-size)`). |
| R0-UX.2-D5 | Settings → Apariencia ampliada en 3 grupos + restablecer | **General**: tema, fuente de interfaz, fuente de respuesta*, zoom (select nativo con los 6 presets), ancho de conversación*. **Accesibilidad**: movimiento, contraste. **Código**: fuente de código, tamaño de código (11–20 px, select nativo), preview tipográfico. Botón «Restablecer apariencia» (vuelve a `APPEARANCE_DEFAULTS` y persiste). Notas honestas en UI: *fuente de respuesta y ancho de conversación «Se aplicará cuando existan conversaciones (R1)»; código «Se aplicará en la interfaz del modo Code (R9)» — se persisten ya, su efecto visual llega en esas etapas. |
| R0-UX.2-D6 | Movimiento y contraste como preferencias persistidas | `motion`: system/normal/reduced → atributo `data-motion` + reglas CSS (`prefers-reduced-motion` del SO o reducido explícito). `contrast`: system/normal/high → `HIGH_CONTRAST_OVERRIDES` por esquema aplicado vía `paletteWithContrast` (inks y líneas reforzados; verificado en harness: light `#55574F`, dark `#4C4E47`) + atributo `data-contrast`. |
| R0-UX.2-D7 | Ancho y plegado de la barra lateral persistidos | Resuelve la limitación registrada en R0-UX-D4: `sidebarWidth` (200–420, default 264) y `sidebarCollapsed` (boolean) se persisten al alternar, al soltar el arrastre del separador y tras teclado ±16; doble clic restablece 264. Se aplican en el arranque. |
| R0-UX.2-D8 | Investigación del «borde verde» reportado: es el anillo de foco por teclado | Escaneo programático de estilos computados + inspección de estados vía CDP en la app real: en reposo no hay bordes/outlines de acento persistentes; un clic real de ratón deja `:focus-visible = false` (sin anillo); Tab muestra el anillo de foco `focus-visible` de 2 px en acento (diseño de accesibilidad de R0-UX-D7 — se conserva); el ítem de navegación seleccionado (`aria-current`) usa el lavado neutro `--sel`, sin borde ni outline. Conclusión: el borde verde observado corresponde al anillo de foco por teclado, no a un artefacto de selección. Sin cambio de estilos necesario. |
| R0-UX.2-D9 | Validación en la app real: arnés CDP temporal + 13 capturas | Arnés fuera del repo (`%TEMP%\opencode\cas-ux2-validate.mjs`) sobre el build empaquetado: compatibilidad con DB legacy + apariencia/zoom/barra lateral en la app real, 29/29 checks. Lecciones registradas: `devicePixelRatio` incluye el factor de zoom de página (el dpr del SO se captura una sola vez, en el arranque a 100 %); el rect de `MoveWindow` en píxeles físicos no equivale 1:1 a px CSS (~13 px de marco) → las expectativas de zoom usan ratios contra una baseline medida. |
| R0-UX.2-D10 | Instalador NSIS regenerado con el código R0-UX.2 | `Chris Agent Studio Setup 0.0.1.exe` sin firma (`CAS_SIGN=0`); el build anterior se conservó como copia de seguridad fuera del repo para las comprobaciones de DB legacy. Fuses y verificación empaquetada re-ejecutados sobre el build nuevo. |

## Implementación por área

1. **Contrato** — `packages/protocol/src/methods.ts`: 13 claves en `settingsKeySchema`, esquemas de valor (`zoomSchema` literal union, `uiFontSchema`, `codeFontSchema`, `chatWidthSchema`, `motionSchema`, `contrastSchema`, `codeFontSizeSchema` 11–20, `sidebarWidthSchema` 200–420, `sidebarCollapsedSchema`), `ZOOM_LEVELS`; validación cruzada clave→valor en `settingsSetParamsSchema`. Pruebas en `methods.test.ts`.
2. **Persistencia** — `packages/persistence`: la tabla genérica por clave no requiere migración (comentario documentado); test legacy (`settings-repository.test.ts`): DB con esquema anterior → claves nuevas `null`, sin errores.
3. **Tokens y i18n** — `packages/ui/src/tokens.ts`: `UI_FONT_STACKS`, `CODE_FONT_STACKS`, `CHAT_WIDTHS`, `HIGH_CONTRAST_OVERRIDES`, `paletteWithContrast`, `APPEARANCE_DEFAULTS`, `--ink2s` (texto secundario reforzado); `i18n.ts`: claves es/en de los nuevos controles (textos de UI solo en i18n).
4. **Main/preload** — `apps/desktop/src/main/zoom.ts` (`resolveZoomFactor`, testeado contra los presets documentados) + handler `cas:window-set-zoom` en `main/index.ts`; `preload/index.ts`: `casWindow.setZoom` (segunda función de la superficie mínima; `casBridge` intacto).
5. **Renderer** — nueva `appearance.ts` (`applyAppearance` como único escritor del documento: paleta + overrides de contraste, variables de fuente, atributos `data-motion`/`data-contrast`/`data-theme`, clases `t-light`/`t-dark` y sincronización del chrome nativo; `stepZoom`; `appearanceCssVariables`; `APPEARANCE_PREFS_DEFAULTS`); `App.tsx`: arranque carga las 13 claves con `safeParse` por clave y fallback a defaults, efecto de zoom (`casWindow.setZoom`), atajos Ctrl+=/-/0, persistencia de barra lateral (toggle directo, cierre del arrastre con valores del closure, teclado ±16, doble clic → 264); `TopBar.tsx` (sustituye a `Header.tsx`, borrado); `SettingsPage.tsx` reescrito (3 grupos, selects nativos, segmentos, preview, reset); `styles.css` (variables de fuente en `:root`, `.tb` transparente sin borde, `.brand` eliminado, `.sel`, `.btn`/`.btn.sec`, `.preview`, `.set-group*`, `.set-actions`, reglas de movimiento, `--ink2s`).
6. **Pruebas** — unit: protocol, tokens, settings-repository (legacy), `appearance.test.tsx`, `TopBar.test.tsx`, `SettingsPage.test.tsx` (11 tests), `zoom.test.ts`; e2e: 8 tests, incluido «R0-UX.2 appearance and sidebar preferences persist through the core host and an app restart» (zoom/tamaño de código/plegado persisten tras reinicio real; restaura defaults al final).

## Evidencia (hecho verificado, 2026-12-10)

| Prueba | Resultado |
|---|---|
| `pnpm check` (lint + typecheck + deps + licencias + unit) | PASS: EXIT 0 — 150 passed / 1 skipped (23 archivos); deps 0 violaciones (62 módulos, 97 dependencias); 254 licencias, 0 no permitidas |
| `pnpm format:check` | PASS: EXIT 0 |
| `pnpm build` (main + preload + core-host + renderer) | PASS: EXIT 0 |
| `pnpm test:e2e` | PASS: 8 passed — incluye persistencia de preferencias R0-UX.2 tras reinicio |
| Arnés CDP sobre la app empaquetada real (`win-unpacked`, fuera del repo) | PASS: 29/29 checks (detalle abajo) |
| `corepack pnpm package:win` | PASS: `Chris Agent Studio Setup 0.0.1.exe` regenerado con el código R0-UX.2 |
| `verify:fuses` | PASS: 6/6 |
| `verify:packaged` | PASS: 10/10 |

### Detalle del arnés CDP (29/29)

- **Fase A — compatibilidad con DB legacy**: el build anterior (R0-UX) escribe `theme=dark` en una DB temporal; el build nuevo arranca sobre la misma DB con `--user-data-dir`: conserva el tema oscuro, las 10 claves nuevas quedan `null`, se aplican los defaults documentados; el build nuevo escribe `zoom=110` y lo re-aplica en un reinicio posterior.
- **Fase B — apariencia en la app real**: barra superior integrada 46 px transparente (sin franja/borde/marca); Settings con los 3 grupos en es; selección de fuente de interfaz y preview tipográfico a 16 px; tamaño de código aplicado (`--code-size`); contraste alto (light `#55574F` / dark `#4C4E47` en inks y líneas); movimiento reducido vs normal (transiciones); zoom 125 % medido como `baseline/1.25` sobre métricas DOM y persistido tras recarga; atajos Ctrl+0 / Ctrl+= / Ctrl+- (presets con clamp); barra lateral: teclado +32 px → 296 px, plegado persistido tras **reinicio real** del proceso, doble clic → 264 px; restablecer apariencia → defaults (y persistencia); etiquetas en inglés («Reset appearance», «125%») vía `lang=en` + recarga; tema oscuro en toda la app.
- **Investigación del borde verde** (parte de los checks): escaneo de outlines/bordes de acento en reposo → 0 persistentes; clic real de ratón en ítem de nav → `:focus-visible=false`, sin anillo; Tab → anillo de foco de acento visible (por diseño, accesibilidad); ítem seleccionado → lavado neutro `--sel`, sin borde. Conclusión registrada en R0-UX.2-D8.

## Capturas reales (índice)

`docs/desarrollo/capturas-r0-ux-2/` — 13 PNG capturados de la app empaquetada real (`Page.captureScreenshot`). Nota: este agente no puede inspeccionar imágenes; la geometría, los estados y los estilos se verificaron programáticamente (métricas DOM y estilos computados vía CDP). La revisión visual queda para la prueba manual de Chris.

| Archivo | Contenido |
|---|---|
| 01-legacy-db-opens-on-new-build | DB escrita por el build R0-UX abierta por el build nuevo: tema conservado, defaults en claves nuevas |
| 02-home-light-es-1280 | Bienvenida, claro, es, ventana 1280 px: barra superior integrada sin franja ni marca |
| 03-settings-es-light | Settings → Apariencia (claro, es): grupos General/Accesibilidad/Código |
| 04-settings-code-group-es | Grupo Código: fuente, tamaño (select), preview tipográfico, nota R9 |
| 05-settings-high-contrast-es | Contraste alto activado (inks/líneas reforzados) |
| 06-zoom-125-home-es | Zoom 125 % en la bienvenida (persistido tras recarga) |
| 07-sidebar-rail-persist-es | Barra lateral en riel (plegado persistido tras reinicio real) |
| 08-nav-after-mouse-click-es | Clic real de ratón en ítem de navegación: sin anillo de foco |
| 09-focus-ring-tab-es | Foco por teclado (Tab): anillo `focus-visible` de acento (por diseño) |
| 10-settings-en-light | Settings en inglés («Reset appearance», «125%») |
| 11-settings-dark-es | Settings en tema oscuro |
| 12-home-dark-es | Bienvenida en oscuro |
| 13-home-light-es-final | Bienvenida en claro tras restaurar las preferencias por defecto |

## Limitaciones registradas

- `responseFont` y `chatWidth` se persisten pero su efecto visual llega en R1 (cuando existan conversaciones); `codeFont`/`codeFontSize` en R9 (modo Code). En R0-UX.2 se persisten, se previsualizan (tipo de código) y se anota honestamente en la UI.
- El zoom escala el `webContents` (toda la UI de la app); los controles nativos de ventana (`titleBarOverlay`) los dibuja Windows y permanecen sin escala.
- La conclusión sobre el «borde verde» es programática (estilos computados + estado `:focus-visible` + escaneo de acentos); la confirmación visual pixel a pixel queda para la prueba manual de Chris.
- `devicePixelRatio` del renderer incluye el factor de zoom de página: el arnés captura el dpr del SO una sola vez (arranque a 100 %) y compara con ratios de baseline; mediciones de zoom posteriores no deben releer el dpr.
- Validación en una sola pantalla (2195×1235 DIP @175 %); el arnés usa `MoveWindow` Win32 (Electron no expone `Browser.setWindowBounds` por CDP).
- El arnés de validación es un script temporal fuera del repo; la regresión continua la cubren unitarias + e2e del repo.
- Las capturas no fueron inspeccionadas visualmente por este agente (verificación programática); revisión visual pendiente en la prueba manual de Chris.

## Pendiente / propuestas

- Aprobación definitiva de R0 por Chris tras la prueba manual con el instalador regenerado.
- R1: aplicar `responseFont`/`chatWidth` en la UI de conversaciones (contratos ya persistidos).
- R9: aplicar `codeFont`/`codeFontSize` en la interfaz del modo Code.
- Propuesta (no iniciada, diferida desde R0): icono de app/instalador propio y poda de prebuilds no-win32-x64 (etapa de distribución).