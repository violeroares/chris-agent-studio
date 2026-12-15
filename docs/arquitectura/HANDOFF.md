# Handoff — punto de partida para el próximo agente

Última actualización: 2026-12-10 (cierre definitivo de R0). **Revisión 3 aprobada (cierre de la planificación inicial). Auditoría del núcleo aprobada y cerrada. R0 ejecutada, completada y aprobada definitivamente por Chris** (ver §1). Autor original: hilo "Arquitectura definitiva y planificación" (Claude); actualización del cierre: hilo de desarrollo R0.

## 0. Estado vigente (2026-12-12)

R0 a R3 integradas en `main` (`addb4fd`). En `feat/r3.1-agent-execution-continuity`, Chris cerró la auditoría y las correcciones de R3.1. Codex auditó de forma independiente el candidato E7 e implementó E8.1. Chris aceptó la validación por regresiones, check, build y E2E, sin segunda auditoría independiente. Ver `docs/desarrollo/R3.1-PROGRESO.md`.

E9 autorizada para integrar, empaquetar sin firma y publicar solo el código tras verificar el paquete. La versión técnica de R3.1 es `0.0.2`, tomada de `apps/desktop/package.json` también por el Core Host. El paquete excluye fuentes y archivos de desarrollo de las dependencias y conserva solo el binario SQLite para la arquitectura Windows de destino. Ejecutar verify:packaged desde esa misma arquitectura. Chris hará la instalación limpia manualmente. No iniciar E10 ni R4 ni tocar `chris-agent-studio-dev`. Las secciones siguientes son históricas y describen el cierre de R0.

E10.2 (versión 0.0.3, preparada en `fix/r3.1-context-retention`): la prueba real con Basalt fue satisfactoria según Chris. **Pendiente de cierre formal:** la verificación independiente exigida por AGENTS.md, pospuesta por decisión de Chris. Ver `docs/desarrollo/R3.1-PROGRESO.md`.

**CAS 0.0.16 (en desarrollo, `feat/dogfooding-0.0.16`, sin commit).** La pestaña Contexto del espacio del proyecto se rediseñó como administración de recursos del proyecto (archivos incorporados con copia administrada, fijados como referencias, exploración de carpetas concedidas, visores honestos): ADR-114; migración `0035`; métodos `projectPins.*`, `projectFolders.entries`, `projectResources.preview` y `projectFiles.*` (CONTRATOS-TECNICOS.md, sección «Recursos del proyecto»). Verificación de la entrega acotada por instrucción (typecheck por ámbitos, ESLint de los ficheros tocados y pruebas focalizadas, todas verdes); pendientes: `pnpm check` completo, validación real con la app y la verificación independiente que exige AGENTS.md.

**CAS 0.0.5 (2026-12-13), candidata de uso interno en `feat/0.0.5`.** E0 a E10 del backlog implementadas (ADR-094 a 102). Commit local, sin push ni integración. Pendiente para el cierre formal: la verificación por un agente distinto. Ver `docs/desarrollo/ENTREGA-CANDIDATO-0.0.5.md`.

**CAS 0.0.4 (2026-12-13), candidata en `feat/dogfooding-improvements`, sin push ni integración.** V2.5 (E0–E13) y E11.1 implementadas; auditoría independiente de Codex con 13 hallazgos, 11 corregidos, CAS-004-12 diferido y CAS-004-13 aceptado; verificación independiente de las correcciones «apto para validación final». Pendiente: validación real de Chris con la app instalada, incluida E10.2, que sigue sin cierre formal. Ver `docs/desarrollo/AUDITORIA-004-ENTREGA.md` y `docs/desarrollo/BACKLOG.md`.

## 1. Estado actual

- **Etapa**: arquitectura y planificación **cerradas y aprobadas** (revisión 3, D-11). Auditoría del núcleo **aprobada y cerrada** (auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md). No habrá más revisiones generales ni planificación previa; los cambios posteriores se registran como ADR breves junto al código. **R0 ejecutada y aprobada definitivamente por Chris (2026-12-10)**, incluyendo las revisiones de diseño R0-UX, R0-UX.2 y R0-UX.3; validación manual satisfactoria del instalador y de la aplicación real; versión inicial **0.0.1**. Hay código (monorepo pnpm + app Electron), Git local en `main` con el primer commit autorizado por Chris; **sin repositorio remoto, sin pushes, sin tags, sin ramas adicionales**. **R1 pendiente de autorización explícita.**
- **Método acordado con Chris**: desarrollo incremental con entregas pequeñas, funcionales, ejecutables y verificables; app real utilizable cuanto antes; decisiones no bloqueantes durante la implementación; documentación que evoluciona con el código.
- **Esperando**: **autorización explícita de Chris para R1** (chat utilizable). D-16 resuelto: R0 autorizada, ejecutada y aprobada; el repositorio privado en GitHub sigue pendiente (no autorizado — el proyecto está listo para publicarse luego en privado).
- Carpeta del producto: `C:\Users\viole\source\repos\chris-agent-studio`. Contiene `docs/diseno/` (hilo de diseño; **no tocar**), `docs/arquitectura/` y `agent-orchestrator/` (copia de E4+E5 para auditoría; **no modificar**).
- Núcleo original: `D:\IA\Basalt-Coding-Test\agent-orchestrator` (no modificar; acceso solo con autorización). **Auditoría (2026-12-10)**:
  - copia idéntica al original (70/70 hashes);
  - 144/144 reproducidas con TS 7.0.2 y 5.9.3; el lockfile está desincronizado (`npm ci` falla);
  - **sin bloqueantes**; integración por componente en R1, R2, R6 y R17 (ADR-035); defectos A-01…A-10 se corrigen al portar.
  - E6 no se necesita (ADR-032).
- Entorno y resultados de Basalt: ENTORNO-DESARROLLO.md.

## 2. Qué leer primero

1. CAMBIOS-REVISION-3.md → 1b. auditorias/AUDITORIA-NUCLEO-E4-E5-2026-12-10.md (§6 y §7) → 2. VISION-PRODUCTO.md §1b–§1c → 3. ROADMAP.md → 4. ORQUESTACION-MULTIAGENTE.md → 5. INTEGRACIONES-AGENTES-EXTERNOS.md → 6. CONTRATOS-TECNICOS.md §12, §17–§19 → 7. SEGURIDAD.md → 8. AGENTS-PROPUESTA.md.

## 3. Decisiones

### 3.1 Decididas por Chris

- 2026-12-09: D-01 aprobado (sujeto a validación) · D-02 aprobado · D-03 aprobado condicionalmente · D-04 revisado → ADR-025 · D-05 aprobado · D-06 aprobado · D-07 aprobado como decisión (sin autorizar Git/repositorio) · D-08 aprobado por etapas · D-09 aprobado · D-10 aprobado.
- 2026-12-10: **revisión 3 aprobada** · D-11 aprobado (roadmap) · D-12 posponer SIWC · D-13 aprobado (motores opcionales, ADR-032) · D-14 posponer N3 condicionalmente · D-15 aprobado (la copia es candidata a integración, ADR-034) · D-17 posponer consulta a Anthropic · D-18 aprobado; auditoría aprobada y cerrada.
- **Auditoría del núcleo aprobada y cerrada** (D-18, 2026-12-10). Decisiones de Chris:
  1. Portar progresivamente los componentes a los paquetes definitivos del monorepo, según las necesidades de cada etapa (ADR-035).
  2. Usar las 144 pruebas existentes como referencia de paridad funcional.
  3. Resolver los defectos A-01…A-10 en la etapa correspondiente, sin refactorizar anticipadamente el núcleo.
  4. Conservar intacto el núcleo original (`D:\IA\Basalt-Coding-Test\agent-orchestrator`).
  5. Conservar la copia (`chris-agent-studio\agent-orchestrator`) como referencia local, **excluida del repositorio mediante `.gitignore`**.
  6. Resolver la versión de TypeScript y la consistencia del lockfile durante R0.
  7. Chris Agent Studio es propietario; se respetan las licencias de todas las dependencias y componentes de terceros.
  - **No modificar ni eliminar ninguna de las dos copias del núcleo.**

### 3.2 Pendientes

| ID | Decisión | Estado |
|---|---|---|
| D-16 | Autorizar R0: Git local, repositorio privado en GitHub, instalación de dependencias en la carpeta del repo | **Resuelto (2026-12-10)**: R0 autorizado, ejecutado, completado y aprobado definitivamente por Chris (incluye R0-UX/R0-UX.2/R0-UX.3); Git local en `main` con primer commit autorizado; dependencias instaladas en la carpeta del repo. Repositorio privado en GitHub y remotos: siguen pendientes (no autorizados). |

No bloqueantes (se deciden al llegar a la etapa):
- versión de TypeScript del monorepo (5.9.x o 7.0.x) y consistencia del lockfile: **se resuelven en R0** (decidido por Chris);
- segundo agente externo en R7;
- ADR-031, ADR-033 y ADR-035 se validan en R4, R5 y R2/R6.

## 4. Alcance de R0 — Aplicación que abre (ejecutado y aprobado; ver §1 y `docs/arquitectura/R0-INFORME.md`)

### 4.1 Objetivo
Una aplicación de escritorio real que Chris pueda abrir, con la base técnica validada, en el menor tiempo posible. Sin funcionalidad de producto todavía.

### 4.2 Requisitos previos
- D-11 aprobado. Falta: revisión del prototipo visual V2 (para la cáscara) y **autorización de D-16**.
- ≥ 20 GB libres en la unidad del repo.
- **Fuera de alcance**: instalar motores, modelos, drivers o Visual Studio Build Tools (si hicieran falta, se detiene y se pide aprobación); ejecutar Basalt u OpenCode; tocar `docs/diseno/` o `agent-orchestrator/`.

### 4.3 Alcance
1. `git init`, repositorio privado (D-16), `.gitignore` que excluye artefactos y la carpeta `agent-orchestrator/` (decidido por Chris: referencia local, fuera del repositorio; no modificarla ni eliminarla).
2. Monorepo pnpm: `package.json` raíz con `packageManager`, `pnpm-workspace.yaml`, `tsconfig.base.json` estricto (versión de TypeScript elegida en R0: auditoría §8, punto 1), ESLint, Prettier, Vitest, dependency-cruiser (reglas de ESTRUCTURA-REPOSITORIO.md §3), verificación de licencias (producto propietario; respetar las licencias de terceros); lockfile `pnpm-lock.yaml` consistente con los rangos declarados, verificado con `pnpm install --frozen-lockfile`; `pnpm check`. Scripts en Node compatibles con PowerShell 5.1.
3. Paquetes `@cas/*` creados **solo cuando se usan** (en R0: `protocol`, `persistence`, `ui` mínimos; el resto al llegar su etapa).
4. `apps/desktop`: Electron 45, `main` mínimo, preload con `casBridge`, renderer React+Vite con la cáscara visual, Core Host en `utilityProcess` conectado por `MessagePort`; un método y un evento del Studio Protocol.
5. SQLite en el Core Host (better-sqlite3; si falla en `utilityProcess` o empaquetado, `node:sqlite`), una migración y un dato persistido.
6. Empaquetado electron-builder/NSIS sin firma (`CAS_SIGN=0`), Fuses aplicados.
7. Validaciones integradas, con informe breve en `docs/arquitectura/R0-INFORME.md`: módulo nativo en `utilityProcess` (dev y empaquetado), arranque y memoria, terminación de árbol de procesos con un comando de prueba.
8. `AGENTS.md` en la raíz desde AGENTS-PROPUESTA.md; CI de Windows si existe el repositorio remoto.

### 4.4 Criterios de aceptación
1. `pnpm install && pnpm check` verde en PowerShell 5.1.
2. La app de desarrollo y la empaquetada abren, muestran la cáscara y conservan un dato tras reiniciar.
3. Informe con D-01/D-03 confirmadas o sustituidas por ADR.
4. `docs/diseno/` y `agent-orchestrator/` intactos (hashes antes/después).

### 4.5 Pruebas
Unitarias del protocolo; E2E de arranque con Playwright; prueba negativa de dependencias prohibidas; prueba negativa de licencia no permitida.

### 4.6 Siguiente
R1 (chat utilizable con Basalt y cloud). Ver ROADMAP.md §3.

## 5. Contexto útil
- Chris escribe en español; no confundir decisiones arquitectónicas aprobadas con autorizaciones operativas.
- Las etapas del producto son **R**; las del núcleo son **E**.
- Nunca leer credenciales ni modificar configuraciones de otras apps (OpenCode, Codex, Claude Code, DeepSeek Harness, Basalt).

> **Estado R3** (2026-12-11): herramientas, permisos y aprobaciones **completados y aprobados** (aceptación manual de Chris; verificación independiente de Codex sobre `0dcf21d`), integrados a `main`. Siguiente: generar el instalador; R4 pendiente de autorización explícita. Punto de recuperación: `docs/desarrollo/R3-PROGRESO.md`.
