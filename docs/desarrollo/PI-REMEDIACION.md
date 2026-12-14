# Remediación de CAS 0.0.10 sobre Pi 1.10.0

## Estado y alcance

| Etapa | Trabajo implementado | Evidencia focalizada registrada |
| --- | --- | --- |
| R0 | Perfil limpio explícito, marcador por entorno y retiro de la importación histórica. SQLite conserva las migraciones de esquema. | Perfil, 6 pruebas. |
| R1 | Transporte OpenAI-compatible local sin clave, modelo efectivo, parámetros, continuidad y errores. | 28 pruebas de HTTP, integración, reanudación y credenciales. |
| R2 | Autorización por operación, revisión del estado previo, resultados correlacionados, supervisión y prevención de duplicados. | 76 pruebas focalizadas en 9 archivos. Se ejecutaron con acceso al directorio temporal nativo de Windows. |
| R3 | Procedencia estricta, privacidad de inferencia y compactación, instrucciones vigentes, memoria y eliminación. | 51 pruebas focalizadas y una segunda pasada de 20 pruebas de integración y transporte. |
| R4 | Cesión de turno, compactación manual y automática, sugerencias, panel y métricas. | 47 pruebas focalizadas en 5 archivos, más integración de privacidad y compactación. |
| R5 | Retiro del streaming anterior de producción, compilación, regresión, matriz y entrega para revisión independiente. | Resultados de cierre al pie. |

## Hallazgos de la auditoría

| ID | Resolución aplicada y verificación |
| --- | --- |
| H01 | Sesiones nuevas con procedencia correlacionada con SQLite. Bloqueo ante marcadores ausentes, JSONL dañado, alcance desconocido o correlación inválida. Retirada la parte histórica. |
| H02 | Revocación filtra turnos, adjuntos y resultados antes del envío, incluso tras reiniciar. La interfaz conserva el historial. |
| H03 | El resumen se genera con una proyección autorizada, incluida la revisión del resumen previo y de los mensajes retenidos. |
| H04 | Aprobación ligada al digest, vigente al consumirla. Comprobación posterior al checkpoint y al aplicar la escritura. |
| H05 | Instrucciones vigentes por solicitud y sesión, con pruebas de cambio dentro del mismo directorio. |
| H06 | SecretStore y SecretBroker, destino y credencial revalidados, redirecciones rechazadas, sin responder con el cuerpo remoto de un error HTTP. |
| H07 | La sesión embebida recibe instrucciones y recursos admitidos por CAS. Se excluyen prompts implícitos de Pi. |
| H08 | PathGuard, digest previo, comprobación del directorio y validación del contenido antes de reemplazar. Alta de archivo sin sobrescribir un destino creado concurrentemente. |
| H09 | SSE de Pi y OpenAI-compatible local sin autenticación. La credencial interna que exige Pi nunca sale en HTTP. Basalt confirmado manualmente por Chris. |
| H10 | Retirado por D1. Importador SQLite → Pi, invocaciones y prueba exclusiva eliminados. |
| H11 | Preparación fallida cierra la ejecución. Cancelación, persistencia, recuperación y reanudación conservan identidad. |
| H12 | El borrado cancela y espera el run. Si falla retirar JSONL, el registro queda disponible para reintentar. |
| H13 | Enviar ahora cede tras el turno de Pi. Cancelar la solicitud retira la cesión pendiente. |
| H14 | Compactación manual y por umbral con ID real. Una petición genera resumen y metadatos opcionales. Las sugerencias requieren aceptación. |
| H15 | E10.2 estima la proyección, informa capacidad, reserva y exclusiones. Las estimaciones quedan identificadas. |
| H16 | Eventos de consumo y métricas numéricas de solicitudes, operaciones, compactación y runs. Los datos ausentes se distinguen de los informados. |
| H17 | Retirado por D1 en cuanto a compatibilidad histórica. Se conserva la recuperación de sesiones nuevas. |
| H18 | La referencia elegida determina modelo, sesión y esfuerzo. Validación con SSE simulado y uso manual de Qwen4-35B-A3B. |
| H19 | Herramientas y resultados correlacionados con run e ID de llamada, diario y checkpoint. |
| H20 | Protección de efectos repetidos y detención ante observaciones repetidas sin progreso. Los comandos repetidos válidos siguen permitidos. |
| H21 | ADR-111 y alcance actualizados. Catálogo y conectividad de proveedores separados del streaming. Las pruebas de los transportes anteriores usan fixtures excluidas de la compilación de producción. |

## Arquitectura y paridad

Pi ejecuta mediante createAgentSession, SessionManager, ModelRuntime, las fábricas de herramientas, AgentSessionEvent, finishTurn y abort. La proyección autorizada usa agent.transformContext. La compactación aprovecha session_before_compact, generateSummaryWithUsage, session_compact y abortCompaction. CAS conserva configuración, permisos, aprobaciones, instrucciones, blobs, memoria, diario, checkpoints, supervisión N2 y los mensajes de interfaz en SQLite. Se retiraron el importador histórico y el streaming alternativo de producción. Se conservan el esquema, la cola del compositor y los servicios de producto.

| Capacidad | Evidencia |
| --- | --- |
| Plan y cambios de tarea | pi-integration, plan-behaviour, plan-lifecycle, work-plan y ejercicio de Chris. |
| Artefactos y adjuntos | artifacts, attachments-conversation, attachments-integration y pruebas del renderer. |
| Razonamiento y selección | pi-http, resume-provider y event-mapper. El razonamiento de cada proveedor requiere que su API lo devuelva. |
| Actividad, herramientas, resultados y aprobación | pi-integration y autonomy-regression. |
| Diferencias, restauración, escritura y comandos | Pruebas de herramientas, checkpoints, restore-points, integración y ejercicio de Chris. |
| Cancelación, cola y recuperación | pi-integration y Electron simulado con cancelación, desconexión, reintento y reinicio. Chris confirmó continuidad real. |
| Compactación, sugerencias y panel E10.2 | pi-integration y context-tokens. Falta confirmación manual de estas pantallas con Basalt. |

## Equivalencia de pruebas

| Familias anteriores | Cobertura actual o límite |
| --- | --- |
| run-engine-integration, conversation-runtime, run-yield | pi-integration, resume-provider, pruebas de Electron, cancelación y reanudación. |
| retry-policy, loop-guard | Reintentos de Pi y prueba Electron de espera solicitada. Límite de resultados repetidos en pi-integration y efectos en autonomy-regression. |
| tool-host-security, e4b-integration, e5/e6/e7-integration | pi-authorization, pi-io, permissions-gate, operations-bridge, autonomy-regression, integración Pi, pruebas de protocolo y de producto conservadas. |
| e4b-privacy, context-effective, e10-regression, context-stability, history, transcript y cortes/retención del ContextManager | Proyección nativa validada y pruebas de revocación, daño, reinicio e instrucciones. Los cortes internos del algoritmo anterior se retiran. |
| compaction-preservation, compaction-limits, summary, summary-input, threshold | Resumen autorizado, ID, sugerencias y umbral automático en pi-integration. El particionado nativo de Pi reemplaza las reglas internas anteriores. |
| budget, tokens, facts, preamble | context-tokens, pruebas de memoria y construcción efectiva de contexto. Las cifras del panel son estimaciones. |
| perf-scenarios, inference-meter | Métricas numéricas del runtime y event-mapper. Quedan por medir tiempos y consumo de Basalt en una carga representativa. |
| Importación histórica | Retirada por D1. La prueba de evolución del esquema conserva backup y recuperación. |

## Validación real y práctica

Chris informó una ejecución satisfactoria en desarrollo, con perfil limpio, Basalt y Qwen4-35B-A3B. Creó una aplicación web, planificó, leyó, escribió y editó archivos, ejecutó comandos y pruebas, recuperó errores y reabrió la conversación tras reiniciar. Para repetirlo en un proyecto vacío se puede pedir crear una página con un contador y pruebas con node --test, confirmar un fallo inicial, corregirlo, ejecutar las pruebas y revisar el diff. La prueba equivalente automatizada de edición, fallo, corrección y nueva ejecución vive en autonomy-regression con respuestas deterministas.

Para un perfil nuevo, desde el repositorio en PowerShell, elegí una ruta nueva y ejecutá:

```powershell
$env:CAS_PROFILE_DIR = Join-Path $env:LOCALAPPDATA 'CAS Dev Pi Validacion'
corepack pnpm dev
```

En proveedores elegí OpenAI-compatible local, ingresá la URL base de Basalt con /v1, dejá vacía la clave si el servicio admite acceso anónimo y descubrí el ID efectivo del modelo. Seleccioná Qwen4-35B-A3B. Validá secuencialmente conversación, herramientas, cancelación, reinicio, compactación y aceptación de memoria. Esperá que termine cada inferencia antes de empezar la siguiente.

## Límites

El JSONL y SQLite no comparten una transacción. Las inconsistencias detectadas bloquean el envío y dejan disponible el diagnóstico de la conversación. Las operaciones de terminal son procesos supervisados con permisos del usuario. E10.2 estima y depende de los límites de catálogo. La revisión independiente queda pendiente. Los resultados manuales de Basalt son de Chris.

## Hallazgos adicionales resueltos

- Primera escritura. «Permitir siempre» persistía la regla antes de la llamada nativa. El retén comparaba los permisos nuevos con los anteriores, rechazaba el primer intento y dejaba la regla activa. Eso explica la secuencia de archivo ausente y reintento exitoso. El alta de la regla persistente se realiza tras la escritura confirmada. Las revocaciones ajenas a la operación siguen bloqueando. La prueba crea index.html partiendo de una carpeta vacía y exige una única aprobación y un resultado exitoso. Las altas concurrentes del mismo nombre se protegen mediante enlace exclusivo en el mismo volumen.
- Terminal. Ambos nombres nativos ejecutaban powershell.exe en Windows y el prompt de CAS no decía qué intérprete se usaba. Se declara Windows y la sintaxis de Windows PowerShell 5.1. En el resto, el prompt indica /bin/sh. Se conserva el supervisor y se prueba la instrucción en la petición al modelo.
- El cuerpo de error remoto se descarta. La clasificación usa el estado HTTP y conserva una espera válida. Las esperas superiores a 60 segundos pausan el run con fecha persistida, y las más cortas se respetan al enviar el reintento de Pi.
- Las compactaciones de modelos pequeños reservan una fracción de la ventana. Las sugerencias de memoria no viajan hasta que se acepten.

El proyecto práctico y la reparación autónoma fueron verificados con Basalt por Chris. La primera escritura corregida y las instrucciones de PowerShell requieren una comprobación manual posterior para observar cómo responde el modelo real.

## Evidencia de cierre

- Rama feat/pi-agent-runtime y HEAD 83a37778b8c2fc2a6b4f1e1a15269830e0be049a en ambas capturas. El estado inicial tiene 123 rutas (101 entradas agrupadas) y el final 152 rutas (130 entradas agrupadas). En 95 de las rutas iniciales coincide el contenido. Se conservaron las modificaciones de partida excepto los componentes que D1 autorizó retirar y los cambios de la propia remediación.
- corepack pnpm check terminó con código 0. Gráficos, ESLint, TypeScript, reglas de dependencia y licencias correctos. Vitest registró 1.582 aprobadas y 3 omitidas en 157 archivos aprobados y uno omitido. Se desactivó CAS_LIVE.
- corepack pnpm build terminó con código 0. Compiló paquetes, main, Core Host, preload y renderer.
- Electron simulado. Cinco casos pasaron en la primera tanda de inicio, puente, conversación, cancelación y borrado. En la última tanda pasaron alta de proveedor, errores tipados y reintento con pausa persistida tras reinicio. La prueba de reinicio ahora espera el estado durable antes de iniciar la siguiente operación.
- git diff --check sin errores. El trabajo queda listo para la auditoría independiente. La versión continúa como candidata.
