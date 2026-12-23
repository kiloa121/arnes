---
name: buenas-practicas
description: Diseño y buenas prácticas para cualquier lenguaje, framework o base de datos. Usar antes de escribir o revisar código, al elegir estructura o patrones, al tocar una tecnología del proyecto (front, API, base de datos, móvil, scripts, infraestructura) o cuando el usuario pida "buenas prácticas", "patrones", "código limpio" o "arquitectura".
---

# Buenas prácticas

Objetivo: el código más simple que resuelve bien el problema, coherente con el repo y fácil de cambiar mañana.

## 1. Detecta la tecnología (no la supongas)

Mira los archivos del repo antes de escribir:

| Señal | Tecnología |
|---|---|
| `package.json` (+ `angular.json`, `next.config.*`, `vite.config.*`, `nest-cli.json`) | Node/TS y su framework |
| `*.csproj`, `*.sln`, `Program.cs` | .NET (ASP.NET Core, EF Core…) |
| `pom.xml`, `build.gradle*` | Java/Kotlin (Spring…) |
| `pyproject.toml`, `requirements.txt`, `manage.py` | Python (Django, FastAPI…) |
| `go.mod` · `Cargo.toml` · `composer.json` · `Gemfile` · `pubspec.yaml` | Go · Rust · PHP · Ruby · Flutter |
| `migrations/`, `*.sql`, `schema.prisma`, cadenas de conexión, `docker-compose.yml` | base de datos y su motor |
| `*.tf`, `*.bicep`, `Dockerfile`, `k8s/`, `.github/workflows/` | infraestructura y CI |

Lee 2-3 archivos parecidos a lo que vas a crear y **copia sus convenciones** (estructura, nombres, manejo de errores, tests). Las convenciones del repo ganan a las preferencias personales; si una convención es insegura, dilo en vez de seguirla.

## 2. Aplica la guía de esa tecnología

- Sigue la guía oficial y el estilo idiomático (p. ej. guías de Angular, .NET, Python PEP 8, Effective Go, Rust API Guidelines).
- Usa las herramientas que el repo ya tiene (linter, formateador, tests) y déjalas en verde.
- Si dudas entre dos formas válidas, elige la que ya use el repo; si no hay precedente, la más simple.

Guías por área (lee solo la que aplique):
- Diseño y patrones: `references/diseno.md`
- Front (web): `references/front.md` — además las skills `diseno-ui`, `web-design-guidelines` y, en React, `vercel-react-best-practices` y `vercel-composition-patterns`.
- APIs y back: `references/back.md`
- Bases de datos: `references/datos.md`
- Móvil, scripts/CLI e infraestructura: `references/movil-cli-iac.md`

## 3. Cierra bien

- Tests por comportamiento (skill `test-driven-development`); ante un fallo, causa raíz (`systematic-debugging`).
- Si toca entradas externas, autenticación, datos personales o red: skill `seguridad`.
- Relee el diff como revisor (skill `requesting-code-review` para una revisión independiente en cambios grandes).
