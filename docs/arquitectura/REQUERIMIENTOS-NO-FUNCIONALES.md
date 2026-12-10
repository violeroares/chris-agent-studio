# Requerimientos no funcionales

Estado: **[PROPUESTA]**. Los valores numéricos son objetivos iniciales; se miden desde la etapa R0 y se ajustan con datos reales.

## RNF-PERF — Rendimiento y recursos

| ID | Requerimiento | Objetivo |
|---|---|---|
| RNF-PERF-01 | Arranque en frío hasta interfaz usable | < 2,5 s en equipo de referencia (SSD, 16 GB) |
| RNF-PERF-02 | Memoria en reposo (todos los procesos de la app, sin motores) | < 350 MB |
| RNF-PERF-03 | Latencia añadida por la app al primer token | < 50 ms sobre la del proveedor |
| RNF-PERF-04 | Render fluido de streaming | 60 fps; agrupar deltas cada ≤ 33 ms |
| RNF-PERF-05 | Lista de conversación virtualizada | 10.000 mensajes sin degradación perceptible |
| RNF-PERF-06 | Búsqueda de texto completo | < 200 ms sobre 100.000 mensajes (FTS5) |
| RNF-PERF-07 | Ninguna operación de disco o red en el proceso `main` ni en el renderer | Todo en Core Host |
| RNF-PERF-09 | Convivencia con motores locales: la app no debe superar 500 MB de RAM total en uso normal ni usar VRAM significativa (se desactiva aceleración GPU de Chromium si la VRAM libre < 1 GB) | Medido en el equipo de Chris con Basalt activo |
| RNF-PERF-08 | Escrituras SQLite agrupadas durante streaming | ≤ 1 transacción cada 250 ms por ejecución |

## RNF-REL — Fiabilidad y recuperación

| ID | Requerimiento |
|---|---|
| RNF-REL-01 | Ningún mensaje confirmado por el usuario se pierde ante cierre forzado (WAL + `synchronous=NORMAL` como mínimo; mensaje de usuario se persiste antes de enviar). |
| RNF-REL-02 | Una caída del Core Host no cierra la ventana: `main` lo reinicia y la interfaz se reconecta. |
| RNF-REL-03 | Una caída de un motor, servidor MCP o terminal no afecta a otras ejecuciones (aislamiento de errores). |
| RNF-REL-04 | Ejecuciones interrumpidas se marcan `interrupted` al arrancar y se ofrecen para reanudar. Las llamadas a herramientas no idempotentes nunca se repiten automáticamente. |
| RNF-REL-05 | Migraciones de esquema transaccionales, con backup automático previo y prueba de reversión en CI. |
| RNF-REL-06 | Reintentos con backoff exponencial y jitter solo para errores clasificados como reintentables. |

## RNF-STO — Almacenamiento

| ID | Requerimiento |
|---|---|
| RNF-STO-01 | Ubicaciones configurables por categoría y disco (ALMACENAMIENTO.md). |
| RNF-STO-02 | Validación de espacio antes de operaciones grandes; aviso < 5 GB libres; pausa de escrituras grandes < 2 GB. |
| RNF-STO-03 | Migración de ubicaciones verificable por hash, reanudable/revertible tras fallo, con origen conservado hasta confirmación. |
| RNF-STO-04 | Limpieza selectiva que nunca borra datos del usuario ni modelos externos. |

## RNF-SEC — Seguridad

Ver [SEGURIDAD.md](SEGURIDAD.md). Resumen obligatorio: niveles de confianza N1/N2/N3 visibles y honestos, aprobaciones ligadas a la operación exacta, terminación del árbol de procesos, `contextIsolation`, `sandbox`, `nodeIntegration: false`, preload mínimo, validación de todo mensaje IPC con esquemas, secretos cifrados con `safeStorage` (DPAPI) en main mediante SecretBroker, Electron Fuses endurecidos, artefactos aislados, permisos aplicados por software, auditoría.

## RNF-MAINT — Mantenibilidad

| ID | Requerimiento |
|---|---|
| RNF-MAINT-01 | TypeScript `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` en todos los paquetes. |
| RNF-MAINT-02 | Dependencias entre paquetes acíclicas y verificadas automáticamente (dependency-cruiser o equivalente). |
| RNF-MAINT-03 | Contratos públicos de cada paquete en un `index.ts`; prohibido importar rutas internas de otro paquete. |
| RNF-MAINT-04 | Cobertura mínima: 80 % en `protocol`, `core` y `persistence`; 60 % global. La cobertura no sustituye las pruebas de contrato. |
| RNF-MAINT-05 | Cada decisión estructural tiene un ADR en `DECISIONES-TECNICAS.md`. |
| RNF-MAINT-06 | Toda la documentación técnica en `docs/`; ningún conocimiento esencial solo en historiales de chat. |

## RNF-PORT — Portabilidad y evolución

| ID | Requerimiento |
|---|---|
| RNF-PORT-01 | `core`, `providers`, `engines`, `persistence` y `tools` no importan `electron`. Se ejecutan en Node puro (permite un futuro `apps/server`). |
| RNF-PORT-02 | El protocolo interfaz↔núcleo es independiente del transporte. |
| RNF-PORT-03 | Rutas, procesos y shell abstraídos para no impedir macOS/Linux en el futuro. |

## RNF-UX — Experiencia

| ID | Requerimiento |
|---|---|
| RNF-UX-01 | Accesibilidad WCAG 2.2 AA en contraste, foco visible, navegación por teclado y lectores de pantalla. |
| RNF-UX-02 | i18n completa (es, en) sin textos fijos en componentes; formatos de fecha/número por `Intl`. |
| RNF-UX-03 | Mensajes de error accionables: qué pasó, por qué y qué hacer, diferenciados por categoría. |
| RNF-UX-04 | Complejidad progresiva: paneles técnicos plegados por defecto. |

## RNF-DIST — Distribución

| ID | Requerimiento |
|---|---|
| RNF-DIST-01 | Instalador por usuario (sin privilegios de administrador) para Windows 10 22H2+ y 11, x64 (ARM64 en V1). |
| RNF-DIST-02 | Binarios firmados; actualizaciones verificadas por firma. |
| RNF-DIST-03 | Tamaño del instalador < 150 MB (sin motores ni modelos). |
| RNF-DIST-04 | Desinstalación limpia con opción de conservar datos de usuario. |

## RNF-PRIV — Privacidad

| ID | Requerimiento |
|---|---|
| RNF-PRIV-01 | Sin telemetría por defecto. Si se añade, será opt-in, anónima y documentada. |
| RNF-PRIV-02 | Indicación visible de cuándo los datos salen del equipo (proveedor cloud, MCP remoto, web). |
| RNF-PRIV-03 | Logs y diagnósticos redactan secretos y contenido de mensajes por defecto. |
