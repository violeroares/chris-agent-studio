# Verificación de consistencia — Prototipo V2.3 frente a DESIGN-SYSTEM.md

Fecha: 10 dic 2026.

**Qué se compara.**
- El prototipo `prototipos/claude-v2.3.html`.
- `DESIGN-SYSTEM.md`, en la versión vigente del equipo: sha256 321b44be…, que incluye §15.
- Los estilos y componentes reales del renderer de R0, leídos sin modificarlos: `styles.css`, `TopBar.tsx`, `Sidebar.tsx`, `ModeSelector.tsx`, `SettingsModal.tsx`, `Illustrations.tsx`, `PlaceholderPage.tsx`, `Home.tsx`, `icons.tsx`, `routes.ts`, `settingsCategories.ts`, `appearance.ts`, `packages/ui/src/tokens.ts` y `packages/ui/src/i18n.ts`.

**Qué se actualizó.** En el cierre se agregó a `DESIGN-SYSTEM.md` la §15.5 con las decisiones de Chris; las §15.1–15.4 no se modificaron.

Leyenda: ✓ consistente · ≈ adaptación del prototipo (justificada) · ⚠ punto abierto.

| # | Tema | Referencia | V2.3 | Resultado |
|---|---|---|---|---|
| 1 | Tokens de color claro/oscuro | §1, `tokens.ts` | Mismos valores (bg, side, line, line2, ink, ink2, ink2s, ink3, acc, hover, press, sel, ill-fill, ill-ink, shadow) | ✓ |
| 2 | Contraste aumentado | §15.2, `HIGH_CONTRAST_OVERRIDES` | Mismos valores en claro y oscuro; «Seguir sistema» usa `prefers-contrast: more` | ✓ |
| 3 | Tipografía | §1, §15.2 | Serif del sistema en títulos, Segoe UI en la interfaz y Cascadia en el código; variables `--f-ui`, `--f-response`, `--f-code` y `--code-size`; pilas de fuentes de `UI_FONT_STACKS` y `CODE_FONT_STACKS` | ✓ |
| 4 | Iconos funcionales | §2, `icons.tsx` | Grilla de 24, trazo de 1,6, sin relleno; 20 px en el header y en los controles de navegación; 18 px en el selector de modo | ✓ |
| 5 | Ilustraciones de estados vacíos | §15.1, `Illustrations.tsx` | Las 8 originales con trazados idénticos (24/24 `d` comparados); 96 px, 80 px con contenedor ≤ 480 px; tokens `--ill-ink`, `--ill-fill`, `--acc` y `--on-acc`; distintas de los iconos funcionales | ✓ |
| 6 | Ilustraciones sin equivalente en R0 (seguridad y búsqueda) | §15.1 | Dibujo de V2 conservado, sin el filtro irregular, con los mismos tokens | ≈ |
| 7 | Logo de bienvenida | §15.1, §15.5, `styles.css` | 104 px; reglas y orden idénticos a R0 (contenedor 760 → 88, contenedor 560 → 72, alto 720 → 88, alto 560 → 72; las de alto prevalecen); SVG intacto | ✓ |
| 8 | Selector de modo compacto | §15.1, `ModeSelector.tsx` | Solo iconos; botones de 30 px; `aria-pressed`; nombre accesible y tooltip; icono activo en acento; sin borde | ✓ |
| 9 | Ubicación del selector | §15.1, §15.4, `TopBar.tsx` | En la barra lateral cuando está abierta o superpuesta; en el header cuando está en riel u oculta | ✓ (como `TopBar.tsx`; §15.1 menciona también la superpuesta) |
| 10 | Barra superior | §15.2, §15.4 | 46 px, transparente, sin borde y sin marca; navegación solo fuera del estado abierto; controles de Windows arriba a la derecha (138 px) | ✓ |
| 11 | Contenido contextual del header | §15.2 (ranura `context`) | Vacío en la vista R0. En la vista proyectada solo aparecen los controles necesarios según el estado: actividad, autorizaciones, notificaciones y paneles | ✓ / ≈ (funciones proyectadas) |
| 12 | Barra lateral: 4 estados, separador 200–420, pliegue < 140, doble clic 264, teclado ±16, `Ctrl+B` | §12, §15.1 | Sin cambios respecto de V2.2; el separador contempla el zoom | ✓ |
| 13 | Ancho mínimo de ventana | §15.1 | 500 px | ✓ |
| 14 | Navegación principal sin Configuración | §15.4 | Ítem retirado de «Más»; Configuración desde el pie de perfil | ✓ |
| 15 | Modal de Configuración: dimensiones y apilado | §15.3, `styles.css` | `min(920px, 100%)` × `min(680px, 100%)`, padding 24, radio 16, sombra; scrim z 40; header y barra lateral z 42 con `brightness(.82)`; diálogo z 44 | ✓ |
| 16 | Modal: header, navegación interna y panel | §15.3 | Título serif de 19 px y Cerrar; navegación de 208 px con `role=tablist` y flechas; panel con desplazamiento independiente | ✓ |
| 17 | Modal: filas | §15.3 | Nombre y descripción a la izquierda, control a la derecha; separadores `--line2`; sin tarjetas | ✓ |
| 18 | Modal: responsive | §15.3 | `<select>` de categorías por debajo de 620 px del diálogo; verificado a 650 y 500 px | ✓ |
| 19 | Modal: foco y teclado | §15.3 | `role=dialog`, `aria-modal`, foco inicial en el diálogo, trampa de foco, Escape y Cerrar, restauración del foco, atajos inertes salvo zoom y tema | ✓ |
| 20 | Modal: categorías | §15.3 (solo categorías con contenido real) | «Implementado en R0»: Apariencia. «Proyectado · prototipo»: las 15 de V2.2, cada una con su aviso. En la vista R0 solo aparece Apariencia | ≈ (requisito de V2.3: conservar las categorías proyectadas, rotuladas) |
| 21 | Preferencias de Apariencia | §15.2, `SettingsModal.tsx`, `i18n.ts` | Mismas filas, textos en español e inglés, opciones, valores predeterminados y notas de R1 y R9; funcionales en el prototipo | ✓ |
| 22 | Zoom | §15.2 (ADR-039) | Presets 80–150 y `Ctrl+=`, `Ctrl+-`, `Ctrl+0`; en el navegador se aplica al contenedor de la app | ≈ (nota 2) |
| 23 | Movimiento | §15.2 | Sistema, normal o reducido con `data-motion` | ✓ |
| 24 | Estados interactivos | §4, §15.1 | Hover `--hover`, presión `--press`, selección `--sel` sin borde, foco solo con `:focus-visible` de 2 px en acento; separador `--ink3` y `--acc`; sin contorno en el diálogo | ✓ |
| 25 | Idiomas | §10 | Español e inglés con persistencia y modo automático; textos nuevos de V2.3 con los equivalentes de `i18n.ts` | ✓ |
| 26 | Atajos | §15.4 | Los de R0 están presentes; `Ctrl+K`, `Ctrl+J`, `Ctrl+,` y el resto siguen como funciones proyectadas | ✓ / ≈ |
| 27 | Botón secundario | §15.5, `styles.css` (`.btn.sec`) | Estilo de R0 en todo el prototipo; variantes semánticas `.pri`, `.acc`, `.ghost` y `.danger` conservadas | ✓ |
| 28 | Encabezado de conversación | §15.2 (ranura `context`), §15.5 | Integrado en la barra superior: un solo encabezado, compactación sin superposiciones; referencia visual para R1 | ✓ |

**Notas**

1. **Logo.** Resuelto en el cierre: el prototipo replica el orden de reglas de R0 (§15.5).
2. **Zoom.** El zoom de Electron cambia el viewport de la ventana. En un navegador, el prototipo lo emula escalando el contenedor de la app: los menús flotantes, avisos y tooltips conservan el 100 %. El ocultamiento automático de la barra lateral y el arrastre del separador usan el ancho escalado, como en la app.
3. **Botón secundario.** Resuelto en el cierre: unificado con R0 (§15.5).
4. **Encabezado de conversación.** Resuelto en el cierre: integrado en la ranura `context` (§15.5).

**Documentación relacionada.** `NAVEGACION.md` se actualizó (Configuración como modal desde el perfil, §12) y `DESIGN-SYSTEM.md` incorpora §15.5.

## Validaciones ejecutadas (Chromium sin interfaz, CDP)

- **Anchos 1920, 1366, 1024, 800, 650 y 500, y redimensionado continuo de 1920 a 540 px en pasos de 60 px:**
  - 0 superposiciones en el header;
  - controles de ventana siempre en el borde derecho;
  - sin desplazamiento horizontal;
  - selector de modo visible en un solo lugar según el estado.
- **Estados de la barra lateral:**
  - abierta (264 px);
  - riel (56 px, selector en el header);
  - oculta (< 680 px libres, con histéresis);
  - superpuesta, que Escape cierra.
- **Modal:**
  - 1366: 920×680 en (223, 44).
  - 1920: centrado.
  - 800: 752×652.
  - 650 y 500: `<select>` de categorías.
  - Sin desbordes, contorno `none` en el diálogo.
  - Escape y Cerrar restauran el foco al acceso del perfil.
  - Se conserva la pantalla de fondo: `#artefactos` y la conversación `#c-orq`.
- **Apariencia:**
  - zoom al 125 %, con los menús flotantes alineados a su ancla;
  - contraste aumentado: `--ink2` pasa a `#55574F` en claro y `#C6C6BE` en oscuro;
  - tema claro, oscuro y sistema;
  - restablecer.
- **Idioma:** español, inglés, persistencia tras recargar y modo automático.
- **Modos y vista R0:** Chat, Work y Code en inicio y en conversaciones; vista R0 en inicio, Artefactos, Memoria y Configuración.
- **Regresión de V2.2:** 46 pantallas a 1366×768 en claro y a 1920×1080 en oscuro, más idioma y redimensionado. 0 errores de consola.

## Verificaciones de los ajustes de cierre

Solo se repitió lo afectado por los cuatro ajustes:

| Verificación | Resultado |
|---|---|
| Conversaciones c-chat, c-work, c-code y c-orq a 1920, 1366, 1024, 800, 650 y 500 px | Sin barra interna; 0 superposiciones; controles de ventana en el borde derecho; sin desplazamiento horizontal; título visible (≥ 113 px a 500 px) |
| Redimensionado continuo 1920 → 520 px (pasos de 40 px) en Code | 0 superposiciones en todos los pasos |
| Barra en riel; menú del título; tema oscuro con inglés | Correcto |
| Recorrido completo V2.2 (46 pantallas, claro, 1366×768) | 0 errores de consola |
| Botón secundario: tareas (claro), motores (oscuro), conversación y modal | Lavado `--hover`, sin borde, 34 px |
| Logo: 1920×1080, 1366×768 y 1366×700, 1024×800, 824×800, 800×800, 760×800, 700×800, 560×800, 520×800, 520×700, 520×560, 1366×560, 1024×500 | 104, 104, 88, 88, 104, 104, 88, 88, 72, 72, 88, 72, 72, 72 px: coincide con el orden de reglas de R0 |
