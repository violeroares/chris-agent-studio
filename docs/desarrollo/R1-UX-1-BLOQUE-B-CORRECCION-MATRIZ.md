# Bloque B · Matriz de implementación y aceptación

La [auditoría independiente](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-B-2026-12-11.md) fija el inventario inicial. La aceptación requiere acceso normal, estructura fiel a V2.4 proyectado, estados vacíos específicos y acciones futuras inactivas sin RPC. Los detalles de entidades inexistentes se verifican con pruebas aisladas.

## Hallazgos del propietario

| Hallazgo | Corrección y aceptación | Estado |
|---|---|---|
| **B‑01 · Icono Windows · P2 · Pendiente en el shell** | Identificar el acceso directo o grupo observado y comparar Explorador, ventana, barra de tareas y Alt+Tab en arranque directo y desde un acceso recién creado. Mantener el ICO oficial. | PE verificado; shell pendiente |
| **B‑02 · Nueva conversación · P1 · Confirmado** | Introducir un borrador local de bienvenida por modo usando el compositor real y crear el hilo al primer envío válido. Conservar acceso y borrado para los hilos vacíos existentes. | Flujo E2E aprobado |
| **B‑03 · Más · P2 · Confirmado en CSS** | Medir el ancho de contenido de la etiqueta y del atajo, limitarlo al espacio disponible y dar al menú scroll interno si falta altura. Verificar ES/EN con zoom. | Geometría normal verificada; matriz visual abierta |
| **B‑04 · Fidelidad de Configuración · P1 · Confirmado parcialmente** | Reutilizar el modal y Apariencia. Completar navegación y estructura, corregir geometría y comparar formularios y estados en ambos temas a anchos iguales. | Estructura implementada; fidelidad abierta |
| **B‑05 · Foco verde · P2 · Confirmado en contenedores; puntero pendiente por control** | Excluir las raíces de diálogo, paneles y destinos de foco estructural del anillo. Conservar restauración y foco perceptible en controles interactivos accionados por teclado. Verificar clic, Tab, flechas y Escape por separado. | E2E puntero/teclado aprobado |
| **B‑06 · Modelo compacto · P2 · Comportamiento confirmado; incumplimiento del umbral literal descartado** | Ajustar según el espacio de la barra del compositor. Preservar nombre con elipsis mientras quepa y verificar a 500–800 px con paneles y zoom. | Adaptación implementada; revisión visual abierta |
| **B‑07 · Tamaño de iconos · P3 · Tamaños confirmados; desviación general descartada** | Comparar cada control y su área interactiva con su par del prototipo a igual escala. Corregir usos concretos sin alterar geometrías oficiales. | Geometrías preservadas; contraste por revisar |
| **B‑08 · Categorías faltantes · P1 · Confirmado** | Ampliar registro, cuerpos y navegación responsive. Representar disponibilidad por control y conservar las dos categorías reales. | 14 categorías verificadas |
| **B‑09 · Dimensiones del modal · P2 · Confirmado** | Restaurar altura estable y scroll independiente. Probar la etiqueta en ES/EN y ajustar el espacio de navegación para que pueda leerse completa. | Altura verificada; etiquetas por revisar |
| **B‑10 · Separación proveedor/modelo · P2 · Confirmado** | Mantener los defaults editables en una sección avanzada del proveedor. Dejar el alta centrada en conexión y representar los parámetros por modelo como proyectados donde falte escritura. Mantener guardado válido, sondeo separado y descubrimiento posterior. | Guardado y sondeo probados |
| **B‑11 · Formularios · P2 · Confirmado** | Aplicar el control temático sobre un input semántico y dar a Guardar jerarquía primaria. Revisar consistencia entre alta, edición, borrado y detalle. | Controles implementados; revisión visual abierta |
| **B‑12 · Textos · P2/P3 · Confirmado** | Pluralizar en ambos idiomas, actualizar ayuda de Apariencia y explicar que la selección global aplica a los próximos envíos. Simplificar avisos futuros y revisar el texto de marcas con el propietario. | Textos principales corregidos; revisión ES/EN abierta |
| **B‑13 · Work · P1 · Confirmado parcial** | Completar bienvenida, controles proyectados de agente/equipo y superficie de trabajo reutilizando paneles y compositor. | Estructura implementada; fidelidad abierta |
| **B‑14 · Code · P1 · Confirmado parcial** | Conservar las pestañas existentes y añadir sus cuerpos con controles vacíos o deshabilitados. Integrar repositorio, rama y accesos de Code en el flujo normal. | Estructura implementada; fidelidad abierta |
| **B‑15 · Eliminar conversación · P2 · Acción presente; regresión funcional sin demostrar** | Hacer descubrible el menú cuando se oculta la papelera, indicar en la confirmación si se detendrá una generación y probar cancelación del diálogo, confirmación, vuelta al inicio e historial Atrás/Adelante. | E2E de borrado con run aprobado |

## Hallazgos adicionales

| Caso | Aceptación | Estado |
|---|---|---|
| Alcance incompleto | Toda superficie de esta matriz tiene navegación y estructura. | Pendiente |
| Guardado parcial | Fallo de credencial tras alta retiene ID. Reintentar conserva un solo proveedor. | Pendiente |
| Historial de borrado | Atrás y Adelante jamás restauran un ID eliminado. | Pendiente |
| CTA de proveedor | Abre el proveedor concreto o su categoría cuando falta referencia. | Pendiente |
| Iconos y textos | Comprobar por control y en ambos idiomas. | Pendiente |
| Evidencias | Capturas comparables, procedimiento reproducible y hashes independientes. | Pendiente |
| Protecciones amplias | Excepción del ICO y filtro específico de recursos de diseño en el asar. | Pendiente |

## Superficies V2.4

| Elemento y referencia | Etapa | Corrección y aceptación | Estado de la corrección |
|---|---|---|---|
| Iconos, ilustraciones, marca, alias y recurso desconocido · Handoff gráfico §§1–7 | R0/R1 | **Conforme** en integración. La paridad exhaustiva de SVG es una aserción de las pruebas inspeccionadas. | Pendiente |
| Tokens, claro/oscuro/sistema y movimiento · Design System §§1, 15–17 | R0/R1 | **Parcial** en la matriz visual completa. Comparar temas, zoom y estados en las superficies recuperadas. | Pendiente |
| Barra lateral, riel, overlay, plegado, historial, redimensionamiento · Navegación §§2–3, 7 y 12 | R0/R1 | **Desviación**. Menú Más y foco requieren corrección. Al borrar, revisar restauración de entradas que guardan el ID eliminado. | Pendiente |
| Cabecera amplia, estrecha, mínima y extrema; título, renombrar, eliminar, indicador vivo · Handoff §12 | R1 | **Desviación**. Mantener el ajuste medido y comprobar acceso visual y teclado a las acciones. | Pendiente |
| Perfil, Configuración, acceso directo a Proveedores · Navegación §§3 y 13 | R0/R1 | **Desviación**. Revisar foco y área visual del engranaje. | Pendiente |
| Inicio Chat, saludo, marca, compositor y sugerencias · `renderHome` y `newChat` | R1 | **Parcial**. Unir bienvenida y compositor de borrador. | Pendiente |
| Modelo agrupado, predeterminado, estado, Razonar, enviar/detener · Handoff §§4.2–4.3 | R1 | **Desviación**. Corregir adaptación, textos y acceso al detalle pertinente. | Pendiente |
| Adjuntar, herramientas, dictado, indicador de contexto · Handoff §§1, 4.2 y 4.7 | R2/R3/R8 según control; dictado sin etapa inequívoca en las fuentes | **Ausente** visualmente. Mostrar los controles proyectados aplicables sin inventar capacidad, medición ni datos. | Pendiente |
| Burbuja, copiar, regenerar, Markdown y código; razonamiento plegable · Handoff §4.4 | R1 | **Parcial**. Conservar estos componentes y validar estados, longitud, scroll y copia con teclado. Las acciones futuras de edición, variantes, fijado y exportación siguen ausentes. | Pendiente |
| Streaming, error, detener, recuperación y métricas · Handoff §§4.5–4.6 | R1 | **Desviación**. Enlazar el proveedor del error cuando su referencia esté disponible. Conservar recuperación A.2 y verificar fuente y presentación de métricas parciales. | Pendiente |
| Buscador, recientes, acciones rápidas, carga/error/vacío, snippets y teclado · Handoff §2 | R1 | **Conforme** en navegación y estructura R1 inspeccionadas. El comportamiento geométrico y el foco efectivo requieren ejecución. | Pendiente |
| Categorías y navegación proyectadas del buscador · Handoff §1 y prototipo `GS_ACTIONS` | R2/R9/R10/R12 | **Ausente** en Proyectos, Code, Artefactos y Tareas. Añadir la estructura y sus estados de disponibilidad. | Pendiente |
| Panel inferior · `renderBP`, Navegación §§2 y 6 | R3/R6/R9, según pestaña | **Parcial**. Mantener la carcasa y reproducir los cuerpos diferenciados donde V2.4 los define. | Pendiente |
| Panel derecho, flotante, maximizado y resize · `renderRP`, Navegación §6 | R2 en adelante | **Parcial**. Las variantes de detalle de agente, tarea, conector y artefacto están ausentes. | Pendiente |
| Work · `renderHome`, compositor y vistas de trabajo | R2/R5/R6/R8 | **Parcial**. Recuperar bienvenida, controles y estados de trabajo por modo. | Pendiente |
| Code · repositorio/rama, cabecera y superficie principal | R9/R11/R16 | **Parcial**. Añadir rama, controles de cabecera y composición propia, con dependencia futura explícita. | Pendiente |
| Code · Archivos, Buscar, Git, Diff, Navegador, Servidores y Checkpoints · `CODE_TABS` | R9/R11/R16 | **Parcial**. Incorporar estructura de árbol/editor, búsqueda, cambios, diff, barra de navegador, lista de servicios y checkpoints según el diseño. | Pendiente |
| Proyectos · `renderProjects`, `renderProject`, `renderBoard` | R2/R5/R6 | **Ausente** el cuerpo. Incorporar lista vacía, navegación y detalle estructural, con acciones futuras inertes. | Pendiente |
| Agentes y equipos · `renderAgents`, `renderTeams`, `renderRun` | R2/R5/R6/R17 | **Ausente** el cuerpo. Añadir navegación y paneles de edición, equipos y runs. | Pendiente |
| Artefactos · `renderArtifacts`, `openArt` | R10 | **Ausente** el cuerpo. Añadir estructura de catálogo y previsualización vacía. | Pendiente |
| Tareas programadas · `renderTasks`, panel de tarea | R12 | **Ausente** el cuerpo. Incorporar lista, filtros, detalle y formulario proyectado. | Pendiente |
| Plugins y conectores · `renderPlugins`, `openConn` | R11/R15 | **Ausente** el cuerpo. Recuperar pestañas, catálogo y detalle de conector. | Pendiente |
| Skills · `go('skills')` abre la pestaña de Plugins | R12 | **Ausente** la pestaña funcional de navegación visual y su cuerpo. Hacer que el acceso de Más abra la sección correspondiente. | Pendiente |
| Motores y proveedores · `renderEngines` | R1 proveedores; R19 gestión local | **Ausente** el cuerpo de motores/catálogo. Reutilizar el acceso a proveedores reales y representar administración de motores con controles inactivos. | Pendiente |
| Memoria y contexto · `renderMemory`, vistas de contexto | R2/R12 | **Ausente** el cuerpo. Añadir estructura de ámbitos, lista, filtros y detalle. | Pendiente |
| Centro de autorizaciones, herramientas, uso/costos y actividad · `renderSecurity`, `renderUsage`, `jobsView` | R3/R6 y posteriores | **Ausente**. Recuperar navegación, filtros, tablas y vistas con vacíos honestos. El alcance visual no requiere permisos simulados ni métricas ficticias. | Pendiente |
| Apariencia · Design System §15 y `apBody` | R0/R1 | **Desviación** en texto, geometría y foco. Mantener preferencias reales. | Pendiente |
| General, Idioma, Motores locales, Agentes, Contexto y memoria, Herramientas, Permisos y seguridad, Notificaciones, Almacenamiento, Atajos, Actualizaciones y Diagnóstico · `SETCATS`/`setBody` | R0/R1 para preferencias existentes; R2/R3/R12/R14/R19 según capacidad; otras sin asignación inequívoca | **Ausente**. Implementar el inventario V2.4 y reutilizar los controles reales donde corresponda. | Pendiente |
| Proveedores · lista, grupos, predeterminado global, carga y vacío · Handoff §§3.1–3.3, 3.7 | R1 | **Desviación**. Corregir pluralización, ayuda, geometría y distinguir estados cuando el contrato lo permita. | Pendiente |
| Proveedor · conexión, credencial, sondeo, menú, borrado, lista/filtro de modelos · Handoff §3.4 | R1 | **Desviación**. Mantener confirmación y estados honestos. Mostrar controles proyectados ausentes sin simular resultados. | Pendiente |
| Modelo · información, origen, capacidades, selección global, parámetros por modelo · Handoff §3.5 | R1 lectura; escritura futura sin etapa fijada aquí | **Parcial**. Añadir estructura proyectada preservando la precedencia de ajustes reales. | Pendiente |
| Alta/edición · tipo, nombre, URL, protocolo, clave, guardado, prueba y descubrimiento · Handoff §3.6 y decisión R1 | R1 | **Desviación**. Mantener el flujo real aprobado y corregir agrupación, jerarquía y estado intermedio si falla la credencial. | Pendiente |
| Ventana nativa, PE, NSIS, accesos, barra de tareas, Alt+Tab y desinstalador · Handoff gráfico §§8–10 | R0/R1 | **Conforme** para recursos PE e identidad declarada. **Pendiente** para superficies del shell e instalación. | Pendiente |
| Responsive, zoom, ES/EN, temas, teclado y movimiento · Design System §§6, 10, 15, 17; Verificación V2.4 | R0/R1 | **Parcial**. Repetir la matriz sobre el empaquetado, incluidos estados proyectados y transiciones. | Pendiente |
