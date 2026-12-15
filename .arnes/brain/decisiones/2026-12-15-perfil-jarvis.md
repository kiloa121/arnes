---
title: El comportamiento común de las IAs vive en el perfil `jarvis`, separado de `base`
status: vigente
globs: ["profiles/**"]
---
**Contexto:** el usuario quiere que todas sus IAs se comporten igual: lo llaman "señor", responden lo justo y siguen buenas prácticas (no duplicar, verificar, etc.).
**Decisión:** el perfil `profiles/jarvis/` contiene solo esa regla raíz, y `base` hereda `jarvis` (`base` = jarvis + skills).
**Alternativas:** meterlo en `base`. Se descartó porque obligaría a heredar las 24 skills a cualquier repo que solo quiera el comportamiento (este repo hereda solo `jarvis`).
**Consecuencias:** la instrucción "señor" solo funcionó al darle ejemplos concretos; con una frase genérica, Haiku la ignoraba. Verificado en vivo con Claude Code (Haiku) y OpenCode (DeepSeek gratis).
