---
title: OpenCode 2.x ignora plugins con el formato v1 (export const X = async () => hooks)
summary: Usar export default { id, setup(ctx) } y ctx.permission.hook("evaluate") poniendo effect = "deny".
globs: ["src/guardian/generate.ts", "src/adapters/opencode.ts"]
---
En OpenCode 2.4 un plugin con solo `tool.execute.before` (formato 1.x) se carga pero **no se ejecuta**. Se descubrió probándolo en vivo: el guardián no bloqueaba.
El formato 2.x es `export default { id, server, setup }`. `setup(ctx)` recibe `ctx.permission.hook` y `ctx.tool.hook`. `permission.hook("evaluate", req)` llega con `{ action: "shell", resources: [comando], effect }`.
Para probar plugins: crear uno de sonda que escriba en un log y ejecutar `opencode run --model opencode/deepseek-v4.1-flash-free "..."` (es gratis).
