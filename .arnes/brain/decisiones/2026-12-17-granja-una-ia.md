---
title: La granja trabaja con una sola IA por defecto; QA y revisión son opcionales
summary: Los checks (tests, build) verifican gratis; encadenar IAs cuesta tokens, pierde contexto y añade puntos de falla.
---
Modelos con más contexto y herramientas hacen innecesario repartir una tarea entre IAs aisladas (cada una arranca
sin contexto). `granja init` ya no asigna QA ni revisor salvo que no haya checks; la interfaz los deja en "Nadie".
Si el revisor no responde (cuota agotada), la ejecución se detiene con la rama lista en vez de reintentar gastando
tokens: así murieron dos tareas de prueba el 2026-12-15.
