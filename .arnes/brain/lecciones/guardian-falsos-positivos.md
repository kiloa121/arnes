---
title: El guardián bloqueaba heredocs y commits que solo mencionaban comandos peligrosos
summary: stripInertContent ignora heredocs a programas que no ejecutan y mensajes de git commit -m.
globs: ["src/guardian/**"]
---
Se vio en esta misma sesión: un heredoc de Python que escribía el README, con `git push -f` como ejemplo, fue bloqueado.
Ahora el texto de un heredoc solo se revisa si va a un intérprete que lo ejecuta (bash, sh, psql, ssh…, también `cat <<EOF | sh`).
Al agregar reglas, probar siempre ambos casos con `arnes guard test` y añadirlos a `test/guardian.test.ts`.
