# Roadmap

## ✅ Fase 0 — Cimientos (v0.1)

- Modelo canónico + validación, herencia de perfiles con procedencia
- 6 adaptadores: Claude Code, Codex, OpenCode, Cursor/Grok, Antigravity, Copilot
- Escritura segura: manifiesto, drift, backups, `--dry-run`, bloque de `.gitignore`
- CLI: `init`, `sync`, `status`, `report`, `doctor`, `profile`
- Reporte de fidelidad y avisos de presupuesto de contexto

## ✅ Skills externas

- `arnes add | update | sources`: importar skills de cualquier repo git a un repo o a un perfil,
  con commit fijado, licencia, aviso de scripts y protección de ediciones locales

## ✅ Cerebro y guardián

- Cerebro separado por alcance y tipo, índice en AGENTS.md, skill `cerebro`, hooks de sesión,
  `arnes brain init|status|lint|promote` → [CEREBRO.md](CEREBRO.md)
- Guardián en las 6 IAs (hooks + plugin de OpenCode 2.x), `arnes guard test` → [GUARDIAN.md](GUARDIAN.md)

## Fase 1b — Adopción en repos reales

- [x] `arnes import`: skills, agentes, comandos y reglas de `.claude/`, `.cursor/`, `.agents/`, `.copilot/`, `CLAUDE.md`… hacia `.arnes/` o `~/.arnes` (falta: MCP y permisos de `opencode.json`/`settings.json`)
      (para migrar tus skills actuales de `~/.claude/skills` a un perfil)
- [ ] `arnes revert`: restaurar desde `.arnes/.state/backups`
- [x] Scope global: `arnes sync --global` (escribe en `~/.claude`, `~/.codex`, `~/.config/opencode`…), con fusión y `arnes global remove`
- [ ] Puente de hooks propios para OpenCode (el guardián ya tiene plugin)
- [ ] Permisos `deny` canónicos aplicados también por el guardián en agentes sin permisos nativos
- [ ] Recordatorio del cerebro para Cursor/Copilot/OpenCode (hoy: skill + instrucción)
- [ ] Empaquetado nativo de perfiles: Claude plugin + marketplace (`.claude-plugin/`),
      que también leen Codex y Copilot

## Fase 2 — `arnes run`: el arnés de ejecución

- [ ] `arnes run <agente> "tarea"`: invocación headless normalizada
      (`claude -p`, `codex exec --json`, `opencode run --format json`, `agy -p`, `copilot -p`, `grok -p`)
      con eventos JSON unificados
- [x] Bucle con verificación (lo hace la granja): tras cada tarea correr gates deterministas (tests, lint) y reintentar
      con el error como contexto; firma de fallo para no repetir el mismo intento
- [ ] Artefactos de progreso (`progress.md`, lista de features en JSON) para sesiones largas
- [x] Integración con Orca: `granja paralelo` abre una terminal de Orca por tarea, cada una en su rama aislada

## Fase 3 — Interfaz gráfica

Base: el `engine` ya es una API sin dependencias de terminal.

- [x] `arnes ui`: servidor local (127.0.0.1 + token) y una página sin dependencias ni build (Tauri, si hace falta, después)
- [x] Vistas: capas y procedencia de cada elemento, matriz de fidelidad agente × elemento, cambios pendientes, cerebro e informes de la granja
- [x] Diff por archivo antes de sincronizar, resolución de conflictos (con copia), varios repos registrados
- [ ] Editor de skills/reglas con contador de tokens
- [x] Panel de la granja: lanzar tareas en paralelo y verlas en curso
- [x] Tablero kanban con el paso en curso de cada tarea, arrastrar entre columnas, unir o descartar
- [x] Planta: plano en vivo de quién trabaja en qué, sub-agentes y pausas del guardián (canal en vivo, sin sondeo)
- [x] App de escritorio en Rust (tao + wry) con icono propio

## Ideas en evaluación

- Telemetría local de qué skills se usan realmente (para podar contexto)
- `arnes lint`: reglas propias, links rotos, descripciones de skill pobres
- Sincronizar perfiles entre máquinas (git / chezmoi)
