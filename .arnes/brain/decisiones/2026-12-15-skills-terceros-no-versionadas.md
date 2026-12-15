---
title: Las skills de terceros en perfiles no se versionan; se fijan por commit
status: vigente
globs: ["src/core/sources.ts", "profiles/**"]
---
**Contexto:** el repo es público y el usuario quiere llevarse su arnés a cualquier máquina.
**Decisión:** `sources.yaml` guarda el repo, el commit y el hash de cada skill. En perfiles (`vendor: false`) las skills importadas van a un bloque gestionado de `.gitignore` y `arnes update` las restaura.
**Alternativas:** copiarlas al repo. Se descartó porque una de ellas (vercel-labs) no tiene licencia, inflaría el repo y quedaría desactualizada.
**Consecuencias:** al cambiar de máquina hay que ejecutar `arnes update --profile base`. En repos de equipo las skills sí se versionan (`vendor: true`).
