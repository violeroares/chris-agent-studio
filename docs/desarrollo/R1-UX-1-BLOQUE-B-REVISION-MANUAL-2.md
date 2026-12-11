# R1‑UX.1 · Bloque B · Segunda revisión manual

**Decisión del propietario.** Revisión finalizada. Bloque B **NO APROBADO**. Se preservan las aprobaciones de R1, A, A.2, V2.4 e Icon System 1.0.0.

## Resultados comunicados por el propietario

- Conversaciones reales con Basalt, generación, prueba de conexión, descubrimiento, renombrado y eliminación satisfactorios.
- B-32, buscador Ctrl+K satisfactorio. B-33 a B-35, apertura, convivencia, redimensionamiento, maximización, restauración, cambio de modo y permanencia del compositor satisfactorios.
- B-37, idioma; B-38, tema oscuro; B-39, historial tras eliminación; B-40, persistencia tras reinicio. Comprobaciones manuales satisfactorias.

## Inventario de diferencias y aceptación

| Superficie | Observación y comparación pendiente |
|---|---|
| Proyectos | Comparar listado, acciones, coordinación, conversaciones y detalle independiente con renderProjects y renderProject. Retirar el acordeón genérico. |
| Artefactos | Comparar filtros, cuadrícula y panel de detalle con renderArtifacts y renderRP. Vista previa, fuente y versiones deben tener su propia estructura. |
| Agentes | Comparar Agentes, Equipos y Actividad con renderAgents, renderTeams y renderRun. Diferenciar editores y estados sin entidades. |
| Tareas | Comparar Tuyas, Plantillas, Historial y editor de programación con renderTasks y taskDetail. Revisar búsqueda, filtros, orden y acciones. |
| Plugins y conectores | Comparar Activos, Disponibles, MCP, Plugins, Skills, Hooks y Extensiones con renderPlugins. Conservar el acceso directo de Skills y separar los detalles por tipo. |
| Motores y proveedores | Comparar las cinco pestañas de renderEngines, diferenciando administrados, externos y no instalados. Reutilizar datos R1 en proveedores. |
| Herramientas | Comparar listados, filtros, controles, permisos y disponibilidad según setBody y renderSecurity. |
| Uso y costos | Comparar períodos, métricas, agrupaciones, alertas y tablas con renderUsage, sin cifras ficticias. |
| Actividad | Comparar filtros, listados, estados y detalles con jobsView y renderRun. |
| B-29 Memoria | Comparar Contexto y uso, Memoria, Decisiones y Compactación con renderMemory y ctxView. Separar acciones y descripciones. |
| B-30 Aprobaciones | Comparar Pendientes, Reglas, Historial, filtros y detalle con renderSecurity. Sin solicitudes ficticias. |
| B-31 Configuración | Las 14 categorías existen. Corregir columnas, títulos, descripciones, controles, divisores, altura, scroll y foco. Revisar Idioma y Atajos como superficies operativas. |
| Proveedores y modelos | Basalt informa meta.n_ctx 262144; input_modalities text/image; salida text. Investigar el dato omitido. Corregir mensajes de transporte, parámetros proyectados y acciones del modelo predeterminado. Sin inventar límite de salida. |
| Conversaciones | Mejoras autorizadas. Cambiar confirmación nativa y edición inline por modales propios, con validación, Escape, restauración de foco y advertencia de generación activa. |
| Foco y selección | Revisar puntero frente a teclado en modos, menús, categorías, pestañas, botones y destinos estructurales. |
| Work y Code | Retirar duplicación de tarjetas en Work, revisar controles Proyecto/Agente/Equipo y reproducir pestañas y herramientas de Code. Mantener compositor real. |
| Paneles | Comparar todos los cuerpos con renderRP y renderBP. Corregir botones estirados y preservar resize y maximización. |
| B-36 | Excepción autorizada. Panel integrado ajustable en amplio, se oculta al estrechar, abre a pantalla completa si hay pedido explícito y se restaura al ampliar si sigue deseado. Escape y preservación de estado. |
| Icono Windows | PE y configuración previamente verificados. Separar icono de ventana, tarea, Alt+Tab, accesos, AUMID y caché. Causa en el shell sin confirmar. |

## Verificación inicial

- Worktree R1, rama feat/r1-real-conversations, HEAD 4bd78ff27ef402f687711dbe0066f0ae4a17fe32, índice vacío. 34 archivos rastreados modificados y 111 nuevos del trabajo previo. Se conserva esa base.
- Diseño sin diferencias respecto de HEAD ni de main. SHA-256 de V2.4 local A4C3E1F100520D983B483EF98243EFB76A3F031BD3ADFEF53BB90E4699E4A5FA. Paridad gráfica comprobada con 101 iconos, 12 ilustraciones y el ICO oficial.
- El inventario de Codex muestra solo este chat activo en el worktree. La lista local de procesos no mostró ejecutores concurrentes. CIM no está disponible en el sandbox.
- Se inspeccionaron muestras renderizadas previas de Proyectos, Agentes y Configuración. El encuadre del encabezado, las pestañas subrayadas y las columnas de ajustes son rasgos verificables. Los datos demostrativos pertenecen a V2.4.
- Antecedentes en la [auditoría independiente](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-B-2026-12-11.md) y la [entrega anterior](R1-UX-1-BLOQUE-B-CORRECCION-ENTREGA.md).

## Evidencia de cierre pendiente

Comparaciones renderizadas de 1920 a 500 px, zoom 90/100/125/150 %, claro/oscuro, ES/EN y estados de sidebar. Cubrir pantallas, pestañas relevantes, las 14 categorías, modales y paneles. Ejecutar regresiones, suite completa, fuses, paquete, integridad gráfica y de los cores, e inventario de cambios y secretos. Generar paquete separado. Auditoría independiente y aprobación a cargo de sus responsables.
