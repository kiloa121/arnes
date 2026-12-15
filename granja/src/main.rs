use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use granja::config::{self, Config, Role, Roles};
use granja::pipeline::{self, Kind, RunOptions, Step};
use granja::report::{fmt_secs, fmt_tokens};
use granja::{git, process};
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
        #[arg(required = true, num_args = 1..)]
        tarea: Vec<String>,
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
    },
    /// Lista las ejecuciones anteriores de este repo
    List,
    /// Muestra el informe de una ejecución (la última si no se indica)
    Informe { id: Option<String> },
    /// Borra la rama y la carpeta de trabajo de una ejecución
    Descartar { id: String },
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
        Cmd::Run { tarea, implementa, qa, revisa, sin_qa, sin_revision, intentos } => {
            let (cfg, _) = config::load(&repo)?;
            let mut roles = cfg.roles.clone();
            if let Some(r) = implementa {
                roles.implement = Some(Role::parse(&r));
            }
            if let Some(r) = qa {
                roles.qa = Some(Role::parse(&r));
            }
            if let Some(r) = revisa {
                roles.review = Some(Role::parse(&r));
            }
            if sin_qa {
                roles.qa = None;
            }
            if sin_revision {
                roles.review = None;
            }
            run(
                &repo,
                &cfg,
                RunOptions { task: tarea.join(" "), roles, max_attempts: intentos.unwrap_or(cfg.max_attempts) },
            )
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
    let roles = Roles {
        implement: pick(&["claude", "opencode", "codex", "cursor", "copilot"]),
        qa: pick(&["copilot", "opencode", "claude"]),
        review: pick(&["opencode", "codex", "claude", "copilot"]),
    };
    let cfg = Config { setup, checks, roles, ..Default::default() };
    let body = toml::to_string_pretty(&cfg)?;
    let header = "# Granja de software (arnes). Roles: agente = claude | opencode | copilot | cursor | codex\n\
                  # y opcionalmente model = \"…\". Puedes definir agentes nuevos en [agents.<nombre>].\n\
                  # checks = verificación sin IA (tests, build, lint); setup = se ejecuta al crear la rama aislada.\n\n";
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

fn run(repo: &Path, cfg: &Config, opts: RunOptions) -> Result<()> {
    println!("{B}granja{X} · {}", opts.task);
    print_roles(&opts.roles);
    if git::has_uncommitted(repo)? {
        println!("{Y}! hay cambios sin commit: la granja parte de {} y no los verá{X}", git::current_branch(repo)?);
    }
    println!();
    let mut progress = |s: &Step, done: bool| {
        let tag = if s.attempt == 0 { "   ".to_string() } else { format!("[{}]", s.attempt) };
        if !done {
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
    if !out.approved {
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
