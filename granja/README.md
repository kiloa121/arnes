# granja

Granja de software de arnes, en Rust: tus IAs **implementan, prueban y revisan** un cambio en una
rama aislada, en bucle, hasta que queda bien. Tú decides si lo unes.

```
rama aislada → [ implementa → verifica → QA → verifica → revisa ] × intentos → informe
                    IA          tests     IA     tests      IA
```

- **Roles configurables:** cualquiera de `claude`, `opencode`, `copilot`, `cursor` o `codex`, cada uno con su modelo.
- **Gasta pocos tokens:**
  - La verificación (tests, build, lint) son comandos, no IA.
  - Al implementador solo vuelve el final del error o la lista del revisor.
  - El revisor recibe el diff, no el repo.
  - Se para al primer éxito, con tope de intentos y de gasto.
- **Segura:**
  - Trabaja en `granja/<tarea>` dentro de un worktree aparte (`~/.granja/worktrees`). Tu rama no se toca.
  - Si el revisor modifica archivos, se descartan.
  - Respeta los hooks del repo y el guardián de arnes.
- **Trazable:** cada intento es un commit. El informe (`informe.md` + `run.json`) se guarda en `.git/granja/<id>/`, junto con el log y el prompt de cada paso.

## Uso

```powershell
granja init                     # crea .arnes/granja.toml (detecta IAs instaladas, tests y build)
granja doctor                   # revisa que todo esté listo
granja run "agrega validación de email al registro"
granja run "…" --implementa claude:sonnet --qa copilot --revisa opencode --intentos 2
granja paralelo "tarea A" "tarea B"   # varias a la vez, cada una en su rama
granja list                     # ejecuciones anteriores
granja informe [id]             # informe de una ejecución
granja descartar <id>           # borra su rama y su carpeta (el informe queda)
```

Al terminar, la granja te dice cómo ver el cambio (`git diff`), unirlo (`git merge --no-ff granja/…`) o descartarlo.

## Varias tareas a la vez (y en vivo en Orca)

`granja paralelo "tarea A" "tarea B" …` lanza un `granja run` por tarea, cada uno en su propia rama aislada, y al
final resume cuántas se aprobaron. Acepta los mismos flags de roles que `run`.

- **Dentro de Orca:** cada tarea se abre en una terminal de Orca del workspace actual, titulada `granja N: …`, y se
  sigue en vivo. La terminal queda abierta al terminar para leer el resultado.
- **Fuera de Orca** (o con `--sin-orca`): procesos en segundo plano con su log en `.git/granja/lotes/<lote>/`.

El texto de cada tarea viaja en un archivo, no por la shell, así que comillas y `&` llegan intactos.

## Configuración (`.arnes/granja.toml`, y global en `~/.arnes/granja.toml`)

```toml
max_attempts = 3
timeout_min = 20          # por paso de IA
max_cost_usd = 1.0        # opcional; se mide de verdad en Claude
setup = ["npm ci"]        # al crear la rama aislada
checks = ["npm run check"]

[roles.implement]
agent = "claude"
model = "sonnet"

[roles.qa]
agent = "copilot"

[roles.review]
agent = "opencode"
model = "opencode/deepseek-v4.1-flash-free"

# Agente propio o ajuste de uno integrado:
[agents.miagente]
command = "mi-cli"
args = ["--no-interactivo", "{prompt_file}"]   # {prompt}, {prompt_file}, {model}
prompt = "file"                                # stdin | arg | file
model_args = ["--model", "{model}"]
```

## Desarrollo

```powershell
cargo test                      # unitarios + ciclo completo con una IA falsa (sin tokens)
cargo clippy --all-targets -- -D warnings
cargo build --release           # target/release/granja.exe
```

En Windows se usa el toolchain GNU de Rust (no requiere Visual Studio). `clap` va sin colores para no
depender de `dlltool`.

## Próximo

- Seguir el lote en vivo desde `arnes ui` (hoy muestra los informes al terminar).
- Cola con límite de tareas simultáneas.
