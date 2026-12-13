# Seguridad

Estado: **[PROPUESTA]** — Revisión 2 (2026-12-09). Principio rector: **las instrucciones al modelo nunca sustituyen controles aplicados por el software**, y **los controles de aplicación no se presentan como aislamiento fuerte cuando no lo son**.

## 1. Niveles de confianza de ejecución

Toda acción con efectos se clasifica en uno de tres niveles. La interfaz muestra siempre el nivel real.

| Nivel | Qué es | Garantía real | Ejemplos |
|---|---|---|---|
| **N1 — Herramienta controlada por la app** | El Core Host ejecuta la operación con código propio y conoce exactamente qué toca | Fuerte **dentro del alcance de la herramienta**: la app valida rutas, tamaños y efectos antes y después | `fs.read_file`, `fs.edit`, operaciones Git vía librería, `web.fetch` vía `HttpClient` |
| **N2 — Ejecución confiable con permisos del usuario** | Se lanza un proceso (shell, script, servidor MCP, servidor de desarrollo, agente externo, plugin) que corre **con todos los permisos de la cuenta de Windows del usuario** | **Ninguna contención del SO.** La app solo controla *si* se lanza, con qué cwd, entorno, límites de tiempo y salida, y puede terminar el árbol de procesos. **El proceso puede leer y escribir cualquier archivo del usuario y acceder a la red** | `terminal.run`, `npm test`, MCP stdio, `codex app-server` |
| **N3 — Ejecución aislada** | Proceso dentro de un límite del SO: AppContainer / *less-privileged AppContainer*, Windows Sandbox, contenedor o VM, WSL con montajes restringidos | Contención real de archivos y red según la tecnología | **No existe en MVP ni beta.** Investigación en V1 (D-14) |

Consecuencias de diseño:
- Un proceso separado, un cwd restringido y un entorno sin secretos **son higiene, no sandbox**. Se documentan como N2.
- Aprobar un comando N2 equivale a darle los permisos del usuario. El diálogo de aprobación lo dice explícitamente.
- N1/N2/N3 **describen la garantía real; no autorizan ni piden confirmación**: eso lo decide solo la política de permisos (ADR-108).
- Los permisos de carpetas (§5) se aplican plenamente a N1; para N2 solo determinan el cwd y la advertencia.

## 2. Activos

Credenciales; archivos del usuario; integridad de repositorios; base de datos (conversaciones, memoria); el sistema (ejecución de comandos); privacidad del contenido enviado a la nube; integridad de actualizaciones; recursos del equipo (VRAM, RAM, disco).

## 3. Modelo de amenazas

| # | Amenaza | Vector | Controles | Nivel de mitigación |
|---|---|---|---|---|
| T1 | Prompt injection indirecta | Web, archivos, issues, salida de MCP/hilos | Política por efectos, aprobaciones ligadas a la operación exacta (§6), marcado de datos no confiables, control de red N1, agentes sin capacidad de cambiar reglas | Medio: reduce, no elimina |
| T2 | Exfiltración | `web.fetch`, MCP remoto, comandos N2 con red | N1: lista de hosts por proyecto/agente. N2: **sin control de red** (se advierte); N3 futuro | Alto en N1, **nulo en N2** |
| T3 | Comando destructivo | Shell N2 | Aprobación por defecto en Code/Work, clasificador de comandos como ayuda, checkpoints antes de ejecutar en carpetas del proyecto, timeouts | Medio |
| T4 | Escape de rutas | `..`, symlinks, *junctions*, *mount points*, hardlinks, UNC, `\\?\`, `\\.\`, ADS, nombres 8.3, mayúsculas, TOCTOU | §5 | Alto en N1; no aplica a N2 |
| T5 | XSS en renderer → RCE | Markdown/HTML del modelo | Renderer sin Node, sandbox, CSP, Markdown sin HTML crudo, artefactos en origen aislado | Alto |
| T6 | Abuso del puente IPC | Renderer comprometido | API mínima, validación Zod, métodos sensibles con confirmación nativa en `main` | Alto |
| T7 | Extensión o MCP malicioso | Plugin, servidor MCP | Instalación con permisos visibles, procesos separados (N2), entorno sin secretos; **advertencia: corren con permisos del usuario** | Bajo-medio hasta N3 |
| T8 | Robo de credenciales | Malware en la sesión | DPAPI vía `safeStorage` (main), nunca en logs; **riesgo residual: otra app de la misma sesión puede descifrar** | Medio |
| T9 | Actualización falsificada | MITM / servidor | Firma de código y verificación por electron-updater, HTTPS, Fuses | Alto (requiere firma, D-08) |
| T10 | Motor expuesto a la LAN | Motor en 0.0.0.0 | Administrados en 127.0.0.1; aviso para externos | Alto (administrados) |
| T11 | Navegador integrado | Sitio malicioso | Partición propia, sin puente, permisos web denegados, sin `<webview>` | Alto |
| T12 | Agotamiento de recursos | Comando o salida enorme, fuga de procesos, VRAM, disco | Límites §8, terminación del árbol §7, monitor de recursos, cuotas de almacenamiento | Medio-alto |
| T13 | Agente externo con permisos propios | Codex/OpenCode/Claude con su sandbox o sin él | §11 | Depende del adaptador |
| T14 | Repetición de operación no idempotente | Recuperación tras caída | Diario de operaciones §10 | Alto |

Fuera de alcance: atacante administrador local; compromiso de proveedores cloud.

## 4. Endurecimiento de Electron

- `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`, sin `<webview>`, sin contenido inseguro.
- Preload (superficie mínima; sin `ipcRenderer` ni Node en el renderer): `casBridge` proxyado — `connect()`, `send()`, `onMessage()`, `onDisconnected()` (R1/H03), `close()` (ADR-037) — y `casWindow` con solo `setTheme()` y `setZoom()` (ADR-038/ADR-039). El `MessagePort` crudo vive en el isolated world del preload. Todo límite IPC valida la ventana, el marco principal y la URL autorizada del documento emisor (ADR-040); el Renderer empaquetado queda fijado a `app://local` y el servidor Vite solo se honra en desarrollo.
- Interfaz desde protocolo propio `app://`; CSP estricta; `setWindowOpenHandler`/`will-navigate` deniegan por defecto; `shell.openExternal` solo `https:` validado.
- `setPermissionRequestHandler` deniega todo por defecto. Única excepción: `clipboard-sanitized-write` (la acción «Copiar» de los mensajes, R1 — ADR-041). La lectura del portapapeles (`clipboard-read`) y el resto de permisos siguen denegados.
- **Fuses**: `RunAsNode=false`, `EnableNodeOptionsEnvironmentVariable=false`, `EnableNodeCliInspectArguments=false`, `EnableEmbeddedAsarIntegrityValidation=true`, `OnlyLoadAppFromAsar=true`, `EnableCookieEncryption=true` (**[PENDIENTE]** nombres exactos en Electron 45, R0).
- Electron dentro de las tres majors soportadas. **[VERIFICADO]** Electron 45 tiene fin de soporte el 2027-04-27 (https://endoflife.date/electron).

## 5. Rutas y archivos (N1)

Procedimiento obligatorio de `PathGuard` para toda operación N1:

1. Rechazar rutas UNC (`\\server\`), de dispositivo (`\\?\`, `\\.\`), con ADS (`:` fuera de la unidad), nombres reservados (`CON`, `NUL`…) y caracteres de control.
2. Normalizar y resolver a ruta absoluta; resolver la ruta **final** con `realpath` (sigue symlinks, junctions y mount points) y expandir nombres 8.3.
3. Comparar, sin distinguir mayúsculas y con separador final, contra las raíces concedidas **también canonizadas**.
4. Política de enlaces: por defecto **no seguir** reparse points (symlink/junction) que salgan de la raíz; al recorrer directorios, no descender a reparse points externos.
5. Hardlinks: un archivo con más de un enlace (`nlink > 1`) dentro del proyecto se trata como sospechoso para escritura (puede compartir datos con un archivo externo); requiere aprobación.
6. **TOCTOU**: abrir el archivo y **revalidar sobre el handle abierto** (ruta final del handle) antes de leer/escribir; escrituras atómicas a archivo temporal en el mismo directorio + `rename`; verificar `expectedSha256` cuando el agente edita algo que leyó antes. Limitación: Node no expone `GetFinalPathNameByHandle` ni apertura sin seguir reparse points; **[PENDIENTE]** módulo nativo pequeño. Ventana residual aceptable en el MVP interno; **debe cerrarse antes de la beta**.
7. Lista de exclusión fija: `.ssh`, `.gnupg`, credenciales de otras apps (`.codex`, `.claude`, `AppData\Roaming\*\Credentials`…), `.env*` (lectura con aprobación), carpetas del sistema, y las ubicaciones internas de la app (base de datos, secretos).

**Comandos autorizados (N2) pueden acceder a archivos fuera del proyecto.** La app no lo impide; lo advierte, registra cwd y comando, y crea checkpoint del proyecto antes de ejecutar comandos no clasificados como de solo lectura.

## 6. Aprobaciones ligadas a la operación exacta

- Cada solicitud genera un **`operationDigest`** = SHA-256 de la forma canónica de: herramienta + versión, argumentos normalizados (rutas canonizadas, comando exacto, cwd, variables de entorno añadidas, host y método para red) y, para ediciones, el hash del contenido a escribir.
- `allow_once` vale **solo** para ese digest y ese Run, y caduca (por defecto 10 min). Si el agente cambia un carácter, se pide de nuevo. El ToolHost recalcula el digest justo antes de ejecutar y lo compara.
- `allow_session` y `allow_always` crean una **regla visible** antes de confirmar (ADR-108): el comando exacto, o las ediciones/lecturas del proyecto; los archivos sensibles quedan fuera.
- El diálogo lo renderiza la app (no texto del modelo) y muestra nivel N1/N2/N3, efectos, destino y si los datos salen del equipo.
- El coordinador y los agentes no pueden aprobar ni crear reglas.

## 7. Procesos hijos

- Todo proceso N2 se lanza mediante `ProcessSupervisor`, que lo asigna a un **Windows Job Object** con `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`: al cancelar o cerrar la app **se termina el árbol completo**, incluidos nietos. Respaldo: `taskkill /T /F /PID`. **[PENDIENTE]** implementación (módulo nativo pequeño vs. utilidad empaquetada) al implementar R3 (básico) y R14 (completo).
- Cancelación: señal suave (Ctrl+Break / cierre de stdin) → espera configurable → terminación del Job.
- Límites del Job: memoria máxima por árbol (opcional), número de procesos activos.
- Procesos huérfanos de una sesión anterior se detectan por registro de PID + hora de inicio y se ofrecen para terminar; **nunca se termina un proceso que la app no lanzó**, incluidos motores externos.

## 8. Límites de recursos y salida

| Límite | Valor por defecto (configurable) |
|---|---|
| Timeout de comando | 10 min (Code), 2 min (Work) |
| Salida capturada por comando | 1 MB en memoria; el resto a archivo temporal referenciado |
| Salida enviada al modelo | resumida/truncada según presupuesto de contexto |
| Tamaño de archivo leído por herramienta | 2 MB (más con aprobación) |
| Procesos N2 simultáneos por proyecto | 4 |
| Disco temporal por Run | 1 GB |
| Espacio libre mínimo en la unidad de datos | 2 GB (bajo ese umbral se pausan escrituras grandes; ver ALMACENAMIENTO.md) |

## 9. Red

- **N1**: `HttpClient` único con lista de hosts por proyecto/agente, aprobación para hosts nuevos, registro de destinos, proxy del sistema.
- **N2 (terminal, MCP stdio, plugins, agentes externos)**: **la app no controla su red**. Se informa en la configuración del servidor/plugin y en cada aprobación. Mitigación futura: N3 o reglas del Firewall de Windows por programa (**[PENDIENTE]** requiere privilegios; V1).
- MCP remoto: conexión desde el Core Host (N1), con OAuth y credenciales por emisor.

## 10. Operaciones no idempotentes y recuperación

- **Diario de operaciones** (`operation_journal`): antes de ejecutar una herramienta con efectos se escribe `intent` (digest, argumentos, checkpoint asociado); después `outcome`. Ambos en transacción SQLite.
- Tras una caída, `intent` sin `outcome` = **estado incierto**. N1: la app verifica el estado real (p. ej. hash) y concilia. N2: **nunca** se repite automáticamente al recuperar; si el modelo vuelve a pedir el mismo comando, primero se le informa de que pudo haberse ejecutado (ADR-108).

**R3.1 (ADR-067, ADR-070):** hasta que exista la transcripción persistida (E2) no se reanuda una ejecución con operaciones no idempotentes en el diario; «Volver a enviar» se presenta como una ejecución nueva y avisa de los efectos anteriores (implementado en E1). La privacidad y el borrado de la transcripción se rigen por ADR-065.

**R3.1 (E2):** la base local guarda en claro lo que las herramientas leyeron y se envió al modelo (puede incluir secretos presentes en esos archivos), y la copia previa a la migración duplica la base. Borrar una conversación elimina su transcripción y los resúmenes construidos con ella, sin garantizar borrado físico (páginas de SQLite, WAL, copias). Ninguna operación se ejecuta sin que el turno del modelo y la intención estén guardados; si no se puede guardar un resultado, no se ejecuta nada más. Una operación externa y una transacción no son atómicas: tras un corte entre ambas, la llamada queda sin resultado y la recuperación la declara `unknown` o la concilia por el estado real (N1); nunca se repite sola. El freno de «Reanudar» tras operaciones con efectos se mantiene hasta la guarda de repetición (E3).

**R3.1 (E3, ADR-070; modificado por ADR-108):** la repetición de una operación ya no pide confirmación ni participa en la autorización. «Reanudar» con efectos se habilita solo con transcripción íntegra, sin llamadas abiertas ni resultados inciertos, sin mensajes posteriores y con el mismo proyecto y agente. Al cancelar, si la herramienta no termina en 15 s, la ejecución se cierra como cancelada **sin afirmar que el proceso se detuvo** y la conversación queda bloqueada hasta que termine, **mientras la aplicación siga abierta**. La intención de cancelar se guarda al pedirla (si esa escritura falla solo se registra en el log, sin aviso al usuario, y un cierre posterior deja la ejecución reanudable): si la aplicación se cierra antes, al arrancar la ejecución queda cancelada sin confirmar, no reanudable, con aviso hasta que haya una ejecución posterior; el bloqueo no sobrevive al reinicio. Reiniciar no demuestra que un proceso externo terminó: al cerrar, la app mata el Core Host sin llamar a `dispose()` (heredado de R3), por lo que tampoco termina los procesos hijos. El bloqueo es por conversación: otra conversación puede operar sobre la misma carpeta. `taskkill /T /F` puede no alcanzar procesos desligados (no se usan Job Objects).

**R3.1 (E4b, ADR-072):** revocar una carpeta o un grupo deja fuera del contexto el texto intermedio, los argumentos y los resultados de todo turno que hubiera tenido acceso a ellos, también al cambiar de proveedor. Lo que no tiene acceso registrado no se envía. **ADR-074:** las respuestas finales y las memorias derivadas heredan esas dependencias; sin registro ni evidencia de que no dependían de nada, no se envían. Conservar en el historial no autoriza a reenviar, y la revocación no puede retirar lo ya enviado a un proveedor. Los mensajes del usuario y sus memorias escritas a mano se siguen enviando, estas solo dentro de su ámbito: lo respondido con memoria de un proyecto no sale de él.

## 11. Agentes externos

- Son N2 salvo que el propio agente aporte sandbox. Si el adaptador lo permite (Codex app-server: políticas `readOnly`/`workspaceWrite` y aprobaciones `accept/decline`), sus solicitudes se **traducen a nuestra bandeja** y a nuestras reglas; la app nunca elige `dangerFullAccess` sin decisión explícita del usuario.
- Si el adaptador no expone control de permisos, se presenta como "permisos completos del usuario" y requiere aceptación por proyecto.
- Ninguna credencial de la app se pasa a un agente externo salvo la API key que el usuario asignó expresamente a ese adaptador.
- **Revisión 3**: las solicitudes ACP `session/request_permission` y las aprobaciones de Codex se muestran en la bandeja con el agente, la tarea y el ámbito; el coordinador nunca las resuelve.
- La app **nunca lee** archivos de credenciales o sesión de otros agentes (`.claude/.credentials.json`, `auth.json` de Codex, almacenamiento de OpenCode) ni **modifica** su configuración; la detección se limita a PATH y versión (INTEGRACIONES-AGENTES-EXTERNOS.md §6). Prueba automatizada en R4.
- Al terminar cada turno de un agente externo, la app compara los archivos del ámbito concedido y alrededores (hashes) y marca en el `TaskResult` los **cambios fuera de ámbito** (RG-23).
- El contexto que el coordinador comparte con un agente externo sale del control de la app: se muestra en el `TaskBrief` y, si el agente usa un proveedor cloud, se avisa al usuario.

## 12. Secretos

- Cifrado y descifrado solo en `main` (`safeStorage` es exclusivo del proceso main; se usa la API asíncrona porque la síncrona se retira en Electron 46). El Core Host pide el descifrado por un canal privado (SecretBroker), usa el valor y lo descarta. Ver PROVEEDORES-Y-MOTORES.md §7.
- Procesos N2 con entorno filtrado: sin variables de la app con secretos; solo las que el usuario asignó a ese proceso.
- Redacción automática en logs, auditoría y diagnóstico. En el transporte de inferencia, el mensaje y la causa de una excepción arbitraria se descartan en favor de un mensaje de CAS. Los errores de escritura registran la operación y los identificadores sin incluir detalles crudos.

## 13. Riesgos aceptables por fase

| Riesgo | MVP técnico interno (solo Chris) | Antes de distribuir a terceros (Beta) |
|---|---|---|
| Sin N3 (aislamiento real) | Aceptable, con avisos N2 | Aceptable **solo** con avisos claros, aprobación de comandos por defecto y documentación pública del modelo de confianza |
| Ventana TOCTOU residual en PathGuard | Aceptable | **Debe resolverse** (revalidación por handle) |
| Terminación del árbol de procesos | `taskkill /T` aceptable | **Job Objects obligatorios** |
| Red sin control en N2 | Aceptable | Aceptable con aviso documentado |
| Binarios sin firmar | Aceptable | **No aceptable** (D-08) |
| Fuses y `webPreferences` | Obligatorios desde R0 | Verificados automáticamente en CI sobre el binario empaquetado |
| Plugins con código de terceros | No se instalan | No en beta; solo skills sin código o revisadas |
| DPAPI en la misma sesión | Aceptable | Aceptable, documentado |
| Auditoría y diario de operaciones | Desde R3 | Obligatorios |
| Pruebas de seguridad (§14) | Parciales | Completas y verdes; revisión independiente |

## 14. Pruebas de seguridad

Path traversal y reparse points en Windows real (junction, symlink, mount point, hardlink, UNC, ADS, 8.3) incluida una carrera TOCTOU simulada; matriz de políticas y digests (un cambio mínimo invalida la aprobación); árbol de procesos (nietos terminados tras cancelar); límites de salida; fuzzing IPC; inspección de `webPreferences` y fuses en el binario empaquetado; corpus de prompt injection que verifica `ask/deny` por política; recuperación con `intent` sin `outcome`; SecretBroker inaccesible desde el renderer.

## 15. Estado de implementación en R3 (hecho verificado)

Implementado y probado (`packages/tools`, `packages/core/src/tools`, `apps/desktop/src/core-host/tool-host-security.test.ts`, `tools-integration.test.ts`, `e2e/tools.test.ts`):

- `PathGuard` (§5 pasos 1–5 y 7): rechazo de UNC, dispositivo, ADS, nombres reservados y caracteres de control; resolución final con `realpath`; comparación canonizada sin distinguir mayúsculas; no se sigue symlink/junction fuera de la raíz; hardlinks sospechosos para escritura; exclusiones fijas y ubicaciones internas de la app.
- §6: `operationDigest`, `allow_once` de un solo uso con caducidad de 10 min, recomprobación del digest y de la política tras aprobar y antes de ejecutar; reglas con patrón explícito creadas solo por el Core Host; sin reglas recordadas para archivos sensibles (ADR-108); cada llamada queda limitada a las herramientas, carpetas y permisos de la petición que la produjo (ADR-093).
- §7/§8: `ProcessSupervisor` con tiempo máximo, tope de salida (1 MB), concurrencia y cancelación del árbol lanzado por la app.
- §10: diario de intención/resultado, reconciliación de N1 y recuperación al arrancar; N2 incierta nunca se repite.
- Una carpeta asociada a un proyecto concede **solo lectura**; subir a escritura requiere confirmación nativa (ADR-063).

**Riesgos residuales aceptados en R3 (no se presentan como garantía):**

1. **TOCTOU (§5 paso 6)**: Node no expone la ruta final de un handle abierto en Windows; la revalidación se hace por ruta antes y después de abrir y con escritura atómica + `expectedSha256`. Queda una ventana en la que un proceso local con los mismos permisos podría cambiar un enlace entre la comprobación y el uso. PV-16 sigue abierto para R14.
2. **Sin Job Objects**: la cancelación usa `taskkill /T /F` sobre el árbol que la app lanzó; si el Core Host muere, el árbol puede sobrevivir.
3. **N2 sin contención** (ADR-059): el terminal puede leer/escribir fuera de la carpeta concedida y usar la red. Restringir el cwd **no es un sandbox**.
4. **Inyección de instrucciones**: el enmarcado de resultados (ADR-062) mitiga, no garantiza; la defensa real es que ninguna salida del modelo concede permisos.
5. Los puntos de control son parciales en carpetas grandes (límites de ADR-058); las lecturas se limitan a 2 MB; la salida del terminal no se vuelca a archivo (tope de captura 1 MB); las reglas de sesión se pierden al reiniciar la app; `fs.search` es literal (ADR-060).

## Permisos y autonomía (0.0.8, ADR-108)

Orden de decisión: concesión → denegar → borrado crítico → preguntar → Acceso completo → permitir → modo. Ninguna herramienta trabaja en una carpeta sin confianza (ADR-104). La confianza no amplía permisos por sí sola: el modo decide cuándo se pregunta.

En **Acceso completo** un agente puede borrar, publicar o leer secretos de la carpeta sin preguntar, y la terminal puede llegar a cualquier archivo del usuario y a la red. Es una decisión explícita, confirmada en `main`, persistente y revocable. Las defensas que quedan son las reglas del usuario, las concesiones de carpeta para las herramientas de archivos, los puntos de control y el disyuntor de borrado crítico, que es una ayuda textual y no un aislamiento. La inyección de instrucciones desde archivos o la web es, en este modo, el riesgo principal.
