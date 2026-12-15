---
title: smol-toml devuelve objetos sin prototipo
summary: En tests, usar JSON.parse(JSON.stringify(x)) antes de assert.deepEqual.
globs: ["test/**"]
---
`assert.deepStrictEqual` compara prototipos: `[Object: null prototype] {}` no es igual a `{}`.
