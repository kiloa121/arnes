---
title: "Los globs de las malas hierbas se evalúan sobre la ruta absoluta que manda la IA"
summary: "Claude manda file_path absoluto: `test/**` casaba con cualquier carpeta test del disco y apagaba las hierbas."
paths: ["src/guardian/**", "profiles/*/jardin/**"]
---
Claude Code (y otras IAs) mandan `file_path` absoluto, y `globToRegExp` antepone `(^|/)`: un `exclude: ["test/**"]`
casaba con `C:/Users/x/test/miapp/src/a.ts` y la mala hierba se apagaba en silencio en todo ese repo.
Arreglo: `findWeed(writes, weeds, { cwd, prior })` pasa la ruta a relativa respecto a la raíz del repo
(`relativePath`) antes de los globs. `prior` lee el archivo actual para bloquear solo lo nuevo.
Para probar un cambio aquí, usa rutas absolutas en el test, no solo relativas.
