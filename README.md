# arnes

**Un arnés agnóstico de IA.** Escribes una sola vez tus reglas, skills, subagentes,
comandos, servidores MCP, hooks y permisos en `.arnes/`, y `arnes sync` los
compila al formato nativo de cada agente:

| Agente | Qué genera |
| --- | --- |
| Claude Code | `CLAUDE.md` (→ `@AGENTS.md`), `.claude/{rules,skills,commands,agents}`, `.claude/settings.json`, `.mcp.json` |
| OpenAI Codex | `AGENTS.md`, `.agents/skills`, `.codex/agents/*.toml`, `.codex/config.toml`, `.codex/hooks.json` |
| OpenCode | `AGENTS.md`, `.agents/skills`, `.opencode/agents`, `opencode.json` |
| Cursor / Grok Build | `AGENTS.md`, `.cursor/rules/*.mdc`, `.agents/skills`, `.cursor/{agents,mcp.json,hooks.json}` |
| Antigravity CLI (ex Gemini CLI) | `AGENTS.md`, `.agents/skills`, `.agents/agents`, `.agents/mcp_config.json` |
| GitHub Copilot | `AGENTS.md`, `.github/instructions`, `.agents/skills`, `.github/agents`, `.github/hooks`, `.mcp.json` |

Cambias de IA sin reescribir nada, y un mismo perfil personal te sirve en todos tus repos.

## Inicio rápido

```powershell
# Requisito: Node >= 24 (ejecuta TypeScript sin compilar)
git clone https://github.com/kiloa121/arnes ; cd arnes ; npm install ; npm link

cd C:\ruta\a\otro\repo
arnes init                 # crea .arnes/ con una plantilla
arnes sync --dry-run       # muestra qué generaría
arnes sync                 # genera la config de cada agente
arnes report               # qué se tradujo completo, con pérdida u omitido
arnes status --exit-code   # para CI: 2 si hay algo desincronizado
arnes doctor               # agentes instalados, validez y presupuesto de contexto
```

## Cerebro: memoria del proyecto para todas las IAs

`arnes init` crea `.arnes/brain/`: mapa del código, decisiones, lecciones, dudas resueltas y
progreso. Cada cosa va en su lugar, no todo mezclado. Las IAs leen un **índice** en `AGENTS.md`
(una línea por nota, con su ruta) y abren solo lo que aplica. El cerebro se va llenando solo
mientras desarrollas: el skill `cerebro` define qué registrar y, en Claude Code y Codex, un hook
lo recuerda al terminar. → [docs/CEREBRO.md](docs/CEREBRO.md)

## Guardián: nada de operaciones destructivas

Bloquea en **todas** las IAs, antes de ejecutarlos, comandos como `git push --force`,
`git reset --hard`, `rm -rf /`, `DROP DATABASE`, `DELETE` sin `WHERE`, `prisma migrate reset`
o `terraform destroy`. Las variantes seguras sí pasan (`--force-with-lease`, `rm -rf node_modules`…).
Escribir documentación o mensajes de commit que *mencionen* esos comandos no se bloquea.
Probado en vivo con Claude Code y OpenCode. → [docs/GUARDIAN.md](docs/GUARDIAN.md)

```powershell
arnes guard test "git push -f"     # ✗ BLOQUEADO [git-force-push]
```

## Jardín: malas prácticas que no vuelven a crecer

Cuando un error viene de una mala práctica, se registra como *mala hierba* en `.arnes/jardin/`. Desde ahí:
todas las IAs la conocen, el guardián **bloquea escribirla**, `arnes jardin` la busca en todo el repo (sin IA)
y `arnes jardin arrancar <id>` hace que la granja la corrija en todos los sitios. → [docs/JARDIN.md](docs/JARDIN.md)

## Global: tu arnés en cualquier carpeta

Además de por repo, arnes compila tu config a la **configuración de usuario** de cada IA
(`~/.claude`, `~/.codex`, `~/.config/opencode`, `~/.cursor`, `~/.copilot`). Así el comportamiento
Jarvis, el guardián y las skills valen en cualquier carpeta, también fuera de un repo con `.arnes/`.

```powershell
arnes global init                # crea ~/.arnes/arnes.yaml (hereda base, detecta tus IAs)
arnes sync --global --dry-run    # qué tocaría
arnes sync --global              # aplica
arnes global remove              # quita solo lo de arnes
```

¿Ya tenías skills, agentes o reglas sueltos en Claude o Cursor? `arnes import --global` los trae a
`~/.arnes` para que lleguen a **todas** tus IAs:
- Omite lo que generó arnes.
- Junta la misma skill encontrada en varias IAs.
- Repara el frontmatter YAML laxo.
- Las reglas solo se importan si las pides con `--rules` o `--only`, porque suelen ser de un proyecto.

Los originales no se borran nunca, ni siquiera con `global remove`. Sin `--global` hace lo mismo con el
`.claude/`, `.cursor/`… de un repo.

Esos archivos ya tienen configuración tuya (p. ej. los hooks de Orca en `~/.claude/settings.json`).
arnes **no los pisa**: en JSON/TOML fusiona solo su parte, y en Markdown escribe dentro de un bloque
delimitado. Guarda qué añadió para poder quitarlo después, y hace copia en `~/.arnes/.state/backups`
antes de tocar cualquier archivo tuyo. Probado en vivo: guardián y "señor" en Claude Code y OpenCode
desde una carpeta cualquiera, con los 18 eventos de hooks de Orca intactos.

## Interfaz gráfica

**App de escritorio** (`arnes-app`, Rust + WebView2): ventana propia con icono, sin navegador. Se compila en el CI de Windows
(artefacto `arnes-app-windows`). Lo principal es el **tablero**: escribe el ticket, elige quién programa y quién prueba
(por defecto Claude y Copilot) y la tarjeta avanza sola por *Por hacer → En marcha → En QA → Para revisar*; desde ahí la unes
a tu código o la descartas. Las tarjetas se arrastran entre columnas como en DevOps, cada movimiento con su efecto real.

La **planta** muestra en vivo quién trabaja en qué, como un plano: cada tipo de trabajo tiene su sala, forma y color
(Dirige ◆, Programa ■, Investiga ●, Prueba ▲), los sub-agentes aparecen al delegarles y el monitor de cada puesto dice
qué hace exactamente (archivo, comando, web). Si el guardián para una acción (p. ej. crear un recurso en Azure), el puesto
se pone en ámbar y avisa. Los datos llegan al momento por un canal en vivo.

Sale **cualquier IA que trabaje en el proyecto**, no solo la granja: su Claude Code en la terminal, Cursor o Copilot.
El hook del guardián anota cada acción en `~/.arnes/.state/actividad/` (solo local, sin contenido de archivos; se borra a
las 24 h). De Claude se lee además su transcript, de ahí salen los sub-agentes. Una sesión sin actividad hace 45 s
aparece como "espera" (suele estar esperándole a usted).

`arnes ui` sirve la misma interfaz en el navegador. Además del tablero:
- qué falta sincronizar, el cambio exacto de cada archivo y botones para aplicarlo; lo editado a mano solo se
  reemplaza si lo confirmas, y con copia previa;
- la matriz de fidelidad: qué llega completo, con pérdida u omitido a cada IA, y por qué;
- tus reglas, skills y agentes con su capa de origen y los tokens que ocupan;
- el cerebro del proyecto, y la granja: lanzar tareas, verlas correr y leer sus informes;
- cambiar entre tus repos (los que pasaron por `arnes sync`) sin cerrarla.

Solo escucha en `127.0.0.1` y exige un token por sesión. No instala nada ni necesita build. Se cierra con Ctrl+C.

## Granja de software (Rust)

`granja run "tarea"`: una IA implementa, se corren los tests, Copilot (u otra) hace QA y otra IA revisa el diff.
Si algo falla, vuelve a corregirse con el error concreto, hasta que se aprueba o se llega al tope de intentos.
Todo pasa en una rama aislada y tú decides si la unes. Los roles son configurables. → [granja/README.md](granja/README.md)

## Llévate tu arnés a cualquier máquina

Este repo **es tu arnés**: la herramienta y tus perfiles (`profiles/`) viajan juntos. En Windows, un comando
lo deja todo listo: la CLI, tu config privada, las skills de terceros, la granja (si tienes Rust) y el navegador
Obscura (verificado por SHA-256). Se puede repetir: solo actualiza lo que falta.

```powershell
git clone https://github.com/kiloa121/arnes ; cd arnes
.install.ps1 -Config https://github.com/<tu-usuario>/arnes-config   # tu repo privado con ~/.arnes
```

No instala Node, Git ni Rust por ti ni crea servicios; el encabezado de `install.ps1` dice qué toca y cómo
deshacerlo. Para saber si tu config está al día (sync pendiente, cambios sin subir u otra máquina que subió
algo): `arnes global status`. `arnes doctor` también lo revisa, sin red.

El perfil `base` (lo hereda todo `arnes init`) trae:
- **`jarvis`**: el mismo comportamiento en todas las IAs. Te llaman "señor", responden lo justo y
  necesario y siguen buenas prácticas: no duplicar, cambios mínimos y verificar antes de decir "listo".
  Ante una falla diagnostican: reproducen, buscan la causa raíz con evidencia, arreglan lo mínimo con un
  test de regresión y explican la causa en una línea.
- **`calidad`** (lo hereda `jarvis`): el estándar para cualquier lenguaje, framework o base de datos.
  Reglas cortas siempre activas (reutilización, diseño por capas, errores, seguridad, datos, pruebas),
  tres skills a demanda (`buenas-practicas`, que detecta la tecnología del repo; `seguridad`, OWASP en
  llano; `proyecto-nuevo`, la base de todo proyecto) y cinco malas hierbas que el guardián bloquea al
  escribir: secretos en el código, `catch` vacío sin motivo, `eval`, SQL armado con texto y TLS
  desactivado. La granja lo exige: el implementador se autorrevisa, el revisor revisa diseño, seguridad,
  duplicación y datos, y una auditoría de dependencias le informa (`audit = false` en `granja.toml` la apaga).
- [obra/superpowers](https://github.com/obra/superpowers): metodología base (brainstorming, planes, TDD, debugging, review…)
- [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills): React/Next.js, diseño web, despliegue en Vercel

Las skills de terceros no se copian al repo: `profiles/base/sources.yaml` fija el repo y
el commit, y `arnes update` las restaura. Así respetas a los autores y el repo queda liviano.

Tu config personal (`~/.arnes`, con skills de trabajo) va en un repo **privado** aparte: es el `-Config` del instalador.
En sus MCP usa rutas con `~/` (p. ej. `~/.local/share/obscura/obscura.exe`) para que sirvan en cualquier máquina.

## Perfiles: tus reglas en todos los repos

```powershell
arnes profile new dotnet            # profiles/dotnet/ en este repo (--local: solo esta máquina)
arnes init --profile base --profile dotnet
```

Un repo puede heredar varios perfiles (`extends: [personal, dotnet]`). La capa del
repo gana por id, puede quitar cosas heredadas (`disable:`) y los `deny` de
permisos nunca se pueden quitar desde abajo.

## Skills desde GitHub

```powershell
arnes add obra/superpowers --list                 # ver qué trae, sin instalar
arnes add obra/superpowers --profile superpowers  # instalar en un perfil global
arnes add anthropics/skills --skill pdf,xlsx      # solo algunas, al repo actual
arnes update --profile superpowers                # traer la última versión
```

- Funciona con cualquier repo git que tenga carpetas con `SKILL.md`.
- No ejecuta nada del repo descargado y conserva la licencia del autor.
- Avisa cuando un skill trae scripts, para que los revises antes de usarlo.
- `update` no pisa las skills que editaste localmente.
- Las skills importadas quedan disponibles para todas tus IAs al hacer `arnes sync`.

## Garantías

- **Nunca pisa lo que no es suyo.** Cada archivo generado queda registrado con su
  hash en `.arnes/generated.json`. Si alguien lo edita a mano o ya existía, `sync`
  lo deja intacto y avisa. Con `--force` lo reemplaza, pero antes guarda una copia
  en `.arnes/.state/backups/`.
- **No pierde nada en silencio.** Si un agente no soporta algo (p. ej. hooks en
  OpenCode), `arnes report` lo marca como *con pérdida* u *omitido* y explica por qué.
- **Determinista.** La misma entrada produce siempre la misma salida; `status` sirve como gate de CI.

## Documentación

- [docs/CONFIG.md](docs/CONFIG.md): referencia de `.arnes/`
- [docs/CEREBRO.md](docs/CEREBRO.md): memoria persistente
- [docs/GUARDIAN.md](docs/GUARDIAN.md): bloqueo de operaciones destructivas
- [docs/JARDIN.md](docs/JARDIN.md): malas prácticas prohibidas
- [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md): diseño, decisiones y su porqué
- [docs/ROADMAP.md](docs/ROADMAP.md): fases siguientes (import, `arnes run`, GUI, Orca)
- [examples/basico](examples/basico/.arnes): ejemplo con todas las piezas

## Desarrollo

```powershell
npm run check     # typecheck + tests
npm run arnes -- sync -C examples/basico --dry-run
```
