---
name: jardin
description: Convierte una mala práctica en una regla que ninguna IA puede volver a escribir (.arnes/jardin/). Usar al arreglar un error cuya causa es un patrón que puede repetirse en otros sitios, o cuando el usuario diga "mala práctica", "esto está en varias partes", "que no vuelva a pasar" o "mala hierba".
---

# Jardín: arrancar malas hierbas de raíz

Un error suele venir de una mala práctica que también está en otros sitios, aunque ahí aún no haya fallado.
Y la IA copia lo que ya existe. Por eso no basta con arreglar el caso: hay que registrar el patrón,
limpiarlo en todo el repo y bloquearlo para que nadie lo vuelva a escribir.

## Cuándo crear una mala hierba

- La causa del fallo es una forma de escribir código (no un dato o un caso aislado).
- Se puede reconocer con una expresión regular sin muchos falsos positivos.
- Hay una forma correcta clara para reemplazarla.

Si no se puede expresar con una regex fiable, regístralo como lección del cerebro en vez de en el jardín.

## Pasos

1. Crea `.arnes/jardin/<id>.md` (id en kebab-case):

   ```markdown
   ---
   title: Nada de fechas con new Date() en los DTO
   pattern: 'new Date\('
   globs: ["src/**/dto/*.ts"]
   fix: Usa DateTime.fromISO() de luxon; el servidor está en UTC.
   ---
   Rompió el reporte del 2026-12-10: las fechas salían con la zona del servidor.
   ```

   - `pattern`: regex de JavaScript sobre UNA línea. Debe encajar con lo malo y NO con la forma correcta.
     Ponla entre comillas SIMPLES: en YAML no interpretan las barras (`'console\.log\('`). Con comillas
     dobles habría que duplicarlas.
   - `globs`: limita a donde aplica (sin globs, a todo el repo). `flags: i` si no importan mayúsculas.
   - `fix`: una frase con la forma correcta; es lo que verá la IA bloqueada.
2. Comprueba la regex: `arnes jardin` lista dónde aparece. Ajusta hasta que solo salga lo que de verdad está mal.
3. `arnes sync`: desde ese momento todas las IAs la ven en sus instrucciones y el guardián bloquea escribirla.
4. Limpia lo que ya existe: corrígelo tú si son pocos sitios, o `arnes jardin arrancar <id>` para que la
   granja lo haga en una rama aislada. Al final `arnes jardin` debe salir limpio.
5. Si el usuario quiere la regla en todos sus proyectos, va en `~/.arnes/jardin/` (config global).
