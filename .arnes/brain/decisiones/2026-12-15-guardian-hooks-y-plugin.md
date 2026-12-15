---
title: El guardián es un script autónomo y deterministico, no una regla de prompt
status: vigente
globs: ["src/guardian/**"]
---
**Contexto:** el usuario pidió que la IA no pueda borrar bases de datos, hacer push forzado, etc.
**Decisión:** hooks `pre-tool` que ejecutan `.agents/hooks/arnes-guardian.mjs` (solo Node, sin dependencias), y un plugin para OpenCode. Revisan comandos y SQL, no el contenido de archivos.
**Alternativas:** solo reglas en AGENTS.md (la IA puede ignorarlas) o solo permisos nativos (incompatibles entre IAs).
**Consecuencias:** si el script falla internamente, deja pasar la acción (falla abierto) para no frenar el trabajo. No cubre un comando escondido dentro de un script que la IA escriba y luego ejecute.
