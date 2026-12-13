# CAS 0.0.4 — Candidato instalable

2026-12-13. Rama `feat/dogfooding-improvements`. Sin push, merge, release ni tags. E10.2 sigue sin cierre formal.

## 1. Corrección residual (CAS-004-08)

El porcentaje alternativo contaba solo las tareas principales en el numerador y todas en el denominador. Ahora cuenta todas en ambos lados (`packages/protocol/src/plan.ts`). Regresión en `audit-004-plans.test.ts`: una principal y dos subtareas completadas y una fallida dan 75 % (antes 25 %; la prueba falló antes del arreglo). No cambian el contador de tareas principales ni el atributo de accesibilidad.

## 2. Comprobaciones

Sobre el commit `749cf935c62f22eb23f71400f5d3993a3956755b`, del que salió el instalador:

| Comprobación | Resultado |
|---|---|
| Pruebas de planes tras la corrección | 52 pasan |
| `pnpm check` | Código 0; 1811 pasan, 1 omitida |
| `pnpm package:win` | Código 0 |
| `pnpm verify:packaged` | 16 de 16 |
| `pnpm verify:fuses` | Los 6 fusibles esperados |
| `pnpm test:e2e` | 50 pasan, 2 omitidas |

**Arranque empaquetado** (`release\win-unpacked`, perfiles temporales): estado listo con «Chris Agent Studio v0.0.4 · protocol 1», persiste tras reiniciar y no deja procesos huérfanos. En un perfil vacío crea la base con 27 migraciones hasta `0027_work_plans`, `integrity_check` correcto y sin errores de claves foráneas.

El instalador no se ejecutó: se comprobó la app desempaquetada que contiene.

## 3. Instalador

| Dato | Valor |
|---|---|
| Ruta | `C:\Users\viole\source\repos\chris-agent-studio\apps\desktop\release\Chris Agent Studio Setup 0.0.4.exe` |
| Tamaño | 123.755.120 bytes (118,0 MiB) |
| SHA-256 | `1DA68948F387C517A80523C084A8A2FE205D445668763F87A6CA5DD461B48868` |
| Versión | Producto `Chris Agent Studio`, `0.0.4` |
| Firma digital | **Sin firmar**. Windows SmartScreen puede avisar al abrirlo |

En la misma carpeta queda un instalador antiguo `0.0.1`: no usarlo. La versión `0.0.4` está en `apps/desktop/package.json`; el `package.json` raíz y los paquetes internos siguen en `0.0.1`, como en versiones anteriores.

## 4. Rutas de datos

| Qué | Ruta | Instalación limpia |
|---|---|---|
| Perfil de la app instalada (base, claves cifradas, puntos de restauración, cola, ajustes) | `%APPDATA%\Chris Agent Studio` | Es el único que se aparta |
| Programa instalado | `%LOCALAPPDATA%\Programs\` (carpeta de Chris Agent Studio, o la elegida al instalar) | Lo reemplaza el instalador |
| Perfil de desarrollo (`pnpm dev`) | `%APPDATA%\Chris Agent Studio Dev` | No tocar |
| Copias antiguas | `%APPDATA%\Chris Agent Studio-backup-*` | No tocar |
| Perfiles de pruebas antiguas | `%LOCALAPPDATA%\ChrisAgentStudio-*` | No tocar |
| Repositorios | `…\source\repos\chris-agent-studio` y `chris-agent-studio-dev` | No tocar |

## 5. Instalar 0.0.4 desde cero

Ejecutar en una ventana normal de Windows PowerShell, no desde Claude.

1. Cerrar Chris Agent Studio.

2. Comprobar que no queda abierto (no debe devolver nada):

```powershell
Get-Process "Chris Agent Studio" -ErrorAction SilentlyContinue
```

3. Comprobar el instalador (debe coincidir con el SHA-256 de arriba):

```powershell
(Get-FileHash "C:\Users\viole\source\repos\chris-agent-studio\apps\desktop\release\Chris Agent Studio Setup 0.0.4.exe").Hash
```

4. Apartar el perfil actual. No se borra: queda renombrado. **Antes de instalar**, porque el instalador puede abrir la app al terminar:

```powershell
Rename-Item "$env:APPDATA\Chris Agent Studio" "Chris Agent Studio-0.0.3-apartado"
```

5. Instalar:

```powershell
& "C:\Users\viole\source\repos\chris-agent-studio\apps\desktop\release\Chris Agent Studio Setup 0.0.4.exe"
```

No hace falta desinstalar 0.0.3: el instalador la actualiza en el mismo lugar.

6. Abrir la app. Debe mostrar `v0.0.4` y ninguna conversación.

7. Volver a configurar proveedores y claves, proyectos, carpetas y modo de permisos.

**Para volver atrás:** cerrar la app, apartar el perfil nuevo, devolver su nombre al anterior e instalar el instalador 0.0.3 si se conserva. No abrir con 0.0.3 la base creada por 0.0.4.

## 6. Validaciones manuales pendientes

- Funcionamiento cotidiano del agente y planificación.
- Modos Desarrollo y Completo, y que hayan bajado las aprobaciones innecesarias.
- `type .env` sobre un archivo ficticio debe pedir aprobación en modo Completo.
- Proveedores en la nube, en especial Anthropic.
- Modelos locales con Ollama y Basalt (la primera solicitud a un modelo Ollama sin cargar puede fallar: backlog).
- Compactación real y continuación del trabajo, con lo que se podrá decidir sobre E10.2.

Los elementos para próximas versiones están en `BACKLOG.md`.
