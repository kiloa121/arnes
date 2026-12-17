---
title: "En la nube, mirar es libre; crear o cambiar recursos se pausa y borrar se bloquea"
summary: "Reglas azure-destroy y cloud-change del guardián, más la norma jarvis de terminar el trabajo sin stubs."
---
Crear recursos cuesta dinero y cambiar los vivos afecta servicios; la IA lo hacía "porque sí" o dejaba
"falta crear el servicio" al usuario. `cloud-change` (categoría `nube`) no es destructiva: su mensaje pide a la IA
explicar qué recurso, por qué, costo estimado y cómo se deshace; el usuario lo ejecuta (`! comando`) o lo añade a
`guardian.allow`. Se desactiva por repo con `guardian.disable: [cloud-change]`. La categoría ahora viaja al script
generado (antes solo id, patrón y motivo). El perfil jarvis trae malas hierbas contra `NotImplementedException` y
`throw new Error("not implemented")`.
