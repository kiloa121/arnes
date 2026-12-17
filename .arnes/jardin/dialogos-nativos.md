---
title: Nada de confirm/alert/prompt del navegador en la interfaz
pattern: '(^|[^\w.])(confirm|alert|prompt)\('
globs: ["src/ui/**"]
fix: Usa ask({ title, body, ok, danger }) para confirmar y flash(texto) para avisar.
---
El diálogo nativo muestra "127.0.0.1 dice", no se puede estilizar y delata que la app es una web.
