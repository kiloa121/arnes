//! El ciclo de la granja:
//!
//!   rama aislada → [implementa → checks → QA → checks → revisa] × intentos → informe
//!
//! Ahorro de tokens:
//!  - los checks (tests/build/lint) son comandos, no IA;
//!  - al implementador solo vuelve el final del error o la lista del revisor;
//!  - el revisor recibe el diff (cortado), no el repo;
//!  - se corta al primer éxito, con tope de intentos y de gasto.

use crate::agent::{self, AgentRun};
use crate::config::{Config, Role};
use crate::git;
use crate::process;
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Setup,
    Implement,
    Checks,
    Qa,
    Review,
    Audit,
    /// El guion de QA ejecutado en el navegador de Orca (sin IA).
    Flow,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Kind::Setup => "preparar",
            Kind::Implement => "implementa",
            Kind::Checks => "verifica",
            Kind::Qa => "QA",
            Kind::Review => "revisa",
            Kind::Audit => "audita",
            Kind::Flow => "flujo",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Step {
    pub attempt: u32,
    pub kind: Kind,
    pub who: String,
    pub ok: bool,
    pub detail: String,
    pub seconds: u64,
    pub tokens: u64,
    pub estimated: bool,
    pub cost_usd: Option<f64>,
    pub log: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Outcome {
    pub id: String,
    pub task: String,
    pub branch: String,
    pub base: String,
    pub worktree: PathBuf,
    pub approved: bool,
    pub reason: String,
    pub attempts: u32,
    pub steps: Vec<Step>,
    pub dir: PathBuf,
}

impl Outcome {
    pub fn tokens(&self) -> (u64, bool) {
        let t = self.steps.iter().map(|s| s.tokens).sum();
        (t, self.steps.iter().any(|s| s.estimated && s.tokens > 0))
    }
    pub fn cost(&self) -> f64 {
        self.steps.iter().filter_map(|s| s.cost_usd).sum()
    }
}

/// Veredicto que las IAs de QA y revisión deben escribir en su última línea.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Pass,
    Fail(String),
    Missing,
}

pub fn parse_verdict(text: &str) -> Verdict {
    for line in text.lines().rev() {
        let l = line.trim().trim_matches(|c| c == '*' || c == '`' || c == '>').trim();
        let Some(rest) = l.strip_prefix("VEREDICTO:").or_else(|| l.strip_prefix("Veredicto:")) else { continue };
        let rest = rest.trim();
        let up = rest.to_uppercase();
        if up.starts_with("OK") || up.starts_with("APROBADO") {
            return Verdict::Pass;
        }
        let reason = rest.split_once(':').map(|(_, r)| r.trim()).unwrap_or(rest).to_string();
        return Verdict::Fail(if reason.is_empty() { rest.to_string() } else { reason });
    }
    Verdict::Missing
}

pub fn slug(s: &str) -> String {
    let mut out = String::new();
    for c in s.to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'ä' => 'a',
            'é' | 'è' | 'ë' => 'e',
            'í' | 'ì' | 'ï' => 'i',
            'ó' | 'ò' | 'ö' => 'o',
            'ú' | 'ù' | 'ü' => 'u',
            'ñ' => 'n',
            c => c,
        };
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').chars().take(40).collect::<String>().trim_end_matches('-').to_string()
}

// ---------- prompts ----------

fn checks_line(cfg: &Config) -> String {
    if cfg.checks.is_empty() {
        "los tests del proyecto".into()
    } else {
        cfg.checks.iter().map(|c| format!("`{c}`")).collect::<Vec<_>>().join(", ")
    }
}

pub fn implement_prompt(cfg: &Config, task: &str, attempt: u32, feedback: Option<&str>) -> String {
    let mut p = format!(
        "Eres el IMPLEMENTADOR de una granja de software. Trabajas en una rama aislada (git worktree).\n\
         No hagas commit, push, merge ni cambies de rama: la granja lo gestiona.\n\n\
         ## Tarea\n{task}\n\n"
    );
    if let Some(fb) = feedback {
        p += &format!(
            "## Intento {attempt}: corrige esto\nEl intento anterior no pasó. Corrige SOLO lo siguiente, sin rehacer lo que ya está bien:\n\n{fb}\n\n"
        );
    }
    p += &format!(
        "## Reglas\n\
         - Sigue AGENTS.md (incluida su sección de Calidad) y las convenciones del repo. Cambios mínimos y enfocados.\n\
         - Antes de escribir, busca lo que ya existe y reutilízalo; no dupliques código.\n\
         - Usa las skills `buenas-practicas` (diseño y guía de la tecnología del repo) y, si tocas entradas, \
         autenticación, datos personales o red, `seguridad`.\n\
         - Si hay un error, busca la causa raíz; no lo silencies ni desactives tests.\n\
         - Antes de terminar ejecuta {} y deja todo pasando.\n\n\
         ## Autorrevisión antes de terminar\n\
         Relee tu diff como un revisor exigente y corrige lo que falle:\n\
         - Diseño: ¿cada pieza tiene una responsabilidad?, ¿mezcla capas (negocio en la interfaz o el controlador)?\n\
         - Seguridad: ¿confía en datos de fuera sin validar?, ¿hay secretos, SQL armado con texto, autorización solo en el cliente?\n\
         - Duplicación: ¿reimplementa algo que ya existe en el repo?\n\
         - Datos: ¿cambios de esquema sin migración?, ¿consultas sin índice o N+1?\n\
         - Tests: ¿cubren el caso normal, los bordes y los errores?\n\n\
         Responde al final con un resumen de máximo 3 líneas de lo que cambiaste.\n",
        checks_line(cfg)
    );
    p
}

pub fn qa_prompt(cfg: &Config, task: &str, stat: &str, orca: bool) -> String {
    let navegador = if orca {
        format!(
            "5. Si la tarea cambia una interfaz web, NO abras un navegador: escribe el guion `{}` con el flujo \
             que haría una persona y la granja lo ejecutará en el navegador de Orca, con una captura por paso. \
             Formato: {{\"arrancar\": \"comando que levanta la app (o vacío si ya corre)\", \"url\": \"http://localhost:<puerto>\", \
             \"pasos\": [{{\"hacer\": \"ir|clic|escribir|tecla|ver\", \"nota\": \"qué se ve\", \"en\": \"ruta, selector CSS, \
             xpath=//… o texto a ver\", \"valor\": \"texto o tecla\"}}]}}. Prueba el flujo de punta a punta: hacer tal \
             y tal cosa y que al final se cree o se vea lo esperado (termina con un paso `ver`). Saca los selectores del \
             código. Si el guion ya existe, ajústalo solo si la tarea lo exige. El diseño no lo juzgas tú: lo revisa el usuario.\n",
            crate::flujo::FLUJO
        )
    } else {
        "5. Si el cambio afecta una interfaz web y tienes el navegador `obscura` (MCP), compruébala de verdad: \
         levanta el servidor de desarrollo si hace falta, revisa la página y apaga el servidor al terminar.\n"
            .to_string()
    };
    format!(
        "Eres QA en una granja de software. Otra IA implementó esta tarea en la rama actual.\n\n\
         ## Tarea\n{task}\n\n## Archivos cambiados\n{stat}\n\n\
         ## Qué hacer\n\
         1. Comprueba que la tarea está cumplida de verdad (lee el código cambiado).\n\
         2. Escribe o ajusta tests que cubran el cambio: caso normal, bordes y errores. Sigue el estilo de tests del repo.\n\
         3. No cambies la lógica de producción. Si encuentras un bug, NO lo arregles: repórtalo.\n\
         4. Ejecuta {}.\n\
         {navegador}\
         6. No hagas commit ni push.\n\n\
         Termina con UNA línea exacta, sin nada después:\n\
         VEREDICTO: OK\n\
         o bien\n\
         VEREDICTO: FALLA: <qué falla, dónde y cómo reproducirlo, en una línea>\n",
        checks_line(cfg)
    )
}

pub fn review_prompt(task: &str, diff: &str, audit: Option<&str>) -> String {
    let audit = audit
        .map(|a| {
            format!(
                "## Auditoría de dependencias\n\
                 Salida de la auditoría del repo. Solo cuenta lo que esta tarea añadió o actualizó \
                 (compáralo con el diff); lo heredado no es motivo para pedir cambios.\n```\n{a}\n```\n\n"
            )
        })
        .unwrap_or_default();
    format!(
        "Eres REVISOR de código en una granja de software. NO modifiques archivos ni ejecutes comandos que cambien nada.\n\
         Revisa con el estándar de AGENTS.md (sección Calidad) y las skills `buenas-practicas` y `seguridad`.\n\n\
         ## Tarea que se implementó\n{task}\n\n\
         ## Revisa el diff de abajo buscando\n\
         - Corrección: bugs, casos no cubiertos y que la tarea esté completa.\n\
         - Diseño: una responsabilidad por pieza, capas separadas (sin negocio en interfaz ni controladores), \
         dependencias inyectadas, abstracciones justificadas (ni de más ni de menos).\n\
         - Seguridad: validación de entradas, autorización en el servidor, secretos, inyección (SQL, comandos, HTML), \
         datos personales en logs.\n\
         - Duplicación: código que ya existe en el repo y respeto de sus convenciones.\n\
         - Datos: migraciones para cambios de esquema, consultas parametrizadas, índices, N+1, transacciones.\n\
         - Tests: que cubran el comportamiento nuevo, los bordes y los errores.\n\
         Ignora gustos de estilo menores. Si algo no está claro en el diff, puedes leer archivos del repo.\n\n\
         {audit}\
         Termina con UNA línea exacta, sin nada después:\n\
         VEREDICTO: APROBADO\n\
         o bien\n\
         VEREDICTO: CAMBIOS: <1) … ; 2) … — concretos, con archivo y qué cambiar>\n\n\
         ## Diff\n```diff\n{diff}\n```\n"
    )
}

// ---------- ejecución ----------

pub struct RunOptions {
    pub task: String,
    pub roles: crate::config::Roles,
    pub max_attempts: u32,
    /// Carpeta de trabajo ya creada con [`prepare`] (la usa `paralelo` para abrirla en Orca antes de empezar).
    pub worktree: Option<PathBuf>,
    /// Rama de la granja de la que partir (un rechazo del usuario corrige sobre lo ya hecho, no desde cero).
    pub from: Option<String>,
}

/// Carpeta de trabajo aislada de una ejecución.
pub struct Prepared {
    pub id: String,
    pub branch: String,
    pub base: String,
    pub worktree: PathBuf,
}

/// Crea la rama `granja/<id>` y su carpeta de trabajo, partiendo del HEAD del repo o de otra rama de la granja
/// (`from`: al rechazar una entrega se corrige sobre ella; la revisión ve solo la corrección).
pub fn prepare(repo: &Path, task: &str, from: Option<&str>) -> Result<Prepared> {
    let repo_name = repo.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "repo".into());
    let id = format!("{}-{}", now_id(), slug(task));
    let branch = format!("granja/{id}");
    let base = match from {
        Some(b) if b.starts_with("granja/") => git::git(repo, &["rev-parse", "--verify", &format!("{b}^{{commit}}")])
            .with_context(|| format!("no existe la rama {b} de la que partir"))?,
        Some(b) => bail!("solo se puede partir de una rama de la granja (granja/…), no de {b}"),
        None => git::head(repo)?,
    };
    let worktree = worktrees_dir().join(&repo_name).join(&id);
    git::worktree_add(repo, &worktree, &branch, &base)?;
    Ok(Prepared { id, branch, base, worktree })
}

/// Retoma una carpeta creada con [`prepare`]: tiene que ser de este repo y estar en una rama de la granja.
pub fn adopt(repo: &Path, worktree: &Path) -> Result<Prepared> {
    let same_repo = git::common_dir(worktree).ok().and_then(|d| d.canonicalize().ok())
        == git::common_dir(repo).ok().and_then(|d| d.canonicalize().ok());
    let branch = git::current_branch(worktree).unwrap_or_default();
    if !same_repo || !branch.starts_with("granja/") {
        bail!("{} no es una carpeta de trabajo de la granja de este repo", worktree.display());
    }
    let id = branch.trim_start_matches("granja/").to_string();
    Ok(Prepared { id, branch, base: git::head(worktree)?, worktree: worktree.to_path_buf() })
}

fn now_id() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("{secs:x}")
}

pub fn reports_dir(repo: &Path) -> Result<PathBuf> {
    Ok(git::common_dir(repo)?.join("granja"))
}

/// Carpetas de trabajo aisladas: `~/.granja/worktrees` (o `$GRANJA_HOME/worktrees`).
pub fn worktrees_dir() -> PathBuf {
    std::env::var_os("GRANJA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::config::home_dir().join(".granja"))
        .join("worktrees")
}

/// Callback para mostrar el progreso (la CLI imprime; los tests no).
pub type Progress<'a> = &'a mut dyn FnMut(&Step, bool);

pub fn run(repo: &Path, cfg: &Config, opts: &RunOptions, progress: Progress) -> Result<Outcome> {
    let implement = opts
        .roles
        .implement
        .clone()
        .context("falta el rol `implement` (configúralo en .arnes/granja.toml o con --implementa)")?;
    for r in [Some(&implement), opts.roles.qa.as_ref(), opts.roles.review.as_ref()].into_iter().flatten() {
        cfg.agent(&r.agent)?;
    }

    let Prepared { id, branch, base, worktree } = match &opts.worktree {
        Some(w) => adopt(repo, w)?,
        None => prepare(repo, &opts.task, opts.from.as_deref())?,
    };
    let dir = reports_dir(repo)?.join(&id);
    std::fs::create_dir_all(&dir)?;

    let mut out = Outcome {
        id: id.clone(),
        task: opts.task.clone(),
        branch,
        base: base.clone(),
        worktree: worktree.clone(),
        approved: false,
        reason: String::new(),
        attempts: 0,
        steps: vec![],
        dir: dir.clone(),
    };
    let timeout = Duration::from_secs(cfg.timeout_min * 60);
    // Con Orca, QA deja un guion y la granja lo prueba en el navegador del worktree.
    let orca = opts.roles.qa.as_ref().and_then(|_| crate::lote::orca());

    // Preparación (dependencias) una sola vez.
    for (i, cmd) in cfg.setup.iter().enumerate() {
        let log = dir.join(format!("0-setup-{i}.log"));
        progress(&placeholder(0, Kind::Setup, cmd, &log), false);
        let o = process::run(process::shell(cmd), &worktree, None, &log, timeout)?;
        let step = Step {
            attempt: 0,
            kind: Kind::Setup,
            who: cmd.clone(),
            ok: o.ok(),
            detail: if o.ok() { String::new() } else { process::tail(&o.text, 1500) },
            seconds: o.duration.as_secs(),
            tokens: 0,
            estimated: false,
            cost_usd: None,
            log: log.display().to_string(),
        };
        progress(&step, true);
        let ok = step.ok;
        out.steps.push(step);
        if !ok {
            out.reason = format!("falló la preparación `{cmd}`");
            return finish(out);
        }
    }

    // Lo que generó la preparación (lockfiles, artefactos) no es parte del cambio.
    let excl = git::changed_paths(&worktree)?;
    // Los checks del repo más el del jardín de arnes (malas hierbas nuevas respecto a la base).
    let mut checks = cfg.checks.clone();
    checks.extend(crate::config::jardin_check(&worktree, &base));
    let mut feedback: Option<String> = None;
    for attempt in 1..=opts.max_attempts {
        out.attempts = attempt;

        // 1. Implementar
        let prompt = implement_prompt(cfg, &opts.task, attempt, feedback.as_deref());
        let step = agent_step(cfg, &implement, Kind::Implement, attempt, &prompt, &worktree, &dir, timeout, progress)?;
        let impl_ok = step.ok;
        out.steps.push(step);
        if !impl_ok {
            feedback = Some("La ejecución anterior terminó con error o se agotó el tiempo. Revisa el estado del código y termina la tarea.".into());
            if over_budget(cfg, &out) {
                break;
            }
            continue;
        }
        match git::commit_all(&worktree, &format!("granja: intento {attempt} — implementación"), &excl) {
            Ok(false) if attempt == 1 => {
                out.reason = "el implementador no cambió ningún archivo".into();
                return finish(out);
            }
            Err(e) => {
                feedback = Some(format!("El commit falló (probablemente un hook del repo):\n{e}"));
                continue;
            }
            _ => {}
        }

        // 2. Verificación determinista (gratis)
        if let Some(fb) = run_checks(cfg, &checks, attempt, "a", &worktree, &dir, timeout, &mut out, progress)? {
            feedback = Some(fb);
            continue;
        }
        // 2b. Auditoría de dependencias: informa al revisor, nunca bloquea.
        let audit =
            if cfg.audit { run_audit(cfg, attempt, &worktree, &dir, timeout, &mut out, progress)? } else { None };

        // 3. QA
        if let Some(qa) = &opts.roles.qa {
            let stat = git::diff_stat(&worktree, &base, &excl)?;
            let step = agent_step(
                cfg,
                qa,
                Kind::Qa,
                attempt,
                &qa_prompt(cfg, &opts.task, &stat, orca.is_some()),
                &worktree,
                &dir,
                timeout,
                progress,
            )?;
            let verdict = parse_verdict(&step_text(&dir, &step));
            out.steps.push(step);
            let _ = git::commit_all(&worktree, &format!("granja: intento {attempt} — tests de QA"), &excl);
            // Los tests que añadió QA también tienen que pasar.
            if let Some(fb) = run_checks(cfg, &checks, attempt, "b", &worktree, &dir, timeout, &mut out, progress)? {
                feedback = Some(fb);
                continue;
            }
            if let Verdict::Fail(why) = verdict {
                feedback = Some(format!("QA encontró este problema:\n{why}"));
                if over_budget(cfg, &out) {
                    break;
                }
                continue;
            }
            // 3b. El flujo del guion de QA, en el navegador de Orca de esta carpeta (sin IA).
            if let Some(orca) = &orca
                && let Some(fb) = run_flow(orca, attempt, &worktree, &dir, &mut out, progress)
            {
                feedback = Some(fb);
                if over_budget(cfg, &out) {
                    break;
                }
                continue;
            }
        }

        // 4. Revisión
        if let Some(rv) = &opts.roles.review {
            let diff = process::head(&git::diff(&worktree, &base, &excl)?, cfg.max_diff_chars);
            let step = agent_step(
                cfg,
                rv,
                Kind::Review,
                attempt,
                &review_prompt(&opts.task, &diff, audit.as_deref()),
                &worktree,
                &dir,
                timeout,
                progress,
            )?;
            let verdict = parse_verdict(&step_text(&dir, &step));
            out.steps.push(step);
            // El revisor no debe tocar archivos: si lo hizo, se descarta.
            let _ = git::git(&worktree, &["checkout", "--", "."]);
            match verdict {
                Verdict::Pass => {}
                Verdict::Fail(why) => {
                    feedback = Some(format!("El revisor pidió estos cambios:\n{why}"));
                    if over_budget(cfg, &out) {
                        break;
                    }
                    continue;
                }
                // Sin respuesta (cuota agotada, error del CLI…): reintentar al implementador no lo
                // arregla y gasta tokens. Se para y se deja la rama, que ya pasó los checks.
                Verdict::Missing => {
                    out.reason = format!(
                        "la IA revisora ({}) no respondió (¿sin cuota?); los checks pasaron: revise la rama {} usted",
                        rv.label(),
                        out.branch
                    );
                    return finish(out);
                }
            }
        }

        out.approved = true;
        out.reason = format!("aprobado en el intento {attempt}");
        return finish(out);
    }

    if out.reason.is_empty() {
        out.reason = if over_budget(cfg, &out) {
            format!("se alcanzó el tope de gasto ({:.2} USD)", cfg.max_cost_usd.unwrap_or(0.0))
        } else {
            format!("no se aprobó tras {} intento(s); último problema:\n{}", out.attempts, feedback.unwrap_or_default())
        };
    }
    finish(out)
}

fn over_budget(cfg: &Config, out: &Outcome) -> bool {
    cfg.max_cost_usd.is_some_and(|max| out.cost() >= max)
}

/// Paso que empieza: lleva ya su log para que la interfaz pueda seguirlo en vivo.
/// Ejecuta el guion `.granja/flujo.json` (si QA lo escribió) en el navegador de Orca, con una captura
/// por paso y la evidencia en `<intento>-flujo.json`. Devuelve qué falló para quien programa.
fn run_flow(orca: &Path, attempt: u32, wt: &Path, dir: &Path, out: &mut Outcome, progress: Progress) -> Option<String> {
    let log = dir.join(format!("{attempt}-flujo.log"));
    let mut step = placeholder(attempt, Kind::Flow, "navegador de Orca", &log);
    let flujo = match crate::flujo::leer(wt) {
        Ok(None) => return None,
        Ok(Some(f)) => f,
        Err(e) => {
            // Un guion mal escrito es fallo de QA, no de quien programa: se anota y no bloquea.
            step.ok = false;
            step.detail = format!("{e:#}");
            progress(&step, true);
            out.steps.push(step);
            return None;
        }
    };
    progress(&step, false);
    let start = Instant::now();
    let fallo = match crate::flujo::levantar(&flujo, wt, &log) {
        Err(e) => Some(format!("la app no arrancó para probarla: {e:#}")),
        Ok(_app) => {
            let mut nav = crate::flujo::Orca { exe: orca.to_path_buf(), worktree: wt.to_path_buf() };
            let ev = crate::flujo::ejecutar(&mut nav, &flujo, dir, &attempt.to_string());
            // Evidencia para la tarjeta de la interfaz (pasos y capturas).
            let file = dir.join(format!("{attempt}-flujo.json"));
            if let Err(e) = serde_json::to_string_pretty(&ev)
                .map_err(anyhow::Error::from)
                .and_then(|j| Ok(std::fs::write(&file, j)?))
            {
                eprintln!("! no se pudo guardar la evidencia del flujo en {}: {e:#}", file.display());
            }
            ev.fallo()
        }
    };
    step.ok = fallo.is_none();
    step.detail = fallo.clone().unwrap_or_default();
    step.seconds = start.elapsed().as_secs();
    progress(&step, true);
    out.steps.push(step);
    fallo.map(|f| format!("QA probó el flujo en el navegador: {f}"))
}

fn placeholder(attempt: u32, kind: Kind, who: &str, log: &Path) -> Step {
    Step {
        attempt,
        kind,
        who: who.into(),
        ok: true,
        detail: String::new(),
        seconds: 0,
        tokens: 0,
        estimated: false,
        cost_usd: None,
        log: log.display().to_string(),
    }
}

/// El texto completo de la IA se guarda junto al log; aquí se relee para el veredicto.
fn step_text(dir: &Path, step: &Step) -> String {
    std::fs::read_to_string(dir.join(format!("{}-{}.txt", step.attempt, step.kind.label()))).unwrap_or_default()
}

#[allow(clippy::too_many_arguments)]
fn agent_step(
    cfg: &Config,
    role: &Role,
    kind: Kind,
    attempt: u32,
    prompt: &str,
    wt: &Path,
    dir: &Path,
    timeout: Duration,
    progress: Progress,
) -> Result<Step> {
    let name = format!("{attempt}-{}", kind.label());
    let log = dir.join(format!("{name}.log"));
    progress(&placeholder(attempt, kind, &role.label(), &log), false);
    let run: AgentRun = agent::run(cfg.agent(&role.agent)?, role, prompt, wt, &name, &log, timeout)?;
    std::fs::write(dir.join(format!("{name}.txt")), &run.text)?;
    let detail = if run.timed_out {
        "se agotó el tiempo".to_string()
    } else if !run.ok {
        process::tail(&run.text, 800)
    } else {
        last_meaningful_line(&run.text)
    };
    let step = Step {
        attempt,
        kind,
        who: role.label(),
        ok: run.ok,
        detail,
        seconds: run.duration.as_secs(),
        tokens: run.tokens,
        estimated: run.estimated,
        cost_usd: run.cost_usd,
        log: log.display().to_string(),
    };
    progress(&step, true);
    Ok(step)
}

fn last_meaningful_line(text: &str) -> String {
    text.lines().rev().map(str::trim).find(|l| !l.is_empty()).map(|l| process::head(l, 200)).unwrap_or_default()
}

/// Corre los checks; devuelve `Some(feedback)` si alguno falla.
#[allow(clippy::too_many_arguments)]
fn run_checks(
    cfg: &Config,
    checks: &[String],
    attempt: u32,
    phase: &str,
    wt: &Path,
    dir: &Path,
    timeout: Duration,
    out: &mut Outcome,
    progress: Progress,
) -> Result<Option<String>> {
    for (i, cmd) in checks.iter().enumerate() {
        let log = dir.join(format!("{attempt}-checks{phase}-{i}.log"));
        progress(&placeholder(attempt, Kind::Checks, cmd, &log), false);
        let o = process::run(process::shell(cmd), wt, None, &log, timeout)?;
        let tail = process::tail(&o.text, cfg.max_feedback_chars);
        let step = Step {
            attempt,
            kind: Kind::Checks,
            who: cmd.clone(),
            ok: o.ok(),
            detail: if o.ok() { String::new() } else { last_meaningful_line(&tail) },
            seconds: o.duration.as_secs(),
            tokens: 0,
            estimated: false,
            cost_usd: None,
            log: log.display().to_string(),
        };
        progress(&step, true);
        out.steps.push(step);
        if !o.ok() {
            let why = if o.timed_out { "se agotó el tiempo".to_string() } else { format!("código {:?}", o.code) };
            return Ok(Some(format!("`{cmd}` falló ({why}). Final de la salida:\n```\n{tail}\n```")));
        }
    }
    Ok(None)
}

const AUDIT_TIMEOUT: Duration = Duration::from_secs(180);

/// Corre las auditorías que encajan con el repo. Devuelve la salida de las que encontraron algo
/// (para el revisor); su paso queda en el informe pero nunca genera correcciones ni corta el ciclo.
fn run_audit(
    cfg: &Config,
    attempt: u32,
    wt: &Path,
    dir: &Path,
    timeout: Duration,
    out: &mut Outcome,
    progress: Progress,
) -> Result<Option<String>> {
    let mut hallazgos = vec![];
    for (i, cmd) in crate::config::audit_commands(wt).iter().enumerate() {
        let log = dir.join(format!("{attempt}-audit-{i}.log"));
        progress(&placeholder(attempt, Kind::Audit, cmd, &log), false);
        // Corta: una auditoría sin red no debe frenar el ciclo como lo haría una IA.
        let o = process::run(process::shell(cmd), wt, None, &log, timeout.min(AUDIT_TIMEOUT))?;
        let tail = process::tail(&o.text, cfg.max_feedback_chars);
        let found = crate::config::audit_found(o.ok(), &o.text);
        let step = Step {
            attempt,
            kind: Kind::Audit,
            who: cmd.clone(),
            ok: !found,
            detail: if found { last_meaningful_line(&tail) } else { String::new() },
            seconds: o.duration.as_secs(),
            tokens: 0,
            estimated: false,
            cost_usd: None,
            log: log.display().to_string(),
        };
        progress(&step, true);
        out.steps.push(step);
        if found {
            hallazgos.push(format!("$ {cmd}\n{tail}"));
        }
    }
    Ok(if hallazgos.is_empty() { None } else { Some(hallazgos.join("\n\n")) })
}

fn finish(out: Outcome) -> Result<Outcome> {
    std::fs::write(out.dir.join("run.json"), serde_json::to_string_pretty(&out)?)?;
    std::fs::write(out.dir.join("informe.md"), crate::report::markdown(&out))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verdicts() {
        assert_eq!(parse_verdict("bla\nVEREDICTO: OK"), Verdict::Pass);
        assert_eq!(parse_verdict("**VEREDICTO: APROBADO**\n"), Verdict::Pass);
        assert_eq!(
            parse_verdict("x\nVEREDICTO: FALLA: el test de login rompe"),
            Verdict::Fail("el test de login rompe".into())
        );
        assert_eq!(
            parse_verdict("VEREDICTO: CAMBIOS: 1) validar email; 2) test"),
            Verdict::Fail("1) validar email; 2) test".into())
        );
        assert_eq!(parse_verdict("sin veredicto"), Verdict::Missing);
        // Gana la última línea (puede citar el formato antes).
        assert_eq!(parse_verdict("el formato es VEREDICTO: OK\nVEREDICTO: FALLA: x"), Verdict::Fail("x".into()));
    }

    #[test]
    fn slugs() {
        assert_eq!(slug("Agregar login con Google (OAuth)!"), "agregar-login-con-google-oauth");
        assert_eq!(slug("Añadir validación"), "anadir-validacion");
        assert!(slug(&"x".repeat(100)).len() <= 40);
    }

    #[test]
    fn prompts_carry_feedback_only_when_needed() {
        let cfg = Config { checks: vec!["npm test".into()], ..Default::default() };
        assert!(!implement_prompt(&cfg, "t", 1, None).contains("Intento"));
        let p = implement_prompt(&cfg, "t", 2, Some("falla X"));
        assert!(p.contains("Intento 2") && p.contains("falla X") && p.contains("`npm test`"));
        let qa = qa_prompt(&cfg, "t", "a.ts | 2 +", false);
        let qa_orca = qa_prompt(&cfg, "t", "a.ts | 2 +", true);
        assert!(
            qa_orca.contains(".granja/flujo.json")
                && !qa_orca.contains("obscura")
                && qa_orca.contains("lo revisa el usuario")
        );
        assert!(qa.contains("VEREDICTO: FALLA") && qa.contains("obscura") && qa.contains("6. No hagas commit"));
        assert!(review_prompt("t", "+x", None).contains("```diff\n+x"));
    }

    #[test]
    fn prompts_carry_the_quality_standard() {
        let p = implement_prompt(&Config::default(), "t", 1, None);
        assert!(p.contains("Autorrevisión"), "el implementador se autorrevisa");
        assert!(p.contains("`buenas-practicas`") && p.contains("`seguridad`"));
        let r = review_prompt("t", "+x", None);
        for area in ["Diseño", "Seguridad", "Duplicación", "Datos"] {
            assert!(r.contains(area), "el revisor revisa {area}");
        }
        assert!(!r.contains("Auditoría de dependencias"));
        let r = review_prompt("t", "+x", Some("lodash: prototype pollution"));
        assert!(r.contains("Auditoría de dependencias") && r.contains("lodash: prototype pollution"));
        assert!(r.contains("añadió o actualizó"), "solo cuenta lo que trajo la tarea");
    }
}
