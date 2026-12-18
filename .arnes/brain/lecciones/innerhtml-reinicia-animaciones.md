---
title: Redibujar con innerHTML reinicia todas las animaciones CSS y SVG
summary: En vistas que se actualizan en vivo, parchear por clave (ver patchPlanta) en vez de reemplazar el HTML.
globs: ["src/ui/**"]
---
La planta reemplazaba el plano entero en cada actualización: anillos, paquetes (animateMotion) y fundidos volvían a
empezar cada pocos segundos y se veía a saltos. Se arregla conservando los nodos que no cambian y actualizando solo
sus partes; la posición va en `style.transform` con `transition` para que se deslice. Ojo: una animación de entrada
que use `transform` pisa esa posición; usar solo opacidad.
