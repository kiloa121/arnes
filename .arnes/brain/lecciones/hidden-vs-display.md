---
title: "Una clase con display anula el atributo hidden"
summary: "El globo del cerebro no se ocultaba: .brain-tip tenía display: grid."
paths: ["src/ui/**"]
---
`el.hidden = true` solo aplica `display: none` desde la hoja del navegador, y cualquier regla del autor con
`display` (grid, flex, block) la pisa. Síntoma: el globo del cerebro se quedaba flotando al quitar el cursor.
Arreglo: regla global `[hidden] { display: none !important; }` al inicio del CSS de `index.html`. No quitarla.
