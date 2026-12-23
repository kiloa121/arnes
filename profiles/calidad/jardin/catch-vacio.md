---
title: Nada de errores tragados en silencio (catch vacío)
pattern: 'catch\s*(\([^)]*\))?\s*\{\s*\}|except[^:\n]*:\s*pass\b(?![ \t]*#)'
globs: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs", "**/*.cs", "**/*.java", "**/*.kt", "**/*.php", "**/*.py", "**/*.html", "**/*.vue", "**/*.svelte"]
exclude: ["**/*.md", "test/**", "tests/**", "**/test/**", "**/tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/*.Tests/**", "**/*Tests/**"]
fix: Maneja el error (reintenta, devuelve un resultado de error o regístralo con contexto). Si de verdad debe ignorarse, deja un comentario dentro del bloque con el motivo.
---
Un error tragado sin rastro convierte un fallo visible en un comportamiento raro imposible de diagnosticar.
