# Jardín: malas prácticas que no vuelven a crecer

Un error suele venir de una mala práctica que también está en otros sitios, aunque ahí aún no haya
fallado. Y las IAs copian lo que ya existe en el código. El jardín corta eso de raíz:

1. **Se registra** la mala hierba en `.arnes/jardin/<id>.md` (o en `~/.arnes/jardin/` para todos tus repos).
2. **Todas las IAs la conocen**: `arnes sync` la pone en sus instrucciones principales.
3. **No se puede escribir**: el guardián revisa cada escritura (Write/Edit de Claude, parches de Codex,
   ediciones de Copilot, Cursor y OpenCode). Si el texto nuevo la contiene, la escritura se rechaza con el
   motivo y la forma correcta. Quitarla sí se permite.
4. **Se busca en todo el repo** con `arnes jardin` (por patrón, sin IA: gratis e instantáneo).
5. **Se arranca** con `arnes jardin arrancar <id>`, o desde la pestaña Jardín de `arnes ui`: la granja la
   corrige en todos los sitios, en una rama aislada, con tests y revisión.

## Formato

```markdown
---
title: Nada de console.log en servicios
pattern: 'console\.log\('          # regex de JavaScript, sobre una línea; comillas SIMPLES
globs: ["src/**/*.ts"]             # opcional: dónde aplica
flags: i                           # opcional
fix: Usa el logger del proyecto (this.logger.info).
---
Por qué es mala (opcional): ensucia la salida en producción y filtra datos.
```

La regex debe encajar con lo malo y **no** con la forma correcta. Pruébala con `arnes jardin` antes de `sync`.
`.arnes/` y los archivos que genera arnes no cuentan en la búsqueda.

Las IAs crean malas hierbas solas cuando arreglan un error causado por una mala práctica (skill `jardin`,
paso 5 del protocolo ante fallas).

## Fidelidad

- Claude Code: bloqueo verificado en vivo (`PreToolUse` con `Edit|Write|NotebookEdit`).
- OpenCode: plugin (`tool.execute.before`).
- Codex, Copilot y Cursor: el script entiende sus formatos (probado con payloads), pero el matcher de
  edición en sus hooks no está verificado en vivo: `arnes report` lo marca como *con pérdida*.
