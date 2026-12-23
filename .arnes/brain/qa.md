# Dudas resueltas

<!-- La IA busca aquí antes de preguntar. Formato:
## P: pregunta
R: respuesta. — usuario, AAAA-MM-DD
-->

- **2026-12-23 — ¿Las reglas que salen de un rechazo valen para un proyecto o para todos?** Para todos: van al
  jardín global (`~/.arnes/jardin/`) con el escalón más fuerte posible, así ninguna IA repite el error en ningún
  proyecto (las ve en sus instrucciones, el guardián las bloquea y el CI/granja fallan con `--desde`).
- **2026-12-23 — En el Linear agéntico, ¿se rechaza la tarea entera o por partes?** Por partes: una tarea puede
  estar bien en lo funcional y mal en el diseño; se aprueba o rechaza cada aspecto por separado. Además el QA de
  la IA debe probar de verdad (con evidencia), no solo dar el visto bueno.
- **2026-12-23 — ¿Dónde y cómo prueba el QA?** En el navegador integrado de Orca, dentro del worktree de la tarea
  (se ve en Orca), y gastando pocos tokens: la IA escribe el guion de prueba una vez, la granja lo ejecuta sin IA
  (`orca goto/click/fill/screenshot`) y las capturas son para el usuario, no para que la IA las mire.
- **2026-12-23 — ¿Quién revisa qué en una tarea terminada?** El QA (IA) prueba el flujo funcional: "hacer tal y tal
  cosa y que al final se cree X". El diseño lo revisa solo el usuario mirando las capturas: aprueba o señala "en tal
  sitio está mal por esto". La aceptación final siempre es del usuario; nada se da por bueno sin su visto bueno.
- **2026-12-23 — ¿Cómo se ve el tablero?** No como columnas de kanban: como lista desplegable al estilo del backlog de
  DevOps, agrupada por desarrollo, y con el aire de Linear: al abrir una tarea la lista queda a la izquierda y la tarea
  a la derecha (título, descripción, Funciona, Diseño, Actividad y Código; propiedades en una columna aparte), con
  ↑↓/j/k y Esc. Lo que espera al usuario va arriba; lo hecho, al fondo.
- **2026-12-23 — ¿Cómo revisa el usuario una entrega?** Al abrir la tarea, todo baja como un documento (cómo va, lo
  que probó el QA, cómo se ve, lo que hizo la granja) y al final "Su revisión": aceptar une la rama; rechazar pide
  qué parte (Funciona, Diseño, Código) y un comentario, y la granja corrige solo eso partiendo de la misma rama
  (`granja --desde`). Si lo marca, el comentario queda como regla global en `~/.arnes/rules/rechazos.md`.
- **2026-12-23 — ¿Qué es "el caso"?** El desarrollo, no cada tarea. Al dar clic en un desarrollo se abre una sola
  página que baja de corrido con todas sus tareas (cómo va, lo que probó el QA, capturas y su revisión) y el resumen
  del desarrollo a la derecha. Cada tarea tiene además su página de detalle completo.
- **2026-12-23 — ¿Cómo se rechaza el diseño?** Captura por captura: cada una se marca ✓ bien o ✕ mal, y las malas
  llevan su motivo. Al rechazar, la IA recibe solo esas (con la ruta de la imagen por si necesita verla) y la orden
  de no tocar lo demás; las no marcadas se dan por buenas. Al hacer clic, la captura se abre en grande para rayar,
  encerrar, poner flechas y clavar comentarios numerados; la IA recibe esa imagen marcada (`.anotada.png`).
