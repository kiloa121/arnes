//! `granja paralelo` con el binario real y una IA falsa, en procesos (sin Orca): sin red ni tokens.

use std::path::Path;
use std::process::Command;

/// IA falsa: escribe el archivo que pide la tarea; el revisor aprueba salvo si la tarea dice "imposible".
const FAKE_AGENT: &str = r#"
import { readFileSync, writeFileSync } from "node:fs";
const prompt = readFileSync(process.argv[2], "utf8");
const name = (prompt.match(/archivo (\w+)/) || [])[1] || "x";
if (prompt.includes("IMPLEMENTADOR")) { writeFileSync(name + ".txt", "hecho"); console.log("listo"); }
else if (prompt.includes("Eres QA")) console.log("VEREDICTO: OK");
else if (prompt.includes("REVISOR")) console.log(prompt.includes("imposible") ? "VEREDICTO: CAMBIOS: 1) no" : "VEREDICTO: APROBADO");
"#;

fn git(cwd: &Path, args: &[&str]) {
    let ok = Command::new("git").args(args).current_dir(cwd).status().unwrap().success();
    assert!(ok, "git {args:?}");
}

#[test]
fn paralelo_lanza_cada_tarea_en_su_rama_y_resume() {
    let base = std::env::temp_dir().join(format!("granja-par-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let repo = base.join("repo");
    std::fs::create_dir_all(repo.join(".arnes")).unwrap();
    let script = base.join("fake.mjs");
    std::fs::write(&script, FAKE_AGENT).unwrap();
    std::fs::write(
        repo.join(".arnes/granja.toml"),
        format!(
            "max_attempts = 1\ntimeout_min = 2\nchecks = []\n\
             [roles.implement]\nagent = \"fake\"\n[roles.qa]\nagent = \"fake\"\n[roles.review]\nagent = \"fake\"\n\
             [agents.fake]\ncommand = \"node\"\nargs = [{:?}, \"{{prompt_file}}\"]\nprompt = \"file\"\n",
            script.display().to_string()
        ),
    )
    .unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    git(&repo, &["-c", "user.email=t@t", "-c", "user.name=t", "add", "."]);
    git(&repo, &["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);

    let out = Command::new(env!("CARGO_BIN_EXE_granja"))
        .args([
            "-C",
            &repo.display().to_string(),
            "paralelo",
            "crea el archivo uno",
            "crea el archivo dos & \"tres\"",
            "tarea imposible: archivo cuatro",
            "--ticket",
            "t-uno",
            "--ticket",
            "t-dos",
            "--sin-orca",
        ])
        .env("ARNES_HOME", base.join("arnes-home"))
        .env("GRANJA_HOME", base.join("granja-home"))
        .env("GIT_AUTHOR_NAME", "t")
        .env("GIT_AUTHOR_EMAIL", "t@t")
        .env("GIT_COMMITTER_NAME", "t")
        .env("GIT_COMMITTER_EMAIL", "t@t")
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert_eq!(
        out.status.code(),
        Some(2),
        "una tarea no se aprueba\n{stdout}\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(stdout.contains("3 tarea(s) en paralelo"), "{stdout}");
    assert!(stdout.contains("2/3 aprobada(s)"), "{stdout}");
    assert!(stdout.contains("crea el archivo dos & \"tres\""), "el texto llega intacto: {stdout}");

    // Cada tarea aprobada dejó su propia rama con su archivo; la rama del usuario no se tocó.
    let branches = String::from_utf8(
        Command::new("git").args(["branch", "--list", "granja/*"]).current_dir(&repo).output().unwrap().stdout,
    )
    .unwrap();
    assert_eq!(branches.lines().count(), 3, "{branches}");
    let all = String::from_utf8(
        Command::new("git")
            .args(["log", "--all", "--name-only", "--format="])
            .current_dir(&repo)
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap();
    assert!(all.contains("uno.txt") && all.contains("dos.txt"), "{all}");
    assert!(!repo.join("uno.txt").exists());

    // Junto a cada resultado queda el último paso que corrió (lo usa el tablero de la interfaz).
    let lotes = repo.join(".git/granja/lotes");
    let lote = std::fs::read_dir(&lotes).unwrap().next().unwrap().unwrap().path();
    let estado = std::fs::read_to_string(lote.join("resultado-1.estado")).unwrap();
    // Formato: paso, quién y log del paso (la interfaz lo sigue en vivo).
    let mut lines = estado.lines();
    assert!(["implementa", "verifica", "QA", "revisa"].contains(&lines.next().unwrap()), "{estado}");
    assert!(lines.next().is_some(), "{estado}");
    assert!(lines.next().is_some_and(|l| l.ends_with(".log")), "{estado}");
    // El ticket de la interfaz queda enlazado por id, no por el texto (2 tickets para 3 tareas: la 3.ª sin ticket).
    assert_eq!(std::fs::read_to_string(lote.join("ticket-1.txt")).unwrap(), "t-uno");
    assert_eq!(std::fs::read_to_string(lote.join("ticket-2.txt")).unwrap(), "t-dos");
    assert!(!lote.join("ticket-3.txt").exists());
}
