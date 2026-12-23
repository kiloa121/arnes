//! Ciclo completo con una IA falsa (script de Node): sin red ni tokens.

use granja::config::{AgentSpec, Config, OutputFormat, PromptMode, Role, Roles};
use granja::git;
use granja::pipeline::{self, Kind, RunOptions};
use std::path::{Path, PathBuf};
use std::process::Command;

/// IA falsa: lee el prompt del archivo y actúa según el rol.
const FAKE_AGENT: &str = r#"
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
const prompt = readFileSync(process.argv[2], "utf8");
const mode = process.env.FAKE_MODE || "normal";
if (prompt.includes("IMPLEMENTADOR")) {
  if (mode === "nada") { console.log("no hice nada"); process.exit(0); }
  writeFileSync("hola.txt", prompt.includes("Intento 2") ? "v2" : "v1");
  console.log("cambié hola.txt");
} else if (prompt.includes("Eres QA")) {
  mkdirSync("tests", { recursive: true });
  writeFileSync("tests/hola.test.txt", "test de QA");
  console.log("probé todo\nVEREDICTO: OK");
} else if (prompt.includes("REVISOR")) {
  if (mode === "mudo") process.exit(0);
  const v = readFileSync("hola.txt", "utf8");
  writeFileSync("hola.txt", "el revisor no debería tocar esto");
  if (mode === "exigente" || v !== "v2") console.log("VEREDICTO: CAMBIOS: 1) hola.txt debe decir v2");
  else console.log("todo bien\nVEREDICTO: APROBADO");
}
"#;

fn sh(cwd: &Path, args: &[&str]) {
    let ok = Command::new("git").args(args).current_dir(cwd).status().unwrap().success();
    assert!(ok, "git {args:?}");
}

fn setup() -> (PathBuf, Config) {
    let base = std::env::temp_dir().join(format!("granja-it-{}-{}", std::process::id(), rand_suffix()));
    let repo = base.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    // SAFETY: único hilo que toca el entorno en este binario de test, antes de lanzar procesos.
    unsafe { std::env::set_var("GRANJA_HOME", base.join("home")) };
    sh(&repo, &["init", "-q", "-b", "main"]);
    sh(&repo, &["config", "user.email", "t@t"]);
    sh(&repo, &["config", "user.name", "t"]);
    std::fs::write(repo.join("README.md"), "repo de prueba\n").unwrap();
    std::fs::write(
        repo.join("check.mjs"),
        "import { existsSync } from 'node:fs'; process.exit(existsSync('hola.txt') ? 0 : 1);\n",
    )
    .unwrap();
    // La preparación genera un lockfile (como `npm install`): no debe entrar en el cambio.
    std::fs::write(
        repo.join("setup.mjs"),
        "import { writeFileSync } from 'node:fs'; writeFileSync('generado.lock', 'x');
",
    )
    .unwrap();
    sh(&repo, &["add", "."]);
    sh(&repo, &["commit", "-q", "-m", "init"]);

    let script = base.join("fake-agent.mjs");
    std::fs::write(&script, FAKE_AGENT).unwrap();
    let mut cfg = Config {
        setup: vec!["node setup.mjs".into()],
        checks: vec!["node check.mjs".into()],
        max_attempts: 3,
        timeout_min: 2,
        ..Default::default()
    };
    cfg.agents.insert(
        "fake".into(),
        AgentSpec {
            command: "node".into(),
            args: vec![script.to_string_lossy().into(), "{prompt_file}".into()],
            prompt: PromptMode::File,
            model_args: vec![],
            output: OutputFormat::Text,
        },
    );
    (repo, cfg)
}

fn rand_suffix() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
}

fn roles() -> Roles {
    let r = || Some(Role { agent: "fake".into(), model: None });
    Roles { implement: r(), qa: r(), review: r() }
}

fn run(repo: &Path, cfg: &Config, task: &str) -> pipeline::Outcome {
    let opts =
        RunOptions { task: task.into(), roles: roles(), max_attempts: cfg.max_attempts, worktree: None, from: None };
    pipeline::run(repo, cfg, &opts, &mut |_, _| {}).unwrap()
}

#[test]
fn ciclo_completo() {
    let (repo, cfg) = setup();

    // 1. El revisor pide cambios en el intento 1; el implementador corrige en el 2.
    let out = run(&repo, &cfg, "Crear hola.txt con v2");
    assert!(out.approved, "{}", out.reason);
    assert_eq!(out.attempts, 2);
    let kinds: Vec<Kind> = out.steps.iter().filter(|s| s.attempt == 1).map(|s| s.kind).collect();
    assert_eq!(kinds, [Kind::Implement, Kind::Checks, Kind::Qa, Kind::Checks, Kind::Review]);
    assert_eq!(
        std::fs::read_to_string(out.worktree.join("hola.txt")).unwrap(),
        "v2",
        "lo que tocó el revisor se descarta"
    );
    assert!(out.worktree.join("tests/hola.test.txt").exists(), "los tests de QA quedan en la rama");
    assert!(!repo.join("hola.txt").exists(), "la rama del usuario no se toca");
    let log = git::git(&repo, &["log", "--oneline", &out.branch]).unwrap();
    assert!(log.contains("intento 2") && log.contains("tests de QA"), "{log}");
    assert!(
        !git::git(&repo, &["show", "--stat", &out.branch]).unwrap().contains(".granja"),
        "los prompts no entran en los commits"
    );
    let changed = git::git(&repo, &["diff", "--name-only", &out.base, &out.branch]).unwrap();
    assert!(!changed.contains("generado.lock"), "lo que genera la preparación no entra en el cambio: {changed}");
    assert!(out.dir.join("informe.md").exists() && out.dir.join("run.json").exists());
    let report = std::fs::read_to_string(out.dir.join("informe.md")).unwrap();
    assert!(report.contains("✅ aprobado") && report.contains("git merge --no-ff"));

    // 2. Revisor que nunca aprueba: se rinde al llegar al tope, con el motivo.
    unsafe { std::env::set_var("FAKE_MODE", "exigente") };
    let cfg2 = Config { max_attempts: 2, ..cfg.clone() };
    let out = run(&repo, &cfg2, "Tarea imposible");
    assert!(!out.approved);
    assert_eq!(out.attempts, 2);
    assert!(out.reason.contains("hola.txt debe decir v2"), "{}", out.reason);

    // 3. Implementador que no cambia nada: se detiene enseguida.
    unsafe { std::env::set_var("FAKE_MODE", "nada") };
    let out = run(&repo, &cfg, "No hagas nada");
    assert!(!out.approved);
    assert!(out.reason.contains("no cambió ningún archivo"));

    // 3b. Revisor que no responde (p. ej. sin cuota): no se reintenta gastando tokens.
    unsafe { std::env::set_var("FAKE_MODE", "mudo") };
    let out = run(&repo, &cfg, "Crear hola.txt");
    assert!(!out.approved);
    assert_eq!(out.attempts, 1, "{}", out.reason);
    assert!(out.reason.contains("no respondió") && out.reason.contains(&out.branch), "{}", out.reason);
    unsafe { std::env::remove_var("FAKE_MODE") };

    // 3c. Por defecto una sola IA: aprueban los checks, sin QA ni revisión.
    let solo = Roles { implement: Some(Role { agent: "fake".into(), model: None }), qa: None, review: None };
    let opts = RunOptions { task: "Crear hola.txt".into(), roles: solo, max_attempts: 3, worktree: None, from: None };
    let out = pipeline::run(&repo, &cfg, &opts, &mut |_, _| {}).unwrap();
    assert!(out.approved, "{}", out.reason);
    let kinds: Vec<Kind> = out.steps.iter().map(|s| s.kind).collect();
    assert_eq!(kinds, [Kind::Setup, Kind::Implement, Kind::Checks]);

    // 4. Descartar limpia rama y carpeta.
    git::worktree_remove(&repo, &out.worktree).unwrap();
    git::branch_delete(&repo, &out.branch).unwrap();
    assert!(!out.worktree.exists());
    assert!(git::branch_delete(&repo, "main").is_err(), "nunca borra ramas que no son de la granja");
}

#[test]
fn retoma_la_carpeta_que_preparo_paralelo() {
    let (repo, cfg) = setup();
    let p = pipeline::prepare(&repo, "Crear hola.txt", None).unwrap();
    let opts = RunOptions {
        task: "Crear hola.txt".into(),
        roles: roles(),
        max_attempts: cfg.max_attempts,
        worktree: Some(p.worktree.clone()),
        from: None,
    };
    let out = pipeline::run(&repo, &cfg, &opts, &mut |_, _| {}).unwrap();
    assert_eq!((out.id.as_str(), out.branch.as_str()), (p.id.as_str(), p.branch.as_str()));
    assert_eq!(out.worktree, p.worktree, "trabaja en la carpeta que ya mostraba Orca, no crea otra");
    // Una carpeta que no es de la granja (el propio repo, en main) no se adopta.
    assert!(pipeline::adopt(&repo, &repo).is_err());
}

#[test]
fn un_rechazo_corrige_sobre_la_rama_anterior() {
    let (repo, _cfg) = setup();
    let antes = pipeline::prepare(&repo, "Entrega rechazada", None).unwrap();
    std::fs::write(antes.worktree.join("hola.txt"), "v1").unwrap();
    sh(&antes.worktree, &["add", "."]);
    sh(&antes.worktree, &["commit", "-q", "-m", "v1"]);
    let tip = git::head(&antes.worktree).unwrap();

    let p = pipeline::prepare(&repo, "Corregir hola.txt", Some(&antes.branch)).unwrap();
    assert_eq!(p.base, tip, "parte de lo ya entregado, y la revisión ve solo la corrección");
    assert!(p.worktree.join("hola.txt").exists());
    assert!(pipeline::prepare(&repo, "x", Some("main")).is_err(), "solo ramas de la granja");
    assert!(pipeline::prepare(&repo, "x", Some("granja/no-existe")).is_err());
}
