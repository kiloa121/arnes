use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use granja::config::{self, Config, Role, Roles};
use granja::pipeline::{self, Kind, RunOptions, Step};
use granja::report::{fmt_secs, fmt_tokens};
use granja::{git, lote, process};
use std::path::{Path, PathBuf};

#[derive(Parser)]
#[command(
    name = "granja",
    version,
    about = "Granja de software: tus IAs implementan, prueban y revisan en bucle hasta que el cambio queda bien"
)]
struct Cli {
    /// Ejecutar como si estuvieras en esta carpeta
    #[arg(short = 'C', long = "cwd", global = true)]
    cwd: Option<PathBuf>,
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Crea .arnes/granja.toml con roles y verificación detectados
    Init {
        /// Sobrescribir si ya existe
        #[arg(long)]
        force: bool,
    },
    /// Revisa repo, configuración y que cada IA de los roles esté instalada
    Doctor,
    /// Ejecuta una tarea: implementa → verifica → QA → revisa, en bucle
    Run {
        /// Qué hay que hacer
        #[arg(required_unless_present = "tarea_archivo", num_args = 1..)]
        tarea: Vec<String>,
        #[command(flatten)]
        roles: RoleArgs,
        /// Leer la tarea de un archivo (lo usa `paralelo` para no pasar el texto por la shell)
        #[arg(long, hide = true)]
        tarea_archivo: Option<PathBuf>,
        /// Escribir el resultado en JSON al terminar (lo usa `paralelo`)
        #[arg(long, hide = true)]
        resultado: Option<PathBuf>,
        /// Trabajar en una carpeta ya preparada por `paralelo` (para que Orca la muestre desde el principio)
        #[arg(long, hide = true)]
        en: Option<PathBuf>,
        /// Partir de una rama de la granja en vez del HEAD (corregir una entrega rechazada)
        #[arg(long)]
        desde: Option<String>,
    },
    /// Varias tareas a la vez, cada una en su rama; con Orca, cada una en una terminal visible
    Paralelo {
        /// Una tarea por argumento: granja paralelo "tarea A" "tarea B"
        #[arg(required = true, num_args = 1..)]
        tareas: Vec<String>,
        #[command(flatten)]
        roles: RoleArgs,
        /// No usar terminales de Orca aunque esté disponible (procesos en segundo plano con log)
        #[arg(long)]
        sin_orca: bool,
        /// Id del ticket de cada tarea, en orden (lo usa el tablero de arnes para enlazarlas sin depender del texto)
        #[arg(long = "ticket")]
        tickets: Vec<String>,
        /// Partir de una rama de la granja en vez del HEAD (corregir una entrega rechazada)
        #[arg(long)]
        desde: Option<String>,
    },
    /// Lista las ejecuciones anteriores de este repo
    List,
    /// Muestra el informe de una ejecución (la última si no se indica)
    Informe { id: Option<String> },
    /// Borra la rama y la carpeta de trabajo de una ejecución
    Descartar { id: String },
}

#[derive(clap::Args, Clone, Default)]
struct RoleArgs {
    /// IA que implementa: agente[:modelo] (p. ej. claude:sonnet)
    #[arg(long)]
    implementa: Option<String>,
    /// IA que hace QA: agente[:modelo]
    #[arg(long)]
    qa: Option<String>,
    /// IA que revisa: agente[:modelo]
    #[arg(long)]
    revisa: Option<String>,
    /// Saltar QA
    #[arg(long)]
    sin_qa: bool,
    /// Saltar la revisión
    #[arg(long)]
    sin_revision: bool,
    /// Máximo de intentos
    #[arg(long)]
    intentos: Option<u32>,
}

impl RoleArgs {
    fn resolve(&self, cfg: &Config) -> (Roles, u32) {
        let mut roles = cfg.roles.clone();
        if let Some(r) = &self.implementa {
            roles.implement = Some(Role::parse(r));
        }
        if let Some(r) = &self.qa {
            roles.qa = Some(Role::parse(r));
        }
        if let Some(r) = &self.revisa {
            roles.review = Some(Role::parse(r));
        }
        if self.sin_qa {
            roles.qa = None;
        }
        if self.sin_revision {
            roles.review = None;
        }
        (roles, self.intentos.unwrap_or(cfg.max_attempts))
    }

    /// Los mismos flags, para reenviarlos a cada `granja run` de un lote.
    fn to_args(&self) -> Vec<String> {
        let mut a = Vec::new();
        for (flag, v) in [("--implementa", &self.implementa), ("--qa", &self.qa), ("--revisa", &self.revisa)] {
            if let Some(v) = v {
                a.extend([flag.to_string(), v.clone()]);
            }
        }
        if self.sin_qa {
            a.push("--sin-qa".into());
        }
        if self.sin_revision {
            a.push("--sin-revision".into());
        }
        if let Some(n) = self.intentos {
            a.extend(["--intentos".into(), n.to_string()]);
        }
        a
    }
}

const G: &str = "\x1b[32m";
const R: &str = "\x1b[31m";
const Y: &str = "\x1b[33m";
const D: &str = "\x1b[2m";
const B: &str = "\x1b[1m";
const X: &str = "\x1b[0m";

fn main() {
    if let Err(e) = real_main() {
        eprintln!("{R}error:{X} {e:#}");
        std::process::exit(1);
    }
}

fn real_main() -> Result<()> {
    let cli = Cli::parse();
    let cwd = match &cli.cwd {
        Some(p) => p.clone(),
        None => std::env::current_dir()?,
    };
    let repo = git::repo_root(&cwd)?;
    match cli.cmd {
        Cmd::Init { force } => init(&repo, force),
        Cmd::Doctor => doctor(&repo),
        Cmd::Run { tarea, roles, tarea_archivo, resultado, en, desde } => {
            let task = match &tarea_archivo {
                Some(f) => std::fs::read_to_string(f).with_context(|| format!("no se pudo leer {}", f.display()))?,
                None => tarea.join(" "),
            };
            let out = config::load(&repo).and_then(|(cfg, _)| {
                let (roles, max_attempts) = roles.resolve(&cfg);
                // Junto al resultado, el paso en curso (lo lee el tablero de la interfaz).
                let estado = resultado.as_ref().map(|f| f.with_extension("estado"));
                run(&repo, &cfg, RunOptions { task, roles, max_attempts, worktree: en, from: desde }, estado)
            });
            if let Some(f) = resultado {
                let r = match &out {
                    Ok(o) => lote::Resultado { id: Some(o.id.clone()), approved: o.approved, reason: o.reason.clone() },
                    Err(e) => lote::Resultado { id: None, approved: false, reason: format!("error: {e:#}") },
                };
                std::fs::write(&f, serde_json::to_string(&r)?)?;
            }
            if !out?.approved {
                std::process::exit(2);
            }
            Ok(())
        }
        Cmd::Paralelo { tareas, roles, sin_orca, tickets, desde } => {
            paralelo(&repo, &tareas, &tickets, &roles, desde.as_deref(), sin_orca)
        }
        Cmd::List => list(&repo),
        Cmd::Informe { id } => informe(&repo, id),
        Cmd::Descartar { id } => descartar(&repo, &id),
    }
}

fn installed(cfg: &Config, agent: &str) -> bool {
    cfg.agents.get(agent).is_some_and(|a| process::which(&a.command).is_some())
}

fn init(repo: &Path, force: bool) -> Result<()> {
    let path = config::repo_config_path(repo);
    if path.exists() && !force {
        bail!("{} ya existe (usa --force para regenerarlo)", path.display());
    }
    let (setup, checks) = config::detect_project(repo);
    let probe = Config { agents: config::builtin_agents(), ..Default::default() };
    let pick = |prefs: &[&str]| {
        prefs.iter().find(|a| installed(&probe, a)).map(|a| Role { agent: a.to_string(), model: None })
    };
    // Por defecto una sola IA: los checks (tests, build) verifican gratis. Encadenar IAs cuesta
    // tokens y pierde contexto entre pasos; QA y revisión se piden con --qa / --revisa.
    // Sin checks no habría nada que verifique: entonces sí se deja un revisor.
    let roles = Roles {
        implement: pick(&["claude", "opencode", "codex", "cursor", "copilot"]),
        qa: None,
        review: if checks.is_empty() { pick(&["claude", "copilot", "cursor", "opencode", "codex"]) } else { None },
    };
    let cfg = Config { setup, checks, roles, ..Default::default() };
    let body = toml::to_string_pretty(&cfg)?;
    let header = "# Granja de software (arnes). Roles: agente = claude | opencode | copilot | cursor | codex\n\
                  # y opcionalmente model = \"…\". Puedes definir agentes nuevos en [agents.<nombre>].\n\
                  # checks = verificación sin IA (tests, build, lint); setup = se ejecuta al crear la rama aislada.\n\
                  # Por defecto trabaja una sola IA y la verifican los checks; añade [roles.qa] o [roles.review]\n\
                  # (o usa --qa / --revisa) solo si de verdad quieres otra IA en el bucle.\n\n";
    std::fs::create_dir_all(path.parent().unwrap())?;
    std::fs::write(&path, format!("{header}{body}"))?;
    println!("{G}✓{X} creado {}", path.display());
    print_roles(&cfg.roles);
    println!(
        "{D}  checks: {}{X}",
        if cfg.checks.is_empty() { "(ninguno detectado: añádelos)".into() } else { cfg.checks.join(" · ") }
    );
    Ok(())
}

fn print_roles(r: &Roles) {
    let show = |name: &str, role: &Option<Role>| {
        println!("  {name:<10} {}", role.as_ref().map(|r| r.label()).unwrap_or_else(|| format!("{D}(ninguno){X}")))
    };
    show("implementa", &r.implement);
    show("QA", &r.qa);
    show("revisa", &r.review);
}

fn doctor(repo: &Path) -> Result<()> {
    let (cfg, used) = config::load(repo)?;
    println!("{B}Repo{X}  {}", repo.display());
    if used.is_empty() {
        println!("  {Y}!{X} sin configuración: ejecuta `granja init`");
    }
    for p in &used {
        println!("  {G}✓{X} {}", p.display());
    }
    println!("{B}Roles{X}");
    let mut problems = 0;
    for (name, role) in [("implementa", &cfg.roles.implement), ("QA", &cfg.roles.qa), ("revisa", &cfg.roles.review)] {
        match role {
            None => println!("  {D}·{X} {name:<10} (ninguno)"),
            Some(r) => {
                let spec = cfg.agent(&r.agent)?;
                match process::which(&spec.command) {
                    Some(p) => println!("  {G}✓{X} {name:<10} {} {D}{}{X}", r.label(), p.display()),
                    None => {
                        problems += 1;
                        println!("  {R}✗{X} {name:<10} {} {R}no se encontró `{}`{X}", r.label(), spec.command)
                    }
                }
            }
        }
    }
    println!(
        "{B}Verificación{X}  {}",
        if cfg.checks.is_empty() {
            format!("{Y}sin checks: la granja solo confiará en las IAs{X}")
        } else {
            cfg.checks.join(" · ")
        }
    );
    if git::has_uncommitted(repo)? {
        println!("  {Y}!{X} hay cambios sin commit: la granja parte del último commit y no los verá");
    }
    if problems > 0 {
        bail!("{problems} rol(es) con la IA no instalada");
    }
    Ok(())
}

fn run(repo: &Path, cfg: &Config, opts: RunOptions, estado: Option<PathBuf>) -> Result<pipeline::Outcome> {
    println!("{B}granja{X} · {}", opts.task);
    print_roles(&opts.roles);
    if git::has_uncommitted(repo)? {
        println!("{Y}! hay cambios sin commit: la granja parte de {} y no los verá{X}", git::current_branch(repo)?);
    }
    println!();
    let mut progress = |s: &Step, done: bool| {
        let tag = if s.attempt == 0 { "   ".to_string() } else { format!("[{}]", s.attempt) };
        if !done {
            if let Some(f) = &estado {
                // Paso, quién lo hace y su log (la interfaz lo sigue en vivo).
                let _ = std::fs::write(f, format!("{}\n{}\n{}", s.kind.label(), s.who, s.log));
            }
            println!("{D}{tag} → {} · {}…{X}", s.kind.label(), s.who);
            return;
        }
        let mark = if s.ok { format!("{G}✓{X}") } else { format!("{R}✗{X}") };
        let tok =
            if s.tokens > 0 { format!(" · {} tokens", fmt_tokens(s.tokens, s.estimated)) } else { String::new() };
        let cost = s.cost_usd.map(|c| format!(" · {c:.3} USD")).unwrap_or_default();
        let detail = if s.detail.is_empty() || (s.ok && s.kind == Kind::Checks) {
            String::new()
        } else {
            format!("\n      {D}{}{X}", s.detail.replace('\n', "\n      "))
        };
        println!("{tag} {mark} {} · {}  {D}{}{tok}{cost}{X}{detail}", s.kind.label(), s.who, fmt_secs(s.seconds));
    };
    let out = pipeline::run(repo, cfg, &opts, &mut progress)?;
    let (tokens, est) = out.tokens();
    println!();
    if out.approved {
        println!("{G}✓ {}{X}", out.reason);
    } else {
        println!("{R}✗ {}{X}", out.reason);
    }
    println!(
        "{D}  tokens: {}{}{X}",
        fmt_tokens(tokens, est),
        if out.cost() > 0.0 { format!(" · costo medido {:.3} USD", out.cost()) } else { String::new() }
    );
    println!("{D}  informe: {}{X}", out.dir.join("informe.md").display());
    println!("  ver:       git diff {}...{}", &out.base[..8.min(out.base.len())], out.branch);
    println!("  unir:      git merge --no-ff {}", out.branch);
    println!("  descartar: granja descartar {}", out.id);
    Ok(out)
}

fn paralelo(
    repo: &Path,
    tareas: &[String],
    tickets: &[String],
    roles: &RoleArgs,
    desde: Option<&str>,
    sin_orca: bool,
) -> Result<()> {
    if let Some(t) =
        tickets.iter().find(|t| t.is_empty() || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
    {
        bail!("id de ticket inválido: {t:?} (solo letras, números, - y _)");
    }
    let (cfg, _) = config::load(repo)?;
    let (r, max_attempts) = roles.resolve(&cfg);
    print_roles(&r);
    let orca = if sin_orca { None } else { lote::orca() };
    let exe = std::env::current_exe()?;
    let mut lanzadas = match lote::lanzar(repo, &exe, tareas, tickets, &roles.to_args(), desde, orca.as_deref()) {
        Err(e) if orca.is_some() => {
            println!("{Y}! no se pudo usar Orca ({e:#}); sigo con procesos en segundo plano{X}");
            lote::lanzar(repo, &exe, tareas, tickets, &roles.to_args(), desde, None)?
        }
        other => other?,
    };
    let orca = if lanzadas.iter().any(|t| t.donde.starts_with("terminal")) { orca } else { None };
    println!("\n{B}{} tarea(s) en paralelo{X}", lanzadas.len());
    for t in &lanzadas {
        println!("  → {}  {D}{}{X}", t.texto, t.donde);
    }
    // Tope generoso: cada intento son hasta 3 pasos de IA más checks y setup.
    let limite = std::time::Duration::from_secs(60 * cfg.timeout_min * (u64::from(max_attempts) * 4 + 2));
    lote::esperar(repo, &mut lanzadas, orca.as_deref(), limite, &mut |t| {
        let r = t.fin.as_ref().unwrap();
        let mark = if r.approved { format!("{G}✓{X}") } else { format!("{R}✗{X}") };
        println!("{mark} {}  {D}{}{X}", t.texto, r.reason);
    });
    let ok = lanzadas.iter().filter(|t| t.fin.as_ref().is_some_and(|r| r.approved)).count();
    println!("\n{B}{ok}/{} aprobada(s){X}", lanzadas.len());
    for t in &lanzadas {
        if let Some(id) = t.fin.as_ref().and_then(|r| r.id.as_ref()) {
            println!("  {D}granja informe {id}{X}");
        }
    }
    if ok < lanzadas.len() {
        std::process::exit(2);
    }
    Ok(())
}

fn runs(repo: &Path) -> Result<Vec<pipeline::Outcome>> {
    let dir = pipeline::reports_dir(repo)?;
    let mut out: Vec<pipeline::Outcome> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| std::fs::read_to_string(e.path().join("run.json")).ok())
        .filter_map(|t| serde_json::from_str(&t).ok())
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

fn list(repo: &Path) -> Result<()> {
    let all = runs(repo)?;
    if all.is_empty() {
        println!("{D}(sin ejecuciones){X}");
    }
    for o in all {
        let mark = if o.approved { format!("{G}✓{X}") } else { format!("{R}✗{X}") };
        let alive = if o.worktree.exists() { "" } else { " (descartada)" };
        println!("{mark} {:<48} {D}{} intento(s){alive}{X}\n   {}", o.id, o.attempts, o.task);
    }
    Ok(())
}

fn informe(repo: &Path, id: Option<String>) -> Result<()> {
    let all = runs(repo)?;
    let o = match id {
        Some(id) => all.into_iter().find(|o| o.id == id || o.id.starts_with(&id)),
        None => all.into_iter().last(),
    }
    .context("no hay esa ejecución (mira `granja list`)")?;
    print!("{}", std::fs::read_to_string(o.dir.join("informe.md"))?);
    Ok(())
}

fn descartar(repo: &Path, id: &str) -> Result<()> {
    let o = runs(repo)?
        .into_iter()
        .find(|o| o.id == id || o.id.starts_with(id))
        .context("no hay esa ejecución (mira `granja list`)")?;
    git::worktree_remove(repo, &o.worktree)?;
    match git::branch_delete(repo, &o.branch) {
        Ok(()) => println!("{G}✓{X} descartada {} (rama y carpeta de trabajo; el informe se conserva)", o.id),
        Err(e) => println!("{Y}!{X} carpeta borrada; la rama no: {e}"),
    }
    Ok(())
}
