# Changelog · Prototipo UI/UX V2 · Chris Agent Studio

> Estado: **aprobado por Chris el 10 de diciembre de 2026** como referencia visual y funcional para el desarrollo, con los ajustes finales de la sección 13. Cierra la etapa inicial de diseño UI/UX. Prototipo: `prototipos/claude-v2.html` (HTML autocontenido, sin dependencias, funciona sin conexión).
> `prototipos/claude-v1.html` se conserva sin cambios como referencia.
> V2 es una evolución de V1, no un rediseño: se mantienen el logo, las paletas, la tipografía, la estética editorial, las ilustraciones y los temas claro y oscuro.

## 1. Legibilidad y áreas de interacción
- Compositor: botones de 36 px con iconos de 20 px y botón Enviar de 38 px. Las píldoras (proyecto, agente, modelo y razonamiento) también miden 36 px.
- Acciones bajo cada respuesta: 34 px con iconos de 18 px (copiar, regenerar, buena/mala respuesta, más). Cabecera de conversación de 52 px con botones de 36 px.
- Nuevo token `--ink2s` para el texto secundario pequeño:
  - claro `#6C6E65`, con contraste 4,9:1 sobre el papel (antes 4,2:1);
  - oscuro `#A5A59D`, con 6,5:1.
- La píldora de razonamiento muestra su etiqueta solo cuando difiere del valor predeterminado, para que el compositor no se sature.

## 2. Conversaciones simultáneas
- Cada conversación es independiente y tiene su propio estado: *Trabajando*, *En espera de turno*, *Necesita tu aprobación*, *Error*, *Terminó · sin leer* o en reposo. El estado se ve en la navegación lateral, en la cabecera y en el menú de Actividad.
- Borrador por conversación: el texto y los adjuntos se conservan al cambiar de conversación y al recargar.
- Varios adjuntos (hasta 10) como chips, que se agregan con arrastrar y soltar o con el menú Adjuntar.
- Detener individualmente: al pasar el mouse sobre la conversación en la barra lateral, desde Actividad o con `Esc` en la conversación abierta.
- Cola por límite de concurrencia: si el motor local ya atiende el máximo de solicitudes, la conversación queda *En espera de turno*, con la opción de usar un modelo en la nube.
- Notificaciones dentro de la app (toast con *Abrir*) y una campana con contador y listado.
- Demostración: Perfil → *Simular trabajo en paralelo* lanza 4 conversaciones a la vez con los cuatro desenlaces posibles.

## 3. Proyectos con coordinador
- Los proyectos multiagente tienen una conversación principal con el **Coordinador** (Atlas), que divide el pedido en hilos, delega en los agentes, supervisa y reporta.
- Tablero de hilos con filtros (Todos, Activos, Atención, Terminados) y una tarjeta por hilo que muestra agente, modelo, ubicación, permisos, archivos y entregables.
- Desde cada hilo se puede:
  - abrir el detalle plegable, con objetivo, agente responsable, motor y ubicación, permisos pendientes, archivos modificados, resultados y acciones;
  - entrar y volver al coordinador;
  - pedir una corrección o aceptar el resultado.
- Hilos encadenados: la *Revisión* arranca sola cuando termina la *Implementación*.
- **Entrega consolidada:** el coordinador reúne los resultados y verifica que no se contradigan antes de preparar el entregable único.
- Proyectos de un solo agente (por ejemplo *Blog personal*), sin coordinador. Se pueden convertir a multiagente y volver.
- Nuevo proyecto con elección entre *Un solo agente* y *Multiagente*. Pestaña *Detalles del proyecto*.

## 4. Modo Code
- Panel lateral con pestañas: Archivos, Buscar, Git, Revisión, Navegador, Servidores y Checkpoints.
- **Archivos:** explorador en árbol con marcas M/A y un editor con pestañas que permite editar y guardar de forma simulada.
- **Buscar:** búsqueda en vivo con distinción de mayúsculas, filtro de archivos y reemplazo.
- **Git:** cambios pendientes; preparar, quitar o descartar cambios; mensaje sugerido; commit; push con autorización; historial reciente.
- **Revisión:** diff con aprobación por archivo.
- **Checkpoints:** creación automática antes de cada cambio, creación manual y restauración con confirmación.
- **Plan antes de ejecutar:** el agente propone pasos que se aprueban, ajustan o rechazan, y nada se modifica hasta aprobarlos. Los comandos piden autorización.
- **Paneles:** se pueden ocultar, maximizar y redimensionar. Esto vale para el panel lateral, el panel inferior (terminal, trabajos, registros, procesos, pruebas y diagnóstico) y el explorador.

## 5. Proveedores, modelos y motores
- Las capas se presentan por separado: Agente → Modelo → Motor/Proveedor → Ubicación.
- **Motores locales:** gestionados por la app, externos detectados y no instalados. Cada motor declara sus capacidades: iniciar/detener, cargar/descargar modelos, concurrencia, contexto configurable y caché KV. Los botones aparecen solo si el motor tiene la capacidad.
- **Motor externo:** nunca se detiene sin autorización. El diálogo ofrece *Dejar de usarlo en los agentes* o *Pedirle que se detenga*, con confirmación explícita.
- **Modelos:** cada uno tiene uno de estos estados: en inferencia, esperando turno, cargado, descargado, descargando o disponible para descargar. Se pueden filtrar y cargar, descargar de memoria o eliminar.
- **Recursos y límites:** tarjetas de VRAM, RAM y disco; directorios de modelos, caché y datos; concurrencia local y en la nube; política cuando no hay turno; límites por motor/proveedor; configuración por modelo (contexto, salida, razonamiento y mantener cargado).

## 6. Contexto y memoria
- **Presupuesto de contexto:** barra segmentada con instrucciones, memoria, archivos, conversación, libre y las reservas para la respuesta y para el razonamiento.
- Reservas configurables, compactación automática con umbral, *Compactar ahora* e historial de compactación con acceso al original.
- **Memoria por ámbito:** global, proyecto, conversación y agente, con filtros, inspección, edición, olvido y aprendizaje automático con revisión previa.
- **Decisiones, pendientes y resúmenes persistentes** por proyecto.
- El panel *Contexto y uso* de cada conversación muestra presupuesto, uso, memorias activas y archivos en contexto.

## 7. Centro de autorizaciones
- Nueva sección **Autorizaciones** (en *Más* y en el contador de la barra de título).
- Opciones por solicitud: *Permitir una vez*, *Permitir en esta sesión*, *Crear regla…* o *Denegar*. Cada solicitud muestra su categoría y su riesgo.
- Categorías: Carpetas, Comandos, Internet y servicios, Git y Destructiva.
- Pestañas:
  - **Pendientes**, filtradas por categoría.
  - **Reglas**, que se activan, desactivan o eliminan. Denegar siempre gana.
  - **Permisos por proyecto y agente**, con herencia global → proyecto → agente.
  - **Historial**.

## 8. Extras
- **Dictado por micrófono:** transcripción simulada en vivo, que se puede detener, insertar o descartar.
- **Aprobación de planes** en Chat, Work y Code.
- **Uso y costos:** tokens, costo en la nube, procesamiento local y solicitudes por agente, proyecto, conversación y modelo, con topes y alertas de presupuesto.
- **Exportar e importar:** conversaciones, proyectos o todo el espacio de trabajo, en .casx, Markdown, JSON, PDF o HTML. Las credenciales nunca se exportan.
- **Asistente de configuración inicial** en 6 pasos: bienvenida (idioma y tema), motores locales, proveedores en la nube, carpetas, permisos y todo listo. Se puede reabrir desde el perfil.
- **Trabajos en segundo plano:** pestaña *Trabajos* del panel inferior, que incluye la recuperación de trabajos interrumpidos.
- **Recuperación de trabajos interrumpidos:** al abrir, la app ofrece reanudar lo que quedó a medias, también desde la conversación.
- **Configuración:**
  - categorías nuevas *Bandeja del sistema* (comportamiento al cerrar, iniciar con Windows, motores al salir y maqueta del menú) y *Datos y exportación*;
  - notificaciones ampliadas: canal, eventos, cuándo avisar, No molestar y sonidos;
  - directorios de datos, modelos y caché.

## 9. Idiomas
- Selector **Español / English / Automático**, disponible en Configuración → Idioma, en el asistente y en el menú del perfil.
- *Automático* sigue el idioma de Windows (el del navegador en el prototipo) y reacciona si cambia.
- La elección se guarda en `localStorage` (`cas.lang`) y persiste al recargar. El cambio es instantáneo y no requiere recargar.
- En inglés se traducen la navegación, las páginas, los menús, los diálogos, los avisos, los estados, los tooltips, los `aria-label` y los placeholders.
- **El contenido de ejemplo queda en su idioma original:** títulos de conversaciones, mensajes, memorias, decisiones y nombres de artefactos o tareas. En la app real ese contenido lo escriben el usuario y los agentes.

## 10. Calidad
- Verificado a 1366×768 y 1920×1080 en los temas claro y oscuro, con un recorrido automatizado de 46 pantallas sin errores de consola.
- Accesibilidad: se mantienen el foco visible, los roles ARIA y la navegación por teclado. `Esc` detiene la generación de la conversación abierta o cancela el dictado.

## 11. Limitaciones conocidas
- Todo es simulado: no hay conexiones a proveedores, comandos, lectura de archivos ni micrófono reales.
- La traducción al inglés se hace con un diccionario en el prototipo. La app real usará claves `t()` en cada componente.
- Las respuestas nuevas de los agentes son genéricas. Los hilos que crea el coordinador siguen una plantilla fija (Investigación, Implementación y Revisión).
- Las métricas de VRAM, tokens y costos son de ejemplo.
- Algunas acciones secundarias (mover a proyecto, ciertas opciones de exportación) solo muestran un aviso.

## 12. Decisiones funcionales confirmadas por Chris (10 dic 2026)
- **Coordinación:** tres modos configurables: manual, supervisado y automático. El predeterminado es **supervisado**.
- **Concurrencia local:** poner en cola por defecto. No usar proveedores en la nube alternativos sin autorización previa.
- **Idioma:**
  - La interfaz es automática según Windows por defecto.
  - El idioma de respuesta de los agentes es independiente y sigue inicialmente el idioma del usuario.
- **Autorizaciones:** se mantienen las categorías propuestas (Carpetas, Comandos, Internet y servicios, Git y Destructiva). El riesgo se determina según cada operación concreta.

El prototipo no se modificó para reflejar estas decisiones: se incorporan en el desarrollo real.

## 13. Ajustes finales (V2.1, 10 dic 2026)
Estos son los ajustes visuales pedidos al aprobar: barra lateral adaptable, cabecera, logo de bienvenida y distribución general. No se cambió ninguna otra funcionalidad.

### Barra lateral adaptable (Chat, Work y Code)
- **Ocultamiento automático:** la barra se oculta por completo cuando el área principal quedaría por debajo de 680 px. Vuelve sola cuando hay espacio, con 48 px de margen para evitar parpadeos. El cálculo tiene en cuenta el panel lateral derecho si está acoplado.
- **Control manual en cualquier momento:** botón de la cabecera o `Ctrl+B`.
  - Con espacio suficiente, alterna entre la barra completa y el riel de iconos de 56 px.
  - En ventanas estrechas, abre la barra **superpuesta** sobre el contenido, con fondo atenuado, sin comprimir la conversación.
- **Cierre de la barra superpuesta:** al hacer clic afuera, con `Esc` o al navegar a otra sección o conversación. Al cerrarla con `Esc`, el foco vuelve al botón.
- **Automático vs. manual:**
  - El ocultamiento automático no cambia la preferencia guardada (`cas.sbCol`).
  - Si el usuario la plegó a mano, sigue plegada al agrandar la ventana.
  - Si se ocultó por falta de espacio, vuelve sola.
- **Ancho personalizado:** se conserva al volver a mostrarla (`cas.sbW`, entre 200 y 420 px).
- **Transiciones:** 200 ms. Sin animación al cargar la página y sin animación cuando el sistema pide movimiento reducido.
- **Accesibilidad:** sin desbordamiento horizontal ni superposiciones incorrectas. La barra oculta queda `inert` para el teclado y los lectores de pantalla. El botón informa `aria-expanded`.

### Cabecera
- La altura pasa de 40 a **46 px**.
- Iconos de **20 px** con el trazo de siempre (1,6 sobre 24, sin engrosar) y áreas de interacción de **36 px** con 4 px de separación. Esto incluye mostrar u ocultar la navegación, atrás y adelante, búsqueda, notificaciones, tema, panel inferior y panel derecho.
- Actividad y Autorizaciones son botones de 36 px de alto, con texto de 13 px e icono de 20 px.
- El selector de modo tiene botones de 30 px e iconos de 16 px. El logo mide 20 px.
- Los controles de ventana mantienen la convención de Windows: 46 px de ancho, alto completo, glifos de 10 px y cerrar en rojo al pasar el mouse.
- **Comportamiento en ventanas estrechas:**
  - desde 1240 px se oculta el nombre de la app y el selector de modo pasa de centrado absoluto a ocupar su lugar en la fila;
  - desde 940 px el selector y Actividad muestran solo iconos;
  - desde 760 px se ocultan atrás, adelante y tema.
  Así nunca se superponen controles; se verificó en español y en inglés.

### Logo de bienvenida
- Solo el logo de bienvenida de la pantalla de inicio pasa de 52 × 52 a **80 × 80 px**.
- El SVG original no cambia: escala de forma uniforme y conserva proporciones, trazos y colores (`currentColor`, que sigue al tema).
- La separación con el saludo pasa de 18 a 22 px.
- En ventanas angostas (área principal ≤ 640 px) o bajas (≤ 720 px de alto) el logo mide 64 px, con 18 px de separación.
- Se aplica en los temas claro y oscuro y en Chat, Work y Code. El logo de la cabecera no cambia (20 px).

### Distribución general (V2.2, con Claude Desktop como referencia)
- **Barra lateral de altura completa:** va del borde superior al inferior de la ventana. La línea de 1 px que la separa del área principal es continua y sirve además como control de redimensionado.
- **Header del área principal:** empieza a la derecha de la barra lateral y su borde inferior abarca solo el área principal.
- **Controles en la parte superior de la barra lateral:** plegar, atrás y adelante, en una fila de 46 px alineada con el header.
  - Con la barra en riel queda solo el botón de plegar, y atrás y adelante pasan al header.
  - Con la barra oculta (automática o superpuesta), los tres controles aparecen al inicio del header, que ocupa todo el ancho.
- **Selector Chat / Work / Code:** se centra respecto del área principal, no de la ventana. Si los costados no dejan lugar, el header se compacta por pasos:
  1. oculta el nombre de la app;
  2. muestra Actividad solo con el número;
  3. muestra el selector solo con iconos;
  4. oculta tema y logo;
  5. oculta atrás y adelante.
  El selector se acepta corrido como máximo 48 px; si ningún paso lo permite, se elige el que menos lo corre. Nunca hay superposición.
  - Con la barra abierta a 1366 px, el selector queda 42 px a la izquierda del centro, con sus etiquetas.
  - A 1920 px y con la barra en riel queda exactamente centrado.
- Los controles de ventana de Windows quedan en el extremo superior derecho.
- Se conservan el redimensionado, el plegado manual, el ocultamiento automático y la apertura superpuesta. La barra superpuesta y el fondo atenuado cubren ahora toda la altura de la ventana.

### Verificación
- Redimensionado en vivo de 1920 a 760 px y vuelta, en tema claro y oscuro, en Chat, Work y Code. Se midieron la barra de altura completa, el header a su derecha, el centrado del selector, las superposiciones y el desplazamiento horizontal.
- Recorrido completo de 46 pantallas a 1366×768 (claro) y 1920×1080 (oscuro), y prueba de idioma. Todo sin errores de consola ni desbordamiento horizontal.

## 14. Alineación con la arquitectura (revisión 3)
Durante el desarrollo real se incorporan progresivamente las decisiones de la revisión 3 de arquitectura. El prototipo no se rediseña para ellas.
- Diferenciación entre agentes propios y externos.
- Integraciones con OpenCode, Codex y otros agentes compatibles.
- Coordinador configurable, con los modos de la sección 12.
- Selección de participantes por proyecto y por conversación.
- Separación entre agentes, hilos y tareas.
- Reasignación de tareas entre agentes.
- Edición y aprobación de instrucciones antes de delegar en modo supervisado.
- Administración de motores locales como funcionalidad opcional.
