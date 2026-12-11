# Icono de Windows: diagnóstico y procedimiento (2026-12-11)

**Estado: pendiente de confirmación manual del propietario.** Todas las comprobaciones fueron de solo lectura. No se modificó ninguna instalación, acceso directo, dato, configuración ni caché.

## 1. Evidencia

| Hecho verificado | Resultado |
|---|---|
| `apps/desktop/build/icon.ico` | Icono oficial, 8 tamaños (16–256 px), SHA-256 `E1B3D6FE…48AC` |
| Ejecutable de las compilaciones actuales | Icono oficial (`exe-compilacion-actual.png`) |
| Ejecutable instalado (`0.0.1`, 2026-12-10 09:40, SHA-256 `768084B0…27C4`) | **Icono genérico de Electron** (`exe-instalacion-antigua.png`). Es anterior al icono oficial |
| Accesos directos existentes | Apuntan a ese ejecutable y toman de él su icono (`…Chris Agent Studio.exe,0`) |
| Icono que el Shell de Windows asocia a `shell:AppsFolder\dev.chrisagentstudio.desktop` | **Icono genérico de Electron** (`shell-identidad-dev.chrisagentstudio.desktop.png`) |

## 2. AppUserModelID

| Versión | En sus accesos directos | Declarado por el código |
|---|---|---|
| Instalación antigua | `dev.chrisagentstudio.desktop` (lo escribió el instalador a partir de `appId`) | No: su `app.asar` no contiene `setAppUserModelId` |
| Compilación actual | `dev.chrisagentstudio.desktop` (mismo `appId`) | Sí: `apps/desktop/src/main/index.ts` llama a `app.setAppUserModelId` |

Como ambas comparten identificador, Windows agrupa la compilación actual bajo el acceso directo ya registrado y usa su icono.

**Inferencia:** que la barra de tareas muestre el icono antiguo se explica por esa asociación. No se observó la barra de tareas después de reemplazar la instalación.

## 3. Accesos directos y registro involucrados

- `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Chris Agent Studio.lnk`
- `%USERPROFILE%\Desktop\Chris Agent Studio.lnk`
- No se encontró ningún anclaje en `%APPDATA%\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar`.
- Instalación: `%LOCALAPPDATA%\Programs\Chris Agent Studio\`
- Entrada de desinstalación (por usuario): `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\18805a6b-a34f-5635-893f-8600d87ded5a`

## 4. Datos persistentes

Carpeta: `%APPDATA%\Chris Agent Studio\`. La usan **tanto la instalación antigua como la nueva y la versión sin instalar** (`win-unpacked`), salvo que se arranque con `--user-data-dir`.

- `studio.db`, `studio.db-wal`, `studio.db-shm`: conversaciones, proveedores y configuración.
- `Local State`: contiene la clave que protege las credenciales cifradas. Copiar la base sin este archivo deja las claves de API ilegibles.
- `Preferences`, `Local Storage\`: preferencias de la interfaz.

El respaldo debe copiar **la carpeta completa**. Las credenciales cifradas solo se pueden descifrar con la misma cuenta de Windows.

Aparte, `%LOCALAPPDATA%\@casdesktop-updater\installer.exe` es una copia del instalador; no contiene datos del usuario.

## 5. Qué hace el desinstalador con los datos

La configuración usa `oneClick: false` y `deleteAppDataOnUninstall: false`, igual que en los commits `6d3708a` y `7a419a7`. Según la plantilla NSIS de electron-builder (`uninstaller.nsh`), la carpeta de datos solo se borra si el desinstalador recibe `--delete-app-data` o si se compiló con esa opción activada. **Previsto: los datos se conservan.** No se ejecutó el desinstalador, y no se puede demostrar con qué configuración exacta se compiló el binario instalado; por eso el respaldo es obligatorio.

## 6. Procedimiento (lo ejecuta el propietario)

### 6.1 Respaldo

1. Cerrar Chris Agent Studio, también desde el Administrador de tareas si quedara algún proceso.
2. En PowerShell:

```powershell
$destino = "$env:USERPROFILE\Documents\Respaldo-ChrisAgentStudio-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item "$env:APPDATA\Chris Agent Studio" $destino -Recurse
Get-ChildItem $destino
```

3. Confirmar que el listado incluye `studio.db` y `Local State`.

### 6.2 Desinstalación

Configuración de Windows → Aplicaciones → «Chris Agent Studio 0.0.1» → Desinstalar. No agregar parámetros. Después, comprobar que `%APPDATA%\Chris Agent Studio\studio.db` sigue existiendo.

### 6.3 Reinstalación

Ejecutar `apps\desktop\release\R1-UX1-B-CLAUDE-FINAL-2\Chris Agent Studio Setup 0.0.1-R1-UX1-B-CLAUDE-FINAL-2.exe`. No está firmado, así que Windows SmartScreen pedirá confirmación. Se puede verificar antes el SHA-256 con el informe de entrega:

```powershell
Get-FileHash "C:\Users\viole\source\repos\chris-agent-studio-r1\apps\desktop\release\R1-UX1-B-CLAUDE-FINAL-2\Chris Agent Studio Setup 0.0.1-R1-UX1-B-CLAUDE-FINAL-2.exe"
```

### 6.4 Verificación manual

| Comprobar | Esperado |
|---|---|
| Accesos del menú Inicio y del Escritorio | Icono oficial verde |
| Barra de tareas con la app abierta | Icono oficial |
| Alt+Tab | Icono oficial |
| Anclar a la barra de tareas, cerrar y abrir desde el anclaje | Icono oficial |
| Conversaciones y proveedores | Los mismos que antes |
| Probar conexión de un proveedor con clave | La clave sigue funcionando |

Si el icono antiguo persiste tras reinstalar, cerrar sesión de Windows y volver a entrar antes de investigar la caché de iconos.

### 6.5 Si faltan datos

Cerrar la app, renombrar `%APPDATA%\Chris Agent Studio` (sin borrarla) y copiar el respaldo a esa misma ruta.
