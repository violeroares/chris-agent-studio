# Visión del producto

Estado: **[PROPUESTA]** salvo donde se indique **[APROBADO]**. Revisión 3 (2026-12-10): añadida la visión central (§1b) y agentes propios y externos (§1c), indicadas por Chris.

## 1. Qué es Chris Agent Studio

**[APROBADO]** Chris Agent Studio es una aplicación de escritorio para Windows, instalable y distribuible, que ofrece un **entorno integral de trabajo con agentes de IA** locales y en la nube. No es un cliente de chat multimodelo: es un espacio donde el usuario conversa, investiga, automatiza y programa con uno o varios agentes, dentro de proyectos persistentes, con control explícito sobre modelos, herramientas, datos y permisos.

- Nombre: **Chris Agent Studio**. **[APROBADO]**
- Eslogan: **Your agents. Your workspace. Your rules.** **[APROBADO]**
- Inspiración funcional: Claude Desktop, Claude Cowork, Claude Code y OpenCode; arquitectura e identidad propias. **[APROBADO]**

## 1b. Visión central: un agente principal que coordina (revisión 3)

**[DEFINIDO por Chris, 2026-12-10]** Chris Agent Studio es un entorno unificado para **conversar, planificar, desarrollar, ejecutar y coordinar** agentes de IA. El usuario conversa con un **agente principal** (coordinador) que:

1. analiza la petición y consulta al usuario las decisiones;
2. planifica el trabajo y selecciona, entre los agentes autorizados, cuál hace cada parte;
3. genera automáticamente las instrucciones de cada agente y delega;
4. supervisa la ejecución y recibe los resultados;
5. pide correcciones y organiza auditorías cruzadas;
6. coordina dependencias, presenta el resultado final y pide autorización cuando hace falta.

Todo desde una sola aplicación, **sin copiar y pegar entre ChatGPT, Claude Desktop, Codex Desktop, DeepSeek Harness Desktop y OpenCode Desktop**. El usuario puede abrir el hilo de cualquier agente, intervenir, reasignar o cancelar, y volver a la conversación principal sin perder estado (ORQUESTACION-MULTIAGENTE.md).

El coordinador, el equipo, los roles, las herramientas, los permisos y el modo (automático, supervisado o manual) los elige el usuario. Los roles no están atados a un proveedor. Y el uso con un solo agente, sin nada multiagente, sigue siendo de primera clase.

## 1c. Agentes propios y externos (revisión 3)

- **Agentes propios**: la app controla el bucle, las herramientas, el contexto, la memoria y los permisos, y usa modelos por API (cloud, motores locales, servidores remotos).
- **Agentes externos**: la app delega en sistemas de agentes existentes (OpenCode, Codex, Claude Agent SDK y otros) **por sus interfaces oficiales**, reutilizando la configuración que el usuario ya autorizó en ellos, sin tocar sus credenciales (INTEGRACIONES-AGENTES-EXTERNOS.md).
- **La app no es un motor de inferencia**: funciona sin GPU, solo con la nube; conectar motores existentes (Basalt, Ollama, llama-server) es prioritario y administrarlos es opcional (PROVEEDORES-Y-MOTORES.md §0).

## 2. Principios de producto

1. **Simple por defecto, potente cuando se necesita.** Un usuario nuevo ve un chat. La complejidad técnica (motores, presupuestos de contexto, permisos detallados) aparece solo cuando hace falta. **[APROBADO]**
2. **Un agente basta.** Todo funciona con un único agente. Los equipos multiagente son una opción, no un requisito. **[APROBADO]**
3. **Libertad de modelo.** El usuario elige modelos locales o cloud, los combina y cambia de modelo sin perder la continuidad de sus proyectos. **[APROBADO]**
4. **Las reglas las pone el usuario.** Los permisos se aplican en el software; ningún agente puede ampliarlos por sí mismo.
5. **Local primero.** Los datos viven en el equipo del usuario (SQLite y carpetas propias). La nube se usa solo cuando el usuario configura un proveedor cloud.
6. **Continuidad sin dependencia.** Proyectos, memoria e historial no dependen de un proveedor concreto; se exportan en formatos abiertos.
7. **Honestidad técnica.** La app muestra qué modelo respondió, cuántos tokens usó, cuánto contexto queda y qué hizo cada herramienta.

## 3. Usuarios objetivo

| Perfil | Necesidad principal | Modo dominante |
|---|---|---|
| Desarrollador individual (Chris es el primero) | Programar con agentes locales y cloud, en varios repositorios | Code |
| Profesional del conocimiento | Investigar, analizar documentos, generar entregables | Work / Chat |
| Usuario de varios agentes (Chris) | Coordinar Claude, Codex, OpenCode, DeepSeek y agentes propios desde un solo lugar | Proyecto con coordinador |
| Entusiasta de modelos locales | Conectar sus motores y modelos, compararlos, usarlos sin nube (administrarlos es opcional) | Chat + Motores |
| Equipo pequeño (futuro) | Compartir proyectos y agentes | Fuera del alcance actual |

## 4. Modos de trabajo

**[APROBADO]** Chat, Work y Code son **pilares** del producto: los tres estarán presentes, en versión básica, antes de la primera beta distribuible. Los tres modos comparten el mismo núcleo. Un modo es un **perfil** que define herramientas habilitadas por defecto, política de permisos por defecto y disposición de la interfaz.

- **Chat**: conversación general con streaming, adjuntos, Markdown, artefactos, edición, regeneración, ramificación y selección de modelo/agente.
- **Work**: tareas de varios pasos sobre carpetas locales, documentos, web, conectores, automatizaciones y tareas programadas.
- **Code**: repositorios, edición de archivos, terminal, Git, diffs, checkpoints, pruebas, vista previa y agentes especializados.

Un mismo proyecto puede usar los tres modos; cada hilo recuerda su modo.

## 5. Proyectos persistentes

El proyecto es la unidad central de trabajo: una **conversación principal con un agente coordinador**, instrucciones persistentes, carpetas y repositorios vinculados, memoria, documentos y artefactos compartidos. Desde la conversación principal, el coordinador puede crear **hilos especializados** que trabajan en paralelo y reportan resultados. El usuario puede entrar en cualquier hilo y hablar directamente con su agente. Ver [ORQUESTACION-MULTIAGENTE.md](ORQUESTACION-MULTIAGENTE.md).

## 6. Fuera del alcance actual

- Computer Use, plugins avanzados, memoria semántica: posteriores a V1.
- Interfaces web y móvil, y servidor remoto propio: **la arquitectura los habilita, pero no se implementan ahora**. **[APROBADO]**
- macOS y Linux: no se descartan (Electron lo permite) pero no son objetivo de la primera versión. **[PROPUESTA]**
- Cuentas en la nube, sincronización entre equipos y colaboración multiusuario. **[PROPUESTA]**
- Entrenamiento o ajuste fino de modelos. **[PROPUESTA]**

## 7. Identidad y experiencia

**[APROBADO]** (decisiones del hilo de diseño; el prototipo **V1 fue aprobado visualmente** y la **V2** —interacción, concurrencia, proyectos, Code, motores, contexto, permisos e idiomas— está en curso). Esta arquitectura respeta y no modifica: estética minimalista, editorial, cálida y profesional; verde salvia como acento; temas claro, oscuro y automático; ilustraciones artesanales; paneles plegables; navegación sencilla; logo con la letra C con símbolos de código. El prototipo y el Design System se definen en `docs/diseno/`. Al terminar la V2 se hará una **revisión cruzada** entre requerimientos, roadmap y prototipo antes de R1. Esta arquitectura aporta un paquete `@cas/ui` y un sistema de *design tokens* que implementará lo que el hilo de diseño apruebe.

## 8. Métricas de éxito de la primera versión distribuible

- Instalar en un Windows 10/11 limpio sin Node.js ni herramientas de desarrollo, en menos de 2 minutos.
- Primer mensaje respondido en menos de 3 minutos desde la instalación (con API key o Ollama ya instalado).
- Cero pérdida de conversaciones tras cierre forzado de la app (verificado por pruebas de recuperación).
- Conversaciones de más de 500 mensajes utilizables sin errores de contexto.
- Cambio de modelo en mitad de una conversación sin perder historial.
- Ninguna acción destructiva sin aprobación cuando la política lo exige (verificado por pruebas de seguridad).
