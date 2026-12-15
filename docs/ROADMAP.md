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

## Fase 1 — Cerebro (memoria persistente agnóstica de IA)

```
.arnes/brain/
  index.md         # índice compacto, lo único que se carga siempre
  decisiones/      # ADRs: qué se decidió y por qué
  lecciones/       # errores resueltos, con globs de dónde aplican
  qa.md            # dudas ya respondidas: la IA consulta antes de preguntar
  progreso.json    # tareas en curso (sesiones largas)
```

- [ ] Índice en AGENTS.md + punteros por ruta (búsqueda léxica + globs, sin embeddings)
- [ ] Skill `cerebro` (consultar / registrar) generado para todas las IAs
- [ ] Hook de cierre de sesión: proponer lecciones aprendidas
- [ ] `arnes brain lint`: notas viejas, duplicadas o sin fuente

## Fase 1b — Adopción en repos reales

- [ ] `arnes import`: leer `CLAUDE.md`, `.claude/`, `.cursor/`, `opencode.json`… existentes hacia `.arnes/`
      (para migrar tus skills actuales de `~/.claude/skills` a un perfil)
- [ ] `arnes revert`: restaurar desde `.arnes/.state/backups`
- [ ] Scope global: `arnes sync --global` (escribe en `~/.claude`, `~/.codex`, `~/.config/opencode`…)
- [ ] Puente de hooks: plugin TS generado para OpenCode y envoltorio para Antigravity
- [ ] Permisos `deny` aplicados vía hook `pre-tool` en agentes sin permisos nativos
- [ ] Empaquetado nativo de perfiles: Claude plugin + marketplace (`.claude-plugin/`),
      que también leen Codex y Copilot

## Fase 2 — `arnes run`: el arnés de ejecución

- [ ] `arnes run <agente> "tarea"`: invocación headless normalizada
      (`claude -p`, `codex exec --json`, `opencode run --format json`, `agy -p`, `copilot -p`, `grok -p`)
      con eventos JSON unificados
- [ ] Bucle con verificación: tras cada tarea correr gates deterministas (tests, lint) y reintentar
      con el error como contexto; firma de fallo para no repetir el mismo intento
- [ ] Artefactos de progreso (`progress.md`, lista de features en JSON) para sesiones largas
- [ ] Integración con Orca: worktree por tarea y workers vía `orca` CLI

## Fase 3 — Interfaz gráfica

Base: el `engine` ya es una API sin dependencias de terminal.

- [ ] `arnes ui`: servidor local + SPA (o Tauri para app de escritorio)
- [ ] Vistas: repos registrados, perfiles y herencia (con procedencia de cada valor),
      matriz de fidelidad agente × elemento, diff antes de sincronizar, resolución de drift
- [ ] Editor de skills/reglas con contador de tokens
- [ ] Panel de ejecuciones de `arnes run` (eventos en vivo)

## Ideas en evaluación

- Telemetría local de qué skills se usan realmente (para podar contexto)
- `arnes lint`: reglas propias, links rotos, descripciones de skill pobres
- Sincronizar perfiles entre máquinas (git / chezmoi)
