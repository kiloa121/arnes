//! arnes como aplicación de escritorio: arranca `arnes ui` por dentro y lo muestra en una ventana
//! propia (WebView2 en Windows), sin abrir el navegador. Al cerrar la ventana se apaga el servidor.
//!
//! Uso: `arnes-app [carpeta-del-proyecto]` (sin carpeta, usa la actual; dentro se puede cambiar de repo).
#![cfg_attr(windows, windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop};
use tao::window::WindowBuilder;
use wry::WebViewBuilder;

/// Mata el servidor (y en Windows todo su árbol: cmd → node) al salir, pase lo que pase.
struct Server(Child);

impl Drop for Server {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let _ = Command::new("taskkill")
                .args(["/T", "/F", "/PID", &self.0.id().to_string()])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
        let _ = self.0.kill();
    }
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn start_server() -> Result<(Server, String), String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/c", "arnes", "ui", "--port", "0", "--no-open"]);
        c
    } else {
        let mut c = Command::new("arnes");
        c.args(["ui", "--port", "0", "--no-open"]);
        c
    };
    if let Some(dir) = std::env::args().nth(1) {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("no pude ejecutar `arnes`: {e}. ¿Está instalado (install.ps1)?"))?;
    let stdout = child.stdout.take().expect("stdout");
    let stderr = child.stderr.take().expect("stderr");
    let server = Server(child);

    // La URL sale en la primera línea: "✓ arnes ui en http://127.0.0.1:PUERTO/ (Ctrl+C para cerrar)".
    let (tx, rx) = mpsc::channel();
    let tx_err = tx.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(url) = find_url(&line) {
                let _ = tx.send(Ok(url));
            }
        }
    });
    std::thread::spawn(move || {
        let msg: Vec<String> = BufReader::new(stderr)
            .lines()
            .map_while(Result::ok)
            .collect();
        let _ = tx_err.send(Err(msg.join("\n")));
    });
    match rx.recv_timeout(Duration::from_secs(30)) {
        Ok(Ok(url)) => Ok((server, url)),
        Ok(Err(msg)) => Err(format!("arnes ui no arrancó:\n{msg}")),
        Err(_) => Err("arnes ui no respondió en 30 s".into()),
    }
}

fn find_url(line: &str) -> Option<String> {
    let start = line.find("http://127.0.0.1:")?;
    let rest = &line[start..];
    let end = rest
        .find(|c: char| c.is_whitespace() || c == '\u{1b}')
        .unwrap_or(rest.len());
    Some(rest[..end].to_string())
}

fn main() {
    let (server, url) = match start_server() {
        Ok(v) => v,
        Err(msg) => return fatal(&msg),
    };

    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_title("harnes")
        .with_window_icon(
            tao::window::Icon::from_rgba(include_bytes!("../icon/icon-64.rgba").to_vec(), 64, 64)
                .ok(),
        )
        .with_inner_size(tao::dpi::LogicalSize::new(1200.0, 820.0))
        .build(&event_loop)
        .expect("ventana");
    let _webview = match WebViewBuilder::new().with_url(&url).build(&window) {
        Ok(w) => w,
        Err(e) => {
            return fatal(&format!(
                "no pude abrir la vista web (¿falta WebView2?): {e}"
            ));
        }
    };

    let mut server = Some(server);
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        if let Event::WindowEvent {
            event: WindowEvent::CloseRequested,
            ..
        } = event
        {
            server.take(); // apaga el servidor
            *flow = ControlFlow::Exit;
        }
    });
}

/// Sin consola (subsistema "windows"), los errores se muestran en un cuadro de diálogo.
fn fatal(msg: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = format!(
            "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('{}','harnes')",
            msg.replace('\'', "''")
        );
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    eprintln!("{msg}");
    std::process::exit(1);
}

#[cfg(test)]
mod tests {
    use super::find_url;

    #[test]
    fn saca_la_url_de_la_linea_de_arranque() {
        assert_eq!(
            find_url("✓ arnes ui en http://127.0.0.1:51234/ (Ctrl+C para cerrar)").as_deref(),
            Some("http://127.0.0.1:51234/")
        );
        assert_eq!(find_url("otra cosa"), None);
    }
}
