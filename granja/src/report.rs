//! Informe de una ejecución (Markdown legible + run.json para la futura GUI).

use crate::pipeline::Outcome;

pub fn fmt_secs(s: u64) -> String {
    if s >= 60 { format!("{}m{:02}s", s / 60, s % 60) } else { format!("{s}s") }
}

pub fn fmt_tokens(t: u64, estimated: bool) -> String {
    let n = if t >= 1000 { format!("{:.1}k", t as f64 / 1000.0) } else { t.to_string() };
    if estimated { format!("~{n}") } else { n }
}

pub fn markdown(o: &Outcome) -> String {
    let (tokens, est) = o.tokens();
    let mut s = format!(
        "# Granja · {}\n\n**Tarea:** {}\n\n**Resultado:** {} — {}\n\n\
         - Rama: `{}` (base `{}`)\n- Carpeta de trabajo: `{}`\n- Intentos: {}\n- Tokens: {}{}\n\n",
        o.id,
        o.task,
        if o.approved { "✅ aprobado" } else { "❌ no aprobado" },
        o.reason.lines().next().unwrap_or(""),
        o.branch,
        &o.base[..o.base.len().min(8)],
        o.worktree.display(),
        o.attempts,
        fmt_tokens(tokens, est),
        if o.cost() > 0.0 { format!(" · costo medido {:.3} USD", o.cost()) } else { String::new() },
    );
    s += "| # | Paso | Quién | Resultado | Tiempo | Tokens |\n|---|---|---|---|---|---|\n";
    for st in &o.steps {
        s += &format!(
            "| {} | {} | {} | {} {} | {} | {} |\n",
            st.attempt,
            st.kind.label(),
            st.who.replace('|', "\\|"),
            if st.ok { "✓" } else { "✗" },
            st.detail.replace('|', "\\|").replace('\n', " "),
            fmt_secs(st.seconds),
            if st.tokens > 0 { fmt_tokens(st.tokens, st.estimated) } else { "—".into() },
        );
    }
    if !o.approved && o.reason.contains('\n') {
        s += &format!("\n## Último problema\n\n{}\n", o.reason);
    }
    s += &format!(
        "\n## Siguiente paso\n\n- Ver el cambio: `git diff {}...{}`\n- Unirlo a tu rama: `git merge --no-ff {}`\n- Descartarlo: `granja descartar {}`\n",
        &o.base[..o.base.len().min(8)],
        o.branch,
        o.branch,
        o.id
    );
    s
}
