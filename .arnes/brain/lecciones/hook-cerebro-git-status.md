---
title: Detectar "qué cambió en la sesión" con git status falla si hay archivos sin commitear de antes
summary: El hook del cerebro usa una marca de tiempo de session-start y compara mtimes.
globs: ["src/brain/hook.mjs"]
---
Con `.arnes/` sin commitear, el cerebro siempre "parecía modificado" y el recordatorio nunca salía. Se vio en una prueba real con Claude Code.
Solución: `session-start` escribe `.arnes/.state/session-<agente>` y `stop` solo cuenta los archivos con mtime posterior. Sin esa marca, se usa git status como respaldo.
