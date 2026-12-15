---
title: TypeScript sobre Node 24 sin paso de build (no Rust)
status: vigente
---
**Contexto:** el usuario preguntó si Rust sería más rápido.
**Decisión:** TypeScript ejecutado directamente por Node 24 (type stripping).
**Alternativas:** Rust (un binario rápido, pero se itera más lento y no se nota la diferencia: el cuello de botella es el modelo).
**Consecuencias:** la sintaxis debe ser borrable (`erasableSyntaxOnly`) y los imports llevan `.ts`. Para tener un binario único: Node SEA o Deno compile.
