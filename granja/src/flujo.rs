//! QA del flujo en el navegador de Orca, sin gastar tokens al ejecutarlo.
//!
//! La IA de QA escribe una sola vez un guion (`.granja/flujo.json` en la carpeta de la tarea) con los
//! pasos que haría una persona: ir, clic, escribir, tecla, ver. La granja lo ejecuta en una pestaña del
//! navegador de Orca de ese worktree (se ve en Orca) y guarda una captura por paso para el usuario.
//! La IA nunca mira las capturas: si un paso falla, recibe solo el error y el texto de la página.
//!
//! Orca CLI (`orca --help`, sección Browser Automation): `tab create --worktree <sel> --url`,
//! `goto --url`, `click --element <css|xpath=…>`, `fill --element --value`, `keypress --key`,
//! `wait --text --timeout`, `snapshot`, `screenshot` (devuelve `result.path`), todos con `--json`.

use crate::process;
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

/// Dónde deja la IA el guion, dentro de la carpeta de la tarea (no entra en los commits).
pub const FLUJO: &str = ".granja/flujo.json";
/// Cuánto esperar a que la app arranque y a que aparezca un texto.
const ARRANQUE: Duration = Duration::from_secs(120);
const ESPERA_TEXTO_MS: &str = "10000";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Flujo {
    /// Comando que levanta la app en la carpeta de la tarea (p. ej. `npm run dev`); vacío si ya corre.
    #[serde(default)]
    pub arrancar: Option<String>,
    /// URL base de la app, p. ej. `http://localhost:4200`.
    pub url: String,
    pub pasos: Vec<Paso>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Paso {
    /// ir | clic | escribir | tecla | ver
    pub hacer: String,
    /// Qué ve el usuario en la captura de este paso ("abre el formulario de inspección").
    pub nota: String,
    /// ir: ruta o URL. clic/escribir: selector CSS o `xpath=//…`. ver: texto que debe aparecer.
    #[serde(default)]
    pub en: String,
    /// escribir: texto. tecla: tecla (Enter, Tab…).
    #[serde(default)]
    pub valor: String,
}

/// Lo que queda de una ejecución del flujo: es la evidencia que ve el usuario en la tarjeta.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Evidencia {
    pub url: String,
    pub pasos: Vec<PasoHecho>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasoHecho {
    pub nota: String,
    pub hacer: String,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub error: String,
    /// Captura tras el paso, relativa a la carpeta del informe.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub captura: Option<String>,
}

impl Evidencia {
    pub fn ok(&self) -> bool {
        self.pasos.iter().all(|p| p.ok)
    }
    /// Primer paso que falló, en una línea, para devolvérselo a la IA que programa.
    pub fn fallo(&self) -> Option<String> {
        self.pasos
            .iter()
            .enumerate()
            .find(|(_, p)| !p.ok)
            .map(|(i, p)| format!("el flujo falló en el paso {} ({}: {}): {}", i + 1, p.hacer, p.nota, p.error))
    }
}

/// Lee y valida el guion que escribió la IA. `None` si no hay guion (la tarea no toca una interfaz web).
pub fn leer(worktree: &Path) -> Result<Option<Flujo>> {
    let file = worktree.join(FLUJO);
    if !file.exists() {
        return Ok(None);
    }
    let f: Flujo = serde_json::from_str(&std::fs::read_to_string(&file)?)
        .with_context(|| format!("el guion {FLUJO} no es válido"))?;
    if !(f.url.starts_with("http://") || f.url.starts_with("https://")) {
        bail!("el guion {FLUJO}: `url` debe empezar por http:// o https://");
    }
    if f.pasos.is_empty() {
        bail!("el guion {FLUJO} no tiene pasos");
    }
    for (i, p) in f.pasos.iter().enumerate() {
        let falta = match p.hacer.as_str() {
            "ir" | "clic" | "ver" => p.en.is_empty(),
            "escribir" => p.en.is_empty(),
            "tecla" => p.valor.is_empty(),
            otro => bail!("el guion {FLUJO}, paso {}: acción desconocida `{otro}`", i + 1),
        };
        if falta {
            bail!("el guion {FLUJO}, paso {}: le falta `en` o `valor` para `{}`", i + 1, p.hacer);
        }
    }
    Ok(Some(f))
}

/// Quien mueve el navegador. En la granja es Orca; en los tests, uno falso.
pub trait Navegador {
    /// Ejecuta una orden (`["click", "--element", "#x"]`) y devuelve su `result`.
    fn orden(&mut self, args: &[&str]) -> Result<Value>;
}

/// El navegador integrado de Orca, en la pestaña del worktree de la tarea.
pub struct Orca {
    pub exe: PathBuf,
    pub worktree: PathBuf,
}

impl Navegador for Orca {
    fn orden(&mut self, args: &[&str]) -> Result<Value> {
        let sel = format!("path:{}", crate::lote::orca_path(&self.worktree));
        let mut all = args.to_vec();
        all.extend(["--worktree", &sel]);
        Ok(crate::lote::orca_json(&self.exe, &self.worktree, &all)?["result"].clone())
    }
}

/// URL absoluta de un paso `ir`: rutas relativas se cuelgan de la URL base.
fn absoluta(base: &str, en: &str) -> String {
    if en.starts_with("http://") || en.starts_with("https://") {
        en.to_string()
    } else {
        format!("{}/{}", base.trim_end_matches('/'), en.trim_start_matches('/'))
    }
}

/// Ejecuta el guion paso a paso y guarda una captura tras cada uno en `capturas` (nombres `<prefijo>-N.png`).
/// Se para en el primer paso que falla (lo siguiente ya no tendría sentido).
pub fn ejecutar(nav: &mut dyn Navegador, f: &Flujo, informe: &Path, prefijo: &str) -> Evidencia {
    let mut out = Evidencia { url: f.url.clone(), pasos: vec![] };
    if let Err(e) = nav.orden(&["tab", "create", "--url", &f.url]) {
        out.pasos.push(PasoHecho {
            nota: "abrir la app".into(),
            hacer: "ir".into(),
            ok: false,
            error: format!("{e:#}"),
            captura: None,
        });
        return out;
    }
    for (i, p) in f.pasos.iter().enumerate() {
        let url;
        let args: Vec<&str> = match p.hacer.as_str() {
            "ir" => {
                url = absoluta(&f.url, &p.en);
                vec!["goto", "--url", &url]
            }
            "clic" => vec!["click", "--element", &p.en],
            "escribir" => vec!["fill", "--element", &p.en, "--value", &p.valor],
            "tecla" => vec!["keypress", "--key", &p.valor],
            _ => vec!["wait", "--text", &p.en, "--timeout", ESPERA_TEXTO_MS],
        };
        let r = nav.orden(&args);
        let captura = capturar(nav, informe, &format!("{prefijo}-{}.png", i + 1));
        let ok = r.is_ok();
        let error = match r {
            Ok(_) => String::new(),
            Err(e) => format!("{e:#}{}", pagina(nav)),
        };
        out.pasos.push(PasoHecho { nota: p.nota.clone(), hacer: p.hacer.clone(), ok, error, captura });
        if !ok {
            break;
        }
    }
    out
}

/// Copia la captura de Orca a la carpeta del informe. Sin captura el paso sigue contando.
fn capturar(nav: &mut dyn Navegador, informe: &Path, nombre: &str) -> Option<String> {
    let path = nav.orden(&["screenshot"]).ok()?["path"].as_str()?.to_string();
    let dest = informe.join("capturas").join(nombre);
    std::fs::create_dir_all(dest.parent()?).ok()?;
    std::fs::copy(&path, &dest).ok()?;
    Some(format!("capturas/{nombre}"))
}

/// Texto de la página (no la imagen) para que la IA entienda el fallo gastando poco.
fn pagina(nav: &mut dyn Navegador) -> String {
    match nav.orden(&["snapshot"]) {
        Ok(v) => format!("\nLa página mostraba:\n{}", process::head(v["snapshot"].as_str().unwrap_or(""), 1500)),
        Err(_) => String::new(),
    }
}

/// La app levantada para la prueba. Se apaga (con todo su árbol de procesos) al soltarla.
pub struct Servidor {
    child: Option<Child>,
}

impl Drop for Servidor {
    fn drop(&mut self) {
        if let Some(c) = &mut self.child {
            process::kill_tree(c);
            let _ = c.wait(); // ya se mató: solo se recoge el proceso
        }
    }
}

/// Levanta la app con `arrancar` (si lo hay) y espera a que `url` acepte conexiones.
pub fn levantar(f: &Flujo, worktree: &Path, log: &Path) -> Result<Servidor> {
    let child = match f.arrancar.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        None => None,
        Some(cmd) => {
            let out = std::fs::File::create(log)?;
            let mut c = process::shell(cmd);
            c.current_dir(worktree).stdin(Stdio::null()).stdout(out.try_clone()?).stderr(out);
            Some(c.spawn().with_context(|| format!("no se pudo arrancar la app con `{cmd}`"))?)
        }
    };
    let mut s = Servidor { child };
    let addr = direccion(&f.url)?;
    let start = Instant::now();
    loop {
        if addr
            .to_socket_addrs()
            .ok()
            .into_iter()
            .flatten()
            .any(|a| TcpStream::connect_timeout(&a, Duration::from_secs(1)).is_ok())
        {
            return Ok(s);
        }
        if let Some(c) = &mut s.child
            && let Some(st) = c.try_wait()?
        {
            let tail = process::tail(&std::fs::read_to_string(log).unwrap_or_default(), 1500);
            bail!("la app se cerró al arrancar ({st}):\n{tail}");
        }
        if start.elapsed() > ARRANQUE {
            bail!("la app no respondió en {} en {} s", f.url, ARRANQUE.as_secs());
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

/// `http://localhost:4200/x` → `localhost:4200` (puerto por defecto según el esquema).
fn direccion(url: &str) -> Result<String> {
    let (scheme, rest) = url.split_once("://").context("url sin esquema")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() {
        bail!("url sin host: {url}");
    }
    Ok(if host.contains(':') {
        host.to_string()
    } else {
        format!("{host}:{}", if scheme == "https" { 443 } else { 80 })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Navegador falso: anota las órdenes y falla en la que se le diga.
    struct Falso {
        ordenes: Vec<String>,
        falla: &'static str,
        captura: PathBuf,
    }

    impl Navegador for Falso {
        fn orden(&mut self, args: &[&str]) -> Result<Value> {
            self.ordenes.push(args.join(" "));
            match args[0] {
                a if a == self.falla => bail!("no encontré el elemento"),
                "screenshot" => Ok(serde_json::json!({ "path": self.captura })),
                "snapshot" => Ok(serde_json::json!({ "snapshot": "- button \"Guardar\"" })),
                _ => Ok(Value::Null),
            }
        }
    }

    fn tmp(nombre: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("granja-flujo-{}-{nombre}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn guion() -> Flujo {
        let paso = |hacer: &str, en: &str, valor: &str| Paso {
            hacer: hacer.into(),
            nota: format!("{hacer} {en}"),
            en: en.into(),
            valor: valor.into(),
        };
        Flujo {
            arrancar: None,
            url: "http://localhost:4200/".into(),
            pasos: vec![
                paso("ir", "/inspecciones", ""),
                paso("escribir", "#fecha", "2026-12-24"),
                paso("clic", "xpath=//button[.='Guardar']", ""),
                paso("ver", "Inspección creada", ""),
            ],
        }
    }

    #[test]
    fn ejecuta_cada_paso_con_su_captura() {
        let dir = tmp("ok");
        let png = dir.join("orca.png");
        std::fs::write(&png, b"png").unwrap();
        let mut nav = Falso { ordenes: vec![], falla: "-", captura: png };
        let ev = ejecutar(&mut nav, &guion(), &dir, "1");
        assert!(ev.ok(), "{ev:?}");
        assert_eq!(nav.ordenes[0], "tab create --url http://localhost:4200/");
        assert!(nav.ordenes.contains(&"goto --url http://localhost:4200/inspecciones".to_string()));
        assert!(nav.ordenes.contains(&"fill --element #fecha --value 2026-12-24".to_string()));
        assert!(nav.ordenes.contains(&"wait --text Inspección creada --timeout 10000".to_string()));
        assert_eq!(ev.pasos[3].captura.as_deref(), Some("capturas/1-4.png"));
        assert!(dir.join("capturas/1-4.png").exists());
    }

    #[test]
    fn un_paso_que_falla_para_el_flujo_y_explica_con_texto() {
        let dir = tmp("falla");
        let mut nav = Falso { ordenes: vec![], falla: "click", captura: dir.join("no-existe.png") };
        let ev = ejecutar(&mut nav, &guion(), &dir, "1");
        assert!(!ev.ok());
        assert_eq!(ev.pasos.len(), 3, "no sigue después del fallo");
        let f = ev.fallo().unwrap();
        assert!(f.contains("paso 3") && f.contains("no encontré") && f.contains("Guardar"), "{f}");
        assert_eq!(ev.pasos[2].captura, None, "sin captura el paso sigue contando");
    }

    #[test]
    fn valida_el_guion() {
        let dir = tmp("leer");
        assert!(leer(&dir).unwrap().is_none(), "sin guion no hay prueba de flujo");
        std::fs::create_dir_all(dir.join(".granja")).unwrap();
        let mut g = guion();
        std::fs::write(dir.join(FLUJO), serde_json::to_string(&g).unwrap()).unwrap();
        assert_eq!(leer(&dir).unwrap().unwrap().pasos.len(), 4);
        g.pasos[0].hacer = "borrar".into();
        std::fs::write(dir.join(FLUJO), serde_json::to_string(&g).unwrap()).unwrap();
        assert!(leer(&dir).unwrap_err().to_string().contains("acción desconocida"));
        g.url = "file:///etc".into();
        std::fs::write(dir.join(FLUJO), serde_json::to_string(&g).unwrap()).unwrap();
        assert!(leer(&dir).is_err());
    }

    #[test]
    fn direccion_de_la_url() {
        assert_eq!(direccion("http://localhost:4200/x").unwrap(), "localhost:4200");
        assert_eq!(direccion("https://app.local").unwrap(), "app.local:443");
        assert_eq!(absoluta("http://h:1/", "/a"), "http://h:1/a");
    }
}
