//! Varias tareas a la vez. Cada una es un `granja run` aparte, en su propia rama aislada,
//! así que no se pisan. Con Orca, cada tarea corre en una terminal visible de Orca para
//! seguirla en vivo; sin Orca, en un proceso en segundo plano con su log.
//!
//! Orca CLI (`orca skills get orca-cli`): `terminal create --worktree path:<carpeta> --title --command
//! [--shell cmd.exe] --json` devuelve `result.terminal.handle`; `terminal show --terminal <h> --json`
//! informa `connected: false` cuando la terminal se cerró. Para que la carpeta de cada tarea salga en
//! la barra de Orca: `repo set --repo path:<repo> --external-worktree-visibility show`.

use crate::pipeline;
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// Lo que escribe `granja run --resultado <archivo>` al terminar (también si falla).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Resultado {
    pub id: Option<String>,
    pub approved: bool,
    pub reason: String,
}

pub struct Tarea {
    pub texto: String,
    pub resultado: PathBuf,
    /// Log (procesos) o handle de terminal (Orca), para el resumen.
    pub donde: String,
    vigilancia: Vigilancia,
    pub fin: Option<Resultado>,
}

enum Vigilancia {
    Proceso(Child),
    Orca(String),
}

/// Ejecutable de Orca si estamos dentro de Orca (o lo hay en el PATH).
pub fn orca() -> Option<PathBuf> {
    std::env::var_os("ORCA_CLI_COMMAND").map(PathBuf::from).or_else(|| crate::process::which("orca"))
}

pub fn orca_json(orca: &Path, cwd: &Path, args: &[&str]) -> Result<Value> {
    let out = Command::new(orca).args(args).arg("--json").current_dir(cwd).output()?;
    let v: Value = serde_json::from_slice(&out.stdout)
        .with_context(|| format!("respuesta inesperada de orca: {}", String::from_utf8_lossy(&out.stderr)))?;
    if v["ok"] != Value::Bool(true) {
        bail!("orca {}: {}", args.join(" "), v["error"]);
    }
    Ok(v)
}

/// Ruta como la entiende Orca: absoluta, con `/` y sin el prefijo `\\?\` de Windows.
pub fn orca_path(p: &Path) -> String {
    p.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/")
}

/// Que Orca muestre en su barra las carpetas de la granja de este repo (cada tarea, su worktree).
fn mostrar_en_orca(orca: &Path, repo: &Path) {
    let sel = format!("path:{}", orca_path(repo));
    if let Err(e) = orca_json(orca, repo, &["repo", "set", "--repo", &sel, "--external-worktree-visibility", "show"]) {
        eprintln!("! Orca no mostrará las carpetas de las tareas en su barra: {e:#}");
    }
}

/// Comillas para una línea de comandos tecleada en cmd.exe o sh.
fn quote(s: &str) -> String {
    format!("\"{}\"", s.replace('"', ""))
}

/// Lanza todas las tareas. `tickets[i]` (si lo hay) es el ticket de la tarea i: queda en `ticket-N.txt`.
/// `extra` son los flags de roles que se reenvían a cada `granja run`.
pub fn lanzar(
    repo: &Path,
    exe: &Path,
    tareas: &[String],
    tickets: &[String],
    extra: &[String],
    desde: Option<&str>,
    orca: Option<&Path>,
) -> Result<Vec<Tarea>> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs();
    let dir = pipeline::reports_dir(repo)?.join("lotes").join(stamp.to_string());
    std::fs::create_dir_all(&dir)?;
    if let Some(orca) = orca {
        mostrar_en_orca(orca, repo);
    }
    let mut out = Vec::new();
    for (i, texto) in tareas.iter().enumerate() {
        let n = i + 1;
        let archivo = dir.join(format!("tarea-{n}.txt"));
        let resultado = dir.join(format!("resultado-{n}.json"));
        std::fs::write(&archivo, texto)?;
        if let Some(ticket) = tickets.get(i) {
            std::fs::write(dir.join(format!("ticket-{n}.txt")), ticket)?;
        }
        let mut args: Vec<String> = vec!["-C".into(), repo.display().to_string(), "run".into()];
        args.extend(["--tarea-archivo".into(), archivo.display().to_string()]);
        args.extend(["--resultado".into(), resultado.display().to_string()]);
        args.extend(extra.iter().cloned());
        if let (Some(d), None) = (desde, orca) {
            args.extend(["--desde".into(), d.to_string()]);
        }

        let (vigilancia, donde) = match orca {
            Some(orca) => {
                // La carpeta se crea antes para que la terminal de la IA viva dentro de ella en Orca.
                let p = pipeline::prepare(repo, texto, desde)?;
                args.extend(["--en".into(), p.worktree.display().to_string()]);
                let line = std::iter::once(exe.display().to_string())
                    .chain(args.iter().cloned())
                    .map(|a| quote(&a))
                    .collect::<Vec<_>>()
                    .join(" ");
                let title = format!("granja {n}: {}", corto(texto, 40));
                let wt = format!("path:{}", orca_path(&p.worktree));
                let mut cmd = vec!["terminal", "create", "--worktree", &wt, "--title", &title, "--command", &line];
                if cfg!(windows) {
                    cmd.extend(["--shell", "cmd.exe"]);
                }
                let v = match orca_json(orca, repo, &cmd) {
                    Ok(v) => v,
                    Err(e) => {
                        // Sin terminal no hay tarea: no se deja la carpeta huérfana.
                        let _ = crate::git::worktree_remove(repo, &p.worktree);
                        let _ = crate::git::branch_delete(repo, &p.branch);
                        return Err(e);
                    }
                };
                let handle =
                    v["result"]["terminal"]["handle"].as_str().context("orca no devolvió la terminal")?.to_string();
                (Vigilancia::Orca(handle.clone()), format!("terminal de Orca «{title}»"))
            }
            None => {
                let log = dir.join(format!("tarea-{n}.log"));
                let f = File::create(&log)?;
                let child = Command::new(exe)
                    .args(&args)
                    .stdin(Stdio::null())
                    .stdout(f.try_clone()?)
                    .stderr(f)
                    .spawn()
                    .with_context(|| format!("no se pudo lanzar {}", exe.display()))?;
                (Vigilancia::Proceso(child), log.display().to_string())
            }
        };
        out.push(Tarea { texto: texto.clone(), resultado, donde, vigilancia, fin: None });
        // Escalonar: ids de ejecución distintos y sin pelear por el lock de `git worktree add`.
        if n < tareas.len() {
            std::thread::sleep(Duration::from_millis(1500));
        }
    }
    Ok(out)
}

/// Espera a que terminen todas. Si una terminal o proceso muere sin dejar resultado, se marca como fallo.
pub fn esperar(
    repo: &Path,
    tareas: &mut [Tarea],
    orca: Option<&Path>,
    limite: Duration,
    on_fin: &mut dyn FnMut(&Tarea),
) {
    let start = Instant::now();
    while tareas.iter().any(|t| t.fin.is_none()) {
        for t in tareas.iter_mut().filter(|t| t.fin.is_none()) {
            if let Some(r) = std::fs::read_to_string(&t.resultado).ok().and_then(|s| serde_json::from_str(&s).ok()) {
                t.fin = Some(r);
            } else if !vivo(repo, &mut t.vigilancia, orca) {
                // Pudo escribir justo al salir: se relee antes de darla por perdida.
                t.fin = Some(
                    std::fs::read_to_string(&t.resultado).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(
                        Resultado {
                            id: None,
                            approved: false,
                            reason: format!("terminó sin resultado (mira {})", t.donde),
                        },
                    ),
                );
            } else if start.elapsed() > limite {
                t.fin =
                    Some(Resultado { id: None, approved: false, reason: "superó el tiempo máximo del lote".into() });
            }
            if t.fin.is_some() {
                on_fin(t);
            }
        }
        if tareas.iter().any(|t| t.fin.is_none()) {
            std::thread::sleep(Duration::from_secs(2));
        }
    }
}

fn vivo(repo: &Path, v: &mut Vigilancia, orca: Option<&Path>) -> bool {
    match v {
        Vigilancia::Proceso(c) => matches!(c.try_wait(), Ok(None)),
        Vigilancia::Orca(h) => match orca.map(|o| orca_json(o, repo, &["terminal", "show", "--terminal", h])) {
            Some(Ok(v)) => v["result"]["terminal"]["connected"] != Value::Bool(false),
            _ => true, // Orca ocupado o reiniciándose: se reintenta en la siguiente vuelta
        },
    }
}

/// Título de pestaña: primeros `max` caracteres, con "…" si se corta.
fn corto(s: &str, max: usize) -> String {
    let s = s.lines().next().unwrap_or("").trim();
    if s.chars().count() <= max { s.to_string() } else { format!("{}…", s.chars().take(max).collect::<String>()) }
}

#[cfg(test)]
mod tests {
    #[test]
    fn titulo_corto() {
        assert_eq!(super::corto("hola", 40), "hola");
        assert_eq!(super::corto("añadir validación\nmás detalle", 9), "añadir va…");
    }

    #[test]
    fn ruta_para_orca() {
        use std::path::Path;
        assert_eq!(super::orca_path(Path::new(r"\\?\C:\Users\x\.granja\wt")), "C:/Users/x/.granja/wt");
        assert_eq!(super::orca_path(Path::new("/home/x/wt")), "/home/x/wt");
    }
}
