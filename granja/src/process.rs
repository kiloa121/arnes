//! Lanzar procesos con tiempo máximo, guardando la salida en un log.
//!
//! En Windows los CLI de npm son `.cmd`: se resuelven con PATH + PATHEXT y al
//! agotar el tiempo se mata el árbol entero (`taskkill /T`), porque el `.cmd`
//! deja vivo al `node` hijo.

use anyhow::{Context, Result};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub struct Output {
    pub code: Option<i32>,
    pub text: String,
    pub timed_out: bool,
    pub duration: Duration,
}

impl Output {
    pub fn ok(&self) -> bool {
        !self.timed_out && self.code == Some(0)
    }
}

/// Busca un ejecutable en el PATH (en Windows también con las extensiones de PATHEXT).
pub fn which(program: &str) -> Option<PathBuf> {
    let p = Path::new(program);
    if p.components().count() > 1 {
        return p.exists().then(|| p.to_path_buf());
    }
    let exts: Vec<String> = if cfg!(windows) {
        let mut v = vec![".exe".to_string(), ".cmd".to_string(), ".bat".to_string()];
        if let Ok(pe) = std::env::var("PATHEXT") {
            v.extend(pe.split(';').map(|e| e.to_lowercase()).filter(|e| !e.is_empty()));
        }
        v
    } else {
        vec![String::new()]
    };
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let cand = dir.join(format!("{program}{ext}"));
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

/// Comando para un ejecutable (resuelve `.cmd` en Windows).
pub fn command_for(program: &str) -> Result<Command> {
    let path = which(program).with_context(|| format!("no se encontró `{program}` en el PATH"))?;
    Ok(Command::new(path))
}

/// Comando de shell para los `checks`/`setup` del proyecto.
pub fn shell(cmdline: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("cmd");
        c.raw_arg(format!("/D /S /C \"{cmdline}\""));
        c
    }
    #[cfg(not(windows))]
    {
        let mut c = Command::new("sh");
        c.arg("-c").arg(cmdline);
        c
    }
}

pub fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

/// Ejecuta `cmd` en `cwd`, con `stdin` opcional, cortando a los `timeout`.
/// Toda la salida (stdout + stderr) va al `log` y se devuelve.
pub fn run(mut cmd: Command, cwd: &Path, stdin: Option<&str>, log: &Path, timeout: Duration) -> Result<Output> {
    let start = Instant::now();
    if let Some(dir) = log.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let log_file = Arc::new(Mutex::new(File::create(log)?));
    cmd.current_dir(cwd)
        .env("NO_COLOR", "1")
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().with_context(|| format!("no se pudo lanzar {:?}", cmd.get_program()))?;

    if let Some(input) = stdin {
        let mut s = child.stdin.take().expect("stdin");
        let input = input.to_string();
        std::thread::spawn(move || {
            let _ = s.write_all(input.as_bytes());
        });
    }

    let buf = Arc::new(Mutex::new(Vec::<u8>::new()));
    let mut readers = vec![];
    for stream in [
        child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
        child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
    ]
    .into_iter()
    .flatten()
    {
        let (buf, log_file) = (buf.clone(), log_file.clone());
        readers.push(std::thread::spawn(move || {
            let mut stream = stream;
            let mut chunk = [0u8; 8192];
            while let Ok(n) = stream.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                buf.lock().unwrap().extend_from_slice(&chunk[..n]);
                let _ = log_file.lock().unwrap().write_all(&chunk[..n]);
            }
        }));
    }

    let mut timed_out = false;
    let code = loop {
        if let Some(status) = child.try_wait()? {
            break status.code();
        }
        if start.elapsed() > timeout {
            timed_out = true;
            kill_tree(&mut child);
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    for r in readers {
        let _ = r.join();
    }
    let text = String::from_utf8_lossy(&buf.lock().unwrap()).into_owned();
    Ok(Output { code, text, timed_out, duration: start.elapsed() })
}

/// Últimos `max` caracteres (lo relevante de un error suele estar al final).
pub fn tail(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        return s.to_string();
    }
    let skip = s.chars().count() - max;
    format!("…{}", s.chars().skip(skip).collect::<String>())
}

/// Primeros `max` caracteres, con aviso de corte.
pub fn head(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    format!("{}\n… (cortado: {} caracteres más)", s.chars().take(max).collect::<String>(), s.chars().count() - max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tail_and_head() {
        assert_eq!(tail("abcdef", 3), "…def");
        assert_eq!(tail("abc", 10), "abc");
        assert!(head("abcdef", 2).starts_with("ab\n… (cortado: 4"));
    }

    #[test]
    fn shell_runs_and_times_out() {
        let dir = std::env::temp_dir();
        let log = dir.join(format!("granja-test-{}.log", std::process::id()));
        let out = run(shell("echo hola"), &dir, None, &log, Duration::from_secs(20)).unwrap();
        assert!(out.ok());
        assert!(out.text.contains("hola"));
        let slow = if cfg!(windows) { "ping -n 30 127.0.0.1 >nul" } else { "sleep 30" };
        let out = run(shell(slow), &dir, None, &log, Duration::from_millis(800)).unwrap();
        assert!(out.timed_out && !out.ok());
    }
}
