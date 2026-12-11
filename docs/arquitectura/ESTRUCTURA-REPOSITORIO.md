# Estructura del repositorio

Estado: **[APROBADO 2026-12-09 (D-02)]**: 1 app + 8 paquetes. Detalles internos **[PROPUESTA]**.

## 1. Evaluación de la estructura sugerida

La propuesta inicial tenía 10 paquetes. Se ajusta para evitar fragmentación:

| Sugerido | Decisión | Motivo |
|---|---|---|
| `packages/shared` | **Se reemplaza por `packages/protocol`** | "shared" tiende a convertirse en un cajón de sastre. `protocol` contiene solo contratos: tipos, esquemas Zod, errores, eventos y puertos. |
| `packages/agent-core` | **Se mantiene como `packages/core`** | Runtime, dominio, orquestación y políticas. |
| `packages/context-manager` | **Módulo dentro de `core`** (`core/src/context/`) | Está fuertemente acoplado al runtime y al dominio. Tiene interfaz propia para poder sustituirlo por la versión auditada del núcleo experimental (E5). Se extrae a paquete solo si se reutiliza fuera de `core`. |
| `packages/security` | **Repartido**: motor de políticas en `core/src/policy/`, guardas de rutas y procesos en `tools`, endurecimiento Electron en `apps/desktop` | La seguridad es transversal; un paquete aparte crearía dependencias cruzadas. |
| `packages/engine-manager` | **Se mantiene como `packages/engines`** | Gestión de procesos y recursos, Node puro. |
| `packages/providers` | **Se mantiene** | Adaptadores de API de modelos. |
| `packages/persistence` | **Se mantiene** | SQLite, migraciones, repositorios. |
| `packages/tools` | **Se mantiene** | Herramientas nativas, cliente MCP, host de extensiones. |
| `packages/ui` | **Se mantiene** | Componentes y *design tokens* (implementación del Design System aprobado). |
| — | **Nuevo `packages/testing`** | Dobles de prueba, proveedores simulados, *fixtures* y suites de contrato reutilizables. Solo `devDependency`. |

Resultado: **1 app + 8 paquetes**.

## 2. Árbol propuesto

```text
chris-agent-studio/
├─ apps/
│  └─ desktop/
│     ├─ src/main/          # proceso main de Electron (delgado)
│     ├─ src/preload/       # preload mínimo (casBridge)
│     ├─ src/core-host/     # raíz de composición del Core Host (utilityProcess)
│     ├─ src/renderer/      # aplicación React (pantallas, estado, rutas)
│     ├─ resources/         # iconos, instalador
│     ├─ electron-builder.yml
│     └─ electron.vite.config.ts
├─ packages/
│  ├─ protocol/   # @cas/protocol: tipos, esquemas Zod, eventos, errores, puertos, versión de protocolo
│  ├─ core/       # @cas/core: dominio, servicios, orquestador, context/, policy/, memory/
│  ├─ providers/  # @cas/providers: anthropic, openai, openai-compatible, deepseek, openrouter, ollama, llamacpp, basalt, strata
│  ├─ engines/    # @cas/engines: detección, supervisor de procesos, health, recursos, scheduler de ranuras
│  ├─ persistence/# @cas/persistence: conexión SQLite, migraciones SQL, repositorios, backup, storage/ (StorageManager)
│  ├─ tools/      # @cas/tools: fs (PathGuard), ProcessSupervisor, terminal, git, web, checkpoints, cliente MCP, host de extensiones, agents/ (cliente ACP genérico y adaptadores de agentes externos, H1: R4)
│  ├─ ui/         # @cas/ui: componentes React, tokens, temas, i18n base
│  └─ testing/    # @cas/testing: fakes, fixtures, suites de contrato
├─ e2e/           # pruebas E2E con Playwright sobre la app empaquetada
├─ docs/
│  ├─ arquitectura/ # esta carpeta
│  └─ diseno/       # hilo UI/UX (no tocar desde arquitectura)
├─ tools/scripts/   # scripts de desarrollo (verificación de dependencias, licencias)
├─ AGENTS.md
├─ package.json  pnpm-workspace.yaml  tsconfig.base.json
└─ .github/workflows/
```

## 3. Grafo de dependencias permitido

```mermaid
flowchart BT
  protocol
  core --> protocol
  providers --> protocol
  engines --> protocol
  persistence --> protocol
  tools --> protocol
  ui --> protocol
  testing --> protocol
  desktop["apps/desktop"] --> core & providers & engines & persistence & tools & ui
```

Reglas verificadas en CI:

1. `protocol` no depende de ningún paquete interno y casi de nada externo (solo `zod`).
2. `core` depende solo de `protocol`. No importa `electron`, `fs`, `child_process` ni `net`: toda E/S llega por puertos.
3. `providers`, `engines`, `persistence`, `tools` dependen solo de `protocol` (y de librerías externas). No se importan entre sí; si necesitan colaborar, lo hace `core` mediante puertos.
4. Solo `apps/desktop` importa `electron`.
5. `ui` no importa nada de Node.
6. Importaciones solo por el punto de entrada público de cada paquete.

## 4. Herramientas del monorepo

| Herramienta | Uso | Estado |
|---|---|---|
| pnpm workspaces | Gestión de paquetes, `workspace:*` | [PROPUESTA] |
| TypeScript project references | Compilación incremental y límites | [PROPUESTA] |
| electron-vite | Build de main, preload y renderer | [PROPUESTA] — [PENDIENTE] verificar soporte de `utilityProcess` como entrada adicional |
| tsup o `tsc` | Build de paquetes Node | [PROPUESTA] |
| Vitest | Pruebas unitarias/integración | [PROPUESTA] |
| Playwright (`_electron`) | E2E | [PROPUESTA] |
| ESLint + typescript-eslint, Prettier | Estilo | [PROPUESTA] |
| dependency-cruiser | Reglas de dependencias | [PROPUESTA] |
| Changesets | Versionado y changelog | [PROPUESTA] |

Turborepo o Nx se incorporan solo si los tiempos de CI lo justifican (ADR-003).

## 5. Convenciones

- Nombres de paquetes: `@cas/<nombre>` (privados, no se publican en npm).
- Código en inglés (identificadores, comentarios); documentación de producto en español; textos de interfaz en archivos de i18n.
- Un archivo de pruebas junto a cada módulo (`*.test.ts`); pruebas de contrato en `packages/testing/contracts/`.
- Errores tipados de `@cas/protocol/errors`; nunca `throw "string"`.

> **R3**: se añade `packages/tools` (`@cas/tools`): herramientas nativas, `PathGuard`, `ProcessSupervisor` y puntos de control. Depende de `@cas/protocol` únicamente; `@cas/core` no lo importa (lo recibe por inyección desde el Core Host). Ver ADR-054.
