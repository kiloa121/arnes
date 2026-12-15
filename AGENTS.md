<!-- Generado por arnes desde .arnes/ — no editar a mano: cambia la fuente y ejecuta `arnes sync`. -->

# arnes

Compilador de configuración agnóstico de IA: `.arnes/` → formato nativo de Claude Code,
Codex, OpenCode, Cursor, Antigravity y Copilot. TypeScript sobre Node 24 (sin build).

## Mapa
- `src/core/` — esquema, carga de capas, motor y escritura segura (sin dependencias de terminal)
- `src/adapters/<agente>.ts` — funciones puras: `ResolvedHarness` → archivos + notas de fidelidad
- `src/cli/main.ts` — solo interfaz; la lógica va en `core`
- `docs/ARQUITECTURA.md` — decisiones (léelo antes de cambios de diseño)
- `docs/INVESTIGACION.md` — formatos de cada agente con fuentes

## Comandos
- `npm run check` — typecheck + tests (obligatorio antes de terminar)
- `npm run arnes -- sync -C examples/basico --dry-run` — probar la CLI

## Reglas
- Código con sintaxis borrable (`erasableSyntaxOnly`): nada de `enum`, `namespace` ni parameter properties.
- Imports con extensión `.ts`.
- Todo cambio de formato de un agente debe citar la doc oficial en el encabezado del adaptador
  y, si no está verificado, registrarse como `lossy` con el motivo.
- Nunca perder información en silencio: si algo no se traduce, nota de fidelidad.
- Archivos generados (`AGENTS.md`, `CLAUDE.md`, `.claude/`, `.codex/`, `opencode.json`) no se editan: se edita `.arnes/`.
- Textos de usuario en español.
