---
title: "git merge --no-ff falla en CI: no hay identidad de git"
summary: Los tests que hacen merge o commit configuran user.email/user.name en su repo de prueba.
globs: ["test/**"]
---
En local pasa porque la identidad global existe; en GitHub Actions falla con "Committer identity unknown".
