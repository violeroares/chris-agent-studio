# Rendimiento del motor de agentes (rama `feat/runtime-performance`, base `28ebdc3`)

Todas las cifras de este documento son **simuladas** (modelo guionado y simulador de caché). No se ha ejecutado nada contra Basalt ni Ollama.

## Causas encontradas

| # | Causa (verificada en el código) | Efecto |
|---|---|---|
| 1 | Tras la primera compactación, el registro de operaciones iba al inicio de la conversación y cambiaba con cada escritura o comando | Cada petición posterior a una escritura releía casi todo (coincide con «3277 reutilizados de 155028») |
| 2 | La nota del plan colgaba siempre de la última petición del usuario: desaparecía de la anterior y al terminar el plan | Relectura desde esa petición |
| 3 | Los adjuntos se añadían además del mensaje guardado en la primera petición y faltaban desde la segunda | Texto duplicado, imagen perdida y relectura |
| 4 | Con Anthropic no se pedía caché | 0 % de reutilización |
| 5 | Con Anthropic, `inputTokens` excluía lo leído de la caché | Cifras no comparables entre proveedores |
| 6 | Un archivo grande se cortaba en 24 000 caracteres sin decir desde qué línea seguir | Peticiones a ciegas |
| 7 | La salida parcial completa se reescribía en SQLite cada 250 ms, creciera lo que creciera | Trabajo creciente en el Core Host |

No se encontraron esperas artificiales en el bucle (solo las de reintento), y estimar el contexto no es un coste apreciable (≈0,25 ms por cada 2 MB de historial).

Sobre el razonamiento: CAS no lo devuelve al historial. Según el código y la documentación de Basalt, eso solo obliga a reprocesar la última respuesta, no el prefijo.

Los registros originales de Basalt no están en disco, así que la evidencia del dogfooding no se ha podido contrastar petición a petición.

## Antes y después (simulado)

Simulador (`apps/desktop/src/core-host/perf-harness.ts`): representación aproximada del prompt, caracteres/3, tres puntos de reanudación como los que documenta Basalt, las peticiones de resumen no desalojan la conversación. Motor, herramientas y SQLite reales.

| Escenario | Métrica | Antes | Después |
|---|---|---|---|
| Tarea larga (24 lecturas y 24 escrituras, ventana 32 k) | Peticiones (resúmenes) | 52 (3) | 52 (3) |
| | Tokens de entrada | 773 k | 784 k |
| | Tokens no reutilizados | 270 k | 102 k (−62 %) |
| | Reutilización | 65 % | 87 % |
| | Relecturas de más de la mitad | 14 | 3 (las de las compactaciones) |
| Cuatro peticiones sobre un plan, sin compactación | No reutilizados / reutilización | 39,4 k / 95 % | 39,7 k / 95 % |

El pequeño aumento de entrada son unas frases añadidas a las instrucciones y al registro de operaciones. El guion es fijo, así que el simulador **no mide** si el modelo agrupa más llamadas, ni tiempo, ni calidad.

Reproducir: `corepack pnpm vitest run perf-scenarios --disableConsoleIntercept`.

## Solicitudes al modelo

Cada respuesta del modelo es una solicitud; el número depende de cuántas llamadas agrupe. El simulador usa un guion fijo, por eso son 52 antes y después: **no prueba ninguna reducción**.

Ya aplicado:

- Las instrucciones piden agrupar lecturas y búsquedas independientes (hasta 8) y enviar la actualización del plan junto al siguiente paso.
- `fs.edit` admite en `moreEdits` hasta 7 cambios más del mismo archivo: se aplican en orden, todos o ninguno, con una sola lectura, aprobación y punto de control. Antes cada cambio era una solicitud, porque el siguiente necesitaba el `sha256` del anterior. Un lote solo se acepta si la aprobación puede mostrar todos sus cambios enteros; si no, no se escribe nada y el modelo debe enviarlos sueltos.

Candidatas, sin implementar (decidir con la medición real):

| Idea | Ahorraría | Coste o riesgo |
|---|---|---|
| Líneas de contexto en `fs.search` | Lecturas tras una búsqueda | Más tokens en cada búsqueda |
| Varios archivos en una llamada a `fs.read_file` | Solicitudes si el modelo no agrupa llamadas | Duplica lo que ya permiten las llamadas paralelas |
| Compactar menos veces (umbral según ventana) | Resúmenes (3 de 52 en el escenario) | Menos margen antes de desbordar |

Descartado: ejecutar comprobaciones por el modelo, aprobar en bloque o saltarse relecturas cuando el hash no coincide. Reducirían solicitudes a costa de control o exactitud.

## Medición con el modelo real

Procedimiento reproducible en [COMPARACION-BASALT.md](COMPARACION-BASALT.md). No ejecutado.

## Integración con el trabajo de CAS (0.0.9, sin confirmar)

- El código de su diff se aplica sobre esta rama sin conflictos (`git apply --check`, estado del 2026-12-13). `DECISIONES-TECNICAS.md` y `BACKLOG.md` chocan porque ambos añaden al final: conservar los dos bloques y revisar la numeración. La combinación no se ha compilado ni probado.
- Orden recomendado: confirmar el trabajo de CAS en `feat/0.0.8`, fusionar esa rama en `feat/runtime-performance`, ejecutar `corepack pnpm check` y los E2E.
- El motor necesita que `pendingParts` siga siendo el contenido completo del mensaje disparador (texto incluido), que es lo que hace hoy `toModelParts`.

## Seguimiento propuesto

1. Adjuntos: resueltos; queda medir el coste real de las imágenes ([ADJUNTOS-EN-TURNOS-ANTERIORES.md](ADJUNTOS-EN-TURNOS-ANTERIORES.md)).
2. Pedir `off` o `low` al resumidor donde el motor admita el nivel.
3. Resumir reutilizando el prefijo de la conversación, como hacen Claude Code y Cline.
4. Planificador de peticiones por proveedor antes de los equipos de agentes (ADR-110).

## Referencias consultadas (2026-12-13)

[Claude Code, caché de prompts](https://code.claude.com/docs/en/prompt-caching) · [API de Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) · [Codex, bucle del agente](https://openai.com/index/unrolling-the-codex-agent-loop/) · [OpenCode, configuración](https://opencode.ai/docs/config/) · [Cline, auto-compact](https://docs.cline.bot/features/auto-compact). Coinciden en mantener el prefijo idéntico, añadir los cambios al final y sustituir el historial al compactar.
