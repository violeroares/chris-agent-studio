# Pendiente: los adjuntos solo llegan al modelo en su propia petición

**Estado: problema verificado en el código de `feat/runtime-performance`; solución propuesta, sin implementar.** Se resuelve al integrar el trabajo de adjuntos de CAS.

## Qué ocurre

- El mensaje del usuario se guarda **solo con el texto escrito** (`ConversationRuntime`, `messages.append({ role: 'user', text })`).
- El contenido de los adjuntos (`pendingParts`) se monta en `AttachmentContentPort.partsFor` (`composition.ts`) y vive en memoria en el registro de la ejecución.
- Por tanto, en el siguiente mensaje el modelo ya no recibe **ni las imágenes ni el texto extraído de los documentos**. El informe anterior solo mencionaba las imágenes.
- Al reanudar una ejecución tampoco se reconstruyen.
- En la caché: la petición siguiente cambia desde el mensaje que tenía adjuntos, así que se relee desde ahí una vez.

El trabajo sin confirmar de CAS (0.0.9) no cambia este comportamiento en el estado revisado el 2026-12-13.

## Solución propuesta

El contexto resuelve los adjuntos de **cada** mensaje de usuario del historial a partir de la tabla `attachments`, que ya tiene `message_id`, índice y blobs por `sha256`. No hace falta migración ni duplicar contenido.

Requisitos:

1. **Mismos bytes en cada petición** para un mismo modelo: orden estable de adjuntos (`created_at`, `id`) y extracción determinista. `pendingParts` y el historial deben salir de la misma función.
2. **Presupuesto:** contar imágenes y documentos antiguos en la estimación. Son candidatos a la retención: sustituirlos por lotes por una referencia estable (nombre y motivo), nunca uno por petición.
3. **Compactación:** el resumen conserva que hubo un adjunto y su nombre.
4. **Adjunto borrado o ilegible:** referencia fija, sin fallar la ejecución.
5. **Modelo sin visión:** el aviso actual, igual en todas las peticiones; cambiar de modelo puede cambiar el prefijo una vez.
6. **Seguridad:** el texto extraído sigue enmarcado como dato no fiable.

Pruebas mínimas: segundo mensaje con imagen y con documento; reanudación; prefijo idéntico entre peticiones (ampliar `context-stability.test.ts`); adjunto borrado; presupuesto con varias imágenes; compactación.

Por medir: cuánto cuesta una imagen en Qwen4 con Basalt y si sus puntos de reanudación la conservan.

## Al integrar

`run-engine.ts` y `conversation-runtime.ts` los modifican ambos trabajos. El código del diff de CAS se aplica sin conflictos sobre esta rama; `DECISIONES-TECNICAS.md` y `BACKLOG.md` sí chocan porque los dos añaden al final (conservar ambos bloques). La combinación no se ha compilado ni probado.
