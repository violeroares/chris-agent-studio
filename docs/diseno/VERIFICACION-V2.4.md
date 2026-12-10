# Verificación V2.4 (10 dic 2026)

Prototipo: `docs/diseno/prototipos/claude-v2.4.html`, sha256 `9e7356eb711236fab5f7a532f0fdfb500e34843a01f320221f17f07609cf378f`.
Método: Chrome sin interfaz (CDP), recorridos automatizados con capturas, lectura de estado del DOM y registro de excepciones y errores de consola.

## Recorridos

| # | Recorrido | Resultado |
|---|---|---|
| 1 | Vista R1, tema claro, 1366×860: inicio, 4 conversaciones, razonamiento, detenida, error, envío y generación completa, menú de modelo, menú del título | 0 errores |
| 2 | Igual en tema oscuro | 0 errores |
| 3 | Igual con idioma inglés | 0 errores (textos nuevos en español, ver limitaciones) |
| 4 | Buscador: Ctrl+K, recientes, ↓↓, búsqueda con coincidencia en contenido, sin resultados, Escape | foco en el campo; `aria-activedescendant` avanza; Escape cierra |
| 5 | Buscador con clic en Buscar, Tab a categorías, → cambia de categoría, Enter abre, Escape devuelve el foco a Buscar | correcto |
| 6 | ARIA del buscador | campo `combobox`, `aria-expanded=true`, `aria-controls=gsRes`; panel `dialog` con `aria-modal`; filas `option` |
| 7 | Configuración › Proveedores: lista, Basalt, modelo, OpenRouter con error de clave, Agregar proveedor, formulario | correcto en ambos temas |
| 8 | Escape en Proveedores: modelo → proveedor → lista → cierra Configuración | correcto |
| 9 | Vista proyectada: buscador con 6 categorías y nota de etapas, categoría Proyectos, menú de perfil, Configuración con grupos implementado/proyectado | correcto |
| 10 | Anchos 500, 650, 800, 1024, 1366 y 1920 px: conversación, buscador y proveedores | sin desplazamiento horizontal de página en ninguno; a 500 solo desborda el código dentro de su bloque con desplazamiento propio (esperado) |
| 11 | Buscador por ancho | 500: hoja 8–492 px; 650: 16–634; 800: 60–740; 1024: 172–852; 1920: 620–1300 (680 px) |
| 12 | Título de la conversación a 500 px | visible (190 px) con la insignia de prototipo oculta |
| 13 | Foco | sin contorno en `#main`, mensajes, panel y lista del buscador ni cuerpo de Configuración; el anillo `:focus-visible` de 2 px de V2.3 se conserva para controles (verificado por reglas CSS) |
| 14 | Movimiento reducido | cubierto por la regla global de V2.3 (animaciones de pulso y esqueleto quedan estáticas) |
| 15 | Iconos | solo geometría del Icon System 1.0.0 (101 vigentes + 12 ilustraciones); ningún icono nuevo; sin logotipos de terceros |

## Correcciones hechas durante la validación
- Escape dentro de Proveedores cerraba todo el modal: ahora sube un nivel.
- El aviso «Se recuperó 1 trabajo interrumpido» aparecía en la vista R1 (es proyectado): se muestra solo en la vista proyectada.
- El selector de modelo recortaba el nombre a 1366 px: ancho máximo 300 px.
- A ≤ 640 px quedaba un separador «·» huérfano en las métricas.
- A ≤ 560 px de panel, la nota de la sección «Conexión» se superponía: pasa debajo del título.
- A ≤ 600 px la insignia «Vista R1» ocultaba el título: se oculta la insignia.

## Header adaptativo y foco (R1-UX.1)

Redimensionado continuo de 1920 a 500 px en pasos de 20 px (73 medidas por recorrido), con una generación en curso y un título largo (82 caracteres). En cada medida: superposición de todos los controles visibles del header, controles fuera de la ventana, desborde del bloque izquierdo, posición del botón Cerrar, desplazamiento horizontal y acceso a la barra lateral.

| Recorrido | Problemas | Transiciones | Título a 500 px |
|---|---|---|---|
| Claro · español · 100 % | 0 | Amplio → Estrecho 960 → Mínimo 620 | 183 px |
| Oscuro · inglés · 100 % | 0 | Amplio → Estrecho 960 → Mínimo 620 | 183 px |
| Claro · español · 100 % · barra en riel | 0 | Amplio → Estrecho 1080 → Mínimo 640 | 183 px |
| Claro · inglés · 90 % | 0 | Amplio → Estrecho 860 | 182 px |
| Claro · español · 125 % · barra en riel | 0 | Amplio → Estrecho 1340 → Mínimo 800 (un paso de vuelta a 780 al cambiar la barra) → extremo 500 | 139 px |
| Oscuro · español · 150 % | 0 | Amplio → Estrecho 1460 → Mínimo 960 → extremo 600 | 72 px* |

\* A 150 % en 500 px el ancho útil es de 333 px CSS y el prototipo escala también los controles de ventana. En la app, los controles nativos no se escalan con el zoom, así que el título gana unos 46 px.

- Menús: en Mínimo, el del título ofrece Atrás, Adelante, Renombrar y Eliminar; el selector compacto ofrece Chat, Work y Code (`menuitemradio`, Ctrl+1/2/3). Escape devuelve el foco al botón.
- Foco con el mouse: clic en mensajes, área vacía, composer, barra lateral, header, cuerpo de Configuración y panel del buscador. Ningún contenedor muestra anillo (las sombras de los diálogos son de elevación).
- Foco con teclado: Tab muestra el anillo de 2 px `--acc` en botones y en las métricas; el composer usa su borde de `focus-within`.
- Regresión de los recorridos anteriores (claro, oscuro, inglés, teclado, vista proyectada, anchos): 0 errores.

## Integridad
- V1 `07bcc1eb…`, V2.2 `d7a45ddb…` y V2.3 `67a77d2d…` sin cambios.
- Sin cambios en código de la app, arquitectura, contratos ni en el worktree de R1. Sin commits.

## Limitaciones
- Los textos nuevos del prototipo están solo en español; `HANDOFF-R1-UX.md` §6 da los equivalentes en inglés.
- La interfaz real de R1 no se pudo ver (trabajo sin commits en su worktree): ver el aviso de `HANDOFF-R1-UX.md` §0.
- Datos, estados de demostración y la prueba de conexión alternante son simulados.
