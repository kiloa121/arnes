---
title: Las skills reales traen frontmatter YAML que Claude y Cursor aceptan pero el YAML estricto rechaza
summary: Para leer config ajena usar parseFrontmatterLenient. Al importar se reescribe un YAML válido y el writer adopta el original equivalente.
globs: ["src/core/importer.ts", "src/core/loader.ts", "src/core/writer.ts", "src/core/sources.ts"]
---
Se vio con `review-arquitectura`: `description: … (base del cliente: aris-dev o develop) …`. El `: ` sin comillas rompe `yaml`, que tumbó `arnes import` con una excepción.
- `parseFrontmatter`, el estricto, se queda para `.arnes/`, donde sirve para detectar errores propios.
- Para leer config de otras IAs se usa `parseFrontmatterLenient`.
- `equivalentMarkdown` en writer.ts compara frontmatter y cuerpo. Así el original pasa como `adopt` y no como conflicto.
- Los archivos adoptados se listan en `manifest.adopted`: al desinstalar se sueltan, no se borran.

Pendiente: `discoverSkills` (`arnes add`) todavía usa el parser estricto.
