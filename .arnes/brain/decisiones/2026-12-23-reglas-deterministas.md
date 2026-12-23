---
title: "Cada error repetible termina en la regla determinista más fuerte posible"
summary: "Escalera: tipos → test de arquitectura/lint → mala hierba → markdown; el CI y la granja fallan por lo nuevo."
---
Como en el video de la Software Factory: una regla en markdown se olvida; una que impide compilar, falla un test o
bloquea la escritura, no. La skill `jardin` sigue la escalera (tipos, test de arquitectura o lint del proyecto,
mala hierba de arnes, y solo al final markdown), y cada regla lleva su test.

- `arnes jardin --desde <rama>` (o `GRANJA_BASE`) falla solo por malas hierbas nuevas; la granja lo añade sola a sus
  checks en repos con `.arnes/`, y el CI de arnes corre `arnes jardin --exit-code`.
- arnes tiene su propio test de arquitectura (`test/arquitectura.test.ts`): core, adapters, guardian y brain no
  importan de ui ni de cli. La regla cli → ui se añade cuando el tablero y la granja pasen al núcleo.
- Aplicado a un error propio: el CI falló por `cargo fmt`; ahora `npm run check` lo comprueba (`fmt:rust`).
