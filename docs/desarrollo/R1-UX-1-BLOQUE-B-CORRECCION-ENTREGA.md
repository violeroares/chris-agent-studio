# R1‑UX.1 · Bloque B · Entrega de la corrección

**Estado del propietario:** Bloque B NO APROBADO. Esta entrega queda sujeta a comparación visual, auditoría independiente y revisión manual. Se conservan las aprobaciones anteriores de R1, A, A.2, V2.4 e Icon System 1.0.0.

Base y criterios en la [auditoría independiente](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-B-2026-12-11.md) y la [matriz de implementación y aceptación](R1-UX-1-BLOQUE-B-CORRECCION-MATRIZ.md). El [informe original de OpenCode](R1-UX-1-BLOQUE-B-ENTREGA.md) se conserva como evidencia histórica.

## Implementación y archivos

- [App](../../apps/desktop/src/renderer/src/App.tsx), [ChatView](../../apps/desktop/src/renderer/src/components/ChatView.tsx), [Home](../../apps/desktop/src/renderer/src/components/Home.tsx) e [historial](../../apps/desktop/src/renderer/src/history.ts) conectan el borrador, la promoción a hilo, el historial y las CTA de proveedores.
- [TopBar](../../apps/desktop/src/renderer/src/components/TopBar.tsx), [Sidebar](../../apps/desktop/src/renderer/src/components/Sidebar.tsx), [Menu](../../apps/desktop/src/renderer/src/components/Menu.tsx), [SearchModal](../../apps/desktop/src/renderer/src/components/SearchModal.tsx), [rutas](../../apps/desktop/src/renderer/src/routes.ts) y [CSS](../../apps/desktop/src/renderer/src/styles.css) integran la navegación proyectada, los estados de foco y los controles adaptables.
- [ProjectedPage](../../apps/desktop/src/renderer/src/components/ProjectedPage.tsx), [WorkspaceControls](../../apps/desktop/src/renderer/src/components/WorkspaceControls.tsx), [WorkspacePanels](../../apps/desktop/src/renderer/src/components/WorkspacePanels.tsx), [BottomPanel](../../apps/desktop/src/renderer/src/components/BottomPanel.tsx) y [ContextPanel](../../apps/desktop/src/renderer/src/components/ContextPanel.tsx) contienen las páginas y las estructuras de Work y Code.
- [SettingsModal](../../apps/desktop/src/renderer/src/components/SettingsModal.tsx), [ProjectedSettings](../../apps/desktop/src/renderer/src/components/ProjectedSettings.tsx), [registro](../../apps/desktop/src/renderer/src/settingsCategories.ts), [ProvidersCategory](../../apps/desktop/src/renderer/src/components/ProvidersCategory.tsx) y [ES/EN](../../packages/ui/src/i18n.ts) amplían Configuración y corrigen el guardado y descubrimiento.
- [Reglas de archivos](../../.gitignore), [verificador de asar](../../tools/scripts/verify-packaged.mjs) y [verificador PE](../../tools/scripts/verify-windows-icons.mjs) acotan los filtros y permiten volver a comprobar ambos EXE.
- Validaciones ampliadas en las pruebas de componentes y los flujos [de conversaciones](../../e2e/conversation.test.ts), [de paneles](../../e2e/panels.test.ts) y [de navegación y capturas](../../e2e/projected-layout.test.ts).

## Resolución B-01 a B-15

| ID | Resultado de implementación | Pendiente de aceptación |
|---|---|---|
| B-01 | AUMID y appId preservados. ICO oficial y verificación de grupo PE. Configuración de desarrollo y producción revisada. | Barra de tareas, agrupación, Alt+Tab y accesos instalados en Windows aislado. |
| B-02 | Bienvenida con compositor, borrador local y creación al primer envío válido. Las tres entradas comparten la acción de bienvenida. | Confirmar composición visual en cada modo. |
| B-03 | Menú Más mide ancho efectivo, adapta ancho y altura al viewport, permite scroll y preserva atajos. | Comparación de ancho y densidad con V2.4 en la matriz completa. |
| B-04 | Modal existente ampliado con grupos, categorías, formularios y controles proyectados. | Fidelidad detallada de cada formulario y pantalla estrecha. |
| B-05 | Modal y paneles estructurales sin anillo. Menús mantienen foco y restauración con teclado y distinguen interacción de puntero. | Secuencias completas de puntero y teclado con zoom. |
| B-06 | El nombre del modelo se adapta al contenedor del compositor con etiqueta accesible y tooltip. | Cercanía al umbral aprobado bajo todas las combinaciones de paneles. |
| B-07 | Se preservaron los SVG, sus tallas y trazo. Cabecera compacta y menús preservan acceso sin aumento global. | Comparación perceptual de todos los iconos señalados. |
| B-08 | Configuración muestra 14 categorías, incluso en el select estrecho. Idioma usa la preferencia real existente. | Inspección de cada contenido proyectado frente al prototipo. |
| B-09 | Altura estable con scroll independiente. Categorías pueden crecer y la columna aprovecha más espacio cuando lo hay. | Legibilidad de etiquetas en ES/EN a todos los zooms. |
| B-10 | Defaults en sección avanzada del proveedor y campos de modelo proyectados deshabilitados. Guardado independiente del sondeo; descubrimiento habilitado con conexión verificada. | Revisión visual de los tres niveles en ambos temas. |
| B-11 | Guardar primario, Cancelar secundario y switch temático sobre checkbox. | Comparación de espaciado y validación visual de control Activo. |
| B-12 | Contadores de catálogo y descubrimiento pluralizados y texto de selección global corregido. Ayuda de Apariencia referida a las conversaciones existentes. | Revisión exhaustiva ES/EN de los estados futuros. |
| B-13 | Work presenta bienvenida, selección proyectada de proyecto, agente y equipo, planificación, coordinación, actividad y resultados. Panel contextual de Work conectado. | Fidelidad de coordinación y vistas de detalle. |
| B-14 | Code presenta repo/rama, controles de plan y aprobación, editor vacío y siete cuerpos diferenciados. Panel inferior conserva navegación y resize. | Fidelidad de las vistas completas de editor, diff y navegador. |
| B-15 | Papelera y menú conservados, confirmación avisa que se detendrá la generación, historial limpia IDs borrados. El E2E ejercita desistir y confirmar durante un run. | Revisión manual de descubribilidad a anchos extremos. |

El alta parcial mantiene el identificador confirmado tras `providers.upsert` y reutiliza ese ID si falla `providers.setCredential`. Los tests reproducen ambos fallos, incluido sondeo fallido posterior al guardado. Las CTA abren el detalle del proveedor si el error trae referencia o la categoría en los demás casos. La página del proveedor muestra información de salud de sesión.

## Funcionalidades reales y disponibilidad

Conversación, selección global de modelo, streaming, Markdown, código, cancelación, recuperación, métricas disponibles, historial, búsqueda de conversaciones, renombrado y eliminación conservan sus canales aprobados. Configuración conserva preferencias de apariencia, idioma, CRUD de proveedores, credenciales, sondeo, descubrimiento y selección global.

Las acciones que necesitan proyectos, agentes, repositorios, Git, archivos, terminal, memoria, herramientas, tareas, permisos, artefactos, métricas agregadas o escritura de parámetros de modelo aparecen inactivas donde se incorporaron. Los filtros, pestañas y desplegables de navegación visual operan sobre estados vacíos. Razonar se presenta según capacidad y los parámetros de generación siguen en el proveedor. Los componentes de detalle se pueden probar sin entidades de demostración.

## Matriz de cumplimiento

La matriz registra lo comprobado de cada superficie. «Implementado» indica estructura y acceso verificados por código o prueba, con la revisión visual integral aún abierta. No equivale a aprobar paridad con todos los estados de V2.4.

| Superficie | Resultado | Verificación o pendiente específico |
|---|---|---|
| Sistema gráfico, marca y tokens | Reutilizados; generados oficiales preservados | Check gráfico, paridad PE; comparación de glifos localizada. |
| Barra, riel, overlay, navegación e historial | Implementados | E2E, incluido ajuste de la cabecera extrema de Inicio. |
| Cabecera de hilo y acciones | Implementadas | E2E de borrar y recuperar Inicio; renombrado presente. |
| Perfil | Ampliado | Accesos a Configuración, idioma, atajos y proveedores; importar/exportar inactivos. |
| Inicio Chat y sugerencias | Implementados | E2E abre borrador sin crear hilo y envía con modelo global. |
| Selector, Razonar y acción enviar/detener | Implementados con límites | Razonar depende de capacidad y de defaults del proveedor. |
| Adjuntar, herramientas, dictado y contexto | Parcial | Botones inactivos, panel de contexto sin presupuesto avanzado ni porcentaje ficticio. |
| Mensajes, Markdown, copia y código | Funcional R1 | Edición y acciones futuras representadas parcialmente; sin variantes o artefactos ficticios. |
| Generación, error, recuperación y métricas | Funcional R1 | E2E de stream, cancelación, reconexión, error y compensación SQLite. |
| Búsqueda, acciones, recientes y teclado | Funcional R1 | Seis categorías visibles. Cuatro categorías futuras sin resultados ficticios. |
| Panel inferior | Implementado | Terminal, trabajos, registros, procesos, pruebas y diagnóstico con cuerpos diferenciados. |
| Panel derecho, flotante y maximizado | Implementado | Contexto Work/Chat y siete pestañas Code. Faltan equivalencias visuales de ciertas vistas de detalle del prototipo. |
| Work | Estructura diferenciada | Coordinación, proyecto, tarea y artefacto tienen disponibilidad futura. |
| Code | Estructura diferenciada | Repositorio/rama, paneles y editor vacío. Sin acceso a archivos o ejecución. |
| Proyectos, detalle y tablero | Estructura proyectada | Lista, coordinación, hilos, entrega consolidada y secciones de detalle sin entidades. |
| Agentes, equipos y ejecuciones | Parcial | Pestañas y detalles; diagrama y carriles de concurrencia del prototipo requieren revisión. |
| Artefactos, vista previa, fuente y versiones | Estructura proyectada | Filtros y componentes de detalle vacíos. |
| Tareas programadas | Estructura proyectada | Tuyas, Plantillas, Historial y detalle; acciones de agenda inactivas. |
| Plugins, conectores y Skills | Estructura proyectada | Siete secciones; acceso Skills abre esa sección del mismo cuerpo. |
| Motores y proveedores | Estructura proyectada y proveedores reales | Capas, filtros, recursos, diagnóstico y enlace a proveedores; motores externos quedan intactos. |
| Memoria y contexto | Parcial | Ámbitos y fuentes vacías, decisiones y compactación sin datos. Reservas avanzadas pendientes de fidelidad. |
| Autorizaciones y herramientas | Estructura proyectada | Filtros y tablas vacías, reglas inactivas. Falta cotejar todas las variantes de detalle. |
| Uso y costos y actividad | Estructura proyectada | Rangos, criterios, métricas sin datos, tabla y presupuesto inactivo. |
| Apariencia | Funcional R0/R1 | Validada por E2E y captura. |
| Otras categorías de Configuración | Estructura proyectada | Todas alcanzables; idioma, atajos y enlaces reutilizan capacidades reales. |
| Lista de proveedores | Funcional R1 | Estado, selector global y pluralización. |
| Detalle, conexión y modelos | Funcional R1 | Sondeo independiente, descubrimiento condicionado, revocación y borrado. |
| Detalle de modelo y alta/edición | Funcional R1 y campos futuros | Escritura por modelo permanece inactiva; se prueba reintento tras alta parcial. |
| PE, Windows y NSIS | Verificación técnica y manual separadas | PE comprobado por bytes; shell instalado pendiente. |
| Responsive, ES/EN, temas y zoom | Verificación por muestras | Resultados efectivos en las secciones siguientes; falta auditoría visual en todos los cruces. |

## Procedimiento reproducible y evidencia visual

Compilar con `corepack pnpm build`. Para las pruebas normales ejecutar `corepack pnpm test:e2e`. Para las comparaciones, en PowerShell establecer `$env:CAS_CAPTURE_V24 = "1"` y ejecutar `corepack pnpm test:e2e projected-layout.test.ts`. El arnés usa Electron con perfil temporal, Edge con contexto descartable y el HTML V2.4 intacto con su vista proyectada. Las capturas contienen estados vacíos reales de la app y los datos de demostración propios del prototipo de referencia.

Se comprobaron 20 pares app/prototipo con dimensiones de imagen idénticas dentro de cada par. Las imágenes y sus condiciones están en [evidencias de comparación](evidencias/R1-UX1-B-CORREGIDO/). El [manifiesto](evidencias/R1-UX1-B-CORREGIDO/capturas.json) indica tamaños solicitados, viewport efectivo, DPI/zoom, idioma, tema y estado de paneles. Las capturas verifican composición sobre muestras reproducibles; la aprobación requiere además comparación humana de todos los estados definidos.

## Resultados efectivos

| Comprobación | Resultado |
|---|---|
| `corepack pnpm check` | Verde. Validación gráfica, lint, typecheck, dependencias, licencias y **866 aprobadas / 1 `@live` omitida**, 77 archivos. |
| `corepack pnpm build` | Verde. Se repitió antes de empaquetar tras pluralizar el sondeo para un solo modelo. Las 25 pruebas de Proveedores pasaron con ese último ajuste. |
| Suite E2E completa con capturas | **34/34** sobre Electron compilado. Incluye registro visual, borrado durante generación, recuperación A.2, navegación normal a doce secciones, menús, Configuración y foco. |
| Paquete | **14/14**. Arranque empaquetado de 308 ms, transporte, tema persistido, SQLite, H01, recursos de diseño excluidos y módulos nativos desempaquetados. [Salida](../../apps/desktop/release/R1-UX1-B-CORREGIDO/verificacion-paquete.txt) |
| Fuses | **6/6**. [Salida](../../apps/desktop/release/R1-UX1-B-CORREGIDO/verificacion-fuses.txt) |
| Icono PE | **8/8** imágenes oficiales en cada EXE, con grupo correcto. [Salida](../../apps/desktop/release/R1-UX1-B-CORREGIDO/verificacion-iconos-pe.jsonl) |
| Correspondencia de asar y build | Siete entradas bajo `out/` comparadas, cero diferencias. [Registro](../../apps/desktop/release/R1-UX1-B-CORREGIDO/comparacion-asar-out.json) |
| Búsqueda de secretos | Escaneo local de 292 archivos de texto por firmas de claves privadas y credenciales de proveedores. Cero coincidencias. |
| Núcleo experimental | Original con 70/70 hashes del inventario. Copia del otro worktree fuera de la comprobación. |
| Integridad del repo | HEAD `4bd78ff27ef402f687711dbe0066f0ae4a17fe32`, rama `feat/r1-real-conversations`, índice vacío. Diseño idéntico a HEAD y a main. Los diffs locales en contratos, Core Host, preload, Core, persistencia y proveedores están vacíos. |
| Artefactos anteriores | 16 inventariados antes de empaquetar, 16/16 coinciden después. |

## Paquete Windows de revisión

NSIS x64 sin firma, salida independiente en `apps/desktop/release/R1-UX1-B-CORREGIDO/`. Se preservan la carpeta desempaquetada y sus dependencias, el instalador, blockmap y los registros de verificación. El instalador queda sin ejecutar.

| Archivo | Tamaño en bytes | SHA-256 |
|---|---:|---|
| [win-unpacked/Chris Agent Studio.exe](<../../apps/desktop/release/R1-UX1-B-CORREGIDO/win-unpacked/Chris Agent Studio.exe>) | 250777088 | `87787A762A1A821DBE2C23F4581AA98738B33B77D8181678D75AB5ACD4715C87` |
| [Chris Agent Studio Setup 0.0.1-R1-UX1-B-CORREGIDO.exe](<../../apps/desktop/release/R1-UX1-B-CORREGIDO/Chris Agent Studio Setup 0.0.1-R1-UX1-B-CORREGIDO.exe>) | 132123263 | `EA0FE69AA7623142F1549B88AC336211AF55644499DF0D8D6DF6D43609FF836B` |
| [win-unpacked/resources/app.asar](<../../apps/desktop/release/R1-UX1-B-CORREGIDO/win-unpacked/resources/app.asar>) | 18479642 | `06B873442F287E351EB42ABEDFAD4C0013CB925D9D3EEE50456A82FD1C7F80FC` |

## Desviaciones y verificaciones manuales pendientes

- La evidencia visual es por muestras. En el prototipo el zoom se aplica al contenedor; Electron escala la página. El arnés reproduce esos mecanismos por separado, con iguales dimensiones de las imágenes y registro de zoom efectivo. La selección mostrada en Apariencia puede diferir del zoom que el arnés asignó vía Electron para una captura.
- Queda abierta la fidelidad visual integral en estados proyectados de detalle, presupuesto de contexto, equipos y ejecución. La coincidencia de navegación y la existencia de controles diferenciados dan cobertura de estructura y disponibilidad. La auditoría independiente debe comparar la composición y el acabado por superficie.
- El ejecutable empaquetado abre y contiene el ICO oficial. La selección del icono que muestra el shell para una instalación, anclaje, agrupación y Alt+Tab requiere validación en un entorno Windows aislado. La caché de iconos queda como hipótesis y las verificaciones realizadas no la modificaron.
- La revisión manual corresponde al propietario. Estado final del Bloque B **NO APROBADO**.
