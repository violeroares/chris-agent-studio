# Backlog para próximas versiones

Salvo donde una nota de resolución dice lo contrario, nada de esto está implementado. Las filas marcadas con (0.0.4) se registraron al cerrar CAS 0.0.4 (2026-12-13) y se conservan; las demás se registraron durante el uso real (dogfooding) de 0.0.4, en tres tandas de pruebas, y están agrupadas por área para la próxima versión (0.0.5). Prioridad 0.0.5: estabilidad de proveedores locales, recuperación de ejecuciones y compactación de contexto, por encima de las mejoras visuales.

## Orden de implementación aprobado para 0.0.5

Las etapas conservan su numeración histórica. E6 subió de P1 a P0 por la fricción observada en el dogfooding y se implementa justo después de E0. Tras E0, E6, E1, E2 y E3 habrá una compilación intermedia y pruebas reales con CAS; E4, E5 y E7–E10 quedan para después.

| Etapa | Contenido | Prioridad |
|---|---|---|
| E0 | Integridad y recuperación de aprobaciones | P0 |
| E6 | Permisos, clasificación de comandos y operaciones repetidas | P0 |
| E1 | Estabilidad de proveedores y timeouts | P0 |
| E2 | Recuperación de ejecuciones y cambio de proveedor | P0 |
| E3 | Compactación de contexto | P0 |
| E4 | Detección de contexto y parámetros por modelo | P1 |
| E5 | Gestión de modelos locales y recursos | P1 |
| E7 | Enviar ahora durante una ejecución | P1 |
| E8 | Diálogos propios de CAS | P2 |
| E9 | Animaciones, navegación y mejoras visuales | P2 |
| E10 | Sugerencias contextuales de continuación y respuestas rápidas | P2 |

## E0 — Integridad y recuperación de aprobaciones (P0)

Al ingresar a Aprobaciones → Pendientes, CAS muestra: `column "approvals.view_json" holds an invalid value`. También se observaron ejecuciones bloqueadas en «Esperando aprobación» sin ninguna tarjeta visible ni posibilidad de aprobar o denegar. El perfil instalado de CAS 0.0.4 fue creado desde cero: no asumir que el problema proviene de datos heredados de versiones anteriores.

| Elemento | Nota |
|---|---|
| Investigar la serialización, persistencia, deserialización y validación de `approvals.view_json` | Un registro inválido no debe impedir visualizar las demás aprobaciones válidas |
| Identificar las condiciones que generan registros inválidos o incompatibles | Revisar la compatibilidad entre los esquemas de persistencia y protocolo |
| Recuperar las solicitudes pendientes cuando sea posible; resolver de manera segura las irrecuperables | Nunca aprobar automáticamente una operación |
| Garantizar que toda aprobación pendiente sea accesible desde la conversación o el centro de aprobaciones | Evitar aprobaciones huérfanas y bloqueos indefinidos |
| Cancelación segura de aprobaciones al detener una ejecución | Recuperar correctamente las solicitudes pendientes al reabrir una conversación o reiniciar la aplicación |
| Coherencia entre persistencia, herramientas, ejecución, planificación e interfaz | Mensajes de error comprensibles y localizados |
| Pruebas de regresión con registros válidos, inválidos y de formatos anteriores | Verificar que las correcciones no debiliten las políticas de seguridad |

**Resuelto en 0.0.5 (verificado con pruebas).** Causa raíz: `terminal.run` acepta comandos de hasta 8.000 caracteres, pero la vista de aprobación admitía 2.000 (la regla de comando, 4.000). La fila se escribía y después no se podía leer: rompía toda la lista de aprobaciones y las llamadas de la conversación, dejaba la aprobación huérfana y la herramienta en «En ejecución». Ver ADR-094. Pendiente de confirmar en uso real: los cierres sin mensaje explicativo (E2).

## E2 — Recuperación de ejecuciones y cambio de proveedor

| Elemento | Nota |
|---|---|
| Planes finalizados con pendientes mientras una herramienta continúa figurando como «En ejecución» | Parte de la inconsistencia entre estados de ejecución, herramientas, planificación y aprobaciones |
| Interrupciones sin un mensaje final explicativo | Dar cierre visible a toda interrupción |
| Investigar el ciclo de vida de las herramientas | Durante la creación de un PR, GitHub CLI falló y un comando posterior de 4.713 caracteres quedó aparentemente en ejecución. El push había sido exitoso, pero el PR no fue creado. No asumir todavía la causa |
| Al cambiar de Ollama a Basalt en una conversación pausada, el composer y el panel de contexto muestran correctamente Basalt, pero al presionar Reanudar los logs evidencian una solicitud al proveedor original Ollama | Prioridad alta. La UI refleja la selección, pero la ejecución reanuda con el proveedor anterior |
| Investigar la asociación entre ejecución, conversación, agente, modelo y proveedor al reanudar | Determinar en qué momento se fija el proveedor/modelo de una ejecución y por qué la selección vigente no se aplica al reanudar |
| Diseñar una recuperación segura que permita cambiar de proveedor cuando sea compatible, sin repetir operaciones ya realizadas | Compatibilidad de herramientas y capacidades entre proveedores; no duplicar operaciones completadas antes de la pausa |
| Mostrar claramente qué proveedor y modelo está utilizando realmente una ejecución | Visibilidad del proveedor/modelo efectivo (no solo del seleccionado) en composer, panel de contexto y logs |

**E2 resuelto en 0.0.5 (pruebas con proveedores simulados).** Ver ADR-097. Sin cambios: un plan con muchas operaciones y ninguna tarea en curso refleja que el modelo no actualizó el plan; CAS no inventa progreso.

## E6 — Permisos, clasificación de comandos y operaciones repetidas (P0)

| Elemento | Nota |
|---|---|
| Confirmaciones innecesarias y repetidas incluso en Acceso completo | Reducir fricción sin debilitar la seguridad |
| Falsos positivos en comandos de solo lectura que utilizan `git diff --name-only`, `git log`, `git ls-tree` y `Select-String` | Reconocer estas variantes como lectura segura |
| Términos como `secrets`, `.env` y `credentials` utilizados únicamente como patrones de búsqueda provocan advertencias de acceso a archivos sensibles | Diferenciar patrones textuales de accesos efectivos a archivos sensibles |
| Interpretar correctamente comandos compuestos y pipelines de PowerShell | Prioridad alta. El problema no se limita a los compuestos con punto y coma |
| Investigar la clasificación y aplicación de permisos de comandos individuales y compuestos de PowerShell: CAS pidió aprobación en modo Desarrollo por el comando individual `git branch --show-current` y por los compuestos `git status --short; git branch --show-current` y `git status --short; git diff -- docs/desarrollo/BACKLOG.md` | Permitir automáticamente las operaciones de lectura seguras reconocidas (individuales y, en su caso, compuestos cuyos componentes lo sean); mantener las garantías actuales para operaciones sensibles, desconocidas o modificadoras |
| Mantener las protecciones reales para operaciones sensibles, desconocidas o destructivas | Verificar el comportamiento tanto en Desarrollo como en Acceso completo |

**Resuelto en 0.0.5 (verificado con pruebas automatizadas; falta confirmar en dogfooding).** Ver ADR-095. Siguen preguntando en modo Desarrollo los comandos que ejecutan código (`npm test`, scripts) y en cualquier modo los sensibles, destructivos o de resultado incierto. No se reprodujo el aviso repetido por `git status --short` en Acceso completo: con los datos disponibles solo lo explica un modo efectivo más estricto que el elegido.

## E1 — Estabilidad de proveedores locales

| Elemento | Nota |
|---|---|
| Solicitudes fallidas o canceladas aproximadamente a los 30 segundos, tanto durante la inferencia como durante la carga inicial de Ollama | Prioridad alta. Investigar el origen exacto del timeout y diferenciar: conexión, carga del modelo, espera del primer token, inactividad del streaming y duración total |
| Evitar que una reanudación dirigida al proveedor incorrecto cargue simultáneamente dos modelos locales y agote los recursos del equipo | Vinculado a la recuperación de ejecuciones y proveedores; mitigar el impacto en máquinas con memoria limitada |
| Mejorar los mensajes de error y eliminar el texto duplicado de conservación del trabajo | Mensajes distinguibles por causa (timeout, carga, cancelación); sin texto repetido en la UI |
| Compactación de contexto (reducción del consumo de planificación y del historial) — E3 | Prioridad alta para 0.0.5; ver también «Reducir el contexto que consume la planificación» en Ejecución y evaluación del agente |

**E1 resuelto en 0.0.5 (pruebas con proveedores simulados; falta validar con Ollama y Basalt reales).** Ver ADR-096. La compactación se trata en E3.

## E3 — Compactación de contexto (P0)

| Elemento | Nota |
|---|---|
| Compactación de contexto | Prioridad alta para 0.0.5; incluida en «Estabilidad de proveedores locales» como referencia cruzada |

**E3 resuelto en 0.0.5 (pruebas con un proveedor simulado; falta validar con Ollama y Basalt reales).** Ver ADR-098. Causa: sin ventana declarada se suponían 8.192 tokens y de ahí salía el límite de salida del resumen (2.048), insuficiente para un modelo que razona antes de responder. Pendiente relacionado, en E4: detectar la ventana real del modelo, que es lo que reduce el número de partes.

## E4 — Detección de contexto y parámetros por modelo (P1)

| Elemento | Nota |
|---|---|
| El aviso de compatibilidad de herramientas permanece visible tras habilitarlas explícitamente y usarlas correctamente | Dogfooding 0.0.4 |
| Descubrimiento de capacidades mediante la API nativa de Ollama | |
| Detección automática de la ventana de contexto máxima y efectiva del modelo | |
| Habilitar la configuración manual de la ventana de contexto por modelo | |
| Habilitar los parámetros individuales de generación por modelo | |
| Mostrar información del modelo cargado (cuantización, memoria, distribución CPU/GPU) cuando el proveedor la informe | |

## E5 — Gestión de modelos locales y recursos (P1)

| Elemento | Nota |
|---|---|
| Ampliar la integración de Ollama: detección de modelos cargados y descargados; diferenciación entre contexto máximo y efectivo; configuración de keep_alive; precarga y descarga manual; protección contra la descarga de modelos usados por ejecuciones activas | Arquitectura extensible a otros proveedores |

**E4 y E5 resueltos en 0.0.5 (pruebas con un Ollama simulado; falta validar con uno real).** Ver ADR-099. Sin información de modelos cargados para proveedores que no la ofrecen.

## E7 — Enviar ahora durante una ejecución (P1)

| Elemento | Nota |
|---|---|
| Enviar ahora: incorporar mensajes durante una ejecución activa (agent steering) | (0.0.4) |
| Integrar lo anterior con la cola y con los planes del agente | (0.0.4). Depende del anterior |

**E7 resuelto en 0.0.5.** Ver ADR-100.

## E8 — Diálogos y confirmaciones propios (P2)

| Elemento | Nota |
|---|---|
| Modales propios de CAS para los diálogos nativos de Windows: ampliar permisos de un proyecto o agente, autorizar escritura en una carpeta, confirmar operaciones sensibles y otras confirmaciones que hoy usan diálogos del sistema | Componente reutilizable único, con el diseño V2.5, temas claro/oscuro, accesibilidad e i18n (es, en). Mantener las garantías actuales: la autoridad para conceder permisos sigue en el proceso principal, nunca en el renderer |
| Los mensajes de confirmación deben reflejar los permisos efectivos y el modo de autonomía seleccionado | El diálogo «Permitir escritura» indica que cada escritura pedirá aprobación aunque el proyecto esté en modo Desarrollo |

**E8 resuelto en 0.0.5.** Ver ADR-101. Por decisión del usuario, E8 incluye además la referencia visual de Claude Code Desktop (`docs/diseno/DESIGN-SYSTEM.md` §20): lista de tareas, actividad de herramientas en tres niveles, tarjeta de archivos, panel de contexto, composer compacto, indicador de actividad y tamaños.

## E9 — Interfaz, animaciones y navegación (P2)

| Elemento | Nota |
|---|---|
| Explicación visual de los campos deshabilitados | |
| Animaciones de los planes de trabajo: spinner o pulso en tareas en curso; transición breve al completar; barra de progreso con animación sutil que no simule avances; indicador diferenciado de espera de aprobación; animación del indicador compacto sobre el composer | Ampliar a todos los indicadores de actividad del agente: Razonando, Generando, lectura y escritura de archivos, ejecución de herramientas e inicialización de modelos. Animaciones sutiles y consistentes, vinculadas al estado real de ejecución; detenerlas cuando no exista actividad real; respetar movimiento reducido, temas claro/oscuro y diseño V2.5 |
| Pérdida ocasional del scroll automático después de resolver aprobaciones | Se sospecha que sucede con «Permitir siempre», pero no está confirmado. Mantener el seguimiento automático cuando el usuario está al final de la conversación; respetar la posición cuando se desplaza manualmente hacia arriba; incorporar un acceso para volver al final cuando exista contenido nuevo fuera de pantalla |
| Mostrar las aprobaciones pendientes de manera accesible | Mostrar «Esperando aprobación» en lugar de «Generando» cuando corresponda |
| Unificar la presentación visual de comandos completados, denegados, fallidos y cancelados | Permitir inspeccionar comandos largos con las redacciones necesarias para proteger información sensible |
| Conservar la selección de proyecto y agente al navegar por la pantalla de permisos | |
| El panel Contexto y uso mostró «Lectura» tras conceder lectura y escritura a la carpeta del proyecto, aunque la escritura funcionó | Revisar la actualización del estado visible y su coherencia con los permisos efectivos |

**E9 resuelto en 0.0.5 (verificado con pruebas y capturas; falta confirmar en dogfooding).** El historial oculta lo que parece una credencial; la tarjeta de aprobación sigue mostrando el comando exacto. La barra de progreso de planes dejó de mostrarse: el avance queda en el contador.

## E10 — Sugerencias contextuales de continuación (P2)

Incorporar opciones seleccionables debajo de las respuestas del agente, similares a las sugerencias de continuación de Claude y Codex.

| Elemento | Nota |
|---|---|
| Entre una y tres sugerencias dinámicas y relevantes | Generadas según la respuesta, el contexto, el plan y el trabajo pendiente |
| Al seleccionar una sugerencia, enviar el mensaje correspondiente como una nueva intervención del usuario | Permitir ignorarlas y escribir normalmente |
| No mostrar sugerencias genéricas, repetitivas o innecesarias | Utilizar una estructura validada e independiente del proveedor |
| Evitar solicitudes adicionales al modelo exclusivamente para generarlas, siempre que sea posible | Respetar los permisos y confirmaciones existentes |
| Diferenciar sugerencias opcionales de preguntas que requieren una decisión | Compatibilidad con español, inglés, modo claro y oscuro |

**E10 resuelto en 0.0.5.** Ver ADR-102.

## Ejecución y evaluación del agente

| Elemento | Nota |
|---|---|
| Mejorar el criterio de finalización de tareas cuando alguna comprobación no pudo realizarse | |
| Fallo de la primera solicitud a un modelo Ollama todavía sin cargar | (0.0.4) Ver E1. Observado en E11.1 (ver `E11.1-ENTREGA.md` §9). Reproducido en la segunda tanda: tras 5 minutos de inactividad Ollama descargó el modelo; CAS mostró «El proveedor no respondió» mientras lo cargaba; con Reanudar la ejecución continuó correctamente. Prioridad alta. Contemplar detección del estado de carga, timeouts diferenciados, indicador visual de inicialización, cancelación y recuperación segura sin duplicar operaciones |
| Reducir el contexto que consume la planificación | (0.0.4) Unos 1.200 tokens por solicitud (estimación). En 0.0.5 (E3) se quitaron de las definiciones los límites que ya valida la app; el ahorro es parcial |
| Investigar la detección de escrituras repetidas: distinguir escrituras idénticas sin efectos, correcciones legítimas de contenido y reintentos de operaciones con resultado incierto | Mantener las protecciones de seguridad actuales; evitar aprobaciones innecesarias sin permitir repeticiones peligrosas |
| CAS-004-12: coste de reconstruir los planes | (0.0.4) Medir con el uso antes de optimizar |
| CAS-004-13: la numeración revela que hubo planes anteriores | (0.0.4) Limitación conocida y aceptada |

## Resultados positivos verificados (dogfooding 0.0.4)

| Elemento | Nota |
|---|---|
| Persistencia de conversación, agente, permisos, modelo seleccionado, plan y estado pausado después de reiniciar Windows | Verificado en la tercera tanda de pruebas |
| Basalt funciona correctamente en una conversación nueva, incluyendo herramientas de terminal y modo Acceso completo | |
| Basalt informa correctamente su ventana de contexto de 262.144 tokens | |
| La selección manual del modelo funciona en conversaciones nuevas | |

## Condiciones del entorno de pruebas

| Elemento | Nota |
|---|---|
| Windows con 32 GB de RAM y RTX 5070 Ti de 16 GB | Entorno de dogfooding de CAS 0.0.4 |
| Presión de memoria detectada al ejecutar modelos locales grandes | Considerar en los timeouts y en la mitigación de doble carga de modelos (E1) |
| El archivo de paginación se trasladó del HDD al SSD NVMe para reducir el impacto sobre el rendimiento del sistema | Ajuste del entorno de pruebas |
| No atribuir automáticamente los problemas de recursos del sistema operativo a CAS | Distinguir límites del entorno de fallos del producto |

## Pendiente tras 0.0.5

| Elemento | Nota |
|---|---|
| Comparar en uso real tamaños y proporciones con Claude Code Desktop | Las capturas de referencia no permiten saber su escala |
| Adjuntar archivos, dictado y selector de esfuerzo en el composer | Siguen deshabilitados: no existen todavía |
| Sugerencias propuestas por el propio agente | Ver ADR-102 |
| Fallo intermitente de `packages/providers/src/transport-robustness.test.ts` | Visto en CAS 0.0.5 durante `pnpm check`: el proceso de pruebas se cierra solo (`Worker exited unexpectedly`, código 3221226505). La corrida siguiente pasa. Causa sin investigar |
| Verificación independiente de CAS 0.0.5 | Exigida por `AGENTS.md` para el cierre formal; aplazada por decisión del usuario |

## Pendiente al cerrar 0.0.6

| Elemento | Nota |
|---|---|
| Confirmar con uso real (Basalt, Qwen4) que Acceso completo ya no interrumpe | Las regresiones usan un modelo de guion; no está confirmado con un proveedor local |
| Verificación por un agente distinto | Sigue pendiente la de 0.0.5 en su conjunto; la de 0.0.6 se hizo sobre sus cambios |
| Clasificación textual de comandos | No reconoce scripts, alias ni líneas armadas con variables; la terminal no es un sandbox |
| Git habitual que aún pregunta | `restore`, `reset`, `rebase`, `push`, los borrados y renombrados, y volver a ejecutar un script propio |
| Flecha de retorno en Icon System y reglas de ADR-106 en `docs/diseno/` | Hoy es un glifo local |
| Texto del diálogo de confianza | En voseo, como se dictó; el resto de la interfaz usa español neutro |

## Pendiente al cerrar 0.0.7

| Elemento | Nota |
|---|---|
| Aviso «Generación detenida» duplicado | Mejora menor. Al detener, aparece en la respuesta y otra vez debajo del plan |

## 0.0.8 — Permisos, autonomía y disposición de la conversación

**Implementado y verificado con pruebas; falta la aceptación en dogfooding.** Sistema de permisos reemplazado (ADR-108); Repeat Guard y detección de comandos destructivos como autorización, eliminados. Doble desplazamiento del área central corregido: los elementos absolutos de los mensajes escapaban a `.main` (`e2e/conversation-layout.test.ts`).

Pendiente:

- Modos Auto (requiere un modelo clasificador) y Plan.
- Aislamiento del sistema operativo para la terminal (N3).
- Límite actual de 500 llamadas al modelo por ejecución (`round_fuse`): revisar si basta para trabajos de horas.
- Observado en las capturas E2E: el plan puede mostrar «Finalizado con pendientes» mientras otra ejecución sigue generando (no investigado).
- Adjuntos (ADR-107): completados en esta versión — composer con botón `+`, Ctrl+V y arrastrar y soltar; envío real de imágenes a openai-compatible/anthropic/openai (verificado contra Basalt/Qwen4); vista ampliada con Escape; documentos extraíbles como datos no confiables; i18n es/en. Pendiente de aceptación en dogfooding: validación con proveedores remotos reales (OpenAI/Anthropic) y pruebas E2E de extremo a extremo con diálogo nativo.

## 0.0.9 — Optimización de contexto y ejecución prolongada (etapa futura)

Registrado al cerrar CAS 0.0.9. Nada de esto se implementa en 0.0.9; son tareas independientes para una versión posterior.

| Elemento | Nota |
|---|---|
| Optimización del consumo acumulado de tokens de entrada | En la ejecución anterior de dogfooding se acumularon ~64,18 millones de tokens de entrada. Investigar su optimización es una tarea propia, medida antes de cambiar |
| Aprovechamiento de caché de contexto cuando el proveedor lo permita | Evaluar prompt caching por proveedor (OpenAI/Anthropic/OpenAI-compatible) y su efecto sobre el coste y la latencia |
| Reducción de resultados redundantes de herramientas | Las mismas lecturas/búsquedas repetidas deben evitarse o resumirse; relacionado con CAS-004-12 (coste de reconstruir planes) |
| Gestión eficiente del contexto en ejecuciones prolongadas | Estrategias de retención, resumen progresivo y límites por tipo de contenido para trabajos de horas |
| Límites configurables de ejecución | Revisar el límite de 500 llamadas por ejecución (`round_fuse`) y permitir límites configurables sin debilitar la seguridad |
| Preparación para equipos de agentes | La futura coordinación de equipos de agentes requiere presupuesto de contexto por agente y contabilidad de tokens compartible |
| Selector de razonamiento del composer (UX-02) | La infraestructura existe (MOD-01: capacidades por proveedor/modelo, persistencia en `runs.reasoning_settings_json`), pero la UI permanece oculta hasta verificar qué formas de parámetro de esfuerzo admite cada adaptador; completar la verificación y mostrar el selector |
| Contabilidad de tokens de razonamiento sin duplicar | Verificar que los tokens de razonamiento informados por el proveedor no se cuenten dos veces en las métricas existentes |

## Rendimiento del motor (0.0.9)

- Ver lo implementado y lo pendiente en `docs/desarrollo/RENDIMIENTO-MOTOR.md` (ADR-110).

