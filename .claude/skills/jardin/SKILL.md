---
name: jardin
description: Convierte un error o una mala práctica en una regla determinista que falla sola (tipos, test de arquitectura, lint o mala hierba de .arnes/jardin/) para que ninguna IA ni persona la repita. Usar al arreglar un error cuya causa puede repetirse, cuando el usuario rechaza algo ("esto está mal", "que no vuelva a pasar"), o cuando diga "mala práctica", "regla", "esto está en varias partes" o "mala hierba".
---

# Jardín: reglas que fallan solas

Un error suele venir de una práctica que también está en otros sitios, y la IA copia lo que ya existe.
Una regla en markdown se olvida; una regla que **impide compilar, falla un test o bloquea la escritura**
no. Por eso cada error repetible termina en la regla determinista más fuerte posible.

## La escalera: elige el escalón más alto que funcione

1. **Tipos** — que el estado inválido no se pueda escribir: un tipo validado (`Email`, `UserId`) en vez de
   `string`, uniones/`enum` cerrados en vez de texto libre, constructores privados con fábrica que valida,
   `readonly`, opciones obligatorias en vez de `null`. Falla al compilar.
2. **Test de arquitectura o regla de lint del propio proyecto** — impone capas, SOLID e inversión de
   dependencias rompiendo `check`/CI:
   - TS/JS: un test que lea los imports (ver `test/arquitectura.test.ts` de arnes), `dependency-cruiser`
     o `no-restricted-imports` de ESLint.
   - .NET: NetArchTest o ArchUnitNET en el proyecto de tests; analizadores Roslyn; `internal` + proyectos separados.
   - Java/Kotlin: ArchUnit. Python: `import-linter`. Go: paquetes `internal/`. Rust: visibilidad (`pub(crate)`) y módulos.
   - Regla de lint del linter que el repo ya usa (sin añadir herramientas nuevas si no hace falta).
3. **Mala hierba de arnes** (`.arnes/jardin/<id>.md`) — cuando el patrón se reconoce con una regex y no hay
   herramienta del lenguaje para lo anterior. El guardián la bloquea al escribir y `arnes jardin --desde <rama>`
   la hace fallar en el CI y en la granja.
4. **Regla o lección en markdown** — solo si nada de lo anterior es posible (criterio, no patrón). Va al
   cerebro como lección.

Cada regla nueva lleva **su test**: un caso que la viola (debe fallar) y uno correcto (debe pasar). Una regla
sin test no está terminada.

## Mala hierba de arnes (escalón 3)

1. Crea `.arnes/jardin/<id>.md` (id en kebab-case):

   ```markdown
   ---
   title: Nada de fechas con new Date() en los DTO
   pattern: 'new Date\('
   globs: ["src/**/dto/*.ts"]
   exclude: ["**/*.test.ts"]
   fix: Usa DateTime.fromISO() de luxon; el servidor está en UTC.
   ---
   Rompió el reporte del 2026-12-10: las fechas salían con la zona del servidor.
   ```

   - `pattern`: regex de JavaScript (puede abarcar varias líneas con `\s`). Debe encajar con lo malo y NO con
     la forma correcta. Comillas SIMPLES en YAML (`'console\.log\('`); una comilla simple dentro se duplica.
   - `globs` / `exclude`: dónde aplica y dónde no (tests y docs que citan el patrón). `flags: i` si no importan mayúsculas.
   - `fix`: una frase con la forma correcta; es lo que verá quien quede bloqueado.
2. Comprueba: `arnes jardin` lista dónde aparece; ajusta hasta que solo salga lo que de verdad está mal.
3. `arnes sync`: todas las IAs la ven y el guardián bloquea escribirla (solo lo nuevo; lo heredado no).
4. Limpia lo que ya existe: a mano si son pocos sitios, o `arnes jardin arrancar <id>` con la granja.
5. Si debe valer en todos los proyectos del usuario, va en `~/.arnes/jardin/` (config global).

## En el CI

Añade `arnes jardin --desde origin/main` (o la rama base) al pipeline: falla si el cambio trae malas
hierbas nuevas, aunque las haya escrito alguien sin el guardián. La granja ya lo corre sola en los repos con `.arnes/`.
