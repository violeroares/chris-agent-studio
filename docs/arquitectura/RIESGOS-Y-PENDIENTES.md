# Riesgos y pendientes

Revisión 3 (2026-12-10); RG-22…RG-28 y PV-19…PV-24 nuevos. Escala: Probabilidad (B/M/A) × Impacto (B/M/A). Columna *Fase límite*: hasta cuándo debe estar mitigado.

## 1. Riesgos

| ID | Riesgo | P | I | Mitigación | Fase límite |
|---|---|---|---|---|---|
| RG-01 | Cambios en términos de proveedores invalidan una integración | A | M | Solo vías oficiales; API keys hasta la beta; revalidación antes de cada release; adaptadores aislados | Continuo |
| RG-02 | better-sqlite3 / node-pty fallan en `utilityProcess` o empaquetados | M | A | Validación integrada en R0 con app empaquetada; plan B `node:sqlite` o @photostructure/sqlite; plan B de topología: worker threads | R0 |
| RG-03 | Servidores "OpenAI-compatible" difieren en streaming y herramientas | A | M | Transporte grabado por servidor, suites de contrato, *quirks* declarados | R1, R6 |
| RG-04 | Prompt injection provoca acciones dañinas | M | A | Política por software, digests, N1/N2 honestos, control de red N1, checkpoints, diario | R3 (base), R14 (completo) |
| RG-05 | Alcance amplio retrasa una app utilizable | A | M | Revisión 3: app que abre en R0 y chat utilizable en R1; etapas cortas con demostración; decisiones no bloqueantes durante la implementación | Continuo |
| RG-06 | Núcleo experimental no encaja con los contratos (p. ej. historial en memoria) | M | M | Auditoría hecha (2026-12-10): portar por componente (ADR-035), defectos A-01…A-10 corregidos al portar | R2, R6 |
| RG-07 | Confundir "144 pruebas verdes" con "apto para producto" | M | A | Distinción explícita en PLAN-INTEGRACION-NUCLEO.md §2; auditoría obligatoria | Antes de R2 |
| RG-08 | Presión de RAM/VRAM en el equipo de desarrollo (Basalt + Qwen4 + builds + E2E) | A | M | Presupuesto en ENTORNO-DESARROLLO.md; no solapar cargas pesadas; `--maxWorkers`; E2E sin GPU | R0 |
| RG-09 | Sin firma: SmartScreen | A | M | Firma preparada por etapas (ADR-027); decisión antes de R14 | R14 |
| RG-10 | Conflictos de archivos entre hilos | M | A | Ámbitos de escritura + leases + hash (H1), worktrees (H2), checkpoints | R6 |
| RG-11 | Sin aislamiento N3: comandos/MCP/plugins con permisos plenos del usuario | A | A | N2 explícito, aprobación por defecto, checkpoints, sin plugins con código en beta; investigación N3 en V1 | Documentado en R3; aceptado con avisos en R14 |
| RG-12 | Escape de rutas por TOCTOU / reparse points | M | A | PathGuard + revalidación por handle (módulo nativo) | R14 (obligatorio antes de distribuir) |
| RG-13 | Procesos huérfanos tras cancelar | A | M | Job Objects (respaldo `taskkill /T` solo H1) | R14 |
| RG-14 | Pérdida de datos al migrar ubicaciones o por disco lleno | M | A | Procedimiento verificado por hash, origen retenido, validación de espacio, pruebas de corte | R14 |
| RG-15 | Pérdida de datos por migración de esquema | B | A | Backup previo, migraciones transaccionales con fixtures | R1+ |
| RG-16 | Dependencia del crédito promocional de Claude | A | M | Contratos, pruebas y docs completos; tareas aptas para Qwen4 | Continuo |
| RG-17 | Divergencia entre prototipo V2 y arquitectura | M | M | Revisión cruzada del diseño aprobado antes de R0/R1 | R1 |
| RG-18 | Motor con requisitos restrictivos (Basalt solo Blackwell) | A | B | Motores como externos; gestión opcional sin motor preelegido (ADR-032); la app funciona sin GPU | R19 |
| RG-19 | Electron 45 sale de soporte el 2027-04-27 | A | M | Plan de actualización de major cada ~8 semanas; pruebas de módulos nativos en cada salto | Continuo |
| RG-20 | Uso de cuota de planes de consumidor no autorizado | B | A | Política §4.3 de PROVEEDORES-Y-MOTORES.md; nunca leer credenciales ajenas | Continuo |
| RG-21 | Licencias incompatibles con distribución propietaria | M | M | Verificación de licencias en CI; motores y modelos no redistribuidos | R0 (CI) |
| RG-22 | Interfaces de agentes externos cambian o son experimentales (ACP RFD en borrador, `experimentalApi` de Codex, `opencode serve`) | A | M | Capacidades declaradas; suites de contrato con agente simulado; versión mínima por perfil; revalidar en cada etapa | R4, R7 |
| RG-23 | Un agente externo escribe fuera de su ámbito (la app no controla su sandbox) | M | A | Ámbito como instrucción + sandbox del agente cuando existe (Codex `workspaceWrite`) + detección de cambios fuera de ámbito al terminar el turno + checkpoints; worktrees en H2 | R6 |
| RG-24 | Coste o bucles en modo automático (delegaciones y correcciones sin fin) | M | M | Presupuestos por tarea, límite de rondas de corrección, cancelación global, modo supervisado por defecto | R5 |
| RG-25 | Fuga de contexto entre agentes o hacia proveedores cloud | M | A | Contexto compartido explícito, sin historial completo por defecto; aviso cuando una tarea con datos del proyecto va a un proveedor cloud | R5 |
| RG-26 | Saturación del motor local con varios agentes (Basalt `max running 1`) | A | M | Cubeta de una ranura por motor, cola visible, preferencia de agentes cloud en paralelo | R6 |
| RG-27 | Dependencia de agentes instalados por el usuario (versiones, configuración) | A | M | Detección de versión, mensaje claro de requisitos, nunca modificar su configuración | R4 |
| RG-28 | Volver a sobreplanificar | M | M | Revisión 3 como cierre; decisiones no bloqueantes como ADR breves durante la implementación | Continuo |

## 2. Pendientes de verificación (externos o técnicos)

| ID | Pendiente | Cuándo |
|---|---|---|
| PV-01 | `node:sqlite` dentro de Electron 45 (disponibilidad, FTS5, backup) | R0 |
| PV-02 | electron-vite con entrada `utilityProcess` | R0 |
| PV-03 | Nombres exactos de Fuses en Electron 45 | R0 |
| PV-04 | SIWC: proceso y condiciones de socio comercial | Si Chris decide solicitarlo (D-12) |
| PV-05 | Claude Code con suscripción del usuario lanzado desde una app propietaria | Consulta a Anthropic si se decide (D-17) |
| PV-06 | Términos y política de datos de OpenRouter; límites vigentes de DeepSeek | Antes de R1 |
| PV-07 | Ollama: `keep_alive` y carga/descarga | Antes de R19 |
| PV-08 | llama-server: modo router/multi-modelo | Antes de R19 |
| PV-09 | Strata en Windows | R6 |
| PV-10 | SDK TypeScript de MCP para 2026-07-28 | Antes de R11 |
| PV-11 | Firma para persona física en Argentina | Antes de R14 |
| PV-12 | ~~ripgrep empaquetado o alternativa~~ **Resuelto en R3**: búsqueda literal en JavaScript (ADR-060) | — |
| PV-13 | Medición real de RAM/VRAM de Basalt + Qwen4 (rendimiento ya medido: ENTORNO-DESARROLLO.md §2) | R0–R1 |
| PV-14 | Licencias exactas de Codex (`openai/codex`), OpenCode y ACP; licencia `MIT` del núcleo frente a D-10 | Antes de R4 |
| PV-15 | Detalle de permisos del API de OpenCode y de ACP | Antes de R4 |
| PV-16 | Implementación de Job Objects y revalidación por handle (módulo nativo propio vs. dependencia). **R3 (parcial)**: sin Job Objects (`taskkill /T /F`) y sin revalidación por handle (ventana TOCTOU documentada) | R14 |
| PV-17 | Soporte de Windows 10 en Electron 45 | R0 |
| PV-18 | Edición y build exactos de Windows del equipo de Chris | R0 |
| PV-19 | Prueba práctica de `opencode acp` con Basalt en el equipo de Chris | R4 |
| PV-20 | DeepSeek Harness: SDK de Python y modos CLI (¿interfaz oficial para clientes externos?) | Antes de R13 |
| PV-21 | Codex app-server: qué funciones necesarias requieren `experimentalApi` | Antes de R7 |
| PV-22 | Estabilidad prolongada de OpenCode con Basalt a ~192K y límite completo de 196.608 | R4–R6 (uso real) |
| PV-23 | ~~Reconciliar TypeScript y reproducir 144/144~~ **Resuelto 2026-12-10**: 144/144 con TS 5.9.3 y 7.0.2; el lockfile está desincronizado (auditoría §3). Versión del monorepo y lockfile consistente: se resuelven en R0 (decisión de Chris) | R0 |
| PV-24 | ~~Igualdad copia ↔ original~~ **Resuelto 2026-12-10**: 70/70 hashes iguales | — |

| PV-25 | **Investigada en el endurecimiento (2026-12-12), sin corregir: externa a nuestras pruebas.** Un proceso de Vitest termina con `0xC0000409` **antes de ejecutar ninguna prueba** del archivo (`transport-robustness`, antes también `redirect-security`), con Node 24.15.0 y Vitest 5.1.2 en Windows: 3 de 30 ejecuciones de `packages/providers`, 1 de 40 en serie, 0 de 80 ejecutando un archivo solo, 0 de 40 en `packages/protocol`; también en `4b35411`. No hay volcado ni evento de Windows. No se añadieron reintentos ni se cambiaron tiempos o aserciones: un fallo así se ve como tal y se repite la ejecución. Riesgo: no se puede descartar un problema del runtime de Node en Windows | Revisar al actualizar Node o Vitest |
| PV-26 | Fin de respuesta según el adaptador (detalle en ADR-069). **Corregido en E5:** la respuesta sin streaming de OpenAI-compatible ya informa `finish_reason`. **Límites del protocolo o del servidor:** si cierra con `[DONE]` sin `finish_reason`, o declara `stop` sobre una respuesta recortada, no hay forma de saberlo. **Menores del adaptador:** Anthropic sin `stop_reason` se reporta como `end_turn`; un último evento cortado a la mitad llega como error permanente (no se ejecuta nada, pero no se reintenta); los HTTP 5xx llegan como `INTERNAL`; OpenAI-compatible no reconoce razones no estándar, que se tratan como no terminadas. Casos de borde sin ejecución de herramientas: una llamada sin nombre en una respuesta filtrada o truncada es un error reintentable (hasta 3 reintentos); un cuerpo sin streaming sin contenido ni llamadas con `content_filter` o `length` llega como `INTERNAL`; `finish_reason` vacío en un stream se lee como `other`. Al «Continuar» tras `content_filtered` se reenvían el texto filtrado y la llamada no ejecutada (solo por acción explícita). **Aceptado (Chris, 2026-12-12):** `[DONE]` sin `finish_reason`, `message_stop` sin `stop_reason` y el cuerpo sin streaming compatible sin motivo se toman como respuestas terminadas, siempre que la finalización sea válida para el contrato del proveedor y las llamadas estén completas; rigen los mismos permisos, aprobaciones, procedencia e idempotencia (verificado en E7: `ending-without-reason.test.ts`, `e7-integration.test.ts`). Una señal válida de terminación no garantiza que un proveedor defectuoso haya informado bien el motivo. Anthropic sin streaming sigue exigiendo `stop_reason` (sin cambios) | Con la deuda de adaptadores |
| PV-27 | **Corregida (2026-12-12).** Era la prueba: cada conversación simulada leía el reloj por separado y, si cambiaba el milisegundo, el orden por recencia se invertía. Reproducido forzando ese milisegundo; las horas salen ahora de una sola lectura | Cerrada |
| PV-28 | **Corregida (2026-12-12).** Un resumen cortado por el límite de salida se pide una vez más, más corto; si vuelve a cortarse, el historial queda intacto y la ejecución queda pausada (`context_overflow`) con «Continuar». El rechazo de «Continuar» antes de hora se traduce (E6) | Cerrada |
| PV-29 | Una respuesta solo de texto que termina en `content_filter` o con un motivo no reconocido queda `completed`, sin aviso, y vuelve al contexto (ADR-069 solo trata esos motivos cuando hay llamadas) | Decisión de producto pendiente |
| PV-30 | El nombre de herramienta y el id de llamada se reenvían tal como los dio el modelo: un nombre inventado o un id con caracteres que otro proveedor no admite podría causar un 400 persistente al cambiar de proveedor. No reproducido | Revisar con la deuda de adaptadores |

## 3. Decisiones que requieren aprobación

Ver HANDOFF.md §3.2 (D-11, D-13, D-15, D-16, D-18).
