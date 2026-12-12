# Entorno de desarrollo de referencia

Estado: **[VERIFICADO por Chris, 2026-12-09/10]** salvo donde se indica. Revisión 3: añadida la configuración de Basalt y los resultados medidos por Chris (§2).

## 1. Equipo

| Componente | Valor |
|---|---|
| Sistema | Windows x64 (**[PENDIENTE]** edición y build exactos) |
| CPU | Intel Core Ultra 7 265K |
| GPU | NVIDIA GeForce RTX 5070 Ti, 16 GB VRAM (arquitectura Blackwell, compatible con Basalt) |
| RAM | 32 GB DDR5-6000 |
| Motor local | Basalt v0.7.2 |
| Modelo local | Qwen4-35B-A3B NVFP4 |
| Agente de desarrollo local | OpenCode Desktop (con Qwen4 vía Basalt) |
| Node.js del sistema | 24.15.0 |
| Shell | Windows PowerShell 5.1 |
| Otros detectados | Claude Desktop (Electron 45.6.1 / Node 24.23.0); carpetas `~/.ollama` y `~/.strata` presentes (no inspeccionadas) |

## 2. Configuración de Basalt y resultados medidos (revisión 3)

Datos aportados por Chris el 2026-12-10. **[VERIFICADO por Chris]**; no reproducidos desde este hilo.

| Parámetro | Valor |
|---|---|
| Basalt | 0.7.2 |
| Modelo | Qwen4-35B-A3B NVFP4 |
| GPU / RAM | RTX 5070 Ti 16 GB / 32 GB DDR5 |
| Contexto | 196.608 tokens |
| KV cache | INT8 elástica |
| Presupuesto residente | 6 GiB |
| Presupuesto de razonamiento | 4.096 tokens |
| Reserva de RAM | 2.048 MiB |
| Ejecuciones simultáneas (`max running`) | 1 |
| PLE I/O | directo |
| Ajuste de tokens máximos (*fit max tokens*) | activado |
| Exposición | Proveedor "Basalt Local" en OpenCode Desktop, `http://127.0.0.1:8080/v1` |

| Prueba | Resultado |
|---|---|
| Arranque del motor | 15,7 s |
| Inferencia corta | 218,6 tok/s |
| Contexto largo: 158.969 tokens de entrada | Prefill 5.854,1 tok/s; tres códigos recuperados correctamente (inicio, medio y final); total 29,71 s |
| Segunda petición | 158.965 tokens recuperados de caché |
| Petición con 48.000 tokens de salida | Aceptada gracias a *fit max tokens* |
| Convivencia | Funcionó sin reiniciar Windows y con otras aplicaciones abiertas |

**Pendiente de validar** (no se afirma): estabilidad prolongada con OpenCode a ~192K tokens; validación del límite completo de 196.608 tokens.

Consecuencias para el diseño:
- `max running 1`: el scheduler trata Basalt como una cubeta de **una** inferencia; los modos "OpenCode → Basalt" y "agente propio → Basalt" comparten esa cubeta y se encolan (INTEGRACIONES-AGENTES-EXTERNOS.md §5).
- La caché de prefijo hace muy barato repetir contexto largo: el Context Manager debe **mantener estable el prefijo** (instrucciones y memoria al principio, sin reordenar) para aprovecharla.
- *Fit max tokens* ajusta la salida al espacio disponible: la reserva adaptativa del Context Manager sigue siendo necesaria para otros motores y proveedores, pero con Basalt no debe rechazar peticiones que el motor puede ajustar.
- Prefill de ~5.900 tok/s: un contexto de 150K tarda ~25–30 s antes del primer token; la interfaz debe mostrar progreso de "procesando contexto".

## 3. Implicaciones

- **Node 24.15.0** del sistema: suficiente para tooling (pnpm, Vitest, TypeScript). La app usa el Node embebido de Electron (Electron 45 → Node 24.x); los módulos nativos se compilan/obtienen para el ABI de **Electron**, no del sistema. En 24.15, `node:sqlite` es *release candidate*: R0 lo prueba tanto en Node del sistema como dentro de Electron.
- **PowerShell 5.1**: los scripts del repo deben funcionar en 5.1 (sin operadores de PowerShell 7 como `&&`, `??`, `-Parallel`). Preferir scripts en Node (`.mjs`) invocados por pnpm, que son independientes del shell. CI usa `pwsh` y `powershell` para comprobar ambos.
- **Toolchain nativo**: si un módulo nativo no trae binario precompilado para Electron 45, hacen falta Visual Studio Build Tools con C++ y Python. **No se instalan en R0** sin aprobación; R0 primero verifica si existen prebuilds.

## 4. Presupuesto de recursos durante el desarrollo

Escenario crítico: **Basalt con Qwen4-35B-A3B + OpenCode + compilación/pruebas + app en desarrollo, todo a la vez.**

| Recurso | Consumidores principales | Estimación | Riesgo |
|---|---|---|---|
| VRAM 16 GB | Basalt (pesos NVFP4 parciales + KV cache); Electron/Chromium (aceleración de GPU, poca) | Basalt ocupa la mayor parte; la ventana de contexto grande aumenta el KV cache | Alto: E2E con GPU de Chromium puede competir; ejecutar E2E con `--disable-gpu` cuando Basalt está activo |
| RAM 32 GB | Basalt (expertos MoE descargados a RAM), OpenCode, VS Code/IDE, pnpm/TypeScript/Vitest, Electron en desarrollo (varios procesos) | Un modelo 35B en NVFP4 ronda 18–20 GB de pesos (**estimación**, no medida); con *offload* parte va a RAM | **Alto**: riesgo de paginación. Recomendación: no ejecutar la suite completa + E2E mientras Basalt sirve con contexto máximo; limitar workers de Vitest (`--maxWorkers=50%`) |
| CPU 20 núcleos | Compilación, pruebas, Basalt (poco si todo cabe en GPU) | — | Bajo |
| Disco | `node_modules` del monorepo (≈1–2 GB estimado), binarios de Electron (≈250 MB por versión en caché), builds y paquetes (≈500 MB por build empaquetado), modelos (decenas de GB, ya existentes) | — | Medio: verificar ≥ 20 GB libres en la unidad del repo antes de R0 |

**[PENDIENTE]** Medir durante R0–R1 (solo si Chris inicia Basalt manualmente): VRAM y RAM reales de Basalt con Qwen4 en reposo y con contexto grande (dato útil para el scheduler y para calibrar los umbrales del Engine Lifecycle Manager).

## 5. Reglas para R0

- No instalar motores, modelos, drivers ni Build Tools.
- No ejecutar Basalt ni OpenCode desde la app o los scripts.
- Instalar dependencias solo tras aprobación explícita de Chris y en la carpeta del repo.
- Registrar en el informe de R0: versiones, tiempos de instalación y compilación, uso de disco de `node_modules` y del build empaquetado, memoria de la app en reposo.

## Perfil de datos en desarrollo

`pnpm dev` no toca el perfil de la aplicación instalada (ADR-078): usa `%APPDATA%\Chris Agent Studio Dev`. Para un perfil desechable:

```powershell
$env:CAS_PROFILE_DIR = "$env:TEMP\cas-profile"; corepack pnpm dev
```

El perfil de desarrollo empieza vacío: proveedores y claves se cargan a mano y nunca se copian del perfil instalado.
