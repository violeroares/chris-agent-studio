# Changelog

Versiones de la aplicación de escritorio (`apps/desktop/package.json`). Los paquetes internos del monorepo no se publican y no se versionan con ella.

## 0.0.4 — candidato (2026-12-13)

Sin publicar. Instalación limpia recomendada.

### Autonomía y permisos

- Tres modos: Preguntar siempre, Desarrollo y Completo, configurables de forma global, por proyecto y por agente; las denegaciones prevalecen.
- Menos interrupciones de «Permitir una vez» en el trabajo ordinario dentro de las carpetas concedidas.
- Las herramientas internas (planes y artefactos) no piden aprobación y funcionan sin carpeta.

### Planificación y trabajo del agente

- Planes de trabajo con subtareas, dependencias, motivos, evidencias e historial, como tarjetas en la conversación y un indicador compacto.
- Cola de mensajes escritos mientras el agente trabaja.
- Biblioteca de artefactos.

### Interfaz y organización

- Diseño V2.5.
- Cronología de herramientas y razonamiento, composer con desglose del contexto y umbral de compactación ajustable.
- Proyectos, navegación y paneles; títulos, fijado, archivo y bifurcación de conversaciones.
- Git y worktrees; perfil de usuario local.

### Datos y privacidad

- Eliminar una conversación borra su contenido de la base; las escrituras tardías se descartan.
- Copia de seguridad antes de cualquier migración pendiente.
- El perfil de desarrollo está separado del de la aplicación instalada.

### Contexto

- Correcciones de retención, estimación y resumen (E10.2). La validación con modelos reales sigue pendiente.

### Correcciones de la auditoría independiente (CAS-004-01 a 11)

- Una respuesta en curso no gana herramientas ni permisos si cambia el proyecto, el agente o las carpetas.
- Lo que sale de un plan se queda en el proyecto y con el agente que lo escribieron; la nota de recuperación no sobrevive a la revocación.
- Un archivo sensible nombrado en un comando pide aprobación en cualquier modo.
- Los planes llenos se pueden cerrar o sustituir; progreso y límites coherentes; sin éxitos falsos al descartar una escritura.
- Colas huérfanas reconciliadas al arrancar; permisos revisados otra vez antes de crear un worktree.

## 0.0.3 — 2026-12-12

Candidato de prueba de E10.2: retención de contexto. Ver ADR-077.

## 0.0.2 — 2026-12-12

R3.1: continuidad de la ejecución del agente.
