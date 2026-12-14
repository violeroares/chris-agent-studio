# Gestión de contexto y memoria

Estado: **[PROPUESTA]**. Subsistema central del producto. Interfaz en CONTRATOS-TECNICOS.md §7.

## 1. Alcance del contexto

El contexto se calcula **por ejecución (Run)**, para la combinación *conversación × agente × modelo efectivo*. Cambiar de modelo recalcula el plan con los límites del nuevo modelo sin tocar el historial.

## 2. Presupuesto

```
ventana             = contextWindow del modelo efectivo
                      (para motores locales: contexto real por ranura, p. ej. n_ctx / parallel en llama-server)
margen_seguridad    = max(256, 3 % de ventana)    (+ 10 % extra si el conteo es heurístico)
reserva_salida      = ver §3
presupuesto_entrada = ventana − reserva_salida − margen_seguridad
```

Composición de la entrada, por orden de prioridad (lo primero nunca se recorta):

1. Instrucciones del sistema, del proyecto y del agente.
2. Definiciones de herramientas activas.
3. Memorias fijadas (*pinned*) y decisiones registradas.
4. Último resumen de compactación vigente.
5. Turnos recientes completos (incluye el mensaje actual y sus adjuntos).
6. Memoria recuperada por relevancia (si cabe).

## 3. Reserva de salida adaptativa (caso de los 32.000 tokens)

Problema: algunos clientes solicitan `max_tokens = 32000` por defecto. En un modelo local con 32k de contexto, eso deja cero espacio para la entrada y provoca errores aunque la respuesta real sea de 500 tokens.

Política:

```
solicitada = petición del agente/cliente o valor por defecto del modo
techo      = min(solicitada, maxOutputTokens del modelo (si se conoce), límite configurado por el usuario)
minima_util = configurable (por defecto 1.024; 4.096 en modo Code)

si entrada_estimada + techo + margen ≤ ventana  → reserva = techo
si no, si ventana − entrada_estimada − margen ≥ minima_util
                                              → reserva = ventana − entrada_estimada − margen   (se reduce, se registra aviso)
si no                                          → compactar (§4) y recalcular; si aún no cabe → error CONTEXT_OVERFLOW accionable
```

- La reserva efectiva se envía como `max_tokens` real al proveedor: el servidor nunca recibe una petición imposible.
- Si la respuesta termina por `max_tokens`, el runtime puede **continuar** automáticamente (nuevo turno de continuación) hasta un límite, sin que el usuario lo note.
- Para servidores OpenAI-compatible actuando como *proxy* de otros clientes (caso de uso con OpenCode), la misma política se aplica en el adaptador. **No depende de configuraciones manuales de cada proveedor.**

## 4. Compactación preventiva

- **Disparadores**: entrada estimada > 75 % del presupuesto (configurable); cambio a un modelo con ventana menor; error de desborde del proveedor.
- **Qué se compacta**: el tramo más antiguo de turnos no fijados, dejando siempre los N últimos turnos completos (por defecto, los que quepan en el 40 % del presupuesto).
- **Resumen estructurado** (JSON validado) con secciones: objetivos, decisiones tomadas (con autor), restricciones e instrucciones del usuario, hechos verificados, archivos y artefactos tocados, tareas pendientes, preguntas abiertas.
- **Incremental**: el nuevo resumen se construye a partir del resumen previo + el tramo nuevo, no desde todo el historial. Cada compactación referencia el rango que cubre y la anterior (`superseded_by`).
- **Modelo de compactación**: configurable; por defecto el mismo modelo, o uno local barato si el usuario lo elige. El presupuesto de la compactación se planifica igual (puede trocear).
- **Historial original intacto**: la compactación nunca borra mensajes; solo cambia lo que se envía. El usuario puede ver el resumen y el original.
- **Instrucciones y decisiones** se extraen además a memoria de proyecto cuando el usuario lo aprueba (o por regla), para que sobrevivan a cualquier compactación.

> **0.0.5 (ADR-098)**: con ventana desconocida, el resumen pide hasta 4.096 tokens de salida (o el límite configurado, máximo 8.192) y la entrada se sigue troceando para 8.192. Una respuesta cortada se pide una vez más, con más margen. Máximo 32 partes. La compactación manual muestra la parte en curso y se puede cancelar (`context.cancelCompact`); en cualquier fallo el historial y el resumen anterior quedan como estaban.

> **Implementado en R2 (ADR-048)**: el disparador es `entrada + reserva > 80 %` de la ventana. Quedan pendientes los turnos fijados, la elección del modelo de compactación y el umbral configurable.

## 5. Conteo de tokens

| Fuente | Cuándo | Exactitud |
|---|---|---|
| Endpoint del proveedor (`count_tokens` de Anthropic, `/tokenize` de llama-server) | Antes de enviar, si la latencia es aceptable o el margen es estrecho | Exacta |
| `usage` devuelto por la respuesta | Siempre que exista | Exacta (a posteriori); se guarda por mensaje para cálculos futuros |
| Tokenizer local con licencia compatible | Familias conocidas | Aproximada-buena |
| Heurística conservadora | Todo lo demás | `ceil(caracteres / 3)` texto, `/ 2.5` código; + margen extra |

Los conteos por mensaje se cachean (`messages.token_count`, `token_count_kind`) y se invalidan al cambiar de familia de tokenizer.

## 6. Errores y reintentos

| Error | Tratamiento |
|---|---|
| `CONTEXT_OVERFLOW` | Una sola vez: compactar o reducir reserva y reintentar. Si persiste, error accionable ("Compactar ahora", "Cambiar a modelo con más contexto"). |
| `ENGINE_OUT_OF_MEMORY` | **No** se compacta automáticamente (no es un problema de contexto); se sugiere reducir contexto del motor, descargar otro modelo o usar otro motor. |
| `AUTH_*` | Sin reintento; enlace a la configuración de credenciales. |
| `CONNECTIVITY` / `PROVIDER_UNAVAILABLE` / `RATE_LIMITED` | Reintento con backoff y jitter, respetando `retry-after`; máximo configurable. |

## 7. Memoria

| Ámbito | Contenido | Quién escribe |
|---|---|---|
| Global (usuario) | Preferencias personales y de estilo | Usuario; agente propone y el usuario confirma |
| Proyecto | Decisiones, convenciones, hechos del proyecto | Usuario y agentes del proyecto (con política) |
| Agente | Aprendizajes del rol (p. ej. revisor) | Usuario; agente con aprobación |
| Conversación | Compactaciones | Context Manager |

- Memorias como documentos cortos con título, editables y borrables en la interfaz; búsqueda FTS5 en H1 (R2); recuperación semántica (embeddings) en POST.
- Herramientas: `memory.search`, `memory.write` (sujeta a política), `memory.list`.
- Las memorias se marcan con su origen; contenido proveniente de fuentes externas no se convierte en memoria sin revisión del usuario (mitiga persistencia de *prompt injection*).

> **Panel «Contexto y uso» (UX08, ADR-053) — diseño oficial**: indicador principal = porcentaje de contexto ocupado (entrada estimada sobre la ventana del modelo) y, en la misma fila, tokens ocupados y ventana. Barra horizontal fina y segmentada por categoría, con una marca en el umbral de compactación automática (80 %). Desglose sin encabezados, en tres columnas alineadas a la derecha (categoría, tokens, % de la ventana; cantidades abreviadas K/M solo para mostrar, con el valor completo en el tooltip; sin «≈» repetido por fila), dibujado sin tarjeta directamente sobre el panel (refinamiento final de UX08; ver `docs/diseno/CHANGELOG-V2.md` §6): instrucciones, memoria, resumen (solo si existe), conversación, las filas de ajuste bajo la invariante `0 ≤ S ≤ C ≤ T` (S = suma de las secciones, cada una escalada con el mismo factor calibrado que el total; C = estimación global calibrada `ceil(raw × factor)` antes del mínimo del proveedor, campo `calibratedTokens` del DTO; T = total efectivo): `C − S` como «ajuste de estimación» (o «formato interno» en un DTO anterior al campo, siempre distinto de un 0 real), `T − C` como «ajuste por conteo del proveedor»; ambas siempre estimadas; después, la reserva de respuesta y el espacio libre. `context.get` aplica el mínimo de la ejecución viva del mismo modelo (ADR-081), así que la fila de conteo aparece durante una ejecución; «formato interno» solo sale con un DTO sin `calibratedTokens`, que el motor actual no produce. Por decisión de producto, «ajuste de estimación» es la etiqueta genérica de los planes actuales, sin señal aparte de calibración; B-03 queda diferido en parte. La reserva no forma parte del contexto ocupado. «≈» marca cifras estimadas; la reserva es la configurada. Debajo: umbral vigente, tiempo desde la última actualización y desde la última compactación, y la acción «Compactar ahora». El **consumo acumulado** (entrada, salida, total; costo «—» mientras no haya datos de precio) es una sección aparte, porque no es la ocupación actual. «Memorias usadas» es una sección desplegable con su cantidad. «Archivos en contexto» queda oculta hasta que exista una medición real (E10.2). El consumo acumulado suma todas las ejecuciones, incluidas las activas, pausadas y canceladas, y el panel se actualiza mientras una ejecución avanza. Mismo componente en el panel lateral y en la vista expandida. Una categoría nueva (herramientas, MCP, skills, archivos) se agrega como entrada de `SECTIONS` (`workspace/budget.tsx`) y de `CONTEXT_SECTION_KINDS`; hasta que exista no se muestra. Referencia de organización: el panel de contexto de Claude Desktop, con la identidad, colores, tipografía e Icon System del proyecto. No se modificó `docs/diseno/` (hilo de diseño protegido por `AGENTS.md`); esta sección es la referencia.

> **Cierre de R2 (ADR-050, ADR-052)**: el resumen se envía como dato delimitado en un mensaje de usuario, no como instrucción de sistema; la memoria fijada tiene prioridad y se cuenta antes que la demás; rechazar una sugerencia es persistente.

> **Implementado en R2**: ámbitos global y de proyecto, con FTS5, edición y borrado en la interfaz, y sugerencias (`suggested`) que no llegan al modelo hasta aprobarse. Las herramientas `memory.*` dependen de R3 y la memoria de agente es R12.

## 8. Recuperación de conversaciones largas y reinicios

- El plan de contexto es determinista a partir de la base (mensajes, compactaciones, memorias), por lo que tras reiniciar la app se reconstruye igual.
- Conversaciones muy largas: la lista de mensajes se pagina en la interfaz; el Context Manager solo carga lo necesario (resumen vigente + cola reciente).

## 9. Métricas y eventos

`context.planned` (entrada estimada, reserva, tipo de estimación), `compaction.created` (tokens antes/después, duración, modelo), `context.overflow_retry`. Visibles en un panel técnico plegable.

## 10. Relación con el núcleo experimental (E5)

**Actualizado 2026-12-09**: E5 está **finalizada como etapa experimental** (typecheck y build correctos, 144/144 pruebas verificadas por Chris; incluye compactación preventiva y obligatoria, incremental y completa, resúmenes estructurados, persistencia de resúmenes, checkpoints, tareas y métricas, control de concurrencia por conversación y agente, reintentos ante desbordes, cancelación y eventos tipados). Su alcance **coincide con este diseño**.

**No está aprobada para integrarse** hasta completar la auditoría independiente (PLAN-INTEGRACION-NUCLEO.md). Puntos a verificar específicamente:
- Historial original conservado **en memoria** en E5 frente a historial **persistente** en SQLite aquí.
- Tratamiento de reservas de salida grandes (caso 32k) y del contexto real por ranura en motores locales.
- Separación entre errores de contexto y de memoria física del motor.

Según el resultado se adopta, adapta o reescribe detrás del puerto `ContextManager` en R2.

## 11. Ajustes de la revisión 3 (2026-12-10)

- **Contexto independiente por agente y tarea**: cada tarea delegada tiene su propio presupuesto y compactación; la memoria del proyecto se comparte, el historial no (ORQUESTACION-MULTIAGENTE.md §5). Para agentes externos, la app solo controla lo que envía en el `TaskBrief`; la compactación interna la hace el propio agente.
- **Prefijo estable**: Basalt recuperó 158.965 tokens de caché en una segunda petición (ENTORNO-DESARROLLO.md §2). El orden del contexto (instrucciones → memoria fijada → resúmenes → historial reciente) no se reordena entre turnos para aprovechar cachés de prefijo de motores y proveedores.
- **Motores que ajustan la salida** (*fit max tokens* de Basalt): la reserva adaptativa se mantiene, pero si el motor declara que ajusta la salida al espacio disponible, la app no rechaza la petición por reserva insuficiente; avisa y deja que el motor ajuste.
- Limitaciones de E5 declaradas por el propio núcleo que la auditoría debe evaluar: estimación de tokens `ceil(chars/3)`, historial solo en memoria, concurrencia global (PLAN-INTEGRACION-NUCLEO.md §0).

## Herramientas en el contexto (R3)

Las definiciones de herramientas ofrecidas y el preámbulo que declara los resultados como datos no confiables entran en el mensaje de sistema y se miden como una sección propia (`tools`) del panel «Contexto y uso». Los argumentos y resultados de las llamadas de la ejecución en curso cuentan en la estimación; no se persisten como mensajes (la tabla `tool_calls` es la auditoría). Un resultado de herramienta nunca se promueve a memoria ni a instrucciones.

**R3.1:** los mensajes `incomplete` (parcial de una ejecución fallida) no entran al contexto, igual que los cancelados (implementado en E1). Desde E2 la transcripción se persiste y entra al historial (ADR-065; reemplaza el párrafo anterior): los turnos con herramientas van tras el mensaje que inició la ejecución, sin repetir su texto en la respuesta final; cada llamada tiene siempre un resultado; los de otro proyecto, agente o carpeta ya no concedida se reemplazan por una línea del host. Desde E4a la entrada completa (incluidas definiciones de herramientas y transcripción) se mide antes de **cada** inferencia y se compacta dentro de la ejecución; el corte nunca separa una llamada de su resultado, conserva al menos los dos últimos turnos con herramientas y envía literal el pedido del usuario. Si no cabe, no se envía. El recorte de resultados antiguos y el bloque de hechos del host son E4b.

**R3.1 (E3):** un resumen registra también los grupos de herramientas con que se obtuvo lo resumido; si el agente pierde un grupo, sus resultados se omiten y el resumen se ignora. Los avisos de bucle van fuera del marco del resultado.

**R3.1 (E4b, ADR-072 y ADR-073):** antes de resumir se dejan fuera de la solicitud las lecturas antiguas. Cada turno recuerda de qué carpetas y grupos dependía; si alguno se revoca, no se vuelve a enviar su texto, argumentos ni resultados. Las operaciones con efectos se informan al modelo desde el diario en un bloque de datos. Las entradas de la transcripción se leen de forma incremental. **ADR-074:** la respuesta final y las memorias sugeridas también dependen de los accesos con que se produjeron; si se revocan, siguen visibles pero no se envían. Las memorias escritas por el usuario no cambian.

**0.0.10 · ADR-111.** La sesión JSONL conserva marcadores cas-scope por ejecución. La proyección de Pi se coteja por identidad de entrada, contenido y alcance registrado en SQLite. La falta de procedencia o correlación bloquea la solicitud. En turnos revocados se sustituyen también entradas de usuario y adjuntos. El historial visible se conserva. El control se aplica en agent.transformContext y se revalida al enviar. La compactación usa la misma proyección autorizada, incluido el resumen anterior.

## Prefijo estable entre peticiones (ADR-110)

El plan se reconstruye en cada petición, pero lo ya enviado no cambia: el registro del host se fija por resumen y alcance, la nota de la aplicación queda en la petición con la que se envió y los adjuntos ocupan el lugar de su mensaje. Solo la omisión de resultados antiguos, la compactación, un cambio de permisos o una operación sin resolver reescriben el principio. Cifras y límites: `docs/desarrollo/RENDIMIENTO-MOTOR.md`.
