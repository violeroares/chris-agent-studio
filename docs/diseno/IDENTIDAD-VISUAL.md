# Identidad visual · Chris Agent Studio

> Estado: **propuesta V1 para aprobación**. Base aprobada: nombre, eslogan, logo y paletas (ver `referencias/`).
> Prototipo asociado: `prototipos/claude-v1.html`.

## 1. Esencia

| | |
|---|---|
| Nombre | Chris Agent Studio |
| Eslogan | *Your agents. Your workspace. Your rules.* |
| Personalidad | Editorial, cálida, serena, profesional. Un taller de trabajo, no un panel administrativo. |
| Idea rectora | Un cuaderno de taller: papel cálido, tinta grafito y una única marca de color verde salvia. |
| Principio | La complejidad vive en el motor; la experiencia se mantiene simple. |

## 2. Logo

- Fuente única: `referencias/logo-chris-agent-studio.svg` (viewBox `0 0 120 120`).
- El prototipo usa **exactamente** los dos trazos del SVG aprobado:
  - C abierta: `M88 29 C66 9 27 24 23 57 C18 91 54 111 85 92`, trazo 8, extremos redondeados.
  - Símbolos de código: `M65 42 L89 60 L65 79 M49 45 L37 60 L49 75`, trazo 5, uniones redondeadas.
- Lo único que cambia es el color del trazo (`currentColor`):
  - Tema claro: `#242522` (texto principal). El original usa `#292a28`; la diferencia es imperceptible y unifica la tinta con la tipografía. **Pendiente de aprobación** (alternativa: conservar `#292a28`).
  - Tema oscuro: `#EAE8E2`.
- Usos en el prototipo: barra de título (18 px), pantalla de bienvenida (52 px), diálogo *Acerca de* (56 px), boceto de artefacto.
- No se permite: rediseñar trazos, cambiar proporciones, rellenar la C, aplicar degradados, sombras o contornos, ni colocarlo sobre el verde salvia con poco contraste.
- Área de respeto mínima: 25 % del lado del logo alrededor. Tamaño mínimo: 16 px.

## 3. Paletas aprobadas

### Tema claro

| Rol | Token | Valor |
|---|---|---|
| Fondo principal | `--bg` | `#FAF9F6` |
| Panel lateral | `--side` | `#F1F0EC` |
| Bordes | `--line` | `#E4E2DC` |
| Texto principal | `--ink` | `#242522` |
| Texto secundario | `--ink2` | `#777970` |
| Acento verde salvia | `--acc` | `#537B64` |

### Tema oscuro

| Rol | Token | Valor |
|---|---|---|
| Fondo principal | `--bg` | `#20211F` |
| Panel lateral | `--side` | `#282926` |
| Bordes | `--line` | `#343531` |
| Texto principal | `--ink` | `#EAE8E2` |
| Texto secundario | `--ink2` | `#A5A59D` |
| Acento verde salvia | `--acc` | `#A0B49C` |

### Colores complementarios (propuestos, pendientes de aprobación)

| Uso | Claro | Oscuro |
|---|---|---|
| Éxito | `#3F7A52` | `#93C29C` |
| Advertencia | `#9A6A12` | `#E2B865` |
| Error | `#B04434` | `#E8988A` |
| Información | `#466C91` | `#9DB8D6` |
| Superficie elevada (compositor, tarjetas) | `#FFFFFF` | `#262724` / `#2C2D2A` |
| Texto terciario (solo decorativo) | `#A3A49C` | `#76776F` |

Cada semántico tiene una versión suave (10–13 % de opacidad) para fondos de insignias y avisos.

**Avatares de agentes** (tonos terrosos, nunca neón): salvia, arcilla `#B0704F`, ocre `#A88731`, pizarra `#5E7594`, ciruela `#86687F`, piedra `#6F7466` (versiones aclaradas en oscuro).

### Contraste (WCAG 2.1)

| Combinación | Ratio aprox. | Resultado |
|---|---|---|
| `#242522` sobre `#FAF9F6` | 14,6:1 | AAA |
| `#537B64` sobre `#FAF9F6` | 4,55:1 | AA |
| Blanco sobre `#537B64` (botón enviar) | 4,8:1 | AA |
| `#777970` sobre `#FAF9F6` | 4,2:1 | AA solo texto grande / ≥14 px semibold |
| `#EAE8E2` sobre `#20211F` | 13,2:1 | AAA |
| `#A5A59D` sobre `#20211F` | 6,5:1 | AA |
| `#A0B49C` sobre `#20211F` | 7,3:1 | AAA |

**Observación para aprobación:** el texto secundario claro `#777970` queda apenas por debajo de 4,5:1 en tamaños pequeños. Propuesta: mantenerlo para metadatos ≥ 13 px y evaluar un tono `#6C6E65` (4,9:1) para textos de 11–12 px.

## 4. Tipografía

Sin descargas: se usan fuentes del sistema de Windows (funciona sin conexión).

| Rol | Pila | Uso |
|---|---|---|
| Serif editorial | `Sitka Heading`, `Sitka Text`, Iowan Old Style, Charter, Cambria, Georgia | Títulos de pantalla, saludo de bienvenida, diálogos, títulos de artefactos |
| Sans de interfaz | `Segoe UI Variable Text`, `Segoe UI`, system-ui | Navegación, controles, contenido de conversaciones |
| Monoespaciada | `Cascadia Code`, `Cascadia Mono`, Consolas | Código, terminal, rutas, identificadores |

Escala: 11.5 · 12.5 · 13.5 · 14 (base UI) · 15 (mensajes) · 19 (subtítulo serif) · 22 · 30–34 (títulos de página) · 42 (bienvenida).
Pendiente de decisión: si se desea una serif propia embebida (por ejemplo una libre como Source Serif 4) para que el resultado sea idéntico en todas las versiones de Windows.

## 5. Iconografía

- Iconos lineales propios, cuadrícula 24 × 24, trazo 1,6 px, extremos y uniones redondeados, sin relleno.
- Tamaños: 13, 15, 18 (estándar) y 22 px. Color heredado (`currentColor`), normalmente `--ink2` y `--ink` en estado activo.
- Sin robots como identidad. Los agentes se representan con iniciales en serif sobre un círculo de color terroso.
- Inventario completo en `DESIGN-SYSTEM.md`.

## 6. Ilustraciones artesanales

Familia de 10 ilustraciones SVG originales (120 × 120): reloj, carpeta, documento, enchufe, nodos, cerebro, chip, escudo, lupa y destello.

- Trazo 2,3 px, extremos redondeados, relleno papel (`#ECEAE3` / `#30312D`) y un único detalle en verde salvia.
- El aspecto “hecho a mano” se logra con un filtro SVG sutil (`feTurbulence` + `feDisplacementMap`, escala 2,4) y trazos con pequeñas irregularidades; no son infantiles ni caricaturescas.
- Funcionan en ambos temas porque usan variables (`--ill-ink`, `--ill-fill`, `--acc`).
- Uso: estados vacíos (tareas, proyectos, artefactos, conectores), explicaciones (memoria), seguridad, búsqueda sin resultados y servidor detenido en el navegador integrado.

## 7. Movimiento

- Duraciones: 120 ms (hover), 200 ms (aparición de menús y paneles).
- Curva: `cubic-bezier(.2,.7,.2,1)`.
- Movimientos funcionales únicamente: aparición de popovers, pulso del indicador “ejecutando”, brillo del texto “Pensando…”, cursor de escritura.
- Se respeta `prefers-reduced-motion`.

## 8. Qué evitamos

Estética de dashboard, exceso de tarjetas, degradados llamativos, neón, sombras pesadas, interfaces saturadas de botones, datos técnicos permanentes en la conversación, robots como identidad y la copia literal de la interfaz de Claude (tomamos de ella la calma y la distribución, no sus formas ni su marca).

## 9. Pendiente de aprobación

1. Tono exacto del logo en tema claro (`#242522` vs `#292a28`).
2. Colores semánticos y de avatares propuestos.
3. Variante de texto secundario para tamaños pequeños.
4. Serif del sistema vs serif embebida.
5. Uso del botón primario en tinta (oscuro) y del verde salvia reservado para enviar, foco, selección y progreso.
