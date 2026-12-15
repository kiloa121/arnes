# Cerebro

Memoria persistente del proyecto, **compartida por todas las IAs**. No es un saco donde
cae todo: está separada por **alcance** y por **tipo**, y la IA solo carga un índice.

## Separación

| Tipo | Dónde | Qué va | Ciclo de vida |
| --- | --- | --- | --- |
| Mapa | `.arnes/brain/mapa.md` | Una línea por zona del código: dónde está cada cosa | Se actualiza al crear/mover módulos |
| Decisiones | `.arnes/brain/decisiones/AAAA-MM-DD-slug.md` | Qué se decidió, por qué y qué se descartó | `vigente` → `reemplazada` (nunca se borran) |
| Lecciones | `.arnes/brain/lecciones/slug.md` | Errores no obvios y su solución, con `globs` de dónde aplican | Si se repiten → se vuelven regla |
| Dudas resueltas | `.arnes/brain/qa.md` | Respuestas del usuario que pueden volver a salir | Se acumulan |
| Progreso | `.arnes/brain/progreso.json` | Tareas de varios pasos y su estado | Se borran al terminar |
| Lecciones globales | `profiles/<p>/brain/lecciones/` | Lo que te sirve en **todos** los proyectos | `arnes brain promote` las mueve aquí |

Lo que **no** va al cerebro: lo que ya dice el código o git, y las reglas permanentes
(van a `.arnes/rules/`) o los procedimientos (van a skills).

## Cómo lo lee la IA (mapa con índices)

`arnes sync` escribe en `AGENTS.md` (que todas las IAs cargan siempre) una sección compacta:

```markdown
## Cerebro del proyecto
### Mapa del código
- `src/api/` — endpoints REST
### En curso
- [in_progress] Exportar reportes a PDF — falta el pie de página
### Decisiones vigentes
- 2026-12-15 Validar con zod en el borde → `.arnes/brain/decisiones/2026-12-15-zod.md`
### Lecciones (léelas si tocas esas rutas)
- [test/api/**] Los tests de API necesitan Redis → `.arnes/brain/lecciones/redis.md`
### Dudas resueltas
`.arnes/brain/qa.md` tiene 4 respuestas del usuario: búscalas antes de preguntar.
### Lecciones generales (de todos tus proyectos)
- Commits pequeños: uno por cambio lógico
```

Una línea por nota, con su ruta. La IA abre solo lo que aplica (divulgación progresiva).
Hay topes por sección para que el índice nunca crezca sin control.

## Cómo se va llenando solo

1. **Skill `cerebro`** (integrado, generado para todas las IAs): protocolo y formatos de qué
   registrar y cuándo.
2. **Instrucción en AGENTS.md**: registrar antes de dar una tarea por terminada.
3. **Hooks (Claude Code y Codex)**:
   - `session-start`: inyecta las tareas abiertas y marca el inicio de la sesión.
   - `stop`: si en la sesión cambió código y no se registró nada, le recuerda a la IA
     (una sola vez por conjunto de cambios) que registre lo relevante. Si el cerebro cambió
     y `arnes` está instalado, regenera el índice.

Probado en vivo con Claude Code: tras crear una función, la IA registró sola la decisión de
diseño con contexto, alternativas y consecuencias.

## Comandos

```powershell
arnes brain init        # crea .arnes/brain/ (arnes init ya lo hace)
arnes brain status      # cuántas notas hay de cada tipo
arnes brain lint        # rutas del mapa que ya no existen, duplicados, tareas viejas…
arnes brain promote <lección> [--profile base]   # pasarla a tu perfil global
```

## Configuración

```yaml
brain:
  enabled: true     # false: sin sección en AGENTS.md, sin skill y sin hooks
  reminder: true    # recordatorio al terminar (Claude/Codex)
```
