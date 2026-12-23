//! Configuración de la granja.
//!
//! Se lee `~/.arnes/granja.toml` (global) y luego `<repo>/.arnes/granja.toml`;
//! lo del repo gana. Los agentes integrados (claude, opencode, copilot, cursor,
//! codex) se pueden sobrescribir o ampliar en `[agents.<nombre>]`.

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Cómo recibe el prompt cada CLI.
#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PromptMode {
    /// Por la entrada estándar.
    Stdin,
    /// Como argumento (`{prompt}`); solo para prompts de una línea.
    Arg,
    /// Se escribe en un archivo y se pasa su ruta (`{prompt_file}`). Lo más robusto en Windows.
    File,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum OutputFormat {
    Text,
    /// `claude -p --output-format stream-json --verbose`: un evento JSON por línea mientras trabaja
    /// (la interfaz lo sigue en vivo); el último (`type: result`) trae el texto, el costo y los tokens.
    ClaudeJson,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AgentSpec {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default = "default_prompt_mode")]
    pub prompt: PromptMode,
    /// Argumentos que se añaden solo si el rol define modelo (`{model}`).
    #[serde(default)]
    pub model_args: Vec<String>,
    #[serde(default = "default_output")]
    pub output: OutputFormat,
}

fn default_prompt_mode() -> PromptMode {
    PromptMode::File
}
fn default_output() -> OutputFormat {
    OutputFormat::Text
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct Role {
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

impl Role {
    /// `claude`, `claude:sonnet`, `opencode:opencode/deepseek-v4.1-flash-free`.
    pub fn parse(s: &str) -> Role {
        match s.split_once(':') {
            Some((a, m)) if !m.is_empty() => Role { agent: a.to_string(), model: Some(m.to_string()) },
            _ => Role { agent: s.trim_end_matches(':').to_string(), model: None },
        }
    }

    pub fn label(&self) -> String {
        match &self.model {
            Some(m) => format!("{} ({m})", self.agent),
            None => self.agent.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Roles {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implement: Option<Role>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qa: Option<Role>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<Role>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default)]
pub struct Config {
    /// Ciclos implementar → verificar → QA → revisar como máximo.
    pub max_attempts: u32,
    /// Tiempo máximo por paso de una IA.
    pub timeout_min: u64,
    /// Corte del diff que se manda al revisor (ahorro de tokens).
    pub max_diff_chars: usize,
    /// Corte de la salida de errores que se devuelve al implementador.
    pub max_feedback_chars: usize,
    /// Tope de gasto en USD por tarea (solo se mide de verdad en Claude).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_cost_usd: Option<f64>,
    /// Se ejecutan una vez al crear la rama aislada (p. ej. `npm ci`).
    pub setup: Vec<String>,
    /// Verificación determinista: tests, build, lint. No gasta tokens.
    pub checks: Vec<String>,
    /// Auditoría de dependencias tras los checks (solo informa al revisor; nunca bloquea).
    pub audit: bool,
    pub roles: Roles,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub agents: BTreeMap<String, AgentSpec>,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            max_attempts: 3,
            timeout_min: 20,
            max_diff_chars: 40_000,
            max_feedback_chars: 6_000,
            max_cost_usd: None,
            setup: vec![],
            checks: vec![],
            audit: true,
            roles: Roles::default(),
            agents: BTreeMap::new(),
        }
    }
}

fn spec(command: &str, args: &[&str], prompt: PromptMode, model_args: &[&str], output: OutputFormat) -> AgentSpec {
    AgentSpec {
        command: command.into(),
        args: args.iter().map(|s| s.to_string()).collect(),
        prompt,
        model_args: model_args.iter().map(|s| s.to_string()).collect(),
        output,
    }
}

/// Mensaje corto que se pasa a los CLI que leen el prompt desde un archivo.
pub const READ_FILE_MSG: &str = "Lee y sigue al pie de la letra las instrucciones del archivo {prompt_file}";

/// Agentes integrados (modo no interactivo de cada CLI).
pub fn builtin_agents() -> BTreeMap<String, AgentSpec> {
    use OutputFormat::*;
    use PromptMode::*;
    let mut m = BTreeMap::new();
    m.insert(
        "claude".into(),
        spec(
            "claude",
            &["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"],
            Stdin,
            &["--model", "{model}"],
            ClaudeJson,
        ),
    );
    m.insert(
        "opencode".into(),
        spec(
            "opencode",
            &["run", "--auto", "--archived", "-f", "{prompt_file}", "Sigue las instrucciones del archivo adjunto."],
            File,
            &["-m", "{model}"],
            Text,
        ),
    );
    m.insert(
        "copilot".into(),
        spec(
            "copilot",
            &["-p", READ_FILE_MSG, "-s", "--no-color", "--allow-all-tools", "--no-ask-user"],
            File,
            &["--model", "{model}"],
            Text,
        ),
    );
    m.insert(
        "cursor".into(),
        spec(
            "cursor-agent",
            &["-p", "--force", "--output-format", "text", READ_FILE_MSG],
            File,
            &["--model", "{model}"],
            Text,
        ),
    );
    m.insert("codex".into(), spec("codex", &["exec", "--full-auto", "-"], Stdin, &["-m", "{model}"], Text));
    m
}

pub fn arnes_home() -> PathBuf {
    if let Ok(h) = std::env::var("ARNES_HOME") {
        return PathBuf::from(h);
    }
    home_dir().join(".arnes")
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn repo_config_path(repo: &Path) -> PathBuf {
    repo.join(".arnes").join("granja.toml")
}

pub fn global_config_path() -> PathBuf {
    arnes_home().join("granja.toml")
}

/// Fusiona tablas TOML: lo de `over` gana; las subtablas se fusionan en profundidad.
fn merge(base: &mut toml::Value, over: toml::Value) {
    match (base, over) {
        (toml::Value::Table(b), toml::Value::Table(o)) => {
            for (k, v) in o {
                match b.get_mut(&k) {
                    Some(existing) if existing.is_table() && v.is_table() => merge(existing, v),
                    _ => {
                        b.insert(k, v);
                    }
                }
            }
        }
        (b, o) => *b = o,
    }
}

fn read_toml(path: &Path) -> Result<Option<toml::Value>> {
    if !path.exists() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(path).with_context(|| format!("no se pudo leer {}", path.display()))?;
    let v: toml::Value = toml::from_str(&text).with_context(|| format!("{}: TOML inválido", path.display()))?;
    Ok(Some(v))
}

/// Carga global + repo. Devuelve también qué archivos se usaron.
pub fn load(repo: &Path) -> Result<(Config, Vec<PathBuf>)> {
    let mut merged = toml::Value::Table(Default::default());
    let mut used = vec![];
    for p in [global_config_path(), repo_config_path(repo)] {
        if let Some(v) = read_toml(&p)? {
            merge(&mut merged, v);
            used.push(p);
        }
    }
    let mut cfg: Config = merged.try_into().context("configuración de la granja inválida")?;
    let mut agents = builtin_agents();
    agents.extend(std::mem::take(&mut cfg.agents));
    cfg.agents = agents;
    Ok((cfg, used))
}

impl Config {
    pub fn agent(&self, name: &str) -> Result<&AgentSpec> {
        match self.agents.get(name) {
            Some(a) => Ok(a),
            None => bail!(
                "agente desconocido: {name} (disponibles: {})",
                self.agents.keys().cloned().collect::<Vec<_>>().join(", ")
            ),
        }
    }
}

/// Auditorías de dependencias que encajan con el repo y cuya herramienta está disponible.
/// Se detectan en cada ejecución: así las reciben también los repos con un `granja.toml` antiguo.
pub fn audit_commands(repo: &Path) -> Vec<String> {
    let has = |f: &str| repo.join(f).exists();
    let installed = |cmd: &str, sub: &[&str]| {
        std::process::Command::new(cmd)
            .args(sub)
            .arg("--version")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };
    let mut out = vec![];
    if has("package-lock.json") {
        out.push("npm audit --audit-level=high".into());
    } else if has("pnpm-lock.yaml") {
        out.push("pnpm audit --audit-level high".into());
    }
    let names: Vec<String> = std::fs::read_dir(repo)
        .map(|it| it.flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    // Con .sln y .csproj a la vez `dotnet list` no sabe cuál usar: la solución manda.
    if let Some(sln) = names.iter().filter(|n| n.ends_with(".sln")).min() {
        out.push(format!("dotnet list \"{sln}\" package --vulnerable --include-transitive"));
    } else if names.iter().any(|n| n.ends_with(".csproj")) {
        out.push("dotnet list package --vulnerable --include-transitive".into());
    }
    if has("Cargo.lock") && installed("cargo", &["audit"]) {
        out.push("cargo audit".into());
    }
    if (has("requirements.txt") || has("pyproject.toml")) && installed("pip-audit", &[]) {
        out.push("pip-audit".into());
    }
    out
}

/// ¿Hay un ejecutable con ese nombre en el PATH? (en Windows también `.cmd`/`.exe`, como los de npm).
pub fn on_path(name: &str) -> bool {
    let exts: &[&str] = if cfg!(windows) { &["", ".cmd", ".exe", ".bat"] } else { &[""] };
    std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| exts.iter().any(|e| d.join(format!("{name}{e}")).is_file())))
        .unwrap_or(false)
}

/// Check del jardín de arnes: si el repo usa arnes, falla cuando la tarea trae malas hierbas
/// nuevas respecto a la base (lo heredado no cuenta). Es la regla determinista que no depende de la IA.
pub fn jardin_check(repo: &Path, base: &str) -> Option<String> {
    (repo.join(".arnes").is_dir() && on_path("arnes")).then(|| format!("arnes jardin --desde {base}"))
}

/// ¿La auditoría encontró algo? Falla del comando o, como `dotnet` (sale con 0 aunque los haya),
/// el aviso de paquetes vulnerables en su salida.
pub fn audit_found(ok: bool, text: &str) -> bool {
    !ok || text.contains("has the following vulnerable packages")
}

/// Detecta la verificación y la preparación según el tipo de proyecto.
pub fn detect_project(repo: &Path) -> (Vec<String>, Vec<String>) {
    let mut setup = vec![];
    let mut checks = vec![];
    let pkg = repo.join("package.json");
    if pkg.exists() {
        let pm = if repo.join("pnpm-lock.yaml").exists() {
            setup.push("pnpm install --frozen-lockfile".into());
            "pnpm"
        } else if repo.join("yarn.lock").exists() {
            setup.push("yarn install --frozen-lockfile".into());
            "yarn"
        } else if repo.join("package-lock.json").exists() {
            setup.push("npm ci".into());
            "npm"
        } else {
            setup.push("npm install".into());
            "npm"
        };
        let scripts: Vec<String> = std::fs::read_to_string(&pkg)
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| v.get("scripts").and_then(|s| s.as_object()).map(|o| o.keys().cloned().collect()))
            .unwrap_or_default();
        let run = |s: &str| if pm == "npm" { format!("npm run {s}") } else { format!("{pm} {s}") };
        if scripts.iter().any(|s| s == "check") {
            checks.push(run("check"));
        } else {
            for s in ["lint", "typecheck", "test", "build"] {
                if scripts.iter().any(|x| x == s) {
                    checks.push(run(s));
                }
            }
        }
    }
    if repo.join("Cargo.toml").exists() {
        checks.push("cargo test".into());
    }
    if repo.join("go.mod").exists() {
        checks.push("go test ./...".into());
    }
    let dotnet = std::fs::read_dir(repo)
        .map(|it| it.flatten().any(|e| e.file_name().to_string_lossy().ends_with(".sln")))
        .unwrap_or(false);
    if dotnet {
        checks.push("dotnet build".into());
        checks.push("dotnet test".into());
    }
    (setup, checks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn role_parse() {
        assert_eq!(Role::parse("claude"), Role { agent: "claude".into(), model: None });
        assert_eq!(Role::parse("claude:sonnet"), Role { agent: "claude".into(), model: Some("sonnet".into()) });
        let r = Role::parse("opencode:opencode/deepseek-v4.1-flash-free");
        assert_eq!(r.model.as_deref(), Some("opencode/deepseek-v4.1-flash-free"));
    }

    #[test]
    fn audit_only_with_a_tool_that_fits_the_repo() {
        let dir = std::env::temp_dir().join(format!("granja-audit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(audit_commands(&dir).is_empty(), "sin manifiestos no hay auditoría");
        std::fs::write(dir.join("package-lock.json"), "{}").unwrap();
        assert_eq!(audit_commands(&dir), ["npm audit --audit-level=high"]);
        std::fs::write(dir.join("App.sln"), "").unwrap();
        std::fs::write(dir.join("App.csproj"), "").unwrap();
        assert!(
            audit_commands(&dir)
                .contains(&"dotnet list \"App.sln\" package --vulnerable --include-transitive".to_string())
        );
        assert!(Config::default().audit, "la auditoría viene activada");
        assert_eq!(jardin_check(&dir, "abc123"), None, "sin .arnes no hay check del jardín");
        // dotnet sale con 0 aunque encuentre vulnerables: se decide por el texto.
        assert!(audit_found(true, "Project App has the following vulnerable packages\n > lodash"));
        assert!(!audit_found(true, "The given project `App` has no vulnerable packages given the current sources."));
        assert!(audit_found(false, "found 2 high severity vulnerabilities"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_repo_over_global() {
        let mut g: toml::Value =
            toml::from_str("max_attempts = 5\n[roles.implement]\nagent = 'claude'\nmodel = 'opus'\n").unwrap();
        let r: toml::Value =
            toml::from_str("[roles.implement]\nmodel = 'sonnet'\n[roles.qa]\nagent = 'copilot'\n").unwrap();
        merge(&mut g, r);
        let cfg: Config = g.try_into().unwrap();
        assert_eq!(cfg.max_attempts, 5);
        assert_eq!(cfg.roles.implement, Some(Role { agent: "claude".into(), model: Some("sonnet".into()) }));
        assert_eq!(cfg.roles.qa.unwrap().agent, "copilot");
        assert_eq!(cfg.timeout_min, 20, "lo no definido usa el valor por defecto");
    }
}
