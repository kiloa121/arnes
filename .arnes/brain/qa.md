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
