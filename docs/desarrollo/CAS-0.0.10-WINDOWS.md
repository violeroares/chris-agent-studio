# Chris Agent Studio 0.0.10 en Windows

Pi 1.10.0 es el único motor. Esta versión requiere un perfil limpio y deja los perfiles antiguos en disco. El instalador NSIS es por usuario y sin firma. La desinstalación conserva los datos locales.

## Inventario

| Ruta | Contenido |
| --- | --- |
| `%APPDATA%\Chris Agent Studio` | Perfil instalado. |
| `%APPDATA%\Chris Agent Studio Dev` | Perfil predeterminado de desarrollo. |
| Ruta pasada a `--user-data-dir` | Perfil personalizado. Puede ser cualquier directorio dedicado que elegiste. |
| Ruta absoluta en `CAS_PROFILE_DIR` | Perfil personalizado de desarrollo, salvo cuando usaste un argumento explícito. |
| Dentro de cada perfil, `studio.db`, `studio.db-wal`, `studio.db-shm`, `studio.db.pre-*` | SQLite, conversaciones visibles, proyectos y permisos, memorias, preferencias, diario y copias previas a migraciones de esquema. Las tablas `credentials` y `secrets` contienen metadatos y material cifrado por Electron. |
| Dentro del perfil, `pi-sessions\<id>.jsonl`, `cas-session-format`, `blobs\`, `checkpoints\` | Sesiones, marcador de formato, adjuntos y puntos de restauración. |
| Dentro del perfil, `Preferences`, `Local State`, `Cache`, `Code Cache`, `GPUCache`, `Network`, `Local Storage` y `Session Storage` | Configuración y datos de Electron. Los nombres de otras cachés Chromium varían con la versión. |
| `%LOCALAPPDATA%\Programs\Chris Agent Studio` o directorio elegido en el instalador | Ejecutable y desinstalador. Retirarlos mediante la desinstalación registrada. |

CAS utiliza `safeStorage`; en Windows la protección depende de DPAPI. No borres claves de Windows, el almacén del navegador ni secretos de otras aplicaciones. [Electron app paths](https://www.electronjs.org/docs/latest/api/app#appgetpathname) · [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)

## Cerrar, desinstalar y revisar

1. Cerrá CAS instalado y cualquier instancia iniciada en modo desarrollo. Desinstalá **Chris Agent Studio** desde **Configuración → Aplicaciones → Aplicaciones instaladas**, si figura. También podés localizar su entrada con el bloque de solo lectura de abajo.
2. Enumerá los perfiles estándar. Si usaste un perfil personalizado, localizalo en el comando de lanzamiento, el campo Destino del acceso directo o la variable de entorno. Agregalo al inventario solo si toda la carpeta está dedicada a datos de CAS. Una variable usada en otra terminal o un argumento pasado en el pasado pueden no aparecer en la sesión actual.
3. Revisá las rutas y sus archivos antes de borrar. No incluyas ningún repositorio, carpeta de trabajo, carpeta compartida con Basalt, ancestro de estos ni destino de una unión o enlace simbólico.

```powershell
$roots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
Get-ItemProperty -Path $roots -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -eq 'Chris Agent Studio' } |
    Select-Object DisplayName, DisplayVersion, InstallLocation, UninstallString

$casProfiles = @(
    (Join-Path $env:APPDATA 'Chris Agent Studio')
    (Join-Path $env:APPDATA 'Chris Agent Studio Dev')
)
$casProfiles | ForEach-Object {
    if (Test-Path -LiteralPath $_ -PathType Container) {
        Get-Item -LiteralPath $_ -Force | Select-Object FullName, Attributes
    }
}
[Environment]::GetEnvironmentVariable('CAS_PROFILE_DIR', 'Process')
[Environment]::GetEnvironmentVariable('CAS_PROFILE_DIR', 'User')
```

## Limpieza manual

El bloque siguiente solo previsualiza los dos perfiles estándar. Para borrar, ejecutalo de nuevo sin `-WhatIf` tras revisar la salida. Para un perfil personalizado, usá la misma comprobación con su ruta absoluta explícita, después de confirmar que está dedicado por completo a CAS. Si aparece un enlace o punto de unión, detenete y revisá su destino. No uses comodines.

```powershell
function Assert-CasProfileContainsNoLinks {
    param([Parameter(Mandatory = $true)][string]$LiteralPath)
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($LiteralPath)
    while ($pending.Count -gt 0) {
        $item = Get-Item -LiteralPath ($pending.Pop()) -Force -ErrorAction Stop
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Se encontró un enlace o unión: $($item.FullName)"
        }
        if ($item.PSIsContainer) {
            Get-ChildItem -LiteralPath $item.FullName -Force -ErrorAction Stop |
                ForEach-Object { $pending.Push($_.FullName) }
        }
    }
}

foreach ($casProfile in $casProfiles) {
    if (Test-Path -LiteralPath $casProfile -PathType Container) {
        Assert-CasProfileContainsNoLinks -LiteralPath $casProfile
        Remove-Item -LiteralPath $casProfile -Recurse -Force -WhatIf -ErrorAction Stop
    }
}
```

Los proyectos conservan sus archivos en sus carpetas originales. Esta limpieza elimina sus referencias dentro de CAS y las copias internas de CAS. Dejá intactos cachés de compilación compartidos, repositorios, modelos de Basalt y otras aplicaciones. [Microsoft Remove-Item para PowerShell 5.1](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/remove-item?view=powershell-5.1)

## Instalar y configurar Basalt

1. Compará `Get-FileHash -Algorithm SHA256 -LiteralPath '<ruta del instalador>'` con el hash de la entrega. Ejecutá el instalador y abrí CAS desde el menú Inicio. Confirmá que la interfaz muestre 0.0.10 y que el historial esté vacío.
2. Arrancá Basalt por separado. En **Configuración → Proveedores**, agregá un proveedor **OpenAI-compatible** local. Ingresá la dirección OpenAI-compatible que publique Basalt, con `/v1` si ese es su prefijo. Si Basalt escucha en el puerto 8080, la URL es `http://127.0.0.1:8080/v1`.
3. Dejá vacía la clave si el endpoint es anónimo. Descubrí los modelos y elegí el ID anunciado para **Qwen4-35B-A3B**. Comprobá primero una conversación breve y luego herramientas en una carpeta de prueba. Ejecutá un turno a la vez.
