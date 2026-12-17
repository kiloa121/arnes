---
title: Nada de métodos sin implementar (NotImplementedException)
pattern: 'throw\s+new\s+(System\.)?NotImplementedException'
globs: ["**/*.cs"]
fix: Implementa el método completo. Si de verdad falta una decisión o un recurso, pregunta al usuario antes de dejar el hueco.
---
Un `NotImplementedException` compila y pasa la revisión, pero revienta en producción.
