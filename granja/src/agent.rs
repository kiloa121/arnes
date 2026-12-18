//! Ejecutar una IA en modo no interactivo y medir lo que gastó.

use crate::config::{AgentSpec, OutputFormat, PromptMode, Role};
use crate::process;
use anyhow::{Result, bail};
use std::path::Path;
use std::time::Duration;

pub struct AgentRun {
    /// Texto final de la IA (en Claude, el campo `result` del JSON).
    pub text: String,
    pub ok: bool,
    pub timed_out: bool,
    pub duration: Duration,
    pub cost_usd: Option<f64>,
    pub tokens: u64,
    /// true si los tokens son una estimación (caracteres / 4), no una medida del CLI.
    pub estimated: bool,
}

/// Construye los argumentos sustituyendo `{prompt}`, `{prompt_file}` y `{model}`.
pub fn build_args(spec: &AgentSpec, model: Option<&str>, prompt: &str, prompt_file: &str) -> Result<Vec<String>> {
    if spec.prompt == PromptMode::Arg && prompt.contains('\n') {
        bail!(
            "el agente `{}` recibe el prompt como argumento y el prompt tiene varias líneas: usa prompt = \"file\" o \"stdin\"",
            spec.command
        );
    }
    let fill = |a: &str| a.replace("{prompt_file}", prompt_file).replace("{prompt}", prompt);
    let mut args: Vec<String> = spec.args.iter().map(|a| fill(a)).collect();
    if let Some(m) = model {
        args.extend(spec.model_args.iter().map(|a| a.replace("{model}", m)));
    }
    Ok(args)
}

/// Ejecuta el rol en `cwd`. El prompt se guarda en `cwd/.granja/<step>.md` (fuera de los commits).
pub fn run(
    spec: &AgentSpec,
    role: &Role,
    prompt: &str,
    cwd: &Path,
    step: &str,
    log: &Path,
    timeout: Duration,
) -> Result<AgentRun> {
    let rel = format!(".granja/{step}.md");
    let abs = cwd.join(&rel);
    std::fs::create_dir_all(abs.parent().unwrap())?;
    std::fs::write(&abs, prompt)?;

    let args = build_args(spec, role.model.as_deref(), prompt, &rel)?;
    let mut cmd = process::command_for(&spec.command)?;
    cmd.args(&args);
    let stdin = (spec.prompt == PromptMode::Stdin).then_some(prompt);
    let out = process::run(cmd, cwd, stdin, log, timeout)?;

    let (text, cost_usd, measured) = match spec.output {
        OutputFormat::ClaudeJson => parse_claude_json(&out.text),
        OutputFormat::Text => (out.text.trim().to_string(), None, None),
    };
    let (tokens, estimated) = match measured {
        Some(t) => (t, false),
        None => (((prompt.chars().count() + text.chars().count()) / 4) as u64, true),
    };
    Ok(AgentRun { text, ok: out.ok(), timed_out: out.timed_out, duration: out.duration, cost_usd, tokens, estimated })
}

/// Saca texto, costo y tokens de la salida JSON de `claude -p`.
pub fn parse_claude_json(raw: &str) -> (String, Option<f64>, Option<u64>) {
    // Puede haber avisos antes del JSON: se toma desde la primera llave de la última línea que parsea.
    // Con stream-json hay un evento por línea: se busca el `result`, no el último evento cualquiera.
    let events: Vec<serde_json::Value> = raw
        .lines()
        .rev()
        .filter_map(|l| l.find('{').and_then(|i| serde_json::from_str::<serde_json::Value>(&l[i..]).ok()))
        .collect();
    let parsed =
        events.iter().find(|v| v.get("type").and_then(|t| t.as_str()) == Some("result")).or(events.first()).cloned();
    let Some(v) = parsed else {
        return (raw.trim().to_string(), None, None);
    };
    let text = v.get("result").and_then(|r| r.as_str()).unwrap_or("").to_string();
    let cost = v.get("total_cost_usd").and_then(|c| c.as_f64());
    let tokens = v.get("usage").map(|u| {
        ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
            .iter()
            .filter_map(|k| u.get(*k).and_then(|x| x.as_u64()))
            .sum()
    });
    (text, cost, tokens)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::builtin_agents;

    #[test]
    fn args_for_builtins() {
        let agents = builtin_agents();
        let oc = build_args(&agents["opencode"], Some("opencode/x"), "a\nb", ".granja/p.md").unwrap();
        assert!(oc.contains(&".granja/p.md".to_string()));
        assert_eq!(&oc[oc.len() - 2..], ["-m", "opencode/x"]);
        let cl = build_args(&agents["claude"], None, "x", "f").unwrap();
        assert!(!cl.iter().any(|a| a.contains("{model}")), "sin modelo no se añaden sus argumentos");
        let cp = build_args(&agents["copilot"], None, "x", ".granja/p.md").unwrap();
        assert!(cp[1].contains(".granja/p.md"));
    }

    #[test]
    fn claude_json() {
        let raw = "aviso\n{\"type\":\"result\",\"result\":\"listo\\nVEREDICTO: OK\",\"total_cost_usd\":0.012,\"usage\":{\"input_tokens\":100,\"output_tokens\":50,\"cache_read_input_tokens\":1000}}";
        let (t, c, k) = parse_claude_json(raw);
        assert!(t.ends_with("VEREDICTO: OK"));
        assert_eq!(c, Some(0.012));
        assert_eq!(k, Some(1150));
        assert_eq!(parse_claude_json("texto plano").0, "texto plano");

        // stream-json: eventos por línea; manda el último (`result`).
        let stream = "{\"type\":\"system\",\"subtype\":\"init\"}\n{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"Edit\",\"input\":{\"file_path\":\"a.ts\"}}]}}\n{\"type\":\"result\",\"result\":\"hecho\",\"total_cost_usd\":0.5,\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}\n";
        let (t, c, k) = parse_claude_json(stream);
        assert_eq!(t, "hecho");
        assert_eq!(c, Some(0.5));
        assert_eq!(k, Some(15));
    }
}
