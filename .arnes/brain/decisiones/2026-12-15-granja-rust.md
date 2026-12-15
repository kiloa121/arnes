---
title: La granja de software es un binario Rust aparte que orquesta los CLI de las IAs; arnes sigue en TypeScript
status: vigente
globs: ["granja/**"]
---
**Contexto:** el usuario quiere una "granja": varias IAs implementan, hacen QA (Copilot) y revisan en bucle hasta que el cambio queda bien. La pidió en Rust, con buenas prácticas y gastando pocos tokens.
**Decisión:** crear `granja/`, un crate Rust independiente.
- Llama a los CLI en modo no interactivo (`claude -p`, `opencode run`, `copilot -p`, `cursor-agent -p`, `codex exec`). No usa SDKs ni APIs.
- Trabaja en un worktree aislado (`granja/<id>`) con un commit por intento.
- Los checks son comandos (no IA) y el revisor solo recibe el diff.
- El informe se guarda en `.git/granja/<id>`.
- La configuración está en `.arnes/granja.toml`, global y de repo.
**Alternativas:** reescribir arnes en Rust. Se descartó: rehacía lo que ya funciona y la D1 sigue vigente para el compilador de config.
**Consecuencias:**
- En Windows se usa el toolchain GNU (sin Visual Studio). `clap` va sin la feature `color`, porque `windows-sys` pide `dlltool`.
- Los prompts se pasan por archivo (`.granja/<paso>.md`, excluido de los commits) para evitar los límites y el escapado de argumentos en los `.cmd`.
- Pendiente: ejecutar cada paso en terminales de Orca.
