# Adjuntos en turnos anteriores

**Estado: resuelto en 0.0.9, verificado con pruebas y en la aplicación con un modelo simulado.**

## Qué ocurría

El mensaje se guardaba solo con el texto escrito y el contenido de los adjuntos vivía en memoria durante la ejecución: en el siguiente mensaje el modelo ya no recibía ni imágenes ni documentos, y la caché de prefijo se releía desde ahí. Al integrar el trabajo de adjuntos aparecieron además tres fallos que impedían enviarlos: la respuesta de `attachments.stage` no cumplía su esquema (pegar y arrastrar), el envío fallaba con «attachment is not ready» y un mensaje solo con adjuntos se rechazaba.

## Cómo queda

- El contexto añade a cada mensaje de usuario del historial sus adjuntos, leídos de la tabla `attachments` y del almacén por `sha256`. No se duplica contenido ni hay migración.
- La petición que envía el adjunto y las posteriores usan la misma función, así que llevan los mismos bytes.
- Un adjunto ilegible o borrado deja una nota en su lugar; el prefijo cambia una vez.
- Un modelo sin visión recibe la misma nota en todas las peticiones.

## Límites pendientes

- Cada imagen se estima en ~160 tokens; en Qwen4 puede costar bastante más. No está medido.
- Los adjuntos antiguos no tienen retención por lotes: ocupan contexto hasta que se compacta.
