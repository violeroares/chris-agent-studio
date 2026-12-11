# Bloque B de R1 · Entrega de la corrección integral (Claude) — 2026-12-11

**Aprobado por el propietario el 2026-12-11. Bloque B cerrado y R1 cerrada funcionalmente.**

Paquete aprobado: `R1-UX1-B-CLAUDE-FINAL-2` (§1).

## 0. Aprobación y cierre

### Decisión del propietario

- El propietario completó la revisión manual del paquete FINAL-2, está conforme con el resultado y **aprueba el Bloque B**.
- Con ello quedan cerrados el Bloque B y, funcionalmente, R1.
- **Decisión: no se repite la auditoría integral independiente.** El código final de FINAL-2 no fue auditado por un agente distinto del que lo implementó. Es una excepción, decidida por el propietario, a la regla de `AGENTS.md` sobre verificación final. La [auditoría independiente anterior](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-B-2026-12-11.md) revisó una entrega previa a las correcciones y recomendó rechazarla; no avala este paquete.

### Revisión manual (informada por el propietario)

Verificado satisfactoriamente:

- Diseño general.
- Pantallas secundarias y sus pestañas.
- Las 16 categorías de Configuración.
- Modos Chat, Work y Code.
- Comportamiento responsive y paneles.
- Conversaciones reales con Basalt.
- Respuestas del modelo.
- Persistencia después de cerrar y volver a abrir.
- Procedimiento de respaldo, desinstalación de la versión anterior y reinstalación.

Los resultados automatizados del paquete aprobado figuran en §2.

### Riesgos residuales

- Sin auditoría independiente del código final: puede haber defectos que ni las pruebas ni la revisión manual hayan detectado.
- El ejecutable y el instalador no están firmados; Windows SmartScreen pide confirmación.
- No se informaron resultados de las pruebas `@live`.
- La aprobación no informa por separado cómo se ve el icono en la barra de tareas y en Alt+Tab después de reinstalar (§6).
- La integración de la rama con `main` está pendiente y no se ha probado.
- Las limitaciones de §7 siguen vigentes.

## 1. Paquete aprobado

Carpeta: `C:\Users\viole\source\repos\chris-agent-studio-r1\apps\desktop\release\R1-UX1-B-CLAUDE-FINAL-2\` (sin firma; durante el desarrollo no se ejecutó el instalador; la reinstalación la hizo el propietario). Manifiesto: `artefactos.json`.

| Archivo | Bytes | SHA-256 |
|---|---:|---|
| `win-unpacked\Chris Agent Studio.exe` | 250777088 | `2184E42FBBB623F77BD0F64A6DA7637F28A7E3A3A9004FC15AAA7C61A0ECB537` |
| `Chris Agent Studio Setup 0.0.1-R1-UX1-B-CLAUDE-FINAL-2.exe` | 132176004 | `EEFC4210936AB0907220CDA9AE340C72712B1A3EC49CFBDF4A5160738B864E69` |
| `win-unpacked\resources\app.asar` | 18811918 | `E73E9BDB4A5A15378DC9E1F378E09860035FCF2261416F806C3FD256C91A9922` |
| `Chris Agent Studio Setup 0.0.1-R1-UX1-B-CLAUDE-FINAL-2.exe.blockmap` | 137612 | `2CABB03973D892B936DD9673C0B5B69E93F9F71A356FD86A79A0A84DB0B74F82` |

El paquete anterior `R1-UX1-B-CLAUDE-FINAL` se conserva sin cambios y queda reemplazado por este para la auditoría.

## 2. Resultados de las pruebas (sobre el código de este paquete)

| Comprobación | Resultado |
|---|---|
| `pnpm check` (gráficos, lint, typecheck, dependencias, licencias, unitarias) | Verde: 77 archivos, 875 pruebas pasadas, 1 `@live` omitida; 0 violaciones de dependencias; 254 licencias, 0 no permitidas |
| `pnpm build` | Correcto |
| E2E con capturas (`CAS_CAPTURE_V24=1`) | 39/39 |
| Verificación del paquete (perfil aislado) | 14/14 |
| Fuses | Todos los esperados |
| Recursos de icono en el ejecutable y el instalador | 8 tamaños en cada uno |
| Paquetes anteriores | 23/23 archivos y los 4 de `R1-UX1-B-CLAUDE-FINAL` con el mismo hash |
| Prototipo V2.4 | SHA-256 `A4C3E1F1…A5FA`, sin cambios |
| Núcleo experimental | 70/70 en el original y en la copia (solo lectura) |
| Secretos en los cambios | Búsqueda por patrones sin coincidencias |

## 3. Matriz de observaciones

| Área del encargo | Estado | Evidencia |
|---|---|---|
| §7 Proyectos | Lista, vista independiente del proyecto con tres pestañas, tablero de hilos y diálogos | `comparacion/projects-*`, `detalles/proyecto-detalle.png` |
| §7 Artefactos | Filtros, rejilla y visor en panel con vista previa, código y versiones | `comparacion/artifacts-*`, `detalles/artefacto-visor.png` |
| §7 Agentes | Tres pestañas con composición propia y ficha en panel | `comparacion/agents*`, `detalles/agente-panel.png` |
| §7 Tareas programadas | Tres pestañas, seis plantillas y formulario en diálogo | `comparacion/tasks*`, `detalles/tarea-dialogo.png` |
| §7 Plugins | Siete pestañas con composiciones distintas | `comparacion/plugins*`, `comparacion/skills-*` |
| §7 Motores y proveedores | Cinco pestañas; se conserva la integración real del catálogo; datos no informados se indican como tales | `comparacion/engines*` |
| §7 Herramientas, Uso, Actividad, Memoria, Aprobaciones | Reconstruidas por pantalla, incluida la matriz de permisos | `comparacion/{tools,usage,activity,memory,approvals}*` |
| §9 Configuración, 16 categorías | Todas las del prototipo, incluidas «Bandeja del sistema» y «Datos y exportación», con sus iconos, orden y descripciones; controles futuros deshabilitados; prueba unitaria de que no hay ninguno operable | `comparacion/settings-*` |
| Español neutro con tuteo | 14 cadenas con voseo o «acá» y una frase regional corregidas; infinitivos de los botones e inglés sin cambios; prueba que impide que el voseo reaparezca | `packages/ui/src/i18n.test.ts` |
| §10 Chat, Work, Code | Sin duplicación centro/panel en Work; siete vistas de Code | `comparacion/{chat,work,code}*`, `detalles/code-vista-*` |
| §11 Panel derecho responsive | Comportamiento B-36 cubierto por E2E en Chat, Work y Code | `comparacion/b36-*` |
| §12 Modales y foco | Renombrar y eliminar (con aviso durante generación) cubiertos por E2E; Escape y restauración de foco | `comparacion/renombrar*`, `comparacion/eliminar-con-generacion-app.png` |
| §13 Proveedores | Flujo real conservado y cubierto por pruebas unitarias y E2E con proveedor simulado; se agregó el bloque proyectado, inactivo | `detalles/proveedores-proyectado.png` |
| §14 Icono de Windows | **Pendiente de confirmación manual**: causa identificada y procedimiento documentado (ver §6) | `icono/README.md` |
| §15 Funciones a preservar | Suite E2E de conversaciones, paneles, buscador, navegación y seguridad en verde (proveedor simulado) | E2E |
| §16 Matriz visual | Las 64 comparaciones lado a lado se inspeccionaron; los defectos hallados se corrigieron. Una prueba nueva comprueba que no haya desbordes en 12 rutas y todas sus pestañas a 1920/100 % ES claro, 1366/125 % EN oscuro, 1024/150 % ES oscuro, 760/90 % EN claro y 500/100 % ES claro | `comparacion/capturas.json` |

Rutas de evidencia relativas a `docs/desarrollo/evidencias/R1-UX1-B-CLAUDE-FINAL/`.

## 4. Correcciones por autor

**OpenCode** (detalle en [entrega del Bloque B](R1-UX-1-BLOQUE-B-ENTREGA.md)): sistema visual e Icon System 1.0.0, estructura y navegación V2.4, chat completo, buscador global, paneles y modo Work, Code, proveedores en tres niveles e identidad Windows del empaquetado.

**Codex** (detalle en [segunda revisión manual](R1-UX-1-BLOQUE-B-REVISION-MANUAL-2-ENTREGA.md)): distribución de Tareas y Uso, Motores conectado al catálogo persistido, metadatos de modelo y errores de conexión localizados, renombrado a 500 px, panel derecho a pantalla completa en Work y Code, modales propios de conversación.

**Claude** (esta sesión):

- Una pantalla propia por sección (`components/projected/`), con el DOM y las clases del prototipo (`projected.css`), en lugar de una plantilla genérica.
- Listas sin entidades: estado vacío del prototipo más una fila rotulada «Estructura proyectada · sin datos» que abre la vista de detalle. Sin datos de demostración.
- Fichas de agente, tarea, conector y artefacto en el panel derecho; formularios futuros en diálogos con Guardar deshabilitado.
- Configuración: contenido por categoría según el prototipo; corregida la tercera opción del modo de permisos; filas completadas en General, Notificaciones y Almacenamiento.
- Work sin tarjetas duplicadas; siete vistas de Code y cuerpos del panel inferior.
- Defectos hallados al inspeccionar capturas: matriz de permisos desarmada, diagrama de equipos en bloques negros, fila de agente en ejecución desalineada, filtro «Code» sin traducir, plantillas incompletas, sugerencias del inicio sin forma de píldora, nota del panel con el icono en línea aparte, título «Autorizaciones» distinto del menú.
- Causa del icono de Windows y procedimiento de respaldo y reinstalación.
- Categorías «Bandeja del sistema» y «Datos y exportación». «Iniciar con Windows» y el comportamiento al cerrar pasan de General a Bandeja, como en el prototipo. La vista previa del menú de la bandeja no muestra contadores y la carpeta de copias figura como «Sin carpeta configurada».
- Unificación del español a tuteo.
- Pruebas: `ProjectedPage.test.tsx` ampliada, prueba E2E de desbordes, y una prueba de panel que fallaba de forma intermitente por no esperar el fotograma posterior al cambio de tamaño (se añadió la espera; las aserciones no cambiaron).

## 5. Integridad de la arquitectura y estado de Git

- `docs/diseno/`, `packages/protocol`, `packages/core`, `packages/persistence` y `pnpm-lock.yaml` sin cambios. Sin dependencias nuevas, contratos nuevos ni persistencia adicional. Nada de R2.
- Rama `feat/r1-real-conversations`, HEAD `4bd78ff`, índice vacío. 38 archivos modificados y 48 entradas sin seguimiento (incluyen el trabajo previo de OpenCode y Codex). Sin commit, push, merge, reset, clean, stash ni cambio de rama.
- No se modificó el repositorio principal, instalaciones, accesos directos ni la caché de Windows.

## 6. Icono de Windows

Al cierre, el propietario confirmó satisfactorio el procedimiento de respaldo, desinstalación y reinstalación. No informó por separado una comprobación visual del icono. El diagnóstico previo era:

La instalación antigua en `%LOCALAPPDATA%\Programs\Chris Agent Studio` lleva el icono genérico de Electron, y sus accesos directos usan el mismo AppUserModelID (`dev.chrisagentstudio.desktop`) que la compilación actual, cuyo ejecutable sí tiene el icono oficial. No se desinstaló ni se modificó nada.

[La evidencia](evidencias/R1-UX1-B-CLAUDE-FINAL/icono/README.md) documenta las pruebas del vínculo, el AppUserModelID de ambas versiones, los accesos directos, la ubicación de los datos (`%APPDATA%\Chris Agent Studio`), el comportamiento previsto del desinstalador (conserva los datos) y el procedimiento de respaldo, desinstalación, reinstalación y verificación.

## 7. Limitaciones y pendientes reales

- Las pruebas automatizadas usan un proveedor simulado. Las conversaciones reales con Basalt las verificó el propietario (§0); las pruebas `@live` no tienen resultado informado.
- La matriz del §16 no es combinatoria: la comparación visual usa una configuración por pantalla (mayormente 1366 px, claro, español) más variantes puntuales; las demás combinaciones solo tienen comprobación automática de desbordes. No se recorrieron todos los cruces con barra lateral compacta y estados de panel.
- Sin auditoría independiente del código final, por decisión del propietario (§0).
- Las pantallas y controles proyectados siguen deshabilitados: sus operaciones corresponden a etapas posteriores.

Diferencias intencionales con el prototipo, aceptadas con la aprobación:

| Diferencia | Motivo |
|---|---|
| Sin conversaciones, agentes, métricas ni proyectos de ejemplo | Sin datos ficticios |
| Asistente de configuración inicial no representado (botón deshabilitado) | Flujo futuro sin definición en el encargo |
| Idioma de la interfaz es un desplegable; el prototipo usa botones segmentados | Control real existente |
| Menú «Más» con otro orden; «Nueva conversación» en lugar de «Crear» | `NAVEGACION.md` |
| «Aprobaciones» en lugar de «Autorizaciones» | Nombre del encargo y del menú |
| Pestaña «Proveedores y modelos» en lugar de «Proveedores en la nube» | Incluye proveedores locales |
| Desplegables nativos de Windows | Control del sistema ya usado por la app |

## 8. Guía de revisión manual (previa a la aprobación)

1. Respaldar los datos, desinstalar la versión antigua, instalar el nuevo instalador y verificar el icono según [el procedimiento](evidencias/R1-UX1-B-CLAUDE-FINAL/icono/README.md#6-procedimiento-lo-ejecuta-el-propietario).
2. Recorrer Proyectos, Artefactos, Agentes, Tareas y las entradas de «Más», con cada pestaña, junto al prototipo en vista proyectada.
3. Abrir las 16 categorías de Configuración.
4. En Chat, Work y Code: abrir el panel derecho, estrechar la ventana, reabrirlo, cerrar con Escape y ensanchar.
5. Con Basalt: guardar el proveedor con el motor apagado, probar conexión, descubrir modelos, conversar, renombrar y eliminar.
