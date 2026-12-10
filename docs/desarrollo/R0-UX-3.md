# R0-UX.3 — Configuración como modal (posterior a R0-UX.2)

Fecha: 2026-12-10. Contexto: tercera y última revisión estructural de Configuración, autorizada por Chris tras una revisión manual satisfactoria de R0-UX.2 y previa a la aprobación definitiva de R0. Alcance: transformar la pantalla de Configuración en un modal amplio, centrado y superpuesto a la aplicación, con arquitectura extensible de categorías, sin crear una segunda ventana de Electron.

Restricciones respetadas: sin R1; sin modificar la arquitectura aprobada; sin tocar ninguna copia del núcleo experimental; sin commits/pushes/tags/releases; sin modificar otras áreas de la interfaz; el resto de la UI actual se conserva intacta. Excepción documentada de esta etapa (autorización explícita de Chris): se actualizó la documentación vigente del Design System (`docs/diseno/DESIGN-SYSTEM.md`, nueva sección 15) consolidando las decisiones de R0-UX, R0-UX.2 y R0-UX.3; los prototipos históricos `prototipos/claude-v1.html` y `prototipos/claude-v2.html` y el resto de los archivos de diseño (NAVEGACION.md, CHANGELOG-V2.md, IDENTIDAD-VISUAL.md, referencias/) quedan **sin modificar** (mtimes originales verificados).

## Decisiones R0-UX.3 (revisión posterior al prototipo V2.2)

| ID | Decisión | Notas |
|---|---|---|
| R0-UX.3-D1 | Configuración como modal dentro del renderer existente (`SettingsModal.tsx` sustituye a la pantalla `SettingsPage.tsx`, borrada) | Sin segunda `BrowserWindow`. Se abre únicamente desde el acceso de configuración del perfil inferior de la sidebar (`nav-settings`). `settings` deja de ser una ruta de navegación: eliminada del union `Route` y de `NAV_MORE`; sin entrada permanente en la navegación principal ni en el menú «Más». El modal superpone sin navegar: la pantalla, el modo y el proyecto abiertos se conservan intactos detrás (verificado en Chat, Work y Code). Referencia organizativa: la configuración por categorías de Claude Desktop, sin copiar su identidad visual (tokens, fuentes e iconos propios de la app). |
| R0-UX.3-D2 | Estructura del modal y apilado | Encabezado propio (título «Configuración» + botón de cierre), barra lateral interna de categorías (`role=tablist`), área de contenido a la derecha con desplazamiento vertical independiente (`overflow-y: auto`), dimensiones adaptables (`min(920px, 100% − 48px)` de ancho; `min(680px, 100% − 48px)` de alto; `padding: 24px`). Fondo de la app atenuado en dos capas: scrim `rgba(20,20,18,.3)` (z 40) + atenuación por `filter: brightness(.82)` sobre las franjas elevadas. Apilado verificado por estilos computados: scrim 40 → top bar y sidebar (frontera de arrastre) 42 → wrapper del modal 44 (`pointer-events: none`; el diálogo `auto`). La clase `.app.set-open` inerte el cuerpo de la sidebar (nav, lista, perfil y controles de la cabecera) y los botones/segmentos de la top bar: sin interacciones accidentales tras el modal; las regiones de arrastre siguen funcionales. |
| R0-UX.3-D3 | Foco, Escape y teclado | `role="dialog"` + `aria-modal="true"` + `aria-labelledby`; al abrir el foco entra al diálogo; Escape o el botón de cierre cierran; el foco se restaura al elemento que abrió el modal (capturado al montar). Trampa de foco con Envío/Shift+Tab que envuelven en los bordes (verificado en la app real con eventos de teclado reales vía CDP). La tablist de categorías navega con flechas. Los atajos de aplicación (Ctrl+B, Ctrl+=/-/0, Ctrl+Shift+L) quedan inertos mientras el modal está abierto (guarda `settingsOpen` en el efecto de atajos de `App.tsx`). |
| R0-UX.3-D4 | Arquitectura extensible de categorías | Nuevo registro `settingsCategories.ts`: `SettingsCategory` (`id`, `labelKey`, `icon`, `hasContent`) + `SETTINGS_CATEGORIES` + `visibleSettingsCategories()` (filtra por contenido real). En esta etapa solo se lista «Apariencia» (contenido real desde el primer momento); sin categorías ficticias. La estructura permite incorporar después General, Proveedores y modelos, Agentes y motores, Contexto y memoria, Herramientas y permisos, Notificaciones, Almacenamiento, Aplicación de escritorio y Acerca de sin cambios estructurales (cada una añade su componente de contenido y su entrada al registro). |
| R0-UX.3-D5 | Preferencias en secciones y filas, sin duplicar el sistema | Se reutiliza íntegro el sistema de apariencia de R0-UX.2 (mismas 13 claves de settings, misma persistencia, mismos defaults `APPEARANCE_DEFAULTS`, mismas traducciones, mismo `applyAppearance`). Organización nueva: secciones General / Accesibilidad / Código + restablecer; filas con nombre y descripción a la izquierda (descripciones en `--ink2s`) y control alineado a la derecha; separadores horizontales sutiles (`--line2`); espaciado con tokens. Se conservan todas las opciones, notas honestas (respuesta/ancho → R1; código → R9) y el botón «Restablecer apariencia». |
| R0-UX.3-D6 | Responsive con zoom elevado verificado | Ventanas amplias: dos columnas (nav interna de 168 px + contenido). El diálogo lleva `container-type: inline-size`; por debajo de 620 px (container query) la nav interna se oculta y aparece un `<select>` de categorías. No se fuerza ningún ancho mínimo mayor al actual de la ventana (500 px DIP). Verificación en la app real: zoom 150 % en ventana 1280 px → el modal entra completo sin desborde; ventana 500 px con zoom 150 % (333 px CSS) → modo selector, sin desborde horizontal. Dos correctivos surgidos del arnés y aplicados en esta etapa: `.set-row-control .seg` admite `flex-shrink: 1` + `flex-wrap: wrap` (la base `.seg` es `flex-shrink: 0` y desbordaba 34 px el panel) y `.preview` pasa a `min-width: min(240px, 100%)`. |
| R0-UX.3-D7 | Regiones de arrastre y controles nativos funcionales | La cabecera del modal (`.set-head`) es región de arrastre (`-webkit-app-region: drag`) y el botón de cierre `no-drag`. Con el modal abierto, la top bar y la cabecera de la sidebar siguen siendo arrastrables (verificado: `webkitAppRegion=drag` en las tres; botones `no-drag` e inertes). Los controles nativos de Windows (`titleBarOverlay`) no se ven afectados: la ranura `.wc-spacer` se conserva y Windows los dibuja por encima de cualquier capa del renderer. |
| R0-UX.3-D8 | Validación en la app real: arnés CDP temporal + 11 capturas | Arnés fuera del repo (`%TEMP%\opencode\cas-ux3-validate.mjs`) sobre el build empaquetado nuevo: 41/41 checks (detalle abajo). Regresión continua: e2e nuevo «R0-UX.3: the settings modal opens from Chat, Work and Code, preserves the screen and restores focus» (9/9 e2e) + unitarias (SettingsModal 16, settingsCategories 3, Sidebar 11, PlaceholderPage 3). Lecciones del arnés anterior reutilizadas: `devicePixelRatio` incluye el factor de zoom (dpr del SO capturado una sola vez a 100 %); clicks programáticos no enfocan el botón → el arnés enfoca el opener antes de clickear para replicar el click real. |
| R0-UX.3-D9 | Instalador NSIS 0.0.1 regenerado + verificaciones de cierre | `Chris Agent Studio Setup 0.0.1.exe` sin firma (`CAS_SIGN=0`) con el código R0-UX.3. `verify:fuses` 6/6; `verify:packaged` 10/10; `pnpm install --frozen-lockfile` (lockfile al día + políticas de supply chain OK). |

Sin ADR nuevo: R0-UX.3 no añade canales IPC ni toca contratos (el modal es puramente renderer; el zoom y el chrome nativo siguen en ADR-038/ADR-039). Las decisiones estructurales de UI quedan registradas aquí y en la consolidación de `docs/diseno/DESIGN-SYSTEM.md` §15.

## Implementación por área

1. **Renderer — estructura** — nuevo `settingsCategories.ts` (registro de categorías) y `components/SettingsModal.tsx` (scrim, header drag, tablist interna, panel scrollable, filas de preferencias, selector de categorías estrecho, trampa de foco, Escape, restauración). Borrados `components/SettingsPage.tsx` y su test. `routes.ts`: `'settings'` eliminado de `Route` y `NAV_MORE`. `App.tsx`: estado `settingsOpen`, `openSettings`/`closeSettings`, clase `.app.set-open`, guarda de atajos, render del modal entre el scrim de la sidebar y la status bar. `Sidebar.tsx`: `nav-settings` pasa a `aria-haspopup="dialog"` + `onClick` (prop `onOpenSettings`); sin ítem de configuración en la navegación principal.
2. **Estilos** — `styles.css`: bloque R0-UX.3 (`.set-scrim`, `.set-modal`, `.set-dialog` + `dlgIn`, `.set-head`, `.set-title`, `.set-close`, `.set-body`, `.set-nav`, `.set-cat`, `.set-cat-select-row`, `.set-panel`, `.set-cat-title`, `.set-section`, `.set-section-title`, `.set-row*`, `@container (max-width: 620px)`, reglas `.app.set-open` de apilado/atenuación/inercia, `webkit-app-region` del header del modal, movimiento reducido para `.set-cat`/`.set-scrim`/`.set-dialog`, correctivos D6). Las reglas `.tb`/`.sb-head` de arrastre y `.wc-spacer` se conservan.
3. **i18n** — `packages/ui/src/i18n.ts`: 10 claves nuevas es/en (`closeSettings`, `settingsNav`, `descTheme`, `descUiFont`, `descZoom`, `descMotion`, `descContrast`, `descCodeSize`, `descPreview`, `descReset`); el resto de las claves de apariencia existentes se reutilizan sin cambios.
4. **Pruebas** — `SettingsModal.test.tsx` (16: cromo del diálogo, categorías, secciones/filas, cierre por botón y Escape, foco al montar y restauración, trampa de foco, tema ×2, fuentes y nota R1, zoom presets, ancho de conversación, movimiento/contraste, fuente/tamaño de código + preview + nota R9, restablecer), `settingsCategories.test.ts` (3), `Sidebar.test.tsx` (11: incluye apertura del modal desde el pie), `PlaceholderPage.test.tsx` (3). e2e: pruebas de tema y de apariencia R0-UX.2 adaptadas al flujo de modal + test nuevo de R0-UX.3.
5. **Documentación** — este archivo; `R0-PROGRESO.md` (sección R0-UX.3, estado global, histórico de pruebas, próxima acción, criterio 4); consolidación en `docs/diseno/DESIGN-SYSTEM.md` §15 (autorizada por Chris en esta etapa; prototipos intactos). `NAVEGACION.md` describe el prototipo V2 (registro histórico) y no se modifica: la navegación vigente de la app queda documentada en DESIGN-SYSTEM §15.

## Evidencia (hecho verificado, 2026-12-10)

| Prueba | Resultado |
|---|---|
| `pnpm check` (lint + typecheck + deps + licencias + unit) | PASS: EXIT 0 — 158 passed / 1 skipped (24 archivos); deps 0 violaciones (63 módulos, 100 dependencias); 254 licencias, 0 no permitidas |
| `pnpm format:check` | PASS: EXIT 0 |
| `pnpm build` (paquetes + main + preload + core-host + renderer) | PASS: EXIT 0 |
| `pnpm test:e2e` | PASS: 9 passed — incluye «R0-UX.3: the settings modal opens from Chat, Work and Code, preserves the screen and restores focus» |
| Arnés CDP sobre la app empaquetada real (`win-unpacked`, fuera del repo) | PASS: 41/41 checks (detalle abajo) |
| `corepack pnpm package:win` | PASS: `Chris Agent Studio Setup 0.0.1.exe` regenerado con el código R0-UX.3 (sin firma) |
| `verify:fuses` | PASS: 6/6 |
| `verify:packaged` | PASS: 10/10 (arranque, `app.info`, tema vía modal t-light→t-dark, SQLite 4096 bytes, persistencia tras reinicio, memoria, árbol 5→0, asar sin caniuse-lite, `.node` unpacked, renderer presente) |
| `pnpm install --frozen-lockfile` | PASS: lockfile al día; políticas de supply chain OK |

### Detalle del arnés CDP (41/41)

- **Ruta de apertura**: configuración ausente del menú «Más»; acceso presente en el perfil inferior de la sidebar; bienvenida visible como baseline.
- **Modal y foco**: apertura desde el pie; encabezado (título «Configuración», «Cerrar», `role=dialog`, `aria-modal`, scrim, categoría «Apariencia», pantalla conservada debajo); foco al diálogo al abrir; Escape cierra y restaura el foco a `nav-settings`; botón de cierre cierra y restaura; Tab del diálogo entra al botón de cierre; orden continúa a la tab de categoría; Tab desde el último control envuelve al primero; Shift+Tab desde el primero envuelve al último (eventos de teclado reales vía `Input.dispatchKeyEvent`).
- **Bloqueo del fondo y arrastre**: apilado scrim 40 / top bar 42 / sidebar 42 / modal 44; clase `set-open` + `filter: brightness(0.82)` en ambas franjas; wrapper `pointer-events: none` y diálogo `auto`; nav, perfil y controles de la cabecera de la sidebar inertes (`pointer-events: none`) conservando la cabecera como región de arrastre; `webkitAppRegion=drag` en top bar, cabecera de sidebar y cabecera del modal; botón de cierre `no-drag`; hit-testing: top bar alcanzable, scrim bloquea los laterales, cuerpo de la sidebar inerte; ranura de controles nativos presente; Ctrl+B, Ctrl+= y Ctrl+Shift+L inertes con el modal abierto.
- **Modos**: modal sobre Work y sobre Code conserva subtítulo y modo (pantalla debajo intacta); cierre restaura.
- **Apariencia y persistencia**: tema oscuro aplicado en vivo y persistido (`settings.get`); «Sistema» resuelve a un esquema concreto; zoom 125 + tamaño de código 16 + movimiento reducido + contraste alto persistidos; «Restablecer apariencia» devuelve los defaults documentados (tema, zoom, tamaño de código, movimiento, contraste) y refleja el select en 100.
- **Zoom elevado y ventana estrecha**: zoom 150 % en ventana 1280 px → diálogo 805×486 completo dentro de la ventana, panel sin desborde horizontal; ventana 500 px con zoom 150 % (333 px CSS) → nav interna oculta, `<select>` de categorías visible, diálogo 285 px sin desborde (tras los correctivos D6); ventana 500 px con zoom 100 % → diálogo 451×646 dentro de la ventana; al restaurar 1280×800 la sidebar vuelve a «abierta».
- **Reinicio real**: fuente de interfaz serif + zoom 110 % persistidos antes de reiniciar; tras reinicio los controles reflejan los valores y `--f-ui` aplica el stack serif (Sitka…); restablecer a defaults verificado.
- **Idioma**: `lang=en` + reinicio → modal en inglés (título «Settings», «Close», «Appearance», descripciones, secciones General/Accessibility/Code); `lang=auto` + reinicio → estado final limpio en español, tema claro, zoom 100.

## Capturas reales (índice)

`docs/desarrollo/capturas-r0-ux-3/` — 11 PNG capturados de la app empaquetada real (`Page.captureScreenshot`, dpr 1.75). Nota: este agente no puede inspeccionar imágenes; la geometría, los estados y los estilos se verificaron programáticamente (métricas DOM, estilos computados y hit-testing vía CDP). La revisión visual queda para la prueba manual de Chris.

| Archivo | Contenido |
|---|---|
| 01-home-es-light | Baseline: bienvenida en Chat, claro, es, ventana 1280 px |
| 02-modal-es-light-chat | Modal de Configuración abierto sobre Chat: fondo atenuado, dos columnas, filas con descripciones |
| 03-modal-es-light-code | Modal sobre el modo Code (la pantalla anterior se conserva) |
| 04-modal-es-dark | Modal en tema oscuro |
| 05-modal-es-contrast-high | Modal con contraste alto y movimiento reducido |
| 06-modal-es-zoom150 | Modal con zoom de aplicación al 150 % (ventana 1280 px) |
| 07-modal-es-zoom150-narrow500 | Ventana 500 px con zoom 150 %: selector de categorías en lugar de la nav interna, sin desborde |
| 08-modal-es-narrow500 | Ventana 500 px con zoom 100 %: modo selector |
| 09-modal-es-persisted | Tras reinicio real: fuente serif + zoom 110 % reflejados en los controles |
| 10-modal-en | Modal en inglés tras reinicio (`lang=en`) |
| 11-modal-es-final | Estado final limpio: es, claro, defaults |

## Limitaciones registradas

- Las capturas no fueron inspeccionadas visualmente por este agente (verificación programática vía CDP); la revisión visual queda para la prueba manual de Chris.
- El arnés de validación es un script temporal fuera del repo; la regresión continua la cubren las unitarias y el e2e del repo.
- Validación en una sola pantalla (2195×1235 DIP @175 %); los redimensionamientos usan Win32 `MoveWindow` (Electron no expone `Browser.setWindowBounds` por CDP).
- Los eventos de puntero/teclado del arnés son sintéticos vía CDP (`el.click()`, `Input.dispatchKeyEvent`); el arnés enfoca el opener antes de clickear para replicar el foco del click real.
- Ventana 500 px + zoom 150 % es el caso extremo (333 px CSS): los segmentos de preferencias se ajustan en dos líneas (D6); el resto de los casos verificados no requiere ajuste.
- El `<select>` de categorías en modo estrecho es el control nativo del sistema (coherente con los selects de apariencia ya adoptados); su aspecto no es modificable desde CSS más allá de fuente/color/borde.
- `NAVEGACION.md`, `CHANGELOG-V2.md` e `IDENTIDAD-VISUAL.md` describen el prototipo V2/V2.2 y se conservan como registro histórico; la navegación y los componentes vigentes de la app están consolidados en `DESIGN-SYSTEM.md` §15.

## Pendiente / propuestas

- Aprobación definitiva de R0 por Chris tras la prueba manual con el instalador regenerado (código R0-UX.3).
- Categorías futuras de Configuración (General, Proveedores y modelos, Agentes y motores, Contexto y memoria, Herramientas y permisos, Notificaciones, Almacenamiento, Aplicación de escritorio, Acerca de): la estructura está lista (D4); su contenido llegará en las etapas que les correspondan — no iniciadas.
- R1: aplicar `responseFont`/`chatWidth` en la UI de conversaciones (contratos ya persistidos). R9: aplicar `codeFont`/`codeFontSize` en la interfaz del modo Code.
- Propuesta (no iniciada, diferida desde R0): icono de app/instalador propio y poda de prebuilds no-win32-x64 (etapa de distribución).