---
root: true
description: Estándar de calidad para cualquier lenguaje, framework o base de datos.
---
## Calidad (cualquier lenguaje)

- **Reutiliza:** busca en el repo (funciones, componentes, utilidades, dependencias ya instaladas) antes de crear; extiende lo que existe antes que duplicar; no añadas una dependencia si la plataforma o el repo ya lo resuelven.
- **Diseño:** una responsabilidad por unidad; capas separadas (interfaz → aplicación → dominio → infraestructura), sin lógica de negocio en la interfaz ni en controladores; dependencias inyectadas; nombres que dicen qué hacen; funciones cortas; el patrón más simple que resuelve el problema (nada de abstracciones "por si acaso").
- **Errores:** explícitos y con contexto; nunca tragados en silencio; mensajes al usuario sin detalles internos.
- **Seguridad:** sin secretos en código ni en logs (variables de entorno o gestor de secretos); valida toda entrada en el borde; consultas parametrizadas; autenticación y autorización en el servidor, nunca solo en el cliente; permisos mínimos (también el usuario de base de datos); no registres datos personales ni tokens; dependencias fijadas con lockfile.
- **Datos:** cambios de esquema por migraciones versionadas; índices para las consultas reales; sin `SELECT *` en producción; transacción cuando varias escrituras deben ir juntas; paginación en listados.
- **Pruebas:** tests por comportamiento junto al cambio (caso normal, bordes y errores); un bug arreglado lleva su test de regresión.
- **Antes de escribir código** de una tecnología, usa la skill `buenas-practicas`; si toca entradas, sesiones, datos personales o red, también `seguridad`. **Al empezar un proyecto desde cero**, `proyecto-nuevo`.
- **Revisión:** antes de dar algo por terminado, relee tu diff como revisor: ¿duplica algo?, ¿mezcla capas?, ¿confía en datos de fuera?, ¿falta un test?
