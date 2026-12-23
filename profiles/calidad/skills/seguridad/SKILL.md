---
name: seguridad
description: Seguridad práctica para cualquier lenguaje (OWASP Top 10 y ASVS en llano). Usar al tocar entradas de usuario, autenticación, sesiones, permisos, datos personales, archivos subidos, llamadas a otros servicios, configuración de servidores o dependencias, y al revisar código con riesgo de seguridad.
---

# Seguridad

Para cada punto: cómo se ve el fallo en el código y cómo se corrige. Revisa los que apliquen al cambio.

1. **Control de acceso** — Fallo: el endpoint confía en el id que manda el cliente (`/facturas/123` de otro usuario), o la autorización solo está en el front. Corrección: comprobar en el servidor, en cada operación, que el recurso pertenece al usuario/tenant; denegar por defecto.
2. **Inyección** (SQL, NoSQL, comandos, LDAP) — Fallo: concatenar entrada en consultas o comandos de shell. Corrección: consultas parametrizadas/ORM; APIs que reciben argumentos en lista en vez de una cadena de shell; validar con lista de permitidos.
3. **Autenticación y sesiones** — Fallo: contraseñas con hash débil, tokens sin expiración, sesión que no se invalida al salir. Corrección: proveedor de identidad (Entra ID, Auth0…) o hash lento (Argon2id/bcrypt); tokens con expiración corta y rotación; MFA donde importe; limitar intentos.
4. **Exposición de datos** — Fallo: devolver la entidad completa, registrar datos personales o tokens, errores con trazas. Corrección: DTOs con solo lo necesario; logs sin datos sensibles; errores genéricos al cliente y detalle en logs internos; TLS siempre.
5. **Configuración insegura** — Fallo: modo debug en producción, CORS `*` con credenciales, cabeceras ausentes, puertos o paneles abiertos. Corrección: configuración por entorno; CORS con orígenes explícitos; cabeceras (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `frame-ancestors`); cerrar lo que no se usa.
6. **Dependencias vulnerables** — Fallo: versiones sin fijar o con CVE conocidos. Corrección: lockfile; auditoría (`npm audit`, `dotnet list package --vulnerable`, `pip-audit`, `cargo audit`); actualizar con tests.
7. **Secretos** — Fallo: claves en el código, en el repo o en logs. Corrección: variables de entorno o gestor de secretos; `.env.example` sin valores; rotar cualquier secreto que haya llegado a git.
8. **XSS** — Fallo: insertar HTML con datos de fuera (`innerHTML`, `dangerouslySetInnerHTML`, `bypassSecurityTrust*`). Corrección: dejar que el framework escape; si hace falta HTML, sanear con una librería probada; CSP.
9. **CSRF** — Fallo: acciones con cookies de sesión sin protección. Corrección: tokens anti-CSRF o `SameSite=Lax/Strict`; acciones que cambian estado nunca por GET.
10. **SSRF** — Fallo: el servidor pide una URL que manda el usuario. Corrección: lista de dominios permitidos; bloquear IPs internas y metadatos de la nube.
11. **Deserialización y subida de archivos** — Fallo: deserializar tipos arbitrarios; aceptar cualquier archivo y guardarlo en una ruta que da el usuario. Corrección: formatos de datos simples (JSON) con esquema; validar tipo y tamaño; nombres generados; almacenamiento fuera de la raíz web; antivirus si aplica.
12. **Registro y monitoreo** — Fallo: no hay rastro de intentos fallidos o cambios de permisos. Corrección: registrar eventos de seguridad (sin datos sensibles) con alertas.

Si encuentras un fallo fuera del alcance de la tarea, avísalo al usuario en vez de dejarlo pasar en silencio.
