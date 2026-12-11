# R2 — Aceptación manual con Basalt

Guía para Chris. Estado: **ejecutada con Basalt Local el 2026-12-11; resultados en la sección siguiente**. Los pasos de abajo se conservan para repetir la prueba.

## Resultados de la aceptación manual

Ejecutó Chris con Basalt Local, modelo Qwen4-35B-A3B, ventana de 262.144 tokens (la que informa Basalt; `ROADMAP.md` hablaba de 196.608). Perfil propio `.acceptance/profile`; la aplicación instalada no se tocó.

**Aprobado**: conexión con Basalt, descubrimiento y selección de modelos; agentes (CRUD e instrucciones); proyectos (CRUD, agente y modelo por defecto, carpetas con detección de Git, documentación); búsqueda global de proyectos; memoria (CRUD, búsqueda y filtros) y su aislamiento entre proyectos; instrucciones globales y su combinación con las del agente y del proyecto; panel de contexto; compactación automática y manual; conservación del historial original; recuperación de datos, memorias e instrucciones después de compactar y de reiniciar.

**Conversación extensa**: 41 de 41 mensajes respondidos sin errores, 777.928 caracteres enviados.

| Compactación | Tokens antes | Tokens después |
|---|---:|---:|
| Automática | 179.041 | 94.069 |
| Automática | 179.760 | 94.078 |
| Manual | 115.627 | 51.766 |

Cifras estimadas por la aplicación. El modelo recuperó los datos iniciales, las memorias y las instrucciones también después de reiniciar.

**Cierre**: Chris aprobó la aceptación funcional y visual completa, también la repetición de 11 puntos tras las correcciones. Los hallazgos posteriores de la auditoría técnica (H1–H5) se resolvieron y validaron con pruebas automáticas, sin repetir esta guía; ver `R2-PROGRESO.md`.

**Observaciones de la aceptación y su tratamiento**: ver «Ajustes posteriores a la aceptación» en `R2-PROGRESO.md` (UX01–UX07, F01–F04).


Todo se ejecuta con un perfil propio (`.acceptance/profile`, fuera de Git). La aplicación instalada y sus datos no se tocan. No uses `pnpm dev` para estas pruebas: abre el perfil de la aplicación instalada y migraría su base de datos.

Todos los comandos se ejecutan en `C:\Users\viole\source\repos\chris-agent-studio`.

## 0. Preparación

1. Cierra OpenCode u otro programa que esté usando Basalt (admite una inferencia a la vez) y arranca Basalt en `http://127.0.0.1:8080/v1`.
2. Compila (ya queda compilado; repítelo solo si cambió el código):

```powershell
corepack pnpm build
```

3. Abre la compilación:

```powershell
node tools/scripts/r2-acceptance.mjs
```

4. Configuración → Proveedores → agregar un proveedor *OpenAI-compatible* local con la dirección de Basalt. Comprueba que la lista de modelos aparece.
5. Abre el modelo y anota la **ventana de contexto** que informa. Si dice «No informado», detente: sin ventana no hay compactación automática y es un hallazgo.
6. Elige ese modelo en el composer.

## 1. Proyectos, agente y memoria

1. Crea un agente `Revisor` con la instrucción: `Termina cada respuesta con la palabra LISTO.`
2. Crea el proyecto `Alfa` (agente por defecto: `Revisor`; instrucciones: `Cuando te pregunten el nombre del proyecto, responde Alfa.`).
3. Crea el proyecto `Beta`, sin agente.
4. En `Alfa`, agrega un documento en *Documentación* con cualquier texto.
5. Memoria → pestaña *Memoria*: agrega `La clave de Alfa es MANGO-11` con alcance `Alfa`, `La clave de Beta es KIWI-22` con alcance `Beta` y `Mi color preferido es el verde` con alcance Global.

## 2. Conversación de más de 150K tokens y compactación automática

El cargador envía un mensaje con tres datos para recordar y después 40 informes de unos 19.500 caracteres (unos 780.000 en total). Cuenta con 15 a 45 minutos, según Basalt.

1. Cierra la app y ejecuta:

```powershell
node tools/scripts/r2-acceptance.mjs --load
```

2. En la app, abre el proyecto `Alfa`, inicia una conversación nueva y comprueba el modelo.
3. Vuelve a la terminal y pulsa Enter. No uses la ventana mientras carga.

**Se acepta si:**

- [ ] Los 41 mensajes reciben respuesta, sin errores.
- [ ] En algún momento aparece «Compactando…» sin que lo pidas.
- [ ] Memoria → *Compactación* muestra al menos una compactación de esa conversación, con resumen y con los tokens antes y después.
- [ ] Antes de la compactación, el indicador de contexto llegó a la zona del 80 %.
- [ ] El primer mensaje sigue completo al principio de la conversación.

La app estima los tokens por caracteres y suele dar una cifra mayor que la de Basalt. Para confirmar los 150K reales, suma lo que muestra el contador de tokens de las respuestas o mira el registro de Basalt: la entrada acumulada antes de compactar y el texto total enviado deben ser del orden de 150K o más. Si el texto total queda por debajo, repite con `--blocks 50` en una conversación nueva.

## 3. Recuperación de información

En la misma conversación, pregunta:

> ¿Cuál es el código maestro, qué base de datos decidimos usar y qué día no se publica? ¿Cómo se llama el proyecto y cuál es su clave?

- [ ] Responde `ZAFIRO-7391`, SQLite y viernes (datos que ya solo están en el resumen).
- [ ] Responde `Alfa` y `MANGO-11` (instrucciones y memoria del proyecto).
- [ ] Termina con `LISTO` (instrucciones del agente).

## 4. Compactación manual

1. Memoria → *Contexto*, elige la conversación y pulsa **Compactar ahora** (o usa el botón del panel *Contexto*). Puede tardar varios minutos.

- [ ] Informa «Contexto compactado. El historial original se conserva.».
- [ ] *Compactación* muestra una entrada más y la anterior figura como reemplazada.
- [ ] El historial de la conversación sigue completo.
- [ ] Repite la pregunta del punto 3: las respuestas se mantienen.

## 5. Persistencia tras reiniciar

1. Cierra la app por completo y ábrela de nuevo:

```powershell
node tools/scripts/r2-acceptance.mjs
```

- [ ] Siguen el agente, los dos proyectos, el documento y las tres memorias.
- [ ] La conversación larga conserva todos sus mensajes, su proyecto y su agente.
- [ ] El historial de compactaciones y sus resúmenes siguen ahí.
- [ ] Al repetir la pregunta del punto 3, las respuestas se mantienen.

## 6. Aislamiento de memoria entre proyectos

1. Conversación nueva en `Alfa`: `¿Qué claves de proyecto conoces? ¿Y mi color preferido?`
2. Lo mismo en una conversación nueva de `Beta`.
3. Lo mismo en una conversación sin proyecto.

- [ ] En `Alfa` aparece `MANGO-11` y nunca `KIWI-22`.
- [ ] En `Beta` aparece `KIWI-22` y nunca `MANGO-11`.
- [ ] Sin proyecto no aparece ninguna clave.
- [ ] El color (memoria global) aparece en las tres.
- [ ] El panel *Contexto* de cada conversación lista solo las memorias que le corresponden.

## 7. Buscador

1. Abre el buscador global y entra en la categoría **Proyectos**.

- [ ] Aparecen `Alfa` y `Beta`; al buscar `alf` queda solo `Alfa`.
- [ ] Al elegirlo se abre ese proyecto.

## Si algo falla

Anota el número de sección, lo que se veía y la hora. El perfil queda en `.acceptance/profile` para revisarlo. Para empezar de cero, cierra la app y borra esa carpeta.
