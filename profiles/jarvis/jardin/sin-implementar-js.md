---
title: Nada de funciones que lanzan "not implemented"
pattern: 'throw\s+new\s+Error\(\s*[''"`](not implemented|no implementado|todo|pendiente)'
globs: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.mjs"]
fix: Implementa la función completa. Si falta una decisión o un recurso, pregunta al usuario antes de dejar el hueco.
---
Un stub que lanza en tiempo de ejecución es trabajo sin terminar disfrazado de código.
