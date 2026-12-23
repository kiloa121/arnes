# Bases de datos (relacionales y documentales)

- **Migraciones versionadas** para todo cambio de esquema (EF Core, Flyway, Liquibase, Alembic, Prisma, sqlx…); nunca cambios a mano en producción. Cada migración, reversible o con plan de vuelta.
- **Consultas parametrizadas** siempre; el ORM o placeholders. Nada de SQL pegando texto.
- **Índices** para las consultas reales (filtros, joins, ordenaciones); revisa el plan de ejecución de las consultas críticas. No indexes todo: cada índice cuesta en escrituras.
- **Sin `SELECT *`** en código de producción: pide las columnas que usas.
- **Evita N+1:** carga relaciones en bloque (`Include`, `JOIN`, `IN (...)`) cuando iteras.
- **Transacciones** cuando varias escrituras deben ir juntas; cortas, sin llamadas de red dentro.
- **Integridad en la base:** claves foráneas, `NOT NULL`, restricciones `UNIQUE`/`CHECK` donde aplique; la app no es la única barrera.
- **Paginación** por clave (keyset) en tablas grandes; `OFFSET` alto es lento.
- **Usuario de la app con permisos mínimos** (sin `DROP`, sin ser dueño del esquema); credenciales en el gestor de secretos.
- **Datos personales:** solo los necesarios, cifrados en reposo si son sensibles, con política de retención.
- **Copias de seguridad** probadas (restaurar de verdad, no solo hacerlas).
- **Documentales (MongoDB, Cosmos…):** modela según los patrones de acceso; clave de partición pensada desde el inicio; valida el esquema en la app o con validadores del motor.
- **Caché** (Redis…) con expiración y clave versionada; la base sigue siendo la fuente de verdad.
