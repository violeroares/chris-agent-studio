# Chris Agent Studio — Documentación de arquitectura

> *Your agents. Your workspace. Your rules.*

Esta carpeta (`docs/arquitectura/`) contiene la arquitectura definitiva propuesta, los contratos técnicos y el plan de implementación de Chris Agent Studio. Está escrita para que **cualquier agente o persona pueda retomar el proyecto sin depender del historial de una conversación**.

- Revisión 1: 2026-12-09. Revisión 2: 2026-12-09 ([CAMBIOS-REVISION-2.md](CAMBIOS-REVISION-2.md)). **Revisión 3: 2026-12-10, cierre de la planificación inicial** ([CAMBIOS-REVISION-3.md](CAMBIOS-REVISION-3.md)).
- Etapa: **Arquitectura y planificación (sin código)**. A partir de R0 la documentación evoluciona junto con el código; las decisiones no bloqueantes se toman durante la implementación.
- Estado global: **revisión 3 aprobada** (2026-12-10) y auditoría del núcleo aprobada y cerrada. Próximo paso: R0, con autorización definitiva de Chris. D-16 (autorizar R0) pendiente hasta terminar la revisión del prototipo visual V2.

## Convención de estados

Cada afirmación relevante se marca con uno de estos estados:

| Marca | Significado |
|---|---|
| **[VERIFICADO]** | Hecho comprobado en una fuente oficial o en el equipo de Chris, con fecha de consulta. |
| **[APROBADO]** | Decisión ya tomada por Chris (nombre, identidad, stack base, proceso). |
| **[PROPUESTA]** | Recomendación de esta etapa, pendiente de aprobación. |
| **[PENDIENTE]** | Cuestión abierta que requiere investigación, prueba o decisión. |

## Orden de lectura recomendado

0. [HANDOFF.md](HANDOFF.md) y [CAMBIOS-REVISION-3.md](CAMBIOS-REVISION-3.md) — estado actual y cambios.
1. [VISION-PRODUCTO.md](VISION-PRODUCTO.md) — qué construimos y para quién (visión central: §1b).
2. [REQUERIMIENTOS-FUNCIONALES.md](REQUERIMIENTOS-FUNCIONALES.md) (incluye la matriz por etapa) y [REQUERIMIENTOS-NO-FUNCIONALES.md](REQUERIMIENTOS-NO-FUNCIONALES.md).
3. [ARQUITECTURA-GENERAL.md](ARQUITECTURA-GENERAL.md) — procesos, capas, diagramas.
4. [ESTRUCTURA-REPOSITORIO.md](ESTRUCTURA-REPOSITORIO.md) — monorepo y límites de paquetes.
5. [CONTRATOS-TECNICOS.md](CONTRATOS-TECNICOS.md) — interfaces, protocolo IPC, eventos, errores.
6. [MODELO-DATOS.md](MODELO-DATOS.md) — esquema SQLite y migraciones.
7. [PROVEEDORES-Y-MOTORES.md](PROVEEDORES-Y-MOTORES.md) — proveedores cloud, motores locales, licencias y autenticación.
8. [ORQUESTACION-MULTIAGENTE.md](ORQUESTACION-MULTIAGENTE.md) — coordinador configurable, delegación, trabajo simultáneo, intervención.
8b. [INTEGRACIONES-AGENTES-EXTERNOS.md](INTEGRACIONES-AGENTES-EXTERNOS.md) — OpenCode, Codex, Claude, DeepSeek Harness, ACP: clasificación y fichas.
9. [CONTEXTO-Y-MEMORIA.md](CONTEXTO-Y-MEMORIA.md) — Context Manager y memoria.
10. [HERRAMIENTAS-Y-EXTENSIONES.md](HERRAMIENTAS-Y-EXTENSIONES.md) — herramientas, MCP, plugins, skills, hooks, tareas.
11. [SEGURIDAD.md](SEGURIDAD.md) — niveles de confianza, amenazas, controles y riesgos aceptables por fase.
11b. [ALMACENAMIENTO.md](ALMACENAMIENTO.md) — ubicaciones configurables, migración y limpieza.
11c. [ENTORNO-DESARROLLO.md](ENTORNO-DESARROLLO.md) — hardware de referencia y presupuesto de recursos.
12. [ESTRATEGIA-PRUEBAS.md](ESTRATEGIA-PRUEBAS.md) y [DISTRIBUCION-WINDOWS.md](DISTRIBUCION-WINDOWS.md).
13. [PLAN-INTEGRACION-NUCLEO.md](PLAN-INTEGRACION-NUCLEO.md) — cómo incorporar el núcleo experimental.
13b. [auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md](auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md) — auditoría del núcleo: integridad, reproducibilidad, clasificación por componente.
14. [DECISIONES-TECNICAS.md](DECISIONES-TECNICAS.md) — registro de decisiones (ADR).
15. [ROADMAP.md](ROADMAP.md) — hitos H1/H2/V1, etapas R0–R19, criterios de aceptación.
16. [RIESGOS-Y-PENDIENTES.md](RIESGOS-Y-PENDIENTES.md).
17. [HANDOFF.md](HANDOFF.md) — punto de partida para el próximo agente.
18. [AGENTS-PROPUESTA.md](AGENTS-PROPUESTA.md) — propuesta de contenido para el futuro `AGENTS.md` de la raíz.

## Límites de esta etapa

- No se escribió código, no se instalaron dependencias, no se inicializó Git ni se crearon commits.
- El núcleo original (`D:`) y su copia (`chris-agent-studio\agent-orchestrator`) se leyeron **solo en lectura** con autorización de Chris para la auditoría (D-18); ninguno se modificó. Las dependencias se instalaron solo en copias temporales fuera de sus carpetas.
- No se modificó `docs/diseno/` (pertenece al hilo de diseño UI/UX). Solo se listaron sus nombres de archivo para saber que existe.
- Todas las fuentes externas se consultaron el **2026-12-09/10**. Las condiciones de proveedores cambian a menudo: revalidar antes de implementar cada adaptador.

## Resumen en una página

- **Un agente principal que coordina.** El usuario conversa con un coordinador configurable que planifica, delega en agentes propios y externos, supervisa, audita y presenta resultados; también funciona con un solo agente.
- **Agentes propios y externos.** Propios: la app controla el bucle sobre modelos por API. Externos: OpenCode vía ACP (H1, R4), Codex o Claude con API key (R7); solo interfaces oficiales.
- **Independiente del motor.** Funciona sin GPU; conecta motores existentes (Basalt); administrar motores es opcional (V1).
- **Una plataforma, tres pilares.** Chat, Work y Code son perfiles sobre el mismo runtime y los tres llegan, en versión básica, a la primera beta.
- **Entregas pequeñas y ejecutables.** R0 app que abre; R1 chat utilizable. H1 MVP interno (R0–R7), H2 beta v0.1 (R8–R14), V1 (R15–R19).
- **Procesos.** `main` delgado (con SecretBroker para `safeStorage`), **Core Host** en `utilityProcess` (runtime, SQLite, contexto, motores, herramientas), renderer aislado y procesos hijos supervisados con Job Objects.
- **Protocolo propio y versionado** entre interfaz y núcleo, independiente del transporte.
- **Agente ≠ modelo; runtime ≠ inferencia.** El modelo se resuelve por ejecución; el agente corre localmente y puede usar inferencia local o cloud; límites independientes por motor, proveedor, recursos, proyecto y conversación. Los motores externos nunca se detienen automáticamente.
- **`ModelProvider` y `ExternalAgentAdapter` separados**; solo autenticación oficialmente autorizada; los agentes externos usan su propia configuración autorizada o una API key.
- **Contexto central**: reserva de salida adaptativa (caso 32k), compactación preventiva, historial original intacto. E5 del núcleo, finalizada como experimento, se integra tras auditoría.
- **Seguridad honesta**: N1 (herramientas de la app), N2 (procesos con permisos del usuario, sin sandbox), N3 (aislamiento real, V1). Aprobaciones ligadas a la operación exacta; diario de operaciones; riesgos aceptables definidos por fase.
- **Almacenamiento configurable** por categoría y disco, con migración verificada y limpieza segura.
