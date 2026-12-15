---
title: El modo global reutiliza los adaptadores y fusiona los archivos del usuario en vez de pisarlos
status: vigente
globs: ["src/core/global.ts", "src/core/writer.ts"]
---
**Contexto:** el usuario quiere el arnés (Jarvis, guardián, skills) en cualquier carpeta. Los archivos de usuario de cada IA ya tienen configuración propia; por ejemplo, Orca registra 18 eventos de hooks en `~/.claude/settings.json`.
**Decisión:** `buildGlobal` ejecuta los mismos adaptadores y traduce las rutas con `GLOBAL_PATHS`. Cada archivo lleva un `mode`:
- `own`: se compara por hash, como en un repo.
- `merge`: JSON/TOML; el manifiesto guarda el parche para poder deshacerlo con `unmerge`.
- `block`: Markdown dentro de marcadores `<!-- >>> arnes … -->`.
Siempre se hace copia antes de tocar un archivo del usuario.
**Alternativas:**
- Adaptadores globales separados: se descartó porque duplicaban la lógica de cada IA.
- Sobrescribir con `--force`: se descartó porque perdía la config de Orca.
**Consecuencias:**
- Un JSON con comentarios no se toca y queda como conflicto.
- Si arnes y el usuario ponen el mismo valor, `unmerge` lo quita.
- Verificado en vivo en Claude Code y OpenCode desde una carpeta sin `.arnes`, con los hooks de Orca intactos.
