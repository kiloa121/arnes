---
title: En Windows, matar npm o cmd deja vivo al node hijo
summary: Para cerrar un servidor lanzado vía cmd/npm hay que matar el árbol (taskkill /T) o cerrar la ventana de la app.
globs: ["app/**","src/ui/**"]
---
TaskStop o kill sobre el proceso padre dejaba node escuchando en el puerto y el siguiente arranque fallaba con "puerto ocupado". La app lo resuelve con taskkill /T /F al salir.
