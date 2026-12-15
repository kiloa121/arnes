// Icono del .exe (Explorador, barra de tareas). Solo al compilar para Windows.
fn main() {
    println!("cargo:rerun-if-changed=icon/icon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        winresource::WindowsResource::new()
            .set_icon("icon/icon.ico")
            .compile()
            .expect("icono del ejecutable");
    }
}
