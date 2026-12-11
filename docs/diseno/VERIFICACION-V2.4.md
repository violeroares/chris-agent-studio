# Verificación V2.4 (10 dic 2026, cierre 11 dic 2026)

Prototipo: `docs/diseno/prototipos/claude-v2.4.html`, sha256 definitivo `474788bc6e04b0648623a2b8854a2b081ae7e054678bf383e56a12ca919d1ec7` (656.405 bytes, 11 dic 2026, cierre definitivo). Reemplaza, sin crear una versión nueva, a la entrega del 10 dic (`9e7356eb…`) y a la primera ronda de cierre del 11 dic (`08e9c762…`).
Método: Chrome sin interfaz (CDP), recorridos automatizados con capturas, lectura de estado del DOM y registro de excepciones y errores de consola.

## Recorridos

| # | Recorrido | Resultado |
|---|---|---|
| 1 | Vista R1, tema claro, 1366×860: inicio, 4 conversaciones, razonamiento, detenida, error, envío y generación completa, menú de modelo, menú del título | 0 errores |
| 2 | Igual en tema oscuro | 0 errores |
| 3 | Igual con idioma inglés | 0 errores (los textos nuevos se tradujeron el 11 dic, ver «Internacionalización») |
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

## Ajustes de cierre (11 dic 2026)

### 1. Guardado de proveedores
Guardar ya no depende de la prueba. Probar conexión es una acción independiente; se agrega el estado «Sin verificar» (anillo punteado `--ink2`); descubrir modelos solo se habilita con la conexión correcta; un motor local sin iniciar se guarda igual. `HANDOFF-R1-UX.md` §3.3, §3.4, §3.6 y criterios §10.5, §10.5b y §10.6 actualizados de forma coherente.

| # | Recorrido | Resultado |
|---|---|---|
| 16 | Proveedor en la nube sin clave → Guardar | no guarda; «Este proveedor necesita una clave de API.» con `aria-invalid` y `aria-describedby`; foco en el campo de clave |
| 17 | URL sin `http(s)://` | error de formato en la URL; foco en el primer campo inválido |
| 18 | Motor local sin probar → Guardar | se guarda como «Sin verificar», con nota y botón Probar conexión; «Última verificación: Nunca»; Descubrir modelos deshabilitado con explicación |
| 19 | Probar conexión → Descubrir modelos | pasa a Conectado; aparece «Ya podés descubrir»; se encuentran 2 modelos nuevos; la lista muestra «2 de 2 modelos» |
| 20 | Motor local apagado | se guarda igual; la prueba desde el detalle lo deja en Sin conexión, con su tarjeta de error y Reintentar (primera ronda; desde la segunda ronda la prueba se hace sobre el proveedor guardado, ver recorrido 27) |
| 21 | Credenciales | tras guardar, el campo de clave se vacía y la interfaz solo muestra la pista de 4 caracteres; el handoff describe el flujo real (`providers.setCredential` → Core Host → SecretBroker/`safeStorage` en main), nada en registros |
| 22 | Eliminar proveedor | el texto indica cuántas conversaciones tienen respuestas de sus modelos y que el historial se conserva |

Todos con 0 errores de consola.

### 2. Internacionalización
Todos los textos nuevos de V2.4 tienen versión en inglés dentro del prototipo (diccionario y reglas para textos con datos: estados, métricas, contadores, errores, avisos, aria-labels y grupos del selector). Barrido de textos visibles en inglés en todas las pantallas nuevas: solo quedan en español contenidos de ejemplo (títulos de conversaciones, texto de razonamiento, nombres de proyectos) y «Normal», que es igual en ambos idiomas.

| # | Recorrido | Resultado |
|---|---|---|
| 23 | Español e inglés a 500 y 650 px: tarjeta de error, menú del título, menú de modo, menú de modelo, respuesta detenida, buscador, sin resultados, proveedores, detalle de OpenRouter, tipos de proveedor, errores del formulario, «Sin verificar» | 0 desbordes, 0 errores; revisado visualmente en inglés a 500 px |
| 24 | Header en inglés (Amplio/Estrecho/Mínimo) | sin superposiciones; mismo resultado que en español |

Correcciones hechas: el encabezado del detalle de proveedor se superponía con el estado y el botón Probar con nombres largos a 500 px (ahora pasa a dos líneas); el tooltip de métricas se traducía a medias; el nombre por defecto de un proveedor nuevo quedaba en español; «Modelo en uso» aparecía repetido como título de sección y como fila (la sección ahora se llama «Modelo»).

### 3. Consolidación del alcance
- Primera ronda: `HANDOFF-R1-UX.md` §1.1 clasificó los elementos en Base R1, Condicional y Fuera de R1. La segunda ronda (abajo) reemplaza esa clasificación por Base R1, Condicional y Proyectado, según el alcance visual autorizado para el Bloque B. Los contratos técnicos y las decisiones de arquitectura aprobadas prevalecen sobre cualquier especificación visual.
- Modelo: una sola selección global, «Modelo en uso», que se recuerda al reiniciar y es la misma en el composer y en Configuración. No hay modelo por conversación; cada respuesta registra el modelo con que se generó (`model_ref_json`). El prototipo ya no cambia el modelo al abrir una conversación.
- Recientes del buscador: por última actividad, sin historial propio de búsquedas.
- Métricas: solo datos que ya existen; nada nuevo en contratos.

## Cierre definitivo (11 dic 2026, segunda ronda)

Observaciones de Chris sobre el diff de los cinco archivos. Contratos contrastados solo con lectura en el commit `7a419a7` de R1 (`SEGURIDAD.md`, `PROVEEDORES-Y-MOTORES.md` §7, ADR-044/045/046, `packages/protocol/src/providers.ts`, `transport-security.ts`, `methods.ts`, entregas y auditorías del Bloque A y A.2), sin tocar el worktree.

### 1. Alcance visual del Bloque B
`HANDOFF-R1-UX.md` §1 reescrito: la arquitectura y los contratos fijan el alcance funcional; la vista proyectada completa fija el alcance visual. Se eliminaron las contradicciones: tabla inicial (ahora «Funcional en R1» frente a «Representado sin función»), la regla «en R1 no aparece ningún control que no funcione», la clase «Fuera de R1» de §1.1 (ahora «Proyectado»), las instrucciones de omitir condicionales (§0, §3.4, §3.5, §4.2, §4.7) y los criterios §10.2, §10.6 y §10.15 (más §10.16). Nuevo §1.2: cómo se representa lo no disponible (deshabilitado, «No disponible en R1» / «Disponible en Rn», estados vacíos honestos, sin simular operaciones ni datos). Coherencia en `CHANGELOG-V2.md` §16, `DESIGN-SYSTEM.md` §17 y `NAVEGACION.md` §13 (este último decía que el selector cambiaba el modelo de la conversación actual y que las secciones posteriores seguían la vista R0). Correcciones derivadas de los contratos: Activar/Desactivar proveedor pasa a Base (`enabled` existe); temperatura, tokens máximos y presupuesto de razonamiento son ajustes del proveedor (`ProviderDTO.settings`), no del modelo; «Sin verificar» es un estado derivado (el contrato no persiste la prueba); tiempo de espera y reintentos no son configurables (ADR-044/046).

### 2. Recientes del buscador
`gsDraw()` excluía de Recientes las conversaciones guardadas en el historial anterior del buscador (`S.gs.recent`, con `r1-a` y `r1-b` por defecto). Se quitaron ese estado, `gsRemember()` y la escritura de `cas.gsRecent`; Recientes es la lista de conversaciones ordenada por última actividad.

| # | Recorrido | Resultado |
|---|---|---|
| 25 | Con un historial antiguo `cas.gsRecent = ["r1-a","r1-b"]` sembrado a propósito: abrir el buscador (Conversaciones), abrir desde él `r1-a`, `r1-b` y `r1-c`, volver a abrir el buscador después de cada una | las 4 conversaciones siguen en Recientes, mismo orden, ninguna falta; también en Todo. El valor sembrado no se modifica (no hay escrituras) |
| 25b | El mismo recorrido sobre el build anterior (`08e9c762…`) | reproducía el defecto: Recientes mostraba solo `r1-c` y `r1-d`, y al abrirlas desde el buscador desaparecían (2 → 1 → 0) |

### 3. Seguridad de proveedores
`HANDOFF-R1-UX.md` §3.6 aclara que guardar sin probar solo significa que la disponibilidad del servicio no condiciona el guardado, y enumera las validaciones que se mantienen: URL http(s) absoluta sin usuario, contraseña, parámetros ni fragmento; HTTPS obligatorio con clave fuera de loopback (`localhost`, `127.0.0.0/8`, `::1`); redirecciones bloqueadas en transportes autenticados; clave de 1 a 512 caracteres; revinculación al cambiar origen o tipo. SecretBroker, `safeStorage` y la prueba de conexión quedan descritos como en los contratos: la clave viaja una vez con `providers.setCredential`, el cifrado y descifrado ocurren en main por SecretBroker, el renderer solo recibe `credentialHint`; `providers.test` opera sobre un proveedor guardado. El prototipo aplica las mismas reglas de URL y clave, y en la Vista R1 deshabilita Probar conexión en el formulario de alta.

| # | Recorrido | Resultado |
|---|---|---|
| 26 | `http://192.168.1.5:8080/v1` con clave | no guarda: «Con una clave de API, la URL debe usar https://…» |
| 27 | Formulario de alta en la Vista R1 | Probar conexión deshabilitado, con `aria-describedby` a la nota «La prueba de conexión se hace sobre el proveedor guardado…»; en la vista proyectada sigue activo como referencia |
| 28 | URL con usuario y contraseña; URL con parámetros | no guarda: «La URL no puede incluir usuario, contraseña, parámetros ni fragmento.» |
| 29 | `http://localhost:8080/v1` con clave; `http://192.168.1.5:8080/v1` sin clave | se guardan como «Sin verificar» (loopback con clave permitido; sin clave no hay credencial que proteger) |
| 30 | OpenRouter con `http://` y clave; luego `https://` | el primero no guarda; el segundo guarda como «Sin verificar» y vacía el campo de clave |
| 31 | Textos nuevos en español e inglés a 500 y 650 px | sin desbordes de página ni del panel; revisado visualmente en inglés a 500 px |

### 4. Modelo global
Se conserva la selección global única y la terminología «Modelo en uso», «En uso» y «Usar este modelo». «Usar este modelo» no aparece en el modelo que ya está en uso (ya era así) y elegir en el composer el modelo en uso ya no muestra el aviso «Modelo: …»: solo cierra el menú, sin escritura. El modelo de cada respuesta se conserva.

| # | Recorrido | Resultado |
|---|---|---|
| 32 | Elegir en el composer el modelo marcado | menú cerrado, sin aviso, `cas.r1Model` sin escribir |
| 33 | Elegir otro modelo | aviso «Modelo: DeepSeek Flash», `cas.r1Model` actualizado |
| 34 | Detalle del modelo en uso | etiqueta «En uso», sin botón «Usar este modelo» |

### Regresión completa tras los ajustes
Recorridos 1–15, guardado de proveedores, ventanas estrechas en español e inglés (500 y 650 px, 24 pantallas, 0 desbordes), foco, teclado y header repetidos sobre el build definitivo `474788bc…`: 0 errores (el único fallo registrado es un paso del guion que busca una conversación de la Vista R1 estando en la vista proyectada, conocido y ajeno al prototipo). A 500 px solo desborda el código dentro de su bloque con desplazamiento propio (esperado). Foco: sin anillo con el mouse, anillo de 2 px con Tab; Escape cierra Configuración tras un clic con el mouse.

## Integridad
- V1 `07bcc1eb…`, V2.2 `d7a45ddb…` y V2.3 `67a77d2d…` sin cambios.
- Recursos gráficos oficiales (`recursos-graficos/`) sin cambios respecto del commit `2cfb362` (`git status` sin modificaciones en esa carpeta).
- Archivos modificados en el cierre: `prototipos/claude-v2.4.html`, `HANDOFF-R1-UX.md`, `VERIFICACION-V2.4.md`, `DESIGN-SYSTEM.md`, `CHANGELOG-V2.md` y, por coherencia, `NAVEGACION.md` §13.
- Sin cambios en código de la app, arquitectura, contratos ni en el worktree de R1 (contratos leídos con `git show`, sin checkout). Sin commits, push ni merge.

## Limitaciones
- La interfaz real de R1 no se pudo ver (trabajo sin commits en su worktree): ver el aviso de `HANDOFF-R1-UX.md` §0.
- Datos, estados de demostración, la prueba de conexión y el descubrimiento de modelos son simulados.
- La traducción del prototipo es por reemplazo de textos en el DOM; la app usará su propio sistema de i18n con las mismas cadenas (§6 del handoff).
