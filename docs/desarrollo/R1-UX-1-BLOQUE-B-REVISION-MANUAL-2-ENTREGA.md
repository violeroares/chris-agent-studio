# Corrección del Bloque B después de la segunda revisión manual

**Estado del Bloque B: NO APROBADO.** Registro de implementación y verificación en curso. La aprobación pertenece al propietario y la auditoría independiente corresponde a la etapa posterior.

## Repositorio

- Worktree exclusivo `C:\Users\viole\source\repos\chris-agent-studio-r1`, rama `feat/r1-real-conversations`, HEAD `4bd78ff27ef402f687711dbe0066f0ae4a17fe32`. El índice estaba vacío al inicio de esta corrección y al realizar la verificación. El trabajo local de la primera implementación y de la primera corrección se conservó.
- Git registró 36 archivos versionados modificados y 44 entradas sin seguimiento en el checkpoint con catálogo, incluidos los cambios locales anteriores. `git diff --check` no encontró errores de espacios en los archivos versionados. El recuento de entradas sin seguimiento usa la agrupación por directorio de Git.
- Se verificaron 70/70 hashes del núcleo experimental original mediante lectura. El otro worktree y su copia del núcleo quedan fuera de la revisión. El prototipo conserva SHA-256 `A4C3E1F100520D983B483EF98243EFB76A3F031BD3ADFEF53BB90E4699E4A5FA`.
- `docs/diseno/`, `packages/protocol/` y el lockfile coinciden con HEAD. No fue necesario modificar contratos ni introducir persistencia adicional. La prueba de Basalt usa respuestas de ejemplo, sin acceso al proveedor del propietario.

## Archivos de esta corrección

| Área | Archivos |
|---|---|
| Shell y modos | `App.tsx`, `TopBar.tsx`, `WorkspacePanels.tsx`, `styles.css`, `panels.ts` |
| Componentes visuales | `SectionTabs.tsx`, `ProjectedPage.tsx`, `SettingsRow.tsx`, `SettingsModal.tsx`, `ProjectedSettings.tsx`, `ConversationDialog.tsx`, `ProvidersCategory.tsx` |
| Adquisición de metadatos y textos | `packages/providers/src/openai-compatible.ts`, `packages/ui/src/i18n.ts` |
| Regresiones | `ProjectedPage.test.tsx`, `TopBar.test.tsx`, `ProvidersCategory.test.tsx`, `openai-compatible.test.ts`, `e2e/conversation.test.ts`, `e2e/panels.test.ts`, `e2e/projected-layout.test.ts`, `e2e/review-evidence.ts` |
| Documentación y capturas | [Revisión manual](R1-UX-1-BLOQUE-B-REVISION-MANUAL-2.md), [progreso](R1-UX-1-PROGRESO.md) y [capturas locales](evidencias/R1-UX1-B-REVISION-MANUAL-2/) |

## Cobertura y diferencias abiertas

| Superficie | Cambio o comprobación | Trabajo pendiente |
|---|---|---|
| Proyectos | Cabecera, acciones y estado vacío. Detalle y coordinación en componente aislado. | Integración visual de vistas independientes y comprobación de sus estados. |
| Artefactos | Cabecera, filtros y listado sin el acordeón de detalle. | Composición y navegación de Vista previa, Código fuente y Versiones en panel. |
| Agentes | Agentes, Equipos y Actividad con composición diferenciada. | Fidelidad de las fichas y de los estados de ejecución. |
| Tareas | Acciones en la fila de pestañas y estados independientes para tareas, plantillas e historial. | Formulario visual de programación y presentación de plantillas y resultados. |
| Plugins | Siete pestañas y acceso directo a Skills comprobados. | Vistas específicas de detalle, permisos y acciones por entidad. |
| Motores | Cinco pestañas, estados separados por tipo de motor, proveedores configurados y catálogo cacheado de R1. | Comparar configuración de recursos, diagnóstico y detalle de motores contra V2.4. |
| Herramientas y Actividad | Accesibles por navegación normal. El arnés usa Configuración y el panel inferior como referencias respectivas, porque V2.4 presenta esas superficies allí. | Componer listados, permisos, estados y detalle proyectados. |
| Uso y costos | Períodos y exportación en cabecera, agrupaciones, presupuesto en filas y valores sin estadísticas inventadas. | Ajustar altura y jerarquía tipográfica de las métricas y representación del listado vacío. |
| B-29 Memoria | Cuatro pestañas con cuerpos separados y acciones agrupadas. | Comparación de cada tarjeta y sus estados. |
| B-30 Aprobaciones | Pendientes, Reglas e Historial con cuerpos separados. | Detalle y matriz proyectada de permisos. |
| B-31 Configuración | Filas compartidas con controles alineados, selector para ventana estrecha e independencia de desplazamiento. Se capturaron Apariencia, Proveedores y modelos, General, Idioma, Motores locales, Agentes, Contexto y memoria, Herramientas, Permisos y seguridad, Notificaciones, Almacenamiento, Atajos, Actualizaciones y Diagnóstico. | Comprobar exhaustivamente contenido, iconos y controles de cada fila y los estados estrechos. |
| Chat, Work y Code | Work deja de duplicar tarjetas en el panel derecho. Se preservó el compositor y se registraron vistas de Code y paneles. | Comparar individualmente todas las pestañas de ambos paneles y ajustar composición. |
| Conversaciones | Modales propios de eliminación y renombrado. Escape, foco, validación, aviso durante generación e historial cubiertos por E2E. | Ampliar evidencia de modales en ventanas pequeñas, con zoom e idioma alternativos. |
| B-32 a B-40 | El buscador y los flujos reales se conservaron. B-36 se verificó a 1440 y 650 px con borrador y ancho elegidos. | Matriz completa de anchos, zoom, temas, idioma y sidebar. |
| Proveedores | Validación de contexto e imagen de entrada, estado predeterminado y mensaje localizado de sondeo. | El propietario puede probar conexión y redescubrir Qwen4 con Basalt para confirmar contexto 262144, visión declarada y salida máxima sin datos. |

## Evidencia y paquete del checkpoint

- [Inventario de capturas de pestañas](evidencias/R1-UX1-B-REVISION-MANUAL-2/pestanas/capturas.json). Los pares usan iguales dimensiones de imagen y consignan idioma, tema, zoom y geometría del renderer. Las muestras abarcan 1920–500 px y 90–150 %. La matriz combinatoria todavía está pendiente.
- [Uso y costos en la aplicación](evidencias/R1-UX1-B-REVISION-MANUAL-2/pestanas/usage-app.png) y [Uso y costos en V2.4](evidencias/R1-UX1-B-REVISION-MANUAL-2/pestanas/usage-v24.png). La captura confirma posición de los períodos, agrupaciones y presupuesto. Los importes, barras y filas del prototipo son ilustrativos. La tipografía de las métricas y la altura de los bloques siguen abiertas.
- [Renombrado](evidencias/R1-UX1-B-REVISION-MANUAL-2/pestanas/renombrar-app.png) y [panel derecho en ventana compacta](evidencias/R1-UX1-B-REVISION-MANUAL-2/pestanas/b36-pantalla-completa-app.png). B-36 es una diferencia autorizada. En esta muestra se abrió por teclado y el indicador verde señala el foco del botón Cerrar. Los modales propios corresponden también a una mejora autorizada.
- Checkpoint anterior a la conexión del catálogo: `pnpm check` con 866 pruebas pasadas y una `@live` omitida, build correcto y 36/36 E2E. Paquete intermedio en [R1-UX1-B-REVISION-MANUAL-2](../../apps/desktop/release/R1-UX1-B-REVISION-MANUAL-2/artefactos.json), con verificación del paquete 14/14, fuses 6/6 y 8/8 imágenes oficiales PE en cada ejecutable. El instalador queda sin ejecutar.
- Identidad Windows `dev.chrisagentstudio.desktop`. El PE y el ICO se verificaron por bytes. Queda pendiente comprobar qué icono eligen la ventana instalada, la barra de tareas, Alt+Tab y los accesos directos en un entorno Windows aislado. La caché y asociaciones previas son hipótesis.

## Checkpoint con el catálogo de R1

`pnpm check` pasó con 867 pruebas y una `@live` omitida. La compilación pasó y la suite E2E con evidencia pasó 36/36. Se regeneraron 63 pares y seis capturas adicionales de conversaciones y B-36 en el [inventario del catálogo](evidencias/R1-UX1-B-REVISION-MANUAL-2/catalogo/capturas.json).

La ampliación posterior del grupo E2E de conversaciones y paneles pasó 20/20. A 500 px se verificaron el modal de renombrado dentro del viewport y el panel derecho en Work y Code usando el ancho real del área de trabajo, con Cerrar completamente visible. [Capturas compactas](evidencias/R1-UX1-B-REVISION-MANUAL-2/compacto-final/).

Artefactos NSIS x64 sin firma de este checkpoint bajo `apps/desktop/release/R1-UX1-B-REVISION-MANUAL-2-CATALOGO/`. [Rutas absolutas y manifiesto](../../apps/desktop/release/R1-UX1-B-REVISION-MANUAL-2-CATALOGO/artefactos.json).

| Archivo | Bytes | SHA-256 |
|---|---:|---|
| `win-unpacked/Chris Agent Studio.exe` | 250777088 | `2A9E56DDD40456673807879FA14B550AF6B8C7B5D6FBA44DBCAF8A158368118F` |
| `Chris Agent Studio Setup 0.0.1-R1-UX1-B-REVISION-MANUAL-2-CATALOGO.exe` | 132132623 | `B8EE6A5AF15FCF2E7F1E4BC4E2F06B5EFDF4E7CF4221692E67BF7933487E3A34` |
| `win-unpacked/resources/app.asar` | 18528272 | `2FE09C8C81DD4E2A93B3CC579D22B9F48D05FC759F3EA6ACABA342B122A1E2C3` |
| Instalador `.exe.blockmap` | 137474 | `AD59E33B35FC616D76B02AF3F5E6207C116B3D49D6D67D1B2627D70DF83EA519` |

El paquete pasó 14/14 verificaciones con perfil aislado, fuses 6/6 y recursos PE 8/8 en cada ejecutable. Se conservaron por hash el ejecutable, instalador y asar de la entrega anterior inventariada en su informe. El instalador de este checkpoint quedó sin ejecutar. [Salida del verificador](../../apps/desktop/release/R1-UX1-B-REVISION-MANUAL-2-CATALOGO/verificacion-paquete.log).

## Próxima revisión

La próxima comparación debe empezar por Proyectos y Artefactos, siguiendo el recorrido desde el listado vacío a las estructuras proyectadas de detalle. Continuar con el formulario de Tareas, las vistas de Herramientas y Actividad y la composición de paneles. Repetir el recorrido de Basalt y las comprobaciones de shell únicamente en los entornos autorizados. Las aprobaciones de R1, A, A.2, V2.4 e Icon System 1.0.0 se conservan.
