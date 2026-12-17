---
title: Un <form method="dialog"> con un campo required no se cierra con Cancelar ni con la X
summary: Los botones de cerrar van con type="button" y cierran a mano (dialog.close()).
globs: ["src/ui/**"]
---
El envío del form valida primero: con el campo obligatorio vacío, el diálogo se queda abierto y parece que la X no funciona.
