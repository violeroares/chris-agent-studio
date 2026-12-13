# CAS 0.0.6 — Candidato de uso interno

2026-12-13. Rama `feat/0.0.5`, commit base `58e1585`. Commit local en la rama; sin push, merge, release ni tags. El instalador salió del árbol de trabajo antes del commit; el commit que incluye este documento solo difiere de ese árbol en documentación.

## 1. Comprobaciones

| Comprobación | Resultado |
|---|---|
| `pnpm check` | Código 0; 1955 pasan, 1 omitida |
| `pnpm test:e2e` (app compilada, perfiles aislados) | 50 pasan, 2 omitidas |
| Fusibles del ejecutable empaquetado | Los 6 esperados |
| Verificación del paquete (arranque con perfil temporal incluido) | 16 de 16 |
| Instalador frente a `win-unpacked` | 99 archivos idénticos, ninguno de más ni de menos |
| `app.asar` frente a `apps/desktop/out` | Los 7 archivos compilados, idénticos |
| Verificación por un agente distinto | Hecha, limitada a los cambios de 0.0.6; sin bloqueantes ni importantes abiertos |

La verificación del paquete se ejecutó con una copia temporal de `verify-packaged.mjs` que cuenta solo los procesos de la copia probada, porque la aplicación instalada estaba abierta. El empaquetado salió en `release/0.0.6`: otro proceso mantenía abierto el `app.asar` anterior de `release/win-unpacked`.

El último hallazgo de la verificación independiente (menor: publicación con la ruta de `npm.cmd` entrecomillada en `cmd`) se corrigió con su prueba después de la última pasada del verificador.

## 2. Instalador

| Dato | Valor |
|---|---|
| Ruta | `C:\Users\viole\source\repos\chris-agent-studio-dev\apps\desktop\release\0.0.6\Chris Agent Studio Setup 0.0.6.exe` |
| Tamaño | 123.783.377 bytes (118,1 MiB) |
| SHA-256 | `7CFDEC000E07AD05920C50DF93A0245AE097143E25A2634765EF3BA473525882` |
| Firma digital | **Sin firmar**. Windows SmartScreen puede avisar al abrirlo |

No se ejecutó ni se instaló.

## 3. Instalar sobre 0.0.5

0.0.6 añade la migración 0028 (confianza por carpeta) a la base del perfil. Las carpetas ya concedidas quedan confiables con su acceso. Para volver a 0.0.5 hace falta el respaldo.

1. Cerrar Chris Agent Studio.
2. Copiar el perfil:

```powershell
Copy-Item "$env:APPDATA\Chris Agent Studio" "$env:APPDATA\Chris Agent Studio-backup-antes-de-0.0.6" -Recurse
```

3. Instalar:

```powershell
& "C:\Users\viole\source\repos\chris-agent-studio-dev\apps\desktop\release\0.0.6\Chris Agent Studio Setup 0.0.6.exe"
```

4. Abrir la app: debe mostrar `v0.0.6`.

## 4. Validación pendiente

- Autonomía en uso real con Basalt y Qwen4-35B-A3B (Ollama y Basalt sin modelos cargados a la vez).
- Pendientes en `BACKLOG.md`.
