# Estrategia de pruebas

Estado: **[PROPUESTA]** — Revisión 2 (2026-12-09).

## 1. Pirámide y herramientas

| Nivel | Herramienta | Dónde | Cuándo corre |
|---|---|---|---|
| Unitarias | Vitest | Junto a cada módulo | Cada commit (CI) |
| Propiedades | fast-check | `core` (contexto, políticas, rutas) | Cada commit |
| Contratos | Vitest + suites en `@cas/testing/contracts` | Cada implementación de un puerto | Cada commit |
| Integración | Vitest (Node) con SQLite real en archivo temporal | `persistence`, `core`+adaptadores | Cada commit |
| Componentes UI | Vitest + Testing Library (+ Storybook opcional) | `@cas/ui`, renderer | Cada commit |
| E2E | Playwright con soporte Electron | `e2e/` sobre la app compilada | PR a `main` y nightly |
| Motores reales | Vitest marcado `@real-engine` | Equipo de Chris / runner propio con GPU | Manual o nightly opcional |
| Proveedores cloud reales | Vitest marcado `@live` con claves de prueba de bajo límite | Manual antes de release | Manual |

## 2. Proveedores simulados

- `FakeProvider` programable: guiones de eventos (deltas, tool calls, usage, errores, latencias), determinista.
- **Transporte HTTP grabado**: respuestas reales de cada proveedor y motor grabadas una vez (sin secretos, revisadas) y reproducidas en CI para probar parsers de streaming y `classifyError()`.
- La misma suite de contrato `ModelProviderContract` se ejecuta contra todos los adaptadores (texto, streaming, herramientas, cancelación, errores tipados, usage).

## 3. Pruebas específicas obligatorias

| Área | Casos mínimos |
|---|---|
| Concurrencia | N Runs simultáneos sobre un motor con 2 ranuras: nunca más de 2 activos; prioridades respetadas; cloud no bloqueado por cola local; sin interbloqueos (timeouts de prueba) |
| Cancelación | Cancelar en cada estado del Run (queued, streaming, awaiting_tool, awaiting_approval); la ranura se libera; el proceso hijo de herramienta se termina; estado final `cancelled` persistido |
| Recuperación | Matar el Core Host (y la app) en puntos aleatorios durante streaming y herramientas; al reiniciar, la base es íntegra, Runs `interrupted`, ningún mensaje de usuario perdido, ninguna herramienta no idempotente repetida |
| Contexto | Propiedades: el plan nunca excede la ventana; la reserva efectiva ≥ mínima útil o se compacta; instrucciones y memorias fijadas siempre presentes; compactación incremental no pierde decisiones (verificación por campos del resumen) |
| Migraciones | Para cada migración: base fixture de la versión anterior → migrar → verificar datos e integridad; migrar una base "grande" sintética en tiempo acotado; backup previo creado |
| Seguridad | Path traversal (`..`, symlink, junction, UNC, `\\?\`, ADS, mayúsculas/minúsculas, nombres 8.3); política (matriz de efectos × reglas); fuzzing de mensajes IPC inválidos; inspección automática de `webPreferences` y fuses en el binario; corpus de prompt injection que verifica que las acciones queden en `ask`/`deny` |
| Proveedores | Clasificación de errores con respuestas grabadas por código (401, 429 con retry-after, 5xx, desborde de contexto de cada proveedor, OOM de motor local) |
| Procesos | Cancelar un comando que lanza nietos (p. ej. `cmd /c start …`, servidor de desarrollo) termina todo el árbol; límites de salida y timeout; huérfanos de sesión anterior detectados sin tocar procesos ajenos |
| Aprobaciones | Cambiar un carácter de comando, cwd, ruta o contenido invalida la aprobación (`operationDigest`); caducidad; reglas con patrón explícito |
| Diario de operaciones | Caída entre `intent` y `outcome`: N1 se concilia, N2 nunca se repite automáticamente |
| Almacenamiento | Migración de cada categoría a otro disco (unidad virtual VHDX en CI o carpeta en otra unidad local), corte simulado en cada fase con reanudación/reversión, espacio insuficiente, limpieza que nunca borra blobs referenciados ni modelos externos |
| Secretos | SecretBroker: renderer no puede invocarlo; secretos ausentes de logs; recifrado con `shouldReEncrypt` |
| Motores externos | Ninguna ruta de código detiene un motor `external` sin confirmación (prueba de propiedad sobre el EngineManager) |
| Agentes externos (revisión 3) | Suite de contrato por adaptador contra un **agente ACP simulado** (fixture que emite `session/update`, pide permisos, responde a `session/cancel`, falla y se reanuda); `@live` con OpenCode/Basalt en el equipo de Chris; prueba de que la app no abre rutas de credenciales de otros agentes ni escribe su configuración; detección de cambios fuera de ámbito |
| Coordinación (revisión 3) | Coordinador con modelo simulado determinista: plan → aprobación → delegación → resultados; validación de `TaskBrief`/`TaskResult`; selección por capacidades; paralelo con reloj controlado; cancelación global; reasignación; límite de rondas de auditoría; recuperación tras reinicio |
| UI | Accesibilidad (axe), i18n completa (sin claves faltantes en es/en), temas, render de streaming |
| E2E | Instalación → primer arranque → configurar proveedor simulado → conversar → cerrar → reabrir → historial intacto; flujo de aprobación; proyecto con coordinador y dos tareas paralelas (agente propio + agente ACP simulado) |

## 4. CI/CD

- GitHub Actions (cuando exista repositorio; crear el repositorio requiere aprobación de Chris).
- Jobs: `lint` + `typecheck` + `deps-check` (dependency-cruiser) → `unit+contract+integration` (Windows y Linux) → `build` → `e2e` (Windows) → `package` (solo en tags) → firma → publicación de release como borrador.
- Verificación de licencias de dependencias (lista permitida: MIT, Apache-2.0, BSD, ISC; otras requieren revisión).
- Auditoría de vulnerabilidades (`pnpm audit` o equivalente) con umbral.
- Artefactos de CI: informes de cobertura, trazas de Playwright, instalador sin firmar para pruebas.

## 5. Criterio de "hecho" por etapa

1. Pruebas nuevas para todo comportamiento nuevo, incluidas ramas de error.
2. Suites de contrato verdes para todo adaptador afectado.
3. Sin regresiones en E2E críticos.
4. Documentación de `docs/` actualizada (contratos, ADR si hubo decisión).
5. Verificación independiente: un agente distinto del que implementó ejecuta las pruebas y revisa el diff.

## 6. Pruebas con motores reales

Equipo de referencia: el de Chris (ENTORNO-DESARROLLO.md: Core Ultra 7 265K, RTX 5070 Ti 16 GB, 32 GB DDR5, Basalt v0.7.2 con Qwen4-35B-A3B NVFP4). Las pruebas `@real-engine` se ejecutan **sin** builds ni E2E pesados en paralelo, para no falsear métricas ni provocar paginación. Escenarios: detección de Ollama/llama-server/Basalt/Strata; streaming; herramientas; desborde de contexto real; OOM controlado; varios agentes compartiendo un motor; métricas. Se ejecutan bajo demanda y sus resultados se archivan en `docs/` con fecha y versiones.
