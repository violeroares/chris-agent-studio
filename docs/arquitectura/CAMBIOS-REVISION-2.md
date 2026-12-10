# Cambios de la Revisión 2 (2026-12-09)

Motivo: revisión de Chris con decisiones D-01…D-10, finalización de E5 en el núcleo experimental y nuevos requisitos (pilares Chat/Work/Code antes de la beta, agentes externos, seguridad honesta, almacenamiento configurable, ubicación de ejecución, hardware real).

## Resumen por documento

| Documento | Cambio |
|---|---|
| README.md | Índice con documentos nuevos; resumen actualizado |
| VISION-PRODUCTO.md | Chat, Work y Code como pilares de la beta; estado del prototipo (V1 aprobado, V2 en curso) |
| REQUERIMIENTOS-FUNCIONALES.md | **Reescrito**: hitos H1/H2/V1/POST, etapa por requerimiento, nuevos RF (planificación y aprobación de tareas, configuración inicial, almacenamiento, ubicación de ejecución) y **matriz por etapa** |
| REQUERIMIENTOS-NO-FUNCIONALES.md | RNF de almacenamiento; convivencia con motores locales; seguridad N1/N2 |
| ARQUITECTURA-GENERAL.md | D-01 aprobado con validación; SecretBroker en main; runtime ≠ inferencia; niveles de confianza; almacenamiento |
| CONTRATOS-TECNICOS.md | Nuevos §12 `ExternalAgentAdapter`, §13 `RunPlacement`, §14 aprobaciones con `operationDigest`, §15 diario de operaciones, §16 SecretBroker/StorageManager/ProcessSupervisor; `trustLevel` en herramientas |
| MODELO-DATOS.md | D-03 condicionado y plan de validación; nuevas tablas (`operation_journal`, `task_plans`, `storage_locations`, `storage_ownership`, `external_agents`); `placement_json`; digest en aprobaciones |
| PROVEEDORES-Y-MOTORES.md | **Investigación ampliada**: DeepSeek, OpenRouter, Claude Agent SDK, Claude Code, Codex app-server, OpenCode, ACP, SIWC y elegibilidad para app propietaria; política por hito; `safeStorage` solo en main; primer motor administrado; §10 ubicación de ejecución e inferencia y límites independientes |
| ORQUESTACION-MULTIAGENTE.md | Planificación y aprobación de tareas; etapas; debate en V1 reutilizando E4 si la auditoría lo permite; E5 finalizada |
| CONTEXTO-Y-MEMORIA.md | E5 finalizada como experimento, no aprobada para integrar; puntos de auditoría |
| HERRAMIENTAS-Y-EXTENSIONES.md | Niveles N1/N2 por herramienta; etapas nuevas; skills y tareas programadas básicas antes de la beta; plugins no son sandbox |
| SEGURIDAD.md | **Reescrito**: niveles N1/N2/N3, amenazas ampliadas, PathGuard con reparse points y TOCTOU, Job Objects, red por nivel, aprobaciones por digest, diario de operaciones, agentes externos, SecretBroker, **riesgos aceptables por fase** |
| ALMACENAMIENTO.md | **Nuevo** |
| ENTORNO-DESARROLLO.md | **Nuevo**: hardware real y presupuesto de recursos |
| ESTRATEGIA-PRUEBAS.md | Pruebas de procesos, digests, diario, almacenamiento, secretos, motores externos; equipo de referencia |
| DISTRIBUCION-WINDOWS.md | Firma por etapas; ubicaciones configurables; desinstalación; no redistribuir motores/modelos |
| PLAN-INTEGRACION-NUCLEO.md | **Reescrito**: E5 finalizada; pruebas verificadas vs. auditoría; congelado por ZIP+hash; checklist ampliado; mapeo con E5 y debate |
| DECISIONES-TECNICAS.md | Estado de ADR actualizado; ADR-019 a ADR-029; registro de D-01…D-10 |
| ROADMAP.md | **Reescrito**: hitos H1/H2/V1, etapas R0–R21, criterios de aceptación por etapa, evaluación del debate |
| RIESGOS-Y-PENDIENTES.md | **Reescrito**: RG-01…RG-21, PV-01…PV-18 |
| HANDOFF.md | **Reescrito**: decisiones D-11…D-17 y propuesta definitiva de R0 |
| AGENTS-PROPUESTA.md | Reglas de N1/N2, motores externos, PowerShell 5.1, almacenamiento |

## Trazabilidad

- Las decisiones de la Revisión 1 se conservan en DECISIONES-TECNICAS.md con su nuevo estado; ninguna se borró.
- La numeración de etapas cambió: la R10 de la revisión 1 ("Beta v0.1") corresponde ahora a R15; R9 ("Code básico + MCP") se dividió en R11 y R13.
