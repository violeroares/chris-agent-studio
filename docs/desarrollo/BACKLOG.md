# Backlog para próximas versiones

Nada de esto está implementado ni diseñado. Las filas marcadas con (0.0.4) se registraron al cerrar CAS 0.0.4 (2026-12-13) y se conservan; las demás se registraron durante el uso real (dogfooding) de 0.0.4, en tres tandas de pruebas, y están agrupadas por área para la próxima versión (0.0.5). Prioridad 0.0.5: estabilidad de proveedores locales, recuperación de ejecuciones y compactación de contexto, por encima de las mejoras visuales.

## Recuperación de ejecuciones y proveedores

| Elemento | Nota |
|---|---|
| Al cambiar de Ollama a Basalt en una conversación pausada, el composer y el panel de contexto muestran correctamente Basalt, pero al presionar Reanudar los logs evidencian una solicitud al proveedor original Ollama | Prioridad alta. La UI refleja la selección, pero la ejecución reanuda con el proveedor anterior |
| Investigar la asociación entre ejecución, conversación, agente, modelo y proveedor al reanudar | Determinar en qué momento se fija el proveedor/modelo de una ejecución y por qué la selección vigente no se aplica al reanudar |
| Diseñar una recuperación segura que permita cambiar de proveedor cuando sea compatible, sin repetir operaciones ya realizadas | Compatibilidad de herramientas y capacidades entre proveedores; no duplicar operaciones completadas antes de la pausa |
| Mostrar claramente qué proveedor y modelo está utilizando realmente una ejecución | Visibilidad del proveedor/modelo efectivo (no solo del seleccionado) en composer, panel de contexto y logs |

## Diálogos y confirmaciones

| Elemento | Nota |
|---|---|
| Modales propios de CAS para los diálogos nativos de Windows: ampliar permisos de un proyecto o agente, autorizar escritura en una carpeta, confirmar operaciones sensibles y otras confirmaciones que hoy usan diálogos del sistema | Componente reutilizable único, con el diseño V2.5, temas claro/oscuro, accesibilidad e i18n (es, en). Mantener las garantías actuales: la autoridad para conceder permisos sigue en el proceso principal, nunca en el renderer |
| Los mensajes de confirmación deben reflejar los permisos efectivos y el modo de autonomía seleccionado | El diálogo «Permitir escritura» indica que cada escritura pedirá aprobación aunque el proyecto esté en modo Desarrollo |
| Investigar la clasificación y aplicación de permisos de comandos individuales y compuestos de PowerShell: CAS pidió aprobación en modo Desarrollo por el comando individual `git branch --show-current` y por los compuestos `git status --short; git branch --show-current` y `git status --short; git diff -- docs/desarrollo/BACKLOG.md` | Prioridad alta. El problema no se limita a los compuestos con punto y coma. Permitir automáticamente las operaciones de lectura seguras reconocidas (individuales y, en su caso, compuestos cuyos componentes lo sean); mantener las garantías actuales para operaciones sensibles, desconocidas o modificadoras |

## Interfaz

| Elemento | Nota |
|---|---|
| Explicación visual de los campos deshabilitados | |
| Animaciones de los planes de trabajo: spinner o pulso en tareas en curso; transición breve al completar; barra de progreso con animación sutil que no simule avances; indicador diferenciado de espera de aprobación; animación del indicador compacto sobre el composer | Ampliar a todos los indicadores de actividad del agente: Razonando, Generando, lectura y escritura de archivos, ejecución de herramientas e inicialización de modelos. Animaciones sutiles y consistentes, vinculadas al estado real de ejecución; detenerlas cuando no exista actividad real; respetar movimiento reducido, temas claro/oscuro y diseño V2.5 |
| El panel Contexto y uso mostró «Lectura» tras conceder lectura y escritura a la carpeta del proyecto, aunque la escritura funcionó | Revisar la actualización del estado visible y su coherencia con los permisos efectivos |

## Estabilidad de proveedores locales

| Elemento | Nota |
|---|---|
| Solicitudes fallidas o canceladas aproximadamente a los 30 segundos, tanto durante la inferencia como durante la carga inicial de Ollama | Prioridad alta. Investigar el origen exacto del timeout y diferenciar: conexión, carga del modelo, espera del primer token, inactividad del streaming y duración total |
| Evitar que una reanudación dirigida al proveedor incorrecto cargue simultáneamente dos modelos locales y agote los recursos del equipo | Vinculado a la recuperación de ejecuciones y proveedores; mitigar el impacto en máquinas con memoria limitada |
| Mejorar los mensajes de error y eliminar el texto duplicado de conservación del trabajo | Mensajes distinguibles por causa (timeout, carga, cancelación); sin texto repetido en la UI |
| Compactación de contexto (reducción del consumo de planificación y del historial) | Prioridad alta para 0.0.5; ver también «Reducir el contexto que consume la planificación» en Ejecución y evaluación del agente |

## Modelos y contexto

| Elemento | Nota |
|---|---|
| El aviso de compatibilidad de herramientas permanece visible tras habilitarlas explícitamente y usarlas correctamente | Dogfooding 0.0.4 |
| Ampliar la integración de Ollama: detección de modelos cargados y descargados; diferenciación entre contexto máximo y efectivo; configuración de keep_alive; precarga y descarga manual; protección contra la descarga de modelos usados por ejecuciones activas | Arquitectura extensible a otros proveedores |
| Descubrimiento de capacidades mediante la API nativa de Ollama | |
| Detección automática de la ventana de contexto máxima y efectiva del modelo | |
| Habilitar la configuración manual de la ventana de contexto por modelo | |
| Habilitar los parámetros individuales de generación por modelo | |
| Mostrar información del modelo cargado (cuantización, memoria, distribución CPU/GPU) cuando el proveedor la informe | |

## Ejecución y evaluación del agente

| Elemento | Nota |
|---|---|
| Enviar ahora: incorporar mensajes durante una ejecución activa (agent steering) | (0.0.4) |
| Integrar lo anterior con la cola y con los planes del agente | (0.0.4). Depende del anterior |
| Mejorar el criterio de finalización de tareas cuando alguna comprobación no pudo realizarse | |
| Fallo de la primera solicitud a un modelo Ollama todavía sin cargar | (0.0.4). Observado en E11.1 (ver `E11.1-ENTREGA.md` §9). Reproducido en la segunda tanda: tras 5 minutos de inactividad Ollama descargó el modelo; CAS mostró «El proveedor no respondió» mientras lo cargaba; con Reanudar la ejecución continuó correctamente. Prioridad alta. Contemplar detección del estado de carga, timeouts diferenciados, indicador visual de inicialización, cancelación y recuperación segura sin duplicar operaciones |
| Reducir el contexto que consume la planificación | (0.0.4). Unos 1.200 tokens por solicitud (estimación) |
| Investigar la detección de escrituras repetidas: distinguir escrituras idénticas sin efectos, correcciones legítimas de contenido y reintentos de operaciones con resultado incierto | Mantener las protecciones de seguridad actuales; evitar aprobaciones innecesarias sin permitir repeticiones peligrosas |
| CAS-004-12: coste de reconstruir los planes | (0.0.4). Medir con el uso antes de optimizar |
| CAS-004-13: la numeración revela que hubo planes anteriores | (0.0.4). Limitación conocida y aceptada |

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
| Presión de memoria detectada al ejecutar modelos locales grandes | Considerar en los timeouts y en la mitigación de doble carga de modelos (Estabilidad de proveedores locales) |
| El archivo de paginación se trasladó del HDD al SSD NVMe para reducir el impacto sobre el rendimiento del sistema | Ajuste del entorno de pruebas |
| No atribuir automáticamente los problemas de recursos del sistema operativo a CAS | Distinguir límites del entorno de fallos del producto |