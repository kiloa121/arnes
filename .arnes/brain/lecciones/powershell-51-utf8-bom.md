---
title: PowerShell 5.1 lee los .ps1 sin BOM como ANSI y rompe los acentos
summary: install.ps1 debe guardarse en UTF-8 con BOM. Al generarlo desde node/bash, no escribir rutas con "\b" o "\c" entre comillas dobles de JS.
globs: ["install.ps1", "**/*.ps1"]
---
Se vio al probar `install.ps1`: "instálalo" salía como "instÃ¡lalo" en Windows PowerShell 5.1 (el que trae Windows).
- Guardar los `.ps1` con BOM (`EF BB BF`). PowerShell 7 y `irm | iex` también lo aceptan.
- Al editar el script con un `node -e` o un heredoc, `"\.cargo\bin"` metió un retroceso (`\b`) invisible en la ruta. Usar `Join-Path` con barras normales y editar con la herramienta Edit.
