# APIs y back

- **Capas:** controlador/handler (HTTP: valida, traduce, responde) → caso de uso/servicio (negocio) → repositorio/cliente (BD, servicios externos). El controlador no contiene reglas de negocio.
- **DTOs** de entrada y salida separados de las entidades; nunca expongas la entidad de BD tal cual (fugas de campos, acoplamiento).
- **Validación** de toda entrada en el borde (esquemas: FluentValidation, Zod, Pydantic, Bean Validation…), con errores claros.
- **Respuestas coherentes:** un formato de error único (p. ej. RFC 9457 Problem Details), códigos HTTP correctos, sin trazas internas al cliente.
- **Autenticación y autorización** en el servidor en cada endpoint; comprueba que el recurso pertenece al usuario/tenant (evita IDOR).
- **Idempotencia** en operaciones que pueden reintentarse (pagos, webhooks): clave de idempotencia o comprobación previa.
- **Paginación y límites** en todos los listados; filtros validados.
- **Tiempos de espera y reintentos** con backoff en llamadas externas; circuit breaker si un servicio cae a menudo.
- **Configuración** por entorno (variables/archivos por entorno), nada hardcodeado; secretos en el gestor de secretos.
- **Logs estructurados** con id de correlación; sin datos personales ni tokens; niveles correctos.
- **Asincronía:** no bloquees hilos con esperas síncronas (`.Result`, `.Wait()`), propaga cancelación.
- **Versionado de API** cuando hay clientes externos; cambios incompatibles solo en una versión nueva.
- **.NET:** `async` de punta a punta, `IOptions` para configuración, EF Core con `AsNoTracking` en lecturas y migraciones versionadas; inyección por constructor.
