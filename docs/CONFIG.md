# Referencia de `.arnes/`

```
.arnes/
  arnes.yaml              # configuración: targets, perfiles, MCP, hooks, permisos, modelos
  rules/*.md              # instrucciones (raíz o por ruta)
  skills/<nombre>/SKILL.md  # Agent Skills estándar (+ scripts/, references/, assets/)
  agents/*.md             # subagentes
  commands/*.md           # comandos manuales (/nombre)
  brain/                  # cerebro: mapa, decisiones, lecciones, qa, progreso (docs/CEREBRO.md)
  sources.yaml            # skills importadas con `arnes add`
  generated.json          # manifiesto de archivos generados (lo escribe arnes)
  .state/backups/         # copias previas a --force (ignorar en git)
```

Un **perfil** (`~/.arnes/profiles/<nombre>/`) tiene exactamente la misma estructura.

## Config global (`~/.arnes/`)

`~/.arnes/arnes.yaml` (lo crea `arnes global init`) usa el mismo formato, más `rules/`, `skills/`…
a su lado. `arnes sync --global` lo compila a la config de usuario de cada IA:

| IA | Instrucciones (bloque) | Fusión JSON/TOML | Propios |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` | `~/.claude/settings.json`, `~/.claude.json` (MCP) | `~/.claude/{skills,agents,commands,rules}` |
| Codex | `~/.codex/AGENTS.md` | `~/.codex/config.toml`, `~/.codex/hooks.json` | `~/.codex/agents`, `~/.agents/skills` |
| OpenCode | `~/.config/opencode/AGENTS.md` | `~/.config/opencode/opencode.json` | `~/.config/opencode/{agents,plugins}`, `~/.agents/skills` |
| Cursor | — (reglas de usuario en la app) | `~/.cursor/mcp.json`, `~/.cursor/hooks.json` | `~/.cursor/{agents,skills}` |
| Copilot CLI | `~/.copilot/copilot-instructions.md` | `~/.copilot/mcp-config.json` | `~/.copilot/{agents,skills,hooks}` |
| Antigravity (sin verificar) | `~/.gemini/GEMINI.md` | `~/.gemini/antigravity/mcp_config.json` | `~/.gemini/antigravity/skills` |

El guardián global vive en `~/.arnes/hooks/arnes-guardian.mjs` y se invoca con ruta absoluta.
El cerebro es por proyecto: en global no hay hooks del cerebro ni skill `cerebro`.
El manifiesto global es `~/.arnes/generated.json` y las copias van a `~/.arnes/.state/backups/`.
Un JSON con comentarios o inválido no se toca: aparece como conflicto.

## arnes.yaml

```yaml
version: 1
extends: [personal]            # perfiles heredados (nombre o ruta relativa)
targets: [claude, codex, opencode, cursor, antigravity, copilot]
gitignore: false               # true: archivos generados a un bloque gestionado de .gitignore

models:                        # alias -> modelo nativo por agente
  rapido: { claude: haiku, codex: gpt-5.5-mini, opencode: opencode/deepseek-v4.1-flash-free, antigravity: flash }

mcp:
  context7:                    # http
    url: https://mcp.context7.com/mcp
    headers: { CONTEXT7_API_KEY: "${CONTEXT7_API_KEY}" }   # ${VAR} se traduce a cada sintaxis
  filesystem:                  # stdio
    command: npx
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."]
    targets: [claude, opencode]  # opcional: solo para algunos agentes
  heredado: null               # quita un servidor que venía de un perfil

hooks:
  - id: format                 # con id, una capa hija puede reemplazarlo o desactivarlo
    event: post-tool           # session-start | prompt-submit | pre-tool | post-tool | stop | session-end
    matcher: edit              # herramienta canónica (read|edit|write|bash|search|web|mcp|task), admite "a|b"
    command: npm run format
    timeout: 30

permissions:                   # herramienta(argumento); deny siempre gana y se hereda siempre
  allow: ["bash(npm test*)"]
  ask:   ["bash(git push*)"]
  deny:  ["read(.env*)", "bash(rm -rf*)"]

brain:                         # memoria persistente (docs/CEREBRO.md)
  enabled: true
  reminder: true

guardian:                      # bloqueo de operaciones destructivas (docs/GUARDIAN.md)
  enabled: true
  disable: []                  # ids de reglas integradas a desactivar
  allow: []                    # excepciones (regex)
  block: []                    # reglas propias: { pattern, reason }

disable:                       # quitar elementos heredados por id
  rules: [tests]
  hooks: [format]

overrides:                     # vía de escape: JSON/TOML nativo fusionado en el archivo generado
  .claude/settings.json: { model: opus }
  .codex/config.toml: { sandbox_mode: workspace-write, approval_policy: on-request }
```

## rules/*.md

```markdown
---
description: Convenciones de la API      # opcional
root: true                               # por defecto true si no hay globs
globs: ["src/api/**"]                    # regla por ruta
targets: [claude]                        # opcional
---
Contenido de la regla.
```

- **Raíz** (`root`): va a `AGENTS.md`, que todos los agentes cargan **en cada sesión**.
  Mantén el conjunto en ~100–200 líneas: un mapa del proyecto, no una enciclopedia.
- **Por ruta** (`globs`): se generan nativas donde existen (`.claude/rules` con `paths`,
  `.cursor/rules/*.mdc`, `.github/instructions` con `applyTo`). Para el resto,
  `AGENTS.md` incluye un puntero: *"al trabajar en `src/api/**` lee `.arnes/rules/api.md`"*.

## skills/<nombre>/SKILL.md

Formato [Agent Skills](https://agentskills.io/specification): `name` (igual a la
carpeta, minúsculas y guiones) y `description` (qué hace **y cuándo usarlo**). Las claves
extra del frontmatter pasan tal cual. Se copian a `.claude/skills/` y a `.agents/skills/`.

## agents/*.md

```markdown
---
description: Explora el código y devuelve rutas. Solo lectura.
model: rapido              # alias de models: o nombre nativo
tools: [read, search]      # canónicas; solo lectura -> readonly donde exista
---
Prompt del subagente.
```

## commands/*.md

```markdown
---
description: Crea un endpoint con su test
argument-hint: <recurso>
---
Crea un endpoint para $ARGUMENTS ...
```

En Claude Code es un comando `/nombre`. En el resto se convierte en un skill de
invocación manual (`disable-model-invocation: true`), que es hacia donde convergen
todos los agentes.
