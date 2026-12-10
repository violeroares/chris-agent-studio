# Chris Agent Studio

> _Your agents. Your workspace. Your rules._

Aplicación de escritorio para Windows destinada a trabajar con agentes de inteligencia artificial locales y cloud, propios y externos.

**Estado:** etapa **R0 completada y aprobada definitivamente** (10 dic 2026, por Chris; incluye las revisiones de diseño R0-UX, R0-UX.2 y R0-UX.3, con validación manual satisfactoria del instalador y de la aplicación real). Versión inicial **0.0.1**. Siguiente etapa: **R1 — pendiente de autorización explícita** (ver `docs/arquitectura/ROADMAP.md` y `docs/desarrollo/R0-PROGRESO.md`).

## Documentación

- `docs/arquitectura/` — arquitectura, contratos técnicos, seguridad, roadmap y decisiones (ADR). Leer primero `docs/arquitectura/HANDOFF.md`.
- `docs/diseno/` — identidad visual, design system y prototipos aprobados (V2). Prototipos históricos: **solo lectura (inmutables)**; el estado vigente de la app está consolidado en `DESIGN-SYSTEM.md` §15.
- `docs/desarrollo/` — progreso y entregas de desarrollo.
- `AGENTS.md` — instrucciones para agentes de desarrollo.

## Requisitos de desarrollo

- Windows x64, PowerShell 5.1.
- Node.js >= 24 (el proyecto usa `packageManager: pnpm@12.28.0`; si `pnpm` no está en el PATH, usar `corepack pnpm …`).

## Comandos

```powershell
corepack pnpm install            # dependencias (reproducible: --frozen-lockfile)
corepack pnpm check              # lint + typecheck + dependencias + licencias + pruebas
corepack pnpm dev                # aplicación en desarrollo
corepack pnpm test               # pruebas unitarias e integración
corepack pnpm test:e2e           # pruebas E2E (requiere build previo)
corepack pnpm package:win        # instalador NSIS sin firma (release/)
```

## Estructura

Monorepo pnpm: `apps/desktop` (Electron) y `packages/{protocol,persistence,ui}` (`@cas/*`), creados en R0; el resto (`core`, `providers`, `engines`, `tools`, `testing`) se crean al llegar su etapa. Ver `docs/arquitectura/ESTRUCTURA-REPOSITORIO.md`.

## Licencia

Proyecto propietario. Las dependencias de terceros conservan sus licencias (ver `tools/scripts/check-licenses.mjs`).
