//! Prueba contra el Orca de verdad (no corre en CI): `cargo test --test orca_real -- --ignored`.
//! Abre una pestaña en el worktree del propio repo, recorre un flujo y deja capturas.

use granja::flujo::{self, Flujo, Paso};
use std::path::PathBuf;

#[test]
#[ignore = "necesita Orca abierto"]
fn flujo_en_el_navegador_de_orca() {
    let exe = granja::lote::orca().expect("Orca no está disponible");
    let repo = granja::git::repo_root(&std::env::current_dir().unwrap()).unwrap();
    let paso = |hacer: &str, en: &str, nota: &str| Paso {
        hacer: hacer.into(),
        nota: nota.into(),
        en: en.into(),
        valor: String::new(),
    };
    let f = Flujo {
        arrancar: None,
        url: "https://example.com".into(),
        pasos: vec![paso("ver", "Learn more", "la portada carga"), paso("clic", "a", "abre el enlace")],
    };
    let informe: PathBuf = std::env::temp_dir().join(format!("granja-orca-real-{}", std::process::id()));
    let mut nav = flujo::Orca { exe, worktree: repo };
    let ev = flujo::ejecutar(&mut nav, &f, &informe, "1");
    println!("{}", serde_json::to_string_pretty(&ev).unwrap());
    assert!(ev.ok(), "{:?}", ev.fallo());
    assert!(informe.join("capturas/1-2.png").exists());
}
