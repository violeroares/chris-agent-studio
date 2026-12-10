# Chris Agent Studio — R1-UX.1, entrega técnica del bloque A.2

Fecha de referencia: 2026-12-10, America/Buenos_Aires. Implementación a partir de la [segunda auditoría independiente](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-A-2026-12-10.md). La revisión independiente del código corregido fue realizada y aprobada por el propietario el 2026-12-10 ([informe](../arquitectura/auditorias/AUDITORIA-R1-UX1-BLOQUE-A2-2026-12-10.md)); el bloque A.2 queda aprobado y la aprobación de R1 completo continúa pendiente.

## Alcance y estado

El trabajo se realizó en `C:\Users\viole\source\repos\chris-agent-studio-r1`, rama `feat/r1-real-conversations`, HEAD `6d3708a115099ffae1b68c3abe20ae32aafe4562`. Se conservó el trabajo sin commit de R1 y del bloque A. Al iniciar había 41 archivos modificados y 110 sin seguimiento, incluido el informe previo del bloque A. El estado final fue **43 archivos modificados y 111 sin seguimiento**, incluida esta entrega. No se incorporó el commit de diseño de `main`. Se mantuvieron diferidos el buscador y el foco visual.

## Matriz A01–A08

| Hallazgo | Implementación | Evidencia y estado |
|---|---|---|
| **A01 · P1 · Vinculación de credenciales** | Revisión monótona por proveedor. El cifrado espera fuera de la transacción y el vínculo vuelve a comprobar la revisión dentro de ella. Cambios de origen/tipo y bajas desvinculan y eliminan en transacción. Revocación invalida la caché. El registro comprueba la revisión tras descifrar y Core vuelve a comprobarla al admitir un Run. Claves de cuatro caracteres o menos tienen hint fijo, sin revelar la clave completa. | **Implementado y probado.** Barreras de cifrado para edición de origen/tipo y doble cambio de clave, con recuento de secretos. Barreras de descifrado y revocación en resolución y probes. [Vinculación y bajas](../../apps/desktop/src/core-host/composition.ts#L374) · [Registro](../../apps/desktop/src/core-host/provider-registry.ts#L182) · [Revisión SQLite](../../packages/persistence/src/provider-repository.ts#L184) · [Pruebas de cifrado](../../apps/desktop/src/core-host/credential-security.test.ts#L252) · [Pruebas de revocación](../../apps/desktop/src/core-host/provider-registry.test.ts#L459) |
| **A02 · P1 · Exposición de excepciones** | Transporte usa mensajes propios y descarta texto, detalles y causas arbitrarios. Probes conservan su clasificación sin publicar el cuerpo crudo. Los errores internos al serializar RPC se reducen a código y texto fijo. Core conserva códigos de proveedor, con mensajes seguros en eventos y SQLite. En errores terminales, inicio y bus, los logs omiten el contenido de la excepción. | **Implementado y probado por fronteras.** Marcadores ficticios en errores tipados y genéricos, probes de los tres adaptadores, RPC, DTO de Run, evento terminal, pasos de persistencia, logs y Renderer. Se usaron fixtures diferentes para cada frontera. [Errores de proveedor](../../packages/providers/src/errors.ts#L83) · [RPC](../../packages/protocol/src/envelope.ts#L119) · [Core](../../packages/core/src/runtime/conversation-runtime.ts#L472) · [Bus](../../packages/core/src/event-bus.ts#L90) · [E2E de error visible](../../e2e/conversation.test.ts#L528) |
| **A03 · P2 · Doble fallo de escritura terminal** | Compensación de Run y paso en la misma transacción. Si falla, se libera el estado en memoria y se publica un resultado no confirmado con ID. El snapshot distingue ese Run de una inferencia viva. La UI recupera Run y pasos mediante `run.cancel`, sin otro envío ni reanudación de la inferencia. | **Implementado y probado.** Fallos inyectados en las tres escrituras y doble fallo por bloqueo SQLite en perfil temporal, con recuperación vía UI, un solo pedido al proveedor y un solo mensaje original. [Compensación](../../packages/core/src/runtime/conversation-runtime.ts#L716) · [UI](../../apps/desktop/src/renderer/src/components/ChatView.tsx#L542) · [E2E SQLite](../../e2e/conversation.test.ts#L497) |
| **A04 · P2 · Sesiones y puertos tardíos** | Se correlacionan el intento del preload, la generación del documento, la sonda del hijo y la sesión del puerto. Se revalida el emisor inmediatamente antes de transferir al frame. Se cierran puertos tardíos, se ignoran detaches y rechazos obsoletos y se limita el reemplazo al hijo propio. | **Implementado, con cobertura de los caminos principales.** E2E de attach supersedido, puerto cerrado, hijo vivo bloqueado, salida durante arranque y salida con trabajo activo. La combinación exacta de caída del hijo justo en la transferencia y puertos/rechazos artificialmente demorados no se indujo mediante inyección determinista. [Main](../../apps/desktop/src/main/index.ts#L352) · [Preload](../../apps/desktop/src/preload/index.ts#L56) · [E2E](../../e2e/core-host-recovery.test.ts#L595) |
| **A05 · P2 · Semántica de terminales** | Responses exige un terminal de su protocolo con estado válido; Anthropic termina en `message_stop` con evidencia del mensaje; OpenAI-compatible admite `finish_reason` y una ventana de hasta 2 s para usage tardío; `[DONE]` sin `finish_reason` requiere salida previa. Las rutas JSON reconocen errores y descartan estados no terminales. | **Implementado y probado** con servidores HTTP simulados para los tres adaptadores, incluidos terminales válidos con socket abierto, estado terminal inválido, EOF, SSE de error y JSON. [Compatible](../../packages/providers/src/openai-compatible.ts#L258) · [Responses](../../packages/providers/src/openai.ts#L260) · [Anthropic](../../packages/providers/src/anthropic.ts#L303) · [Pruebas HTTP](../../packages/providers/src/transport-robustness.test.ts#L308) |
| **A06 · P2 · Límites y recursos** | Cota acumulada SSE, plazos separados por fase y por tiempo total. Solo texto y razonamiento amplían el plazo de progreso. El dispose aborta cuerpos abandonados; readers se cancelan y sueltan locks. | **Implementado y probado.** Casos de ticks sin progreso por adaptador, límite acumulado con frames pequeños, límite de un frame, plazos de conexión/prefill/inactividad y cancelación del cliente. No se simuló una inferencia real de seis horas. [Watchdog](../../packages/providers/src/timeouts.ts#L27) · [Readers](../../packages/providers/src/http.ts#L49) · [Pruebas](../../packages/providers/src/transport-robustness.test.ts#L330) |
| **A07 · P2 · Runs vivos y terminales rápidas** | `messages.list` devuelve el snapshot vivo separado del historial. ChatView lo aplica al recibirlo, sin esperar el catálogo. Caché por hilo trata reanudaciones, offset evita repetir deltas ya incluidos y la respuesta RPC no vuelve a activar un Run cuyo terminal ya se conoce. | **Implementado y probado** en navegación/reconexión del Renderer con generación viva, adopción, stop e hilo ajeno. La prueba de montaje rápido sigue en la suite; no se inyectó cada orden posible de entrega RPC/evento ni una pérdida arbitraria de frames IPC. [Snapshot Core](../../packages/core/src/runtime/conversation-runtime.ts#L265) · [Caché](../../apps/desktop/src/renderer/src/live-runs.ts#L32) · [ChatView](../../apps/desktop/src/renderer/src/components/ChatView.tsx#L221) · [E2E](../../e2e/conversation.test.ts#L467) |
| **A08 · P3 · Aviso persistente** | Con texto o razonamiento se mantiene el parcial cancelado con el ID del Run. Cuando no hay fragmentos, el marcador se deriva del Run y se asocia al mensaje disparador. No se crea un mensaje vacío ni se envía el marcador al contexto. | **Implementado y probado.** E2E detiene antes del primer fragmento, vuelve a abrir la app y encuentra el marcador junto a un historial que solo contiene el mensaje de usuario. La suite conserva la exclusión de parciales en el siguiente envío. [ADR-045](../arquitectura/DECISIONES-TECNICAS.md#L167) · [Proyección](../../packages/core/src/runtime/conversation-runtime.ts#L265) · [E2E](../../e2e/conversation.test.ts#L467) |

## Límites y decisiones técnicas

| Concepto | Política |
|---|---|
| Conexión | 30 s desde inicio HTTP hasta encabezados. |
| Prefill | 300 s desde encabezados hasta primer fragmento útil o terminal. Es la referencia de R1 para modelos locales con contextos amplios y admite ajuste por adaptador. |
| Progreso e inactividad de generación | 180 s sin nuevo texto o razonamiento. Heartbeats, pausas sin salida y mensajes administrativos no renuevan el reloj. |
| Duración | Techo defensivo de 6 h para una solicitud de inferencia. El plazo no define la duración de una futura tarea de agente. |
| Salida acumulada | 8 Mi caracteres UTF-16 de texto y razonamiento SSE por inferencia. El cuerpo JSON tiene cota de 16 Mi caracteres; frame SSE, 1 Mi caracteres; texto de error HTTP para clasificación local, 4 Ki caracteres. |
| Contexto | Se mantienen el presupuesto y la reserva de salida de R1. Los límites de transporte operan sobre tiempo o salida, de forma independiente de la ventana de entrada de 196.608 tokens. No hay compactación ni cambios de R2. |

Los límites permiten inferencias largas con progreso. La latencia real de prefill de Basalt/Qwen4 no se verificó en esta entrega. Si un motor demora los encabezados hasta terminar el prefill, aplica el plazo de encabezados. [ADR-046](../arquitectura/DECISIONES-TECNICAS.md#L175) · [Contratos](../arquitectura/CONTRATOS-TECNICOS.md) · [Seguridad](../arquitectura/SEGURIDAD.md)

## H01–H06

- **H01.** Verificado en el ejecutable de A.2: origen empaquetado fijo, cero solicitudes a la URL simulada de desarrollo. Validación de frame y URL también al completar el attach.
- **H02.** Se conservaron migraciones atómicas y las pruebas de rollback y desde R0. A.2 utiliza revisión sobre `updated_at` y proyecciones de Run existentes.
- **H03.** Implementadas identidades de extremo a extremo y reutilización/reemplazo del hijo propio. Alcance y matices de cobertura en A04 y A07.
- **H04.** Se mantiene despacho por propiedad propia y rechazo de métodos heredados o desconocidos.
- **H05.** Unitarias de equivalencia y fallback aprobadas. Arranque explícito con `node:sqlite` probado en el ejecutable empaquetado. El fallback automático ante addon realmente dañado dentro del binario no se indujo.
- **H06.** Limpieza de listeners del cliente y watchdog cubierta. E2E observó cancelación propagada al servidor simulado.

## Verificaciones ejecutadas

| Comprobación | Resultado |
|---|---|
| Pruebas afectadas con Vitest local | **237/237**, 12 archivos. |
| `corepack pnpm check` | **Exit 0**, lint, tipos, dependencias y licencias. 65 archivos, **699 aprobadas y 1 omitida**. |
| `corepack pnpm build` | **Exit 0** con paquetes, Main, Core Host, Preload y Renderer reconstruidos. |
| `corepack pnpm test:e2e` | **21/21**, 33,5 s, Electron local y perfiles temporales. |
| `verify-fuses.mjs` sobre win-unpacked A.2 | **6/6**. |
| `verify-packaged.mjs` sobre win-unpacked A.2 | **13/13**, incluidos H01, arranque con node:sqlite y cierre del árbol propio. |
| SHA-256 del núcleo experimental por inventario | **70/70** original y **70/70** copia de la carpeta principal. |

La primera prueba de acumulación con una escritura HTTP de varios MiB produjo una salida inesperada del worker de Windows. Se sustituyó por un límite reducido en el adaptador de prueba, de modo que se ejercita la misma comparación acumulada con frames pequeños y servidor HTTP real. Se mantuvo el límite de producción.

## Trazabilidad y estado de distribución

- Manifiesto de fuentes de build y pruebas: 192 archivos, SHA-256 `68F5CAD5CED66947F78078E90A6F80A4C63D024C2D3FAB268660639C3BCEC072`. Se calculó SHA-256 de la concatenación UTF-8 de líneas ordenadas por ruta, con formato `SHA256  ruta` y separador LF. Incluye fuentes en apps, paquetes, herramientas, E2E y configuración de build, versionadas o nuevas no ignoradas.
- Después de la autorización explícita de Chris, se compiló el instalador mediante `node tools/scripts/package-win.mjs -- --win --config.directories.output=release/R1-UX1-A2 "--config.artifactName=Chris Agent Studio Setup 0.0.1-R1-UX1-A2.exe"`. Se mantuvieron el appId `dev.chrisagentstudio.desktop`, NSIS por usuario, Windows x64 y la política de firma vigente (`CAS_SIGN=0`). Authenticode confirmó que el instalador está sin firma.
- Sobre el ejecutable resultante de `win-unpacked`, `verify-fuses.mjs` pasó **6/6** y `verify-packaged.mjs` pasó **13/13**, con perfiles temporales. El binario y el ASAR conservan los hashes de la distribución desempaquetada previamente validada.
- Se verificaron por SHA-256 los cinco archivos preexistentes en la raíz de `apps/desktop/release`, incluidos los instaladores y blockmaps de R1 y R1-UX1. Conservan los mismos hashes. El instalador final de A.2 no se ejecutó. No se instaló, actualizó ni desinstaló la aplicación.

Artefactos en `C:/Users/viole/source/repos/chris-agent-studio-r1/apps/desktop/release/R1-UX1-A2`.

| Ruta relativa y nombre | Tamaño (bytes) | SHA-256 |
|---|---:|---|
| `Chris Agent Studio Setup 0.0.1-R1-UX1-A2.exe` | 132046963 | `991BE61B9778A1DB69044E7E39EEA99FE52E5CE52C4FE8D39DAFE0EB9EAB6EAF` |
| `Chris Agent Studio Setup 0.0.1-R1-UX1-A2.exe.blockmap` | 137525 | `40EF1270024B49BE1F9239F161AD0C4D52E53D6F54355D1300B32B93FCD0C796` |
| `win-unpacked/Chris Agent Studio.exe` | 250777088 | `956A587AC90537B342100636F17A4F97B5A2FCD4CC33165A24F6738AE1A75B96` |
| `win-unpacked/resources/app.asar` | 18168613 | `E965CD2B441DA0F5AB9C6D8DB5B4ACB48D6547247C51FBD79DDA57B6C03AB2D1` |
| `builder-debug.yml` | 7589 | `E88EC16A6E8355F2DF1752455C5A4B3976D17012136682F4A11153772BE9E781` |

## Validación manual del propietario y aprobación (2026-12-10)

Chris (propietario del proyecto) realizó la validación manual del ejecutable empaquetado A.2 con perfil aislado y Basalt/Qwen4 real, y **aprueba el bloque A.2**. R1 completo todavía no queda aprobado. Registro completo en [R1-UX-1-PROGRESO.md](R1-UX-1-PROGRESO.md) (§ «Validación manual del propietario y aprobación del bloque A.2»). Resumen, diferenciando los dos tipos de prueba:

- **Pruebas de escritorio** (ejecutable empaquetado A.2, perfil aislado, Basalt/Qwen4 real): conservación del historial, proveedor y modelo; selección global del modelo persistente entre conversaciones y reinicios; generación activa conservada al navegar entre conversaciones; ausencia de contaminación entre hilos; recuperación del streaming y del botón Detener al regresar; cancelación efectiva de la inferencia; persistencia del código parcial y del aviso de cancelación después del reinicio; cancelación antes del primer fragmento con marcador persistente y sin mensaje vacío; continuidad correcta del contexto después de las cancelaciones. Todas satisfactorias.
- **Prueba directa HTTP streaming contra la API de Basalt** (contexto amplio; sin intervención de la app de escritorio): entrada de 187.652 tokens sobre 196.608 (tokens de contexto reutilizados: 0); encabezados HTTP en 1,243 s; primer fragmento útil en 24,628 s (espera posterior a encabezados: 23,385 s); prefill de 22,9 s a 8.206 tokens/s; generación de 64 tokens a 58,2 tokens/s; duración total 25,747 s; finalización normal y respuesta correcta.
- **Conclusión de transporte (ADR-046):** Basalt envía los encabezados HTTP antes de completar el prefill; los timeouts actuales son suficientes para este entorno y **no requieren cambios**. El riesgo residual para otros proveedores que demoren los encabezados hasta completar el prefill se mantiene documentado (§5 y §10 del informe de revisión independiente, preservado sin modificaciones).

## Pendientes

- Aprobación de R1 completo (propietario) e instrucciones para incorporar el diseño V2.4 e implementar el bloque visual B.
- La verificación manual de Basalt/Qwen4 y la revisión independiente por otro agente, pendientes al emitir esta entrega, quedaron resueltas el 2026-12-10 (ver secciones anteriores y el registro en PROGRESO).
- Durante la entrega original no se hicieron inferencias reales, no se usaron credenciales ni bases personales y no se instalaron artefactos; sin commits, push, merge, rebase o cambios en `main`. El bloque visual, R2 y R3 quedan fuera de esta entrega. La validación manual posterior del propietario (2026-12-10) usó Basalt/Qwen4 real con perfil aislado y una prueba directa contra la API; no se generó otro instalador ni se ejecutaron pruebas adicionales durante su registro.
