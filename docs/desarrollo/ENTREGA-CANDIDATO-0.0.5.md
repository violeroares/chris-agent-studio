# CAS 0.0.5 — Candidato de uso interno

2026-12-13. Rama `feat/0.0.5`. Commit local en la rama; sin push, merge, release ni tags.

**Pendiente para el cierre formal:** la verificación por un agente distinto que exige `AGENTS.md`, aplazada por decisión del usuario.

## 1. Origen de la compilación

El instalador salió del árbol de trabajo antes del commit; el commit que incluye este documento solo difiere de ese árbol en documentación:

| Dato | Valor |
|---|---|
| Commit base | `9773fd7` |
| Árbol de git del código compilado | `fed3b86558ccae61b85bf5f191bef101d7867779` |
| Parche contra el commit base | `apps/desktop/release/cas-0.0.5-sources.patch` (no versionado) |

El árbol se calculó antes de escribir este documento.

## 2. Comprobaciones

| Comprobación | Resultado |
|---|---|
| `pnpm check` | Código 0; 1920 pasan, 1 omitida |
| `pnpm package:win` | Código 0 |
| `pnpm verify:packaged` | 16 de 16 |
| `pnpm verify:fuses` | Los 6 fusibles esperados |
| `pnpm test:e2e` | 50 pasan, 2 omitidas |
| Contenido del instalador | `app.asar` y el ejecutable extraídos son idénticos a los de `win-unpacked` |

**Arranque empaquetado** (`release\win-unpacked`, perfiles temporales): estado listo con «Chris Agent Studio v0.0.5 · protocol 1», crea la base, persiste tras reiniciar (también con `node:sqlite`) y no deja procesos huérfanos.

El instalador no se ejecutó. La base del perfil instalado tiene el mismo SHA-256 y la misma fecha antes y después.

## 3. Instalador

| Dato | Valor |
|---|---|
| Ruta | `C:\Users\viole\source\repos\chris-agent-studio-dev\apps\desktop\release\Chris Agent Studio Setup 0.0.5.exe` |
| Tamaño | 123.776.758 bytes (118,0 MiB) |
| SHA-256 | `4A6588D1E1FB16B9AAC6F76AC178D87A8D85B36C7B8286BD905C6C03CF5F4B6F` |
| Versión | Producto `Chris Agent Studio`, `0.0.5` |
| Firma digital | **Sin firmar**. Windows SmartScreen puede avisar al abrirlo |

## 4. Instalar sobre 0.0.4 conservando los datos

0.0.5 no añade migraciones de base de datos: usa el perfil actual (`%APPDATA%\Chris Agent Studio`). El desinstalador no borra los datos.

En una ventana normal de Windows PowerShell:

1. Cerrar Chris Agent Studio.

2. Copiar el perfil como respaldo (recomendado):

```powershell
Copy-Item "$env:APPDATA\Chris Agent Studio" "$env:APPDATA\Chris Agent Studio-backup-antes-de-0.0.5" -Recurse
```

3. Instalar:

```powershell
& "C:\Users\viole\source\repos\chris-agent-studio-dev\apps\desktop\release\Chris Agent Studio Setup 0.0.5.exe"
```

4. Abrir la app. Debe mostrar `v0.0.5` y las conversaciones de siempre.

## 5. Validaciones manuales pendientes

- Uso cotidiano del agente para desarrollar una mejora real de CAS.
- Ollama y Basalt reales: contexto detectado, carga y descarga, timeouts y compactación.
- Modos Desarrollo y Completo.
- Proporciones y tamaños frente a Claude Code Desktop.

Pendientes conocidos en `BACKLOG.md`, entre ellos el fallo intermitente de `transport-robustness.test.ts`.
