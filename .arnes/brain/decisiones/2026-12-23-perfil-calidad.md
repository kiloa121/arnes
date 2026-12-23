---
title: "El estándar de calidad vive en el perfil `calidad`, heredado por `jarvis`"
summary: "Reglas, skills y malas hierbas de diseño y seguridad para cualquier lenguaje; la granja las exige."
---
El usuario quiere que todo lo que construya cualquier IA (chat o granja) salga con buen diseño, seguridad y
reutilización, en cualquier lenguaje. Se separa en `profiles/calidad` (no en `jarvis`, que es cómo hablan las IAs)
y `jarvis` lo extiende, así llega a este repo, a `base` y a la config global sin tocar cada proyecto.

- Reglas siempre activas ≤ 30 líneas (+775 tokens en AGENTS.md); el detalle va en skills a demanda.
- Bloqueos solo de alta certeza y con tests de falsos positivos; las hierbas tienen `exclude` (tests y docs).
- Los bloqueos aplican a todos los proyectos, también los de clientes (decisión del usuario): solo bloquean lo nuevo.
- Granja: autorrevisión del implementador, revisor con diseño/seguridad/duplicación/datos, auditoría informativa
  (nunca bloquea; el revisor solo cuenta lo que trajo la tarea).
