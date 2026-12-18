---
title: "La interfaz anima siempre: no depende de la opción de animaciones de Windows"
summary: "Nada de prefers-reduced-motion en src/ui; STILL = false."
---
El usuario tiene desactivados los efectos de animación de Windows (ClientAreaAnimation=False), y como la interfaz
respetaba `prefers-reduced-motion`, en su equipo no se movía nada: la planta parecía "saltar" sin animaciones y se
perdieron varias rondas ajustando efectos que nunca llegaban a verse. Decisión del usuario: la app anima siempre.
No volver a envolver animaciones en `@media (prefers-reduced-motion…)` ni condicionarlas con `matchMedia`.
