# Propuesta de contenido para `AGENTS.md`

Estado: **[PROPUESTA]** — Revisión 3 (2026-12-10). Al aprobarse R0, este contenido se copia a `AGENTS.md` en la raíz del repositorio. Lo que sigue es el texto propuesto.

---

# AGENTS.md — Chris Agent Studio

Instrucciones para cualquier agente (Claude, Qwen4 vía OpenCode u otro) que trabaje en este repositorio.

## Producto

Aplicación Windows Desktop (Electron + React + Vite + TypeScript + Node + SQLite) para trabajar con agentes de IA locales y cloud. Documentación de arquitectura en `docs/arquitectura/` — **léela antes de cambiar algo estructural**. Empieza por `docs/arquitectura/HANDOFF.md`.

## Reglas de proceso

1. Trabajo por etapas (R0…R19 con hitos H1, H2 y V1; ver `docs/arquitectura/ROADMAP.md`). Las etapas E0…E6 pertenecen al núcleo experimental, no a este repositorio. No empieces una etapa sin aprobación explícita de Chris.
2. Una tarea = un objetivo acotado con criterios de aceptación. Si el alcance crece, detente y pregunta.
2b. Entregas pequeñas y ejecutables: cada cambio deja la app abriendo y funcionando. Evita la sobreingeniería; decide lo no bloqueante con pruebas y regístralo como ADR breve.
2c. Actualiza la documentación de `docs/arquitectura/` en el mismo cambio que el código que la afecta.
3. Nunca crees commits, ramas remotas, releases ni publiques nada sin que Chris lo pida.
4. No modifiques `docs/diseno/` (hilo de diseño) ni el núcleo experimental: ni el original (`D:\IA\Basalt-Coding-Test\agent-orchestrator`) ni su copia local `agent-orchestrator/` (excluida del repositorio por `.gitignore`). No los modifiques ni los elimines. Para portar un componente, léelo de la copia y escríbelo en su paquete (ver `docs/arquitectura/auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md` §6), con sus pruebas como paridad.
5. No uses credenciales reales en código, pruebas ni fixtures. Las pruebas `@live` solo las ejecuta Chris.
6. Diferencia en tus informes: hecho verificado, decisión aprobada, propuesta y pendiente.

## Reglas de arquitectura

- Dependencias permitidas: ver `docs/arquitectura/ESTRUCTURA-REPOSITORIO.md §3`. `pnpm check` las verifica.
- `@cas/core` no importa `electron` ni módulos de E/S de Node; usa puertos.
- Solo `apps/desktop` importa `electron`.
- Todo dato que cruza procesos o paquetes tiene tipo y esquema Zod en `@cas/protocol`.
- Errores tipados (`CasErrorCode`); nada de `throw "texto"`.
- Toda operación larga acepta `AbortSignal`.
- Decisiones estructurales nuevas → ADR en `docs/arquitectura/DECISIONES-TECNICAS.md`.

## Seguridad (no negociable)

- `contextIsolation`, `sandbox`, sin `nodeIntegration`; el preload solo expone `casBridge`.
- Los permisos se aplican en `PolicyEngine`, nunca mediante instrucciones al modelo.
- Rutas siempre canonizadas y validadas contra las carpetas concedidas.
- Secretos solo por `SecretStore`; nunca en logs, eventos ni renderer.
- Integraciones con proveedores solo por vías oficiales (ver `PROVEEDORES-Y-MOTORES.md`). Nunca leas credenciales de otras aplicaciones ni modifiques la configuración de agentes externos (OpenCode, Codex, Claude Code). Ejecutar un CLI oficial no autoriza por sí solo su modo de autenticación (ver `INTEGRACIONES-AGENTES-EXTERNOS.md`).
- Clasifica toda ejecución como N1 (herramienta de la app) o N2 (proceso con permisos del usuario). Nunca describas N2 como sandbox.
- Toda aprobación se liga al `operationDigest` de la operación exacta.
- Todo proceso hijo se lanza con `ProcessSupervisor` (Job Object) y límites.
- Nunca detengas un motor externo ni un proceso que la app no lanzó.
- `safeStorage` solo en `main` (SecretBroker, API asíncrona).

## Calidad

- TypeScript estricto. Sin `any` en contratos públicos.
- Pruebas para todo comportamiento nuevo, incluidas ramas de error, cancelación y recuperación cuando apliquen.
- Adaptadores nuevos deben pasar la suite de contrato de `@cas/testing`.
- Antes de entregar: `pnpm check` verde. Indica qué ejecutaste y el resultado real; si algo falla, dilo.
- La verificación final de una etapa la hace un agente distinto del que implementó.

## Estilo

- Scripts del repositorio en Node (`.mjs`), compatibles con Windows PowerShell 5.1 (sin sintaxis de PowerShell 7).
- Rutas siempre vía `StorageManager`; nunca rutas fijas de datos.
- Código, identificadores y comentarios en inglés; documentación de producto en español; textos de UI solo en archivos de i18n (es, en).
- Commits (cuando Chris los autorice): Conventional Commits.

## Comandos (a completar en R0)

- `pnpm install` — dependencias
- `pnpm check` — lint + typecheck + tests + reglas de dependencias
- `pnpm dev` — app en desarrollo (desde R0)
- `pnpm test:e2e` — E2E (desde R0)
