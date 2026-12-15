---
name: cerebro
description: Consulta y registra la memoria persistente del proyecto en .arnes/brain/ (mapa, decisiones, lecciones, dudas resueltas, progreso). Usar al empezar una tarea para buscar contexto y SIEMPRE antes de terminar una tarea con cambios relevantes.
---

# Cerebro del proyecto

Memoria compartida por todas las IAs. El índice está en `AGENTS.md` (sección "Cerebro del proyecto").
**Nunca cargues todo:** abre solo las notas que apliquen a tu tarea.

## Al empezar

1. Lee el índice en AGENTS.md: mapa, tareas en curso, decisiones y lecciones.
2. Si vas a tocar rutas que tienen lecciones (`[src/api/**] …`), ábrelas antes de editar.
3. Antes de preguntarle algo al usuario, busca en `.arnes/brain/qa.md`.

## Al terminar (antes de decir "listo")

Registra solo lo que le sirva a la próxima sesión. Lo que ya está en el código o en git no se registra.
Edita la nota existente en vez de crear una duplicada.

| Pasó esto | Dónde registrarlo |
| --- | --- |
| Se eligió un enfoque, librería o arquitectura (con alternativas) | `decisiones/AAAA-MM-DD-slug.md` |
| Un error costó encontrarlo, o hay algo no obvio del código o del entorno | `lecciones/slug.md` |
| El usuario respondió una duda que puede volver a salir | `qa.md` |
| Empezó, avanzó, se bloqueó o terminó una tarea de varios pasos | `progreso.json` |
| Se creó, movió o borró un módulo o carpeta importante | `mapa.md` |
| Una lección sirve en TODOS los proyectos, no solo en este | `lecciones/` con `scope: global` |

Si una lección se repite o es una regla permanente, propón al usuario convertirla en regla (`.arnes/rules/`).

## Formatos

**Decisión** (`.arnes/brain/decisiones/2026-12-15-usar-zod.md`):
```markdown
---
title: Validar entradas con zod en el borde de la API
status: vigente          # vigente | reemplazada | propuesta
globs: ["src/api/**"]    # opcional
---
**Contexto:** por qué hubo que decidir.
**Decisión:** qué se eligió.
**Alternativas:** qué se descartó y por qué.
**Consecuencias:** qué implica a futuro.
```
Si una decisión reemplaza a otra, marca la vieja como `status: reemplazada` y enlaza la nueva.

**Lección** (`.arnes/brain/lecciones/tests-api-timeout.md`):
```markdown
---
title: Los tests de API fallan por timeout si no se levanta Redis
summary: Levantar `docker compose up redis` antes de `npm test`.
globs: ["src/api/**", "test/api/**"]
---
Síntoma, causa y solución en pocas líneas.
```

**Duda resuelta** (`.arnes/brain/qa.md`, al final):
```markdown
## P: ¿Los montos se guardan en centavos o en decimales?
R: En centavos (enteros). — usuario, 2026-12-15
```

**Progreso** (`.arnes/brain/progreso.json`):
```json
{ "tasks": [
  { "id": "export-pdf", "title": "Exportar reportes a PDF", "status": "in_progress",
    "notes": "Falta el pie de página", "updated": "2026-12-15" }
] }
```
`status`: `pending` | `in_progress` | `blocked` | `done`. Borra las terminadas cuando ya no aporten.

**Mapa** (`.arnes/brain/mapa.md`): una línea por zona del código, sin detalles que cambien seguido.
```markdown
- `src/api/` — endpoints REST (un archivo por recurso)
- `src/core/` — lógica de dominio, sin dependencias de framework
```

## Después de registrar

Si `arnes` está instalado, ejecuta `arnes sync` para refrescar el índice de AGENTS.md. Si no lo está,
el índice se refresca solo en la próxima sincronización.
