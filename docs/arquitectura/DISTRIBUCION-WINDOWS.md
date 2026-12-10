# Distribución en Windows

Estado: Revisión 2 (2026-12-09). Empaquetado **[APROBADO D-06]**: electron-builder + NSIS + electron-updater. Firma **[APROBADO D-08 por etapas]**. Licencia **[APROBADO D-10]**: propietaria.

## 1. Requisitos

- Instalable en Windows 10 22H2+ y Windows 11 x64 (**[PENDIENTE]** confirmar soporte de Windows 10 por Electron 45) sin Node.js ni herramientas de desarrollo (Electron incluye su runtime). ARM64 en V1.
- Instalación por usuario, sin administrador.
- Actualizaciones automáticas firmadas, con canal estable y beta.
- Motores y modelos locales **no** se incluyen en el instalador: tienen requisitos propios (drivers CUDA, VRAM) y se instalan aparte o desde la app en versiones posteriores.

## 2. Empaquetado: alternativas

| Opción | Ventajas | Desventajas | Veredicto |
|---|---|---|---|
| **electron-builder + NSIS + electron-updater** | Muy usado, instalador por usuario, actualizaciones diferenciales, publicación a GitHub Releases o servidor genérico, verificación de firma | Configuración extensa | **Recomendada** |
| Electron Forge + Squirrel.Windows | Herramienta oficial del ecosistema Electron | Squirrel con limitaciones conocidas (instalación en AppData sin opciones, actualizaciones menos flexibles) | Alternativa |
| MSIX | Integración con Windows, actualizaciones del sistema | Restricciones de sandbox de MSIX con procesos hijos y rutas; más fricción para motores externos | POST (Microsoft Store opcional) |

**[PENDIENTE]** verificar en R0 (empaquetado de la primera app) (y de nuevo en R14) el estado actual de electron-builder con Electron 45 y la compatibilidad de módulos nativos (better-sqlite3, node-pty) — `@electron/rebuild` o prebuilds.

## 3. Firma de código (D-08, por etapas)

| Fase | Qué se hace | Qué no se hace |
|---|---|---|
| R0–R1 (diseño) | Configuración de electron-builder con **firma desactivable por variable** (`CAS_SIGN=0/1`) y un *hook* de firma personalizado (`sign.mjs`) que acepta varios proveedores; inventario de binarios a firmar (exe, instalador, desinstalador, `.node`, utilidades como la de Job Objects); verificación en CI de que los artefactos están (o no) firmados según el modo | Comprar certificados, contratar servicios, guardar credenciales de firma |
| H1 (MVP interno) | Builds sin firmar, solo para el equipo de Chris (SmartScreen avisará) | Distribuir a terceros |
| Antes de R14 | Decisión de proveedor de firma (Azure Artifact Signing vs. certificado de CA OV/EV), según elegibilidad de una persona física en Argentina, coste y compatibilidad con CI | — |
| R14 (beta) | Firma real de todos los binarios, *timestamping*, verificación por electron-updater | Distribuir sin firma |

**[PENDIENTE]** PV-11: elegibilidad, costes y requisitos vigentes de Azure Artifact Signing y de CA para persona física en Argentina.

## 4. Actualizaciones

- electron-updater con `latest.yml` y verificación de firma del publicador.
- Canales: `stable`, `beta`. El usuario elige; por defecto `stable`.
- Política: descargar en segundo plano, instalar al cerrar o cuando el usuario lo pida; nunca interrumpir Runs activos.
- Backup automático de la base antes de aplicar migraciones de la nueva versión.
- Hosting: GitHub Releases (requiere repositorio; decisión de Chris sobre público/privado) o servidor estático propio.

## 5. Versionado

- SemVer para la app: `0.x` hasta la primera versión estable.
- Changesets para changelog.
- Versión de protocolo y de esquema de base registradas en el diagnóstico.

## 6. Ubicaciones en disco

| Qué | Dónde |
|---|---|
| Programa | `%LOCALAPPDATA%\Programs\Chris Agent Studio\` |
| Datos y demás categorías | Ubicaciones configurables por categoría y disco; valores por defecto en ALMACENAMIENTO.md §1 |

La desinstalación **no borra** por defecto `data`, `blobs`, `backups`, `worktrees` ni `checkpoints`; ofrece borrarlos explícitamente mostrando rutas y tamaños. Nunca toca modelos externos ni carpetas de proyectos. La actualización no cambia las ubicaciones configuradas.

## 7. Diagnóstico y soporte

- Logs estructurados (JSON lines) rotados por tamaño, por proceso (main, core-host, motores, MCP).
- **Paquete de diagnóstico**: versión, SO, GPU, configuración (sin secretos), últimos logs redactados, estado de motores, `integrity_check`. Exportable como ZIP y revisable antes de compartir.
- Informes de fallos (crashReporter de Electron) **solo locales**; envío opt-in en el futuro.
- Modo seguro de arranque: sin extensiones ni motores administrados, para recuperar una instalación problemática.

## 8. Requisitos de motores locales (informativo)

- Basalt: GPU NVIDIA Blackwell (cc 12.0/12.1), CUDA 13; binarios para Windows disponibles **[VERIFICADO]**. Equipo de referencia: RTX 5070 Ti 16 GB con Basalt v0.7.2 (ENTORNO-DESARROLLO.md).
- Strata: CUDA/NVIDIA; soporte de Windows no documentado **[PENDIENTE]**.
- Ollama y llama.cpp: instaladores/binarios propios para Windows.

La app detecta y guía; **no instala motores, modelos ni drivers automáticamente**. Las licencias de motores y modelos son propias de cada uno y se muestran al usuario; la app no redistribuye modelos.
