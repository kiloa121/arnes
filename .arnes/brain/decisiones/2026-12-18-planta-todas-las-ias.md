---
title: "La planta muestra cualquier IA del proyecto: el hook del guardián anota la actividad"
summary: "Cada acción queda en ~/.arnes/.state/actividad/<agente>-<sesión>.jsonl; la granja se lee de sus logs stream-json."
---
El usuario quiere ver a todas sus IAs, no solo lo que lanza la granja. El guardián ya corre como hook en Claude, Cursor y
Copilot (global y por repo), así que anota cada acción: agente, sesión, carpeta, herramienta, datos cortos (ruta, comando)
y la pausa si la hubo. Nunca el contenido de archivos. En Claude guarda también `transcript_path`: de ahí salen los
sub-agentes y la hora real de actividad. Sesión = `session_id`/`conversation_id`/`sessionId` o, si el agente no da ninguno,
el PID del proceso padre. Las sesiones dentro de `~/.granja/worktrees` se omiten (ya salen como su tarea). Los tests
deben aislar `ARNES_ACTIVIDAD` para no escribir en la carpeta real del usuario.
