//! Operaciones git de la granja: rama aislada (worktree), commits por intento y diffs.
//! Nunca toca la rama del usuario: todo ocurre en `granja/<tarea>`.

use anyhow::{Context, Result, bail};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Lo que la granja escribe en el worktree y no debe entrar en los commits.
pub const EXCLUDE: &str = ":(exclude).granja";

pub fn git(cwd: &Path, args: &[&str]) -> Result<String> {
    let out = Command::new("git").args(args).current_dir(cwd).output().context("no se pudo ejecutar git")?;
    if !out.status.success() {
        bail!("git {}: {}", args.join(" "), String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

pub fn repo_root(cwd: &Path) -> Result<PathBuf> {
    let root = git(cwd, &["rev-parse", "--show-toplevel"]).context("no estás dentro de un repo git")?;
    Ok(PathBuf::from(root))
}

/// Carpeta común de git (`.git`): ahí se guardan informes, nunca se versionan.
pub fn common_dir(repo: &Path) -> Result<PathBuf> {
    let d = PathBuf::from(git(repo, &["rev-parse", "--git-common-dir"])?);
    Ok(if d.is_absolute() { d } else { repo.join(d) })
}

pub fn head(cwd: &Path) -> Result<String> {
    git(cwd, &["rev-parse", "HEAD"])
}

pub fn current_branch(cwd: &Path) -> Result<String> {
    git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])
}

pub fn has_uncommitted(cwd: &Path) -> Result<bool> {
    Ok(!git(cwd, &["status", "--porcelain"])?.is_empty())
}

pub fn worktree_add(repo: &Path, path: &Path, branch: &str, base: &str) -> Result<()> {
    if let Some(p) = path.parent() {
        std::fs::create_dir_all(p)?;
    }
    git(repo, &["worktree", "add", "-b", branch, &path.to_string_lossy(), base])?;
    Ok(())
}

pub fn worktree_remove(repo: &Path, path: &Path) -> Result<()> {
    if path.exists() {
        git(repo, &["worktree", "remove", "--force", &path.to_string_lossy()])?;
    }
    git(repo, &["worktree", "prune"])?;
    Ok(())
}

pub fn branch_delete(repo: &Path, branch: &str) -> Result<()> {
    if !branch.starts_with("granja/") {
        bail!("solo se borran ramas de la granja (granja/…), no {branch}");
    }
    git(repo, &["branch", "-D", branch])?;
    Ok(())
}

/// Commit de todo lo cambiado (sin `.granja/`). Devuelve false si no había cambios.
/// Pathspec: todo menos `.granja/` y las rutas indicadas (p. ej. lo que generó la preparación).
fn pathspec(extra: &[String]) -> Vec<String> {
    let mut v = vec![".".to_string(), EXCLUDE.to_string()];
    v.extend(extra.iter().map(|p| format!(":(exclude){p}")));
    v
}

fn with_spec<'a>(head: &[&'a str], spec: &'a [String]) -> Vec<&'a str> {
    let mut v = head.to_vec();
    v.push("--");
    v.extend(spec.iter().map(String::as_str));
    v
}

/// Rutas cambiadas o nuevas respecto al último commit (para excluir lo que genera `setup`).
pub fn changed_paths(wt: &Path) -> Result<Vec<String>> {
    Ok(git(wt, &["status", "--porcelain", "-uall"])?
        .lines()
        .filter_map(|l| l.get(3..))
        .map(|p| p.trim_matches(|c| c == 0x22 as char).replace(0x5c as char, "/"))
        .filter(|p| !p.starts_with(".granja/"))
        .collect())
}

pub fn commit_all(wt: &Path, message: &str, excl: &[String]) -> Result<bool> {
    let spec = pathspec(excl);
    git(wt, &with_spec(&["add", "-A"], &spec))?;
    let staged = Command::new("git").args(["diff", "--cached", "--quiet"]).current_dir(wt).status()?;
    if staged.success() {
        return Ok(false);
    }
    let has_identity = git(wt, &["config", "user.email"]).map(|e| !e.is_empty()).unwrap_or(false);
    let mut args: Vec<&str> = vec![];
    if !has_identity {
        args.extend(["-c", "user.name=granja", "-c", "user.email=granja@localhost"]);
    }
    // Se respetan los hooks del repo: si fallan, el error vuelve al implementador.
    args.extend(["commit", "-q", "-m", message]);
    git(wt, &args)?;
    Ok(true)
}

pub fn diff(wt: &Path, base: &str, excl: &[String]) -> Result<String> {
    let range = format!("{base}..HEAD");
    let spec = pathspec(excl);
    git(wt, &with_spec(&["diff", &range], &spec))
}

pub fn diff_stat(wt: &Path, base: &str, excl: &[String]) -> Result<String> {
    let range = format!("{base}..HEAD");
    let spec = pathspec(excl);
    git(wt, &with_spec(&["diff", "--stat", &range], &spec))
}
