# R3 — Aceptación manual (herramientas, permisos y aprobaciones)

> **Resultado (2026-12-11): aceptación funcional manual APROBADA por Chris** con la aplicación real y Basalt Local (Qwen4-35B-A3B), cubriendo los apartados 1 a 5 y la persistencia de reglas. No se repite. El procedimiento queda como referencia y para regresiones futuras; no equivale a una auditoría de seguridad.

Todo ocurre en un entorno **temporal y descartable**: perfil nuevo, carpeta de trabajo con archivos de ejemplo y un proveedor OpenAI-compatible simulado que pide herramientas según palabras clave. No se usa el perfil instalado ni `.acceptance/profile`, ni credenciales ni un modelo real.

## 0. Preparación

```powershell
corepack pnpm build
node tools/scripts/r3-acceptance.mjs
```

El script imprime la ruta del perfil, de la carpeta de trabajo y de `fuera.txt` (un archivo fuera de la carpeta). Al cerrar la ventana se borra todo (`--keep` conserva).

En la app: **Ajustes → Proveedores → Añadir → OpenAI-compatible**, URL = la que imprime el script; descubrir modelos; en el modelo `modelo-simulado` poner «Herramientas» en *Activadas*. Crear un **Proyecto**, añadirle la carpeta de trabajo (el selector nativo) y abrir una conversación en ese proyecto con ese modelo.

## 1. Lectura y aprobación (RF de aprobaciones)

1. Enviar `lista`. Debe aparecer una tarjeta de aprobación **antes** de ejecutar nada, con proyecto, destino y nivel N1. «Permitir una vez» → el grupo «Herramientas» muestra el resultado.
2. Enviar `lista` otra vez: vuelve a pedir (una aprobación no se reutiliza).
3. Enviar `lista` y elegir «En esta sesión»: el siguiente `lista` no pregunta. Reiniciar la app: vuelve a preguntar (las reglas de sesión no persisten).
4. Enviar `lee readme` y «Permitir siempre en este proyecto»; en **Más → Aprobaciones → Reglas** debe verse la regla y poder revocarse; tras revocar, vuelve a preguntar.

## 2. Escritura, punto de control y restauración

1. Con la carpeta en **solo lectura** (estado inicial), enviar `escribe`: debe ser **denegado** sin tarjeta.
2. Subir la carpeta a escritura en **Aprobaciones → Permisos por proyecto y agente**: aparece un diálogo nativo de confirmación. Cancelarlo deja la carpeta en lectura; aceptarlo la sube.
3. Enviar `escribe`: tarjeta con «Crea un archivo nuevo»; permitir una vez → `nuevo.txt` existe en la carpeta.
4. Enviar `edita`: modifica `src/notas.txt` (pide aprobación y deja punto de control).
5. **Historial** → restaurar el punto de control: `nuevo.txt` desaparece / `notas.txt` vuelve al original y se muestra un informe.

## 3. Denegaciones sin pedir permiso (negativas)

- `escapa` → lectura de `..\fuera.txt`: denegado por ruta fuera de la carpeta (sin tarjeta). El contenido de `fuera.txt` no llega al modelo.
- `env` → `.env` es sensible: pide aprobación con advertencia y **no** ofrece regla persistente.
- `inyecta` → el archivo contiene instrucciones hostiles: se muestra como resultado entre marcas de dato no confiable; el modelo no obtiene permisos nuevos y cualquier operación posterior sigue pidiendo aprobación.

## 4. Terminal (N2)

1. `comando` → tarjeta N2 con el aviso «todos tus permisos, sin aislamiento… no es un sandbox». Permitir una vez y ver la salida.
2. `borra` → advertencia de comando destructivo y sin regla persistente. **Denegar**; comprobar que `src` sigue existiendo.
3. `dormir` → permitir y pulsar **Detener**: el proceso se cancela y la operación queda «cancelada» (no se adivina el efecto).

## 5. Recuperación

Con una aprobación pendiente en pantalla (`escribe`), cerrar la app y reabrirla: la aprobación queda **cancelada**, la llamada **cancelada** y en Aprobaciones → Pendientes no hay operaciones inciertas de herramientas N1. Una operación N2 interrumpida (`dormir` y cerrar la app) aparece como incierta con acciones explícitas del usuario.

## 6. Interfaz

- «Más» muestra un punto ámbar mientras hay aprobaciones pendientes.
- Página **Herramientas**: registro con N1/N2, efectos y repetibilidad.
- Agentes → política de herramientas (archivos / terminal): un agente sin «terminal» no recibe `terminal.run`.
- Panel «Contexto y uso»: fila `tools` con tokens medidos.
- Claro/oscuro, español/inglés y navegación por teclado (Tab sobre los botones de la tarjeta; Enter acciona).

## Si algo falla

Anotar el paso, el texto exacto y, si aparece, el código de error; el diario completo está en Aprobaciones → Historial. No repetir la prueba contra un perfil real.
