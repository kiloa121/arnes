---
name: proyecto-nuevo
description: Lo que todo proyecto debe traer desde el día uno, en cualquier lenguaje. Usar al crear un proyecto, servicio, librería o app desde cero, o al "montar la base" de uno existente que no la tiene.
---

# Proyecto nuevo

Antes de crear nada, confirma con el usuario lenguaje, framework y base de datos si no están claros; usa la plantilla oficial del framework (`dotnet new`, `ng new`, `npm create vite`, `cargo new`…) en vez de inventar la estructura.

## Lo que debe quedar desde el primer commit

- [ ] **Estructura por capas** según la skill `buenas-practicas` (interfaz → aplicación → dominio → infraestructura), sin sobrediseñar: carpetas que se usan hoy.
- [ ] **Linter y formateador** con la configuración estándar de la comunidad, y el editor configurado (`.editorconfig`).
- [ ] **Tests** con el runner habitual del lenguaje y **un primer test real**.
- [ ] **Un solo comando de verificación** (p. ej. `npm run check`, `make check`, `dotnet test`) que corre lint + tipos + tests + build.
- [ ] **CI** que corre ese comando en cada push y PR.
- [ ] **`.gitignore`** del lenguaje (sin `node_modules`, `bin/obj`, `target`, `.env`…).
- [ ] **`.env.example`** con las variables necesarias y **sin valores reales**; la app falla claro al arrancar si falta una.
- [ ] **Dependencias fijadas** con lockfile; versión del runtime fijada (`.nvmrc`, `global.json`, `rust-toolchain.toml`, `.python-version`).
- [ ] **Configuración por entorno** (desarrollo, pruebas, producción) sin secretos en archivos versionados.
- [ ] **Logs estructurados** y **manejo de errores centralizado** (middleware/handler global con formato de error único).
- [ ] **Base de datos** (si hay): migraciones desde el inicio, usuario con permisos mínimos y datos de prueba por script.
- [ ] **Seguridad base** (skill `seguridad`): cabeceras, CORS explícito, autenticación decidida desde el inicio.
- [ ] **README** con qué es, cómo arrancarlo, cómo probarlo y cómo desplegarlo.
- [ ] **`arnes init`** para que el proyecto herede este estándar, el guardián y el cerebro.

Termina corriendo el comando de verificación y mostrando que pasa.
