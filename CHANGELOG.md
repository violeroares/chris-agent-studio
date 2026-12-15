# Changelog

Versiones de la aplicación de escritorio (`apps/desktop/package.json`). Los paquetes internos del monorepo no se publican y no se versionan con ella.

## 0.0.16 — contexto y recursos de proyectos

- **Contexto:** panel de proyectos con carpetas vinculadas, archivos incorporados, documentación, fijados, búsqueda, filtros y vistas previas. La migración 0035 agrega el almacenamiento de recursos y fijados.
- **Conversaciones:** Markdown en mensajes del usuario, plegado de mensajes largos y miniaturas uniformes de imágenes adjuntas.
- **Interfaz:** ajusta los indicadores de actividad y los menús de la barra lateral, respeta la preferencia de movimiento e internacionaliza el eslogan de inicio.

## 0.0.15 — espacios Chat y Code

- **Espacios de trabajo:** Chat y Code tienen navegación y controles propios. Los proyectos se comparten entre ambos espacios.
- **Actividad:** indicadores de ejecución contextualizados y grupos de herramientas con detalles desplegables.
- **Cola de mensajes:** la edición y el envío mantienen el texto y los adjuntos de cada mensaje.

## 0.0.14 — subagentes automáticos y experiencia de conversación

Instalador de Windows x64 por usuario y sin firma. Esta versión incorpora persistencia para las delegaciones y su vínculo con el plan de tareas.

- **Subagentes:** el agente principal puede delegar tareas de solo lectura en sesiones Pi independientes, con cancelación, historial y consumo por subagente. Las inferencias comparten el límite del backend efectivo, con un cupo inicial para Basalt.
- **Pi SDK FIRST:** Pi gestiona el ciclo de ejecución, contexto y compactación. CAS elimina sus límites artificiales de lecturas, turnos, duración y consumo acumulado.
- **Plan de tareas:** sincroniza la actividad de las delegaciones, distingue tareas complementarias y muestra el plan finalizado contraído junto a la respuesta.
- **Actividad:** agrupa razonamiento y herramientas cronológicamente. Las tarjetas de subagentes muestran la tarea, su estado y la duración en un formato legible.
- **Conversaciones y proyectos:** área desplazable hasta el borde inferior, compositor flotante y controles sobre un fondo continuo, con margen dinámico para acceder a la última respuesta.

## 0.0.13 — contexto, adjuntos y actividad del agente

Instalador de Windows x64 por usuario y sin firma. Sin migraciones ni cambios de perfil: actualiza sobre 0.0.12 conservando proyectos, conversaciones, configuración, proveedores, modelos y adjuntos. Desarrollado por CAS; verificación y publicación por Claude.

- **Actividad:** razonamiento y herramientas agrupados, animación del razonamiento solo mientras se genera e indicador de ejecución fijo sobre el composer, con cronómetro y consumo.
- **Hilos:** sus estados se actualizan en tiempo real.
- **Imágenes:** miniaturas reales en el composer, imágenes enviadas fuera de la burbuja de texto y visor ampliable.
- **Contexto y uso:** panel rediseñado y nueva distribución de los controles de compactación.
- **Configuración:** muestra la versión instalada de CAS.
- **Correcciones:** botón duplicado del panel derecho, aviso desactualizado de carpetas concedidas y total del resumen de archivos modificados.

## 0.0.12 — proyectos, navegación y encabezado

Instalador de Windows x64 por usuario y sin firma. Sin migraciones ni cambios de perfil: actualiza sobre 0.0.11 conservando proyectos, conversaciones, proveedores y configuración. Desarrollado por CAS con Qwen local; verificación y publicación por Claude.

- **Proyectos:** nuevo catálogo y vista de proyecto, con hilos agrupados por estado, panel de contexto y uso, y alineación del encabezado.
- **Navegación:** el proyecto abierto forma parte del historial de atrás y adelante.
- **Encabezado en ventanas angostas:** el selector Chat/Work/Code pasa a un menú desplegable.
- **Cola de mensajes:** «Enviar ahora» envía el mensaje aunque la ejecución en curso no termine como completada.
- **Iconos:** nuevo icono de ajustes (engranaje).

## 0.0.11 — proyectos y experiencia de conversación

- Reorganiza Proyectos con catálogo, conversación, hilos, contexto y artefactos. La configuración del proyecto reúne las opciones existentes y la administración de carpetas locales.
- Conserva el orden de los mensajes, el razonamiento y las herramientas de Pi durante la ejecución y al reabrir conversaciones. Muestra estados del diario y códigos de salida observados.
- Unifica modelo y esfuerzo de razonamiento en el composer. Ajusta la presentación de planes, autorizaciones y paneles.
- Separa el umbral de compactación del espacio libre y presenta tokens de caché cuando se informan.
- Pi 1.10.0 permanece como único motor. El instalador de Windows x64 es por usuario y sin firma.

## 0.0.10 — motor único de agentes sobre Pi

Instalador Windows por usuario, sin firma. Basalt y Qwen4-35B-A3B fueron validados manualmente en desarrollo. Ver [instalación limpia](docs/desarrollo/CAS-0.0.10-WINDOWS.md) y ADR-111.

- **El motor de agentes es ahora Pi.** El runtime se construye sobre las bibliotecas oficiales de Pi (`@earendil-works/pi-coding-agent`, `pi-agent-core`, `pi-ai`, fijadas en `1.10.0`) a través del nuevo paquete `@cas/pi-engine`. Desaparecen el runtime propio, el `ContextManager`, las guardas de reintento/bucle, el `ToolHost` y los adaptadores HTTP de streaming. La sesión Pi (JSONL) es la única fuente de historial de la conversación; SQLite conserva los datos de producto. Se requiere un perfil limpio y se conservan los perfiles anteriores sin importarlos.
- **Permisos en dos capas sobre un gate único.** Toda llamada de herramienta —nativa o de producto— pasa por el `PolicyEngine` de CAS (extensión inline sobre el evento `tool_call` de Pi); la seguridad de ejecución la garantizan los `Operations` de Pi (carpetas concedidas vía `PathGuard`, `ProcessSupervisor` con Job Object). `PiOperationAuthorizer` es la única autoridad de autorización; las aprobaciones se ligan al `operationDigest` de la operación exacta.
- **Herramientas nativas de Pi con I/O de CAS.** Las fábricas oficiales (`read`, `edit`, `write`, `ls`, `find`, `grep`, `bash`, `powershell`) con operaciones seguras de CAS; `grep` bajo `ProcessSupervisor` (ripgrep vetado, nunca descargado). Las herramientas de producto que Pi no da (`plan.create/update/get`, `artifact.save`) se registran como herramientas personalizadas.
- **Garantía de alcance cruzado (R3.1) reconstruida sobre Pi.** Lo recogido bajo un alcance que ya no se concede no viaja al modelo: marcadores de alcance (`cas-scope`) y la proyección validada en `agent.transformContext` sustituyen el contenido ajeno por líneas del host, sin borrar nada. La procedencia de accesos se sigue registrando por run y por operación.
- **Proveedores por configuración SQLite.** El `ModelRuntime` de Pi se configura desde SQLite con los mismos guardas de endpoint; los secretos viajan por `SecretStore`/`SecretBroker` (Pi nunca los persiste ni los registra). Basalt y cualquier endpoint compatible entran como openai-compatible; el side client de Ollama se conserva.
- **Eventos y protocolo sin cambios.** Los eventos de Pi se mapean al catálogo existente de Studio Protocol. La compactación es ahora la nativa de Pi.

**Remediación R0–R5.** Perfil por entorno, transporte local anónimo, cesión segura, compactación con sugerencias y controles de procedencia. Ver [evidencia](docs/desarrollo/PI-REMEDIACION.md).

**Nota de inferencia.** Servidores de concurrencia única como Basalt se verifican solo con pruebas de inferencia real secuenciales, que ejecuta Chris.

## 0.0.9 — interfaz, contexto y razonamiento (candidato)

Sin publicar y sin firma. Migración 0031 (`runs.reasoning_settings_json`, aditiva), con copia de la base antes de aplicar. Desarrollado por Claude. Sin verificación por un agente distinto.

### Rendimiento del motor (ADR-110)

- Lo ya enviado al modelo no se reescribe entre peticiones (registro de operaciones, nota del plan y adjuntos), para que la caché de prefijo del servidor se aproveche. Anthropic pide caché y la entrada informada incluye lo leído de ella.
- `fs.edit` admite varios cambios del mismo archivo en una operación y una aprobación; `fs.read_file` indica desde qué línea seguir.
- Métricas opcionales con `CAS_PERF_LOG` y herramientas de comparación en `tools/scripts/perf-*.mjs`.

### Interfaz (UX-01, UX-03, UX-04, UX-05)

- El plan de tareas crece con la conversación: sin altura máxima ni desplazamiento propio; se desplaza con la conversación y conserva sus estados, subtareas, dependencias y contador.
- Al finalizar una ejecución con todo completado, el plan se oculta solo; queda una opción discreta para volver a verlo. Ocultar no borra: la persistencia, los estados y las evidencias se conservan.
- El panel de contexto se resume en una sola línea (`% usado` a la izquierda, cantidades a la derecha), sin símbolos ni leyendas redundantes; la aclaración de estimación vive en una ayuda contextual discreta y el umbral de compactación se informa desde su selector.
- El borde izquierdo del panel de contexto y el borde inferior del header usan un separador de 1 px coherente; el inferior llega hasta el extremo derecho de la ventana, incluidos los controles de ventana, y sigue condicional al panel derecho.

### Correcciones (BUG-01)

- El historial de compactaciones vuelve a listar sus registros: el listado enviaba un parámetro no declarado que el esquema estricto rechazaba; el cliente de prueba ahora valida con el esquema real y hay pruebas de regresión.

### Razonamiento por proveedor y modelo (MOD-01, UX-02)

- Capacidades de razonamiento explícitas por proveedor/modelo (ADR-109): niveles de esfuerzo y presupuesto de tokens son dimensiones independientes; solo se envía lo que el adaptador admite de verdad.
- La elección del run se persiste (`runs.reasoning_settings_json`) y se conserva al reanudar; una elección nueva solo se guarda si el proveedor la admite.
- Selector de razonamiento junto al selector del modelo: muestra solo niveles admitidos, recuerda la selección por modelo y aplica a solicitudes posteriores sin alterar una ejecución en curso. Hoy aparece con Basalt (`off`, `low`, `high`, detectado en su `/props`); en los demás proveedores sigue oculta. Anthropic ya no pide `thinking` en peticiones con herramientas.
- Ajustes de proveedor y overrides de modelo aceptan el esfuerzo de razonamiento; `ModelSettings` incluye el selector por modelo.

### Correcciones de la integración

- Enviar adjuntos funciona desde la aplicación (diálogo, pegar y arrastrar), también un mensaje sin texto, y los adjuntos anteriores siguen llegando al modelo.
- Una vista previa de cambio recortada permite leer el contenido completo mientras la aprobación está pendiente.
- El contador de una ejecución reanudada conserva el tiempo ya trabajado (tras reiniciar la aplicación empieza de cero) y no vuelve a cero al regresar a la conversación.
- Un plan completado deja de dibujarse hasta que se pide con «Ver el plan».

### Adjuntos (verificación E8)

- La extracción de PDF/DOCX se registra al preparar el archivo (`extractedChars`, `transformed`) con los bytes ya en mano; pruebas de integración recorren inspección por bytes reales, registros honestos y las partes que recibe el modelo (texto de documentos, aviso honesto de escaneados, imágenes solo con modelos con visión).

## 0.0.8 — permisos, autonomía y disposición de la conversación (candidato, 2026-12-13)

Sin publicar y sin firma. Migraciones 0029 (adjuntos, sin interfaz) y 0030 (modos de permiso), con copia de la base antes de aplicarlas. Desarrollado por Claude. Sin verificación por un agente distinto. La aceptación del sistema de permisos queda para una sesión real de desarrollo.

### Permisos y autonomía (ADR-108)

- Sistema de permisos reemplazado: tres modos (Manual, Aceptar ediciones, Acceso completo) y reglas `Read`, `Edit` y `Terminal` para denegar, preguntar o permitir.
- En Acceso completo solo detienen las reglas propias y el borrado de una unidad, el perfil, el sistema o la carpeta de trabajo entera. Repetir una operación ya no pide permiso.
- Eliminados Repeat Guard, la matriz por capacidad, las reglas recordadas anteriores y las listas de comandos destructivos.
- Al actualizar, un proyecto en el acceso completo anterior queda en «Aceptar ediciones» con un aviso para activar el nuevo: no se amplían permisos en silencio.

### Conversación

- Un solo desplazamiento vertical en el área central; el composer y sus selectores quedan anclados abajo.

### Adjuntos (ADR-107)

- Botón `+` del composer con diálogo nativo de archivos, pegado de imágenes con Ctrl+V y arrastrar y soltar; múltiples adjuntos por mensaje con límites de cantidad y tamaño revalidados contra el contenido real.
- Miniaturas de imágenes y chips con nombre y tamaño para documentos; quitar adjuntos antes del envío; envío posible sin texto cuando hay adjuntos.
- Las imágenes adjuntas se envían de verdad a los modelos compatibles: openai-compatible (`image_url` en data URL, verificado contra Basalt/Qwen4 con una imagen sintética), anthropic (bloques `base64`) y openai (`input_image`). Las rutas locales nunca se envían como sustituto del contenido.
- Las imágenes de los mensajes se muestran en el historial y se abren en una vista ampliada que se cierra con Escape.
- Documentos con texto extraíble (TXT, Markdown, JSON, CSV, XML, YAML, código, logs, PDF, DOCX) se adjuntan como datos no confiables enmarcados; lo que no se puede extraer se informa, no se afirma.
- Archivos administrados por hash de contenido fuera de SQLite, huérfanos y temporales con limpieza; los adjuntos no conceden confianza sobre su carpeta de origen.
- El formulario de creación de agentes explica que la disponibilidad de herramientas y su autorización dependen de la política efectiva de permisos, no de una pregunta por operación.

## 0.0.7 — composer refinado y plan de tareas dinámico (candidato, 2026-12-13)

Sin publicar y sin firma. Sin migraciones nuevas. Desarrollado por CAS (primera pasada del composer) y Claude (corrección visual y plan de tareas). Sin verificación por un agente distinto.

### Composer

- Los dos composers se corrigieron por comparación visual con Claude Code Desktop: iconos y texto legibles, selectores debajo de la caja en bienvenida y repartidos a izquierda y derecha en la conversación (`DESIGN-SYSTEM.md` §20.1).
- Envío siempre visible: atenuado sin texto y sobre fondo de acento al escribir, con flecha arriba en bienvenida y de retorno en la conversación. Micrófono a la izquierda del envío y cuadrado de detención pequeño.

### Plan de tareas

- El plan de trabajo activo ya no queda atrás: acompaña la ejecución, debajo de lo último que hizo el agente y encima del indicador de actividad (`DESIGN-SYSTEM.md` §20.2).
- El plan se actualiza en el mismo elemento, conserva si estaba contraído y no baja a quien subió a leer. Es un cambio de presentación: el runtime de planificación no cambia.

## 0.0.6 — consolidación del desarrollo autónomo (candidato, 2026-12-13)

Sin publicar y sin firma. Verificado por un agente distinto, solo en los cambios de 0.0.6 (`ENTREGA-CANDIDATO-0.0.6.md`). Migración 0028 (confianza por carpeta).

### Confianza y permisos

- Confianza en el espacio de trabajo por carpeta, persistente y revocable (ADR-104). Las carpetas ya concedidas quedan confiables con su acceso; las nuevas se añaden con lectura y escritura tras confirmarlo.
- En Acceso completo, editar, volver a editar, probar, compilar y cambiar de rama ya no pide confirmación (ADR-105). Una inserción repetida no duplica contenido y un comando de efectos desconocidos se confirma antes de repetirse.
- Las formas forzadas o destructivas de Git, las publicaciones y `format` de una unidad piden aprobación también envueltas, redirigidas o con otra escritura del programa (hallazgos de la verificación independiente).
- Un comando detenido por tiempo límite se confirma antes de repetirse. No se crean puntos de restauración de una carpeta sin confianza.
- `cmd /c` se clasifica por lo que ejecuta: un borrado envuelto ahora pide aprobación. Publicar fuera del equipo también.

### Interfaz

- Sugerencias de inicio por especialidad del agente (ADR-103).
- Actividad de herramientas, grupo de conversaciones, separadores y composer (ADR-106).

## 0.0.5 — candidato de uso interno (2026-12-13)

Sin publicar y sin firma. La verificación por un agente distinto que exige `AGENTS.md` queda **pendiente** para el cierre formal de la versión. Sin migraciones de base de datos nuevas.

### Fiabilidad

- Una aprobación de un comando largo ya no rompe la lista de aprobaciones ni deja la herramienta en curso (E0, ADR-094).
- Errores de proveedores locales distinguidos por causa: conexión, carga del modelo, primer token e inactividad (E1, ADR-096).
- Se puede reanudar con otro modelo, a elección; las interrupciones tienen cierre visible (E2, ADR-097).
- La compactación tiene presupuesto de salida suficiente, progreso y cancelación (E3, ADR-098).

### Permisos

- Menos confirmaciones para consultas de solo lectura, también compuestas, sin relajar las operaciones sensibles, destructivas o inciertas (E6, ADR-095).
- Las confirmaciones son ventanas propias de CAS y reflejan el permiso efectivo (E8, ADR-101).

### Modelos locales

- Ventana de contexto y capacidades leídas de Ollama, parámetros por modelo, carga y descarga manual (E4 y E5, ADR-099).

### Interfaz

- «Enviar ahora» sin cortar la operación en curso; Ctrl+Intro pone en cola (E7, ADR-100).
- Lista de tareas, actividad de herramientas en tres niveles, tarjeta de archivos, panel de contexto y composer compacto según Claude Code Desktop (E8, `DESIGN-SYSTEM.md` §20).
- Indicador de actividad con estado real, botón para volver al final y credenciales ocultas en el historial de comandos (E9).
- Sugerencias de continuación sin solicitudes adicionales al modelo (E10, ADR-102).

### Limitaciones conocidas

- Sin validar con Ollama ni Basalt reales.
- `pnpm check` puede fallar de forma intermitente en `transport-robustness.test.ts` (ver `BACKLOG.md`).
- Adjuntar archivos y dictado siguen deshabilitados.

## 0.0.4 — candidato (2026-12-13)

Sin publicar. Instalación limpia recomendada.

### Autonomía y permisos

- Tres modos: Preguntar siempre, Desarrollo y Completo, configurables de forma global, por proyecto y por agente; las denegaciones prevalecen.
- Menos interrupciones de «Permitir una vez» en el trabajo ordinario dentro de las carpetas concedidas.
- Las herramientas internas (planes y artefactos) no piden aprobación y funcionan sin carpeta.

### Planificación y trabajo del agente

- Planes de trabajo con subtareas, dependencias, motivos, evidencias e historial, como tarjetas en la conversación y un indicador compacto.
- Cola de mensajes escritos mientras el agente trabaja.
- Biblioteca de artefactos.

### Interfaz y organización

- Diseño V2.5.
- Cronología de herramientas y razonamiento, composer con desglose del contexto y umbral de compactación ajustable.
- Proyectos, navegación y paneles; títulos, fijado, archivo y bifurcación de conversaciones.
- Git y worktrees; perfil de usuario local.

### Datos y privacidad

- Eliminar una conversación borra su contenido de la base; las escrituras tardías se descartan.
- Copia de seguridad antes de cualquier migración pendiente.
- El perfil de desarrollo está separado del de la aplicación instalada.

### Contexto

- Correcciones de retención, estimación y resumen (E10.2). La validación con modelos reales sigue pendiente.

### Correcciones de la auditoría independiente (CAS-004-01 a 11)

- Una respuesta en curso no gana herramientas ni permisos si cambia el proyecto, el agente o las carpetas.
- Lo que sale de un plan se queda en el proyecto y con el agente que lo escribieron; la nota de recuperación no sobrevive a la revocación.
- Un archivo sensible nombrado en un comando pide aprobación en cualquier modo.
- Los planes llenos se pueden cerrar o sustituir; progreso y límites coherentes; sin éxitos falsos al descartar una escritura.
- Colas huérfanas reconciliadas al arrancar; permisos revisados otra vez antes de crear un worktree.

## 0.0.3 — 2026-12-12

Candidato de prueba de E10.2: retención de contexto. Ver ADR-077.

## 0.0.2 — 2026-12-12

R3.1: continuidad de la ejecución del agente.
