# Investigación (diciembre 2026)

Resumen de lo investigado antes de diseñar. Lo marcado *(sin verificar)* no se confirmó en fuente primaria.

## Cambios recientes del ecosistema

- **Gemini CLI → Antigravity CLI (`agy`)** desde el 18-jun-2026; config de proyecto en `.agents/`.
  [guía de migración](https://antigravity.google/docs/cli/gcli-migration.md)
- **Cursor → Grok Build** (30-nov-2026). La ventana de agentes sigue leyendo `.cursor/`; la nueva CLI `grok` lee `.grok/`, `.cursor/` y `.claude/`.
- **VS Code Copilot**: el "Local harness" se retira en feb-2027 (y con él `.vscode/mcp.json` y `.prompt.md`).
- **Comandos → skills**: Claude Code fusionó comandos en skills; Codex deprecó `prompts/`; Cursor y Copilot recomiendan skills.

## Denominador común

| Pieza | Estado |
| --- | --- |
| `AGENTS.md` | Leído nativamente por Codex, OpenCode, Cursor, Antigravity y Copilot. Claude Code solo si no hay `CLAUDE.md` → se genera `CLAUDE.md` con `@AGENTS.md`. |
| Agent Skills (`SKILL.md`) | Soportado por los 6. `.agents/skills/` cubre a 5; Claude usa `.claude/skills/`. |
| MCP | Mismo modelo (stdio/http) con distinta sintaxis: `mcpServers` (Claude, Cursor, Copilot, Antigravity con `serverUrl`), `[mcp_servers]` TOML (Codex), `mcp.servers` con `command` arreglo (OpenCode 2.x, **verificado** contra `opencode.ai/config.json` y `opencode debug config`). |
| Hooks | Claude y Codex comparten contrato (stdin JSON, exit 2 bloquea). Cursor y Copilot usan camelCase. Antigravity: solo exit 0 + JSON. OpenCode: solo plugins TS. |
| Permisos | Incompatibles: reglas (Claude), sandbox (Codex), lista ordenada `{action,resource,effect}` (OpenCode), flags (Copilot CLI). |
| Headless | `claude -p`, `codex exec --json`, `opencode run --format json`, `agy -p`, `copilot -p`, `grok -p`. |
| Plugins | Formato Claude (`.claude-plugin/marketplace.json`) leído también por Codex y Copilot. |

## Herramientas existentes evaluadas

| Herramienta | Qué toma este proyecto |
| --- | --- |
| [rulesync](https://github.com/dyoshikawa/rulesync) | Lista de features, `import` desde configs existentes. Se descartó como base por herencia plana y versiones rompientes. |
| [Ruler](https://github.com/intellectronica/ruler) | Bloque gestionado de `.gitignore`, backups, `--dry-run`. |
| [agentsync](https://github.com/spxrogers/agentsync) | Reporte de fidelidad full/lossy/skipped, `status --exit-code`, reconciliación de drift. |
| [vercel-labs/skills](https://github.com/vercel-labs/skills) | Instalación de skills desde repos (idea para fase 1). |

## Buenas prácticas de "harness engineering" aplicadas

- **Contexto como presupuesto** ([Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)): archivo raíz corto que funcione como mapa → `arnes doctor` avisa.
- **Divulgación progresiva**: skills con descripción breve y detalle en `references/`; reglas por ruta como punteros.
- **AGENTS.md como índice, no enciclopedia** ([OpenAI](https://openai.com/index/harness-engineering/)): ~100 líneas apuntando a `docs/`.
- **Guías vs sensores** ([Böckeler / martinfowler.com](https://martinfowler.com/articles/harness-engineering.html)): reglas/skills guían, hooks/tests verifican; si un error se repite dos veces, se arregla el arnés, no el prompt.
- **Sesiones largas** ([Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)): lista de features en JSON, archivo de progreso, un feature por sesión, commit por paso → fase 2 (`arnes run`).
- **Permisos**: deny por defecto para destructivos y secretos; nunca ampliar permisos en silencio por herencia.
