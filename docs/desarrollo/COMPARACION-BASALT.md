# Comparación antes/después con Basalt real

**Estado: ejecutada el 2026-12-13.** Las cifras de «Resultados» son mediciones reales.

Se comparan `28ebdc3` (antes) y `feat/runtime-performance` (después) con el mismo modelo, configuración y tarea. Se mide desde fuera con un proxy local, así que la versión anterior no necesita instrumentación. Los comandos se ejecutan en PowerShell y **solo cuando CAS haya terminado de usar Basalt**.

## Resultados (2026-12-13)

`28ebdc3` frente a la rama integrada, Qwen4-35B-A3B con Basalt reiniciado antes de cada repetición, contexto de 32000, temperatura 0, sin visión, razonamiento por defecto del motor, modo Manual con aprobación automática solo de las operaciones del proyecto de prueba y `node --test`. Se usaron las aplicaciones compiladas con un perfil nuevo en cada repetición.

| Mediana de 3 | Antes | Después |
|---|---|---|
| Tiempo de trabajo (s) | 137 | 97 |
| Solicitudes (de ellas, resúmenes) | 28 (7) | 16 (5) |
| Tokens de entrada | 300 281 | 157 806 |
| Tokens no reutilizados | 129 867 | 89 353 |
| Reutilizados de caché | 47,4 % | 51 % |
| Tokens de salida | 32 686 | 20 538 |
| Lectura del prompt (s) | 21,9 | 15,0 |
| Primer token (ms) | 765 | 890 |
| Tests del proyecto | 24/24 en las tres | 24/24 en las tres |

Por repetición (segundos / solicitudes): antes 119/18, 179/31, 137/28; después 97/16, 93/15, 131/24.

Lectura: tres repeticiones de un solo escenario y un modelo no determinista, así que la magnitud es orientativa. La ganancia viene sobre todo de hacer menos solicitudes; la proporción reutilizada apenas cambia porque con 32000 de contexto las compactaciones (3 a 6 por ejecución) rompen el prefijo. El primer token no mejora. La segunda repetición «después» se repitió al final porque el proxy de medición no había arrancado.

## 1. Preparación (una vez)

```powershell
git -C $HOME\source\repos\chris-agent-studio worktree add --detach $HOME\source\repos\cas-perf-base 28ebdc3
```

En `cas-perf-base` y en `chris-agent-studio-performance`:

```powershell
corepack pnpm install --frozen-lockfile
```

La rama «después» tiene que incluir los cambios confirmados. Si se comparan cambios sin confirmar, la medición vale para el contenido de esa carpeta y conviene anotarlo.

## 2. Qué se mantiene igual

- Modelo, parámetros de arranque de Basalt y versión de Basalt: anotarlos.
- En CAS: proveedor compatible con OpenAI apuntando a `http://127.0.0.1:8099/v1`, el mismo modelo, **ventana de contexto fijada a 32000** (para que haya compactaciones), temperatura 0 y el mismo modo de permisos.
- Modo de permisos: `bypass` en el proyecto de prueba quita las esperas humanas, pero los comandos se ejecutan sin preguntar. Con `acceptEdits` hay que aprobarlos y ese tiempo aparece en `betweenRequestsSeconds`.
- La carpeta del proyecto, **siempre en la misma ruta** (la ruta forma parte del prompt).
- Basalt reiniciado antes de cada repetición, para que ninguna herede la caché de otra. Si una primera petición muestra `cached` alto, la repetición no vale.
- Sin otros clientes de Basalt durante la medición.

## 3. Cada repetición

Hacer tres por versión, alternando (antes, después, antes, …).

1. Reiniciar Basalt.
2. Recrear el proyecto:

```powershell
Remove-Item -Recurse -Force $HOME\cas-perf\proyecto -ErrorAction SilentlyContinue; node $HOME\source\repos\chris-agent-studio-performance\tools\scripts\perf-fixture.mjs $HOME\cas-perf\proyecto
```

3. En una terminal aparte, el proxy (cambiar el nombre en cada repetición):

```powershell
node $HOME\source\repos\chris-agent-studio-performance\tools\scripts\perf-proxy.mjs --out $HOME\cas-perf\antes-1.jsonl
```

4. Arrancar la versión con un perfil de desarrollo nuevo (el perfil instalado no se toca). `CAS_PERF_LOG` solo tiene efecto en la versión «después»:

```powershell
$env:CAS_PROFILE_DIR = "$HOME\cas-perf\perfil-antes-1"; $env:CAS_PERF_LOG = "$HOME\cas-perf\motor-antes-1.jsonl"; corepack pnpm dev
```

5. Configurar el proveedor y el proyecto como en el punto 2 y enviar estos dos mensajes, esperando a que termine cada uno:

> Los tests de este proyecto fallan. Lee los módulos de src y sus tests, corrige el fallo de totalAmount y añade la función countByStatus en los ocho módulos. Al terminar ejecuta node --test.

> Añade a los ocho módulos una función averageAmount(records) que devuelva 0 si no hay registros, con un test para cada una, y ejecuta node --test.

6. Comprobar la calidad, que pesa más que las cifras:

```powershell
Set-Location $HOME\cas-perf\proyecto; node --test
```

Anotar tests superados, intervenciones manuales y ediciones fallidas. Cerrar CAS y el proxy.

## 4. Resultado

```powershell
Set-Location $HOME\cas-perf; node $HOME\source\repos\chris-agent-studio-performance\tools\scripts\perf-compare.mjs --before antes-1.jsonl antes-2.jsonl antes-3.jsonl --after despues-1.jsonl despues-2.jsonl despues-3.jsonl --perf motor-despues-1.jsonl
```

La tabla muestra la mediana de cada cifra:

| Cifra | Campo (proxy) | Campo (`CAS_PERF_LOG`) |
|---|---|---|
| Tiempo total | `workSeconds` (modelo más huecos entre peticiones, sin la espera entre tus mensajes) | `runSeconds` |
| TTFT | `medianFirstTokenMs` | `medianFirstEventMs` |
| Tokens nuevos / cacheados | `newTokens`, `cachedTokens` | `newTokens`, `cachedTokens` |
| Solicitudes | `requests`, `summaryRequests` | `requests` |
| Duración de herramientas | `betweenRequestsSeconds` (incluye aprobaciones y guardado) | `toolSeconds` (solo ejecución) |
| Compactaciones | `summaryRequests` | `compactions`, `compactionSeconds` |

`waitingForPersonSeconds` es el hueco que sigue a una respuesta final y no entra en `workSeconds`. Si una ejecución acaba en el turno sin herramientas, la espera posterior sí cuenta: compruébalo si esa cifra es 0 con dos mensajes. El modo `acceptEdits` suma el tiempo de aprobar.

`cachedTokens` sale de `usage.prompt_tokens_details.cached_tokens`, que Basalt informa. Si `requestsWithoutCounts` no es 0, esas peticiones no entran en los totales de tokens. `summaryRequests` cuenta las peticiones sin herramientas, así que incluye el turno final cuando se agotan los turnos.

El modelo no es determinista: con diferencias pequeñas, o si una versión no completa la tarea, no hay conclusión.

## Registro `CAS_PERF_LOG`

Desactivado salvo que la variable tenga una ruta absoluta. Una línea JSON por petición (`inference`), compactación, herramienta y tramo de ejecución (`run`), con cifras, el identificador de la ejecución y el nombre de herramientas de CAS. No guarda texto, argumentos, rutas ni credenciales. Al llegar a 10 MB el archivo pasa a `<ruta>.1` y sustituye al anterior: como máximo ocupa 20 MB. Un fallo al escribir no afecta a la ejecución.
