---
title: Nada de eval ni de construir código desde texto
pattern: '(?<![\w.$])eval\s*\(|\bnew\s+Function\s*\('
globs: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs", "**/*.py", "**/*.html", "**/*.vue", "**/*.svelte", "**/*.php"]
exclude: ["**/*.md", "test/**", "tests/**", "**/test/**", "**/tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*_test.*", "**/*.Tests/**", "**/*Tests/**"]
fix: Usa una estructura de datos (JSON.parse, un mapa de funciones, un parser) en vez de ejecutar texto como código.
---
Ejecutar texto como código abre la puerta a inyección de código si ese texto llega, aunque sea en parte, de fuera.
