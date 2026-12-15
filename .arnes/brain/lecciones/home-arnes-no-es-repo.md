---
title: ~/.arnes (perfiles y config global) hacía que cualquier carpeta del home pareciera un repo
summary: findRepoRoot salta ~/.arnes y ARNES_HOME. Los tests deben aislar ARNES_HOME y no depender del home real.
globs: ["src/core/loader.ts", "test/**"]
---
Antes `findRepoRoot` subía directorios hasta encontrar un `.arnes/`. Como `~/.arnes/profiles` existe, cualquier carpeta dentro del home sin `.arnes` propio resolvía al home. Entonces `arnes sync` habría escrito AGENTS.md, CLAUDE.md, etc. en la raíz del usuario.
Ahora se ignoran tanto `arnesHome()` como `homedir()/.arnes`. El test lo detectó porque el home real tenía `~/.arnes` aunque `ARNES_HOME` apuntara a un temporal.
