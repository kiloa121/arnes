# Estándar de calidad para todas las IAs y la granja — diseño

Fecha: 2026-12-23 · Proyecto 1 de 3 (después: granja dentro de Orca; luego ambientes GitHub/Azure DevOps).

## Intención

El usuario quiere que todo lo que pida o se construya, desde cero o sobre algo existente, con cualquier IA
(su chat o los agentes de la granja), salga con lo mejor: buen diseño, seguridad, reutilización, diagnóstico
por causa raíz y verificación real. Debe valer para **cualquier lenguaje, framework o base de datos**, no solo
para los que usa hoy (TypeScript, .NET 8 + Angular, Rust).

## Metas

- Un único estándar del que beben a la vez las IAs del chat (vía `AGENTS.md`/`CLAUDE.md` generados) y la granja
  (vía sus prompts). Una sola fuente: no se copia texto entre los dos.
- Principios universales siempre activos + guía específica de la tecnología detectada, cargada solo cuando aplica.
- Lo que se pueda comprobar con código se bloquea al escribirlo (jardín + guardián), no se queda en consejo.
- La granja deja de ser más laxa que el chat: su revisor rechaza trabajo con mal diseño, fallos de seguridad o duplicación.

## No-metas

- No instalar escáneres externos (gitleaks, semgrep, trivy…). Si están instalados, se pueden usar; si no, nada.
- No reescribir código existente de los proyectos para cumplir el estándar (el jardín lo señala; arrancarlo es aparte).
- Ambientes GitHub/Azure y granja en Orca: proyectos 2 y 3.

## Anti-metas (sería un fracaso aunque funcione)

- Reglas siempre activas largas que encarecen cada sesión: el bloque siempre activo no pasa de ~30 líneas.
- Falsos positivos del guardián que bloquean trabajo legítimo (lección `guardian-falsos-positivos.md`).
- Patrones de diseño por adorno: el estándar pide simplicidad y patrones solo cuando resuelven un problema real.
- Que la granja se quede atascada para siempre por vulnerabilidades heredadas que la tarea no tocó.

## Enfoques considerados

1. **Perfil nuevo `calidad`, heredado por `jarvis`** (elegido). Separado del estilo de conversación (`jarvis`) y de las
   skills de terceros (`base`); como `jarvis` lo extiende, todo lo que ya hereda `jarvis` (este repo, `base`, la config
   global) lo recibe sin tocar cada proyecto.
2. Meterlo todo en `jarvis`. Más simple, pero mezcla "cómo habla" con "cómo programa"; quien quiera el estándar sin
   el estilo Jarvis no podría.
3. Que cada agente lea un documento suelto. Sin generación ni guardián: no llega a todas las IAs ni se puede bloquear.

Ambientes: el usuario eligió que arnes use `gh`/`az` directamente (código fijo), no una IA con conectores. Aplica al proyecto 3.

## Diseño

### Capa 1 — reglas siempre activas (`profiles/calidad/rules/calidad.md`, `root: true`)

Cortas (≤ 30 líneas en total), universales, en español. Secciones:

- **Reutilización:** buscar en el repo antes de crear (funciones, componentes, utilidades, dependencias ya instaladas);
  extender lo existente antes que duplicar; no añadir una dependencia si la plataforma o el repo ya lo resuelven.
- **Diseño:** una responsabilidad por unidad; capas separadas (interfaz → aplicación → dominio → infraestructura) sin
  lógica de negocio en la interfaz ni en controladores; dependencias inyectadas, no instanciadas a mano; nombres que
  dicen qué hacen; funciones cortas; errores explícitos (nunca tragárselos); el patrón más simple que resuelve el problema.
- **Seguridad:** nada de secretos en el código ni en logs (variables de entorno o gestor de secretos); validar toda
  entrada en el borde; consultas parametrizadas; autenticación y autorización en el servidor, nunca solo en el cliente;
  permisos mínimos (también el usuario de base de datos); no registrar datos personales ni tokens; dependencias fijadas.
- **Datos:** cambios de esquema por migraciones versionadas; índices para las consultas reales; sin `SELECT *` en
  código de producción; transacciones donde haya varias escrituras que deben ir juntas.
- **Pruebas y diagnóstico:** tests por comportamiento junto al cambio; ante un fallo, causa raíz antes de tocar código
  (skill `systematic-debugging`); "listo" solo con tests/build corridos de verdad.
- **Al empezar algo desde cero:** usar la skill `proyecto-nuevo`. **Al tocar una tecnología:** usar `buenas-practicas`.

Las reglas de `jarvis/rules/comportamiento.md` que ya cubren reutilización y verificación se quedan allí (son de
comportamiento); `calidad.md` no las repite, las amplía.

### Capa 2 — skills a demanda (`profiles/calidad/skills/`)

- **`buenas-practicas`** — se usa al escribir o revisar código. Paso 1: detectar la tecnología por los archivos del repo
  (manifiestos de paquetes, proyectos, archivos de framework, migraciones, `docker-compose`, cadenas de conexión). Paso 2:
  aplicar la guía oficial de esa tecnología. Contiene: checklist universal de diseño (cuándo sí y cuándo no usar
  repositorio, servicio, fábrica, estrategia, adaptador, inyección; señales de exceso de abstracción) y una sección
  breve por familia: web front (componentes, estado, accesibilidad), APIs/back (capas, DTOs, validación, idempotencia,
  paginación), bases relacionales y documentales, móvil, scripts/CLI, infraestructura como código. Para lo no cubierto:
  "sigue la guía oficial y las convenciones del repo; si dudas, pregunta". Referencias detalladas en archivos aparte
  (`references/*.md`) para no cargar todo de golpe.
- **`seguridad`** — OWASP Top 10 y ASVS en lenguaje llano y aplicable: inyección, autenticación, control de acceso,
  exposición de datos, configuración insegura, dependencias vulnerables, SSRF, deserialización, cabeceras/CORS/CSRF,
  manejo de errores y registros, secretos. Cada punto: qué es, cómo se ve en código, cómo se corrige.
- **`proyecto-nuevo`** — lo que todo proyecto trae desde el día uno: estructura por capas, linter y formateador, tests
  y un primer test, script único de verificación (tipo `npm run check`), CI que lo corre, `.gitignore`, `.env.example`
  sin valores reales, README con cómo arrancar, dependencias fijadas con lockfile, configuración por entorno,
  logs estructurados, manejo de errores centralizado, y `arnes init` para que el proyecto herede el estándar.

Las skills de superpowers (depuración, TDD, verificación, revisión) siguen en `base`.

### Capa 3 — bloqueo al escribir (`profiles/calidad/jardin/*.md`)

Solo patrones de alta certeza, multi-lenguaje, con `globs` por lenguaje. Cada uno con su `fix`:

| id | Qué bloquea | Lenguajes |
|----|-------------|-----------|
| `secreto-en-codigo` | claves con formato reconocible (AWS `AKIA…`, `-----BEGIN … PRIVATE KEY-----`, `ghp_…`, `xox[bp]-…`, `sk-…` largas) | todos los archivos de código y config |
| `catch-vacio` | `catch (…) { }` / `except: pass` / `catch { }` | JS/TS, C#, Java, Kotlin, PHP, Python |
| `eval` | `eval(` / `new Function(` / `exec(` con texto | JS/TS, Python |
| `sql-concatenado` | literal que empieza por `SELECT/INSERT/UPDATE/DELETE` seguido de `+` o interpolación `${`/`{`/`f"` | JS/TS, C#, Java, Python, PHP, Go |
| `tls-desactivado` | `rejectUnauthorized: false`, `verify=False`, `InsecureSkipVerify: true`, `ServerCertificateCustomValidationCallback … => true`, `danger_accept_invalid_certs(true)`, `NODE_TLS_REJECT_UNAUTHORIZED=0` | según el caso |

Los tests de cada hierba incluyen casos que **no** deben bloquear (comentarios, documentación, nombres de variables que
contienen "password" sin un valor, patrones dentro de tests de seguridad). Si una regla no se puede afinar sin falsos
positivos, se quita del jardín y queda solo en la skill `seguridad`. Si el formato de hierbas no permite excluir
archivos (por ejemplo `test/**` o `*.md`), el constructor lo añade (`exclude` en el esquema del jardín) con su test.

### Capa 4 — la granja a la altura (`granja/src/pipeline.rs`, `granja/src/config.rs`)

- **Una sola fuente:** los prompts de la granja no copian las reglas. El implementador, QA y revisor ya trabajan en un
  worktree del repo, donde están `AGENTS.md`/`CLAUDE.md` generados con el estándar; los prompts les ordenan seguirlos
  explícitamente y nombran las skills `buenas-practicas` y `seguridad`.
- **Revisor más exigente:** su lista pasa a ser: tarea completa; bugs y casos no cubiertos; **diseño** (capas,
  responsabilidad, abstracción justificada); **seguridad** (la lista de la skill); **duplicación** de código existente;
  **datos** (migraciones, consultas). Devuelve `CAMBIOS` si algo de eso falla; sigue ignorando gustos de estilo.
- **Auditoría de dependencias informativa:** `detect_project` detecta la herramienta disponible (`npm audit`,
  `pnpm audit`, `dotnet list package --vulnerable`, `cargo audit` si está instalado, `pip-audit` si está instalado) y la
  corre **después** de los checks. No bloquea por sí misma: su salida va al revisor, que solo pide cambios si la tarea
  **añadió o actualizó** una dependencia vulnerable. Así lo heredado no atasca la granja.

### Instalación y alcance

- `profiles/jarvis/arnes.yaml` pasa a `extends: [calidad]`. Con eso lo reciben este repo, `base` y la config global.
- **Decidido por el usuario:** los bloqueos del jardín aplican a **todos** sus proyectos, también los de clientes. Solo
  bloquean lo que una IA escribe nuevo; el código heredado aparece en el jardín y no se toca.
- `arnes sync` y `arnes sync --global` regeneran todo; la planta y el jardín de la interfaz muestran las hierbas nuevas
  sin cambios de código.
- Documentación: sección en `README.md` y `docs/` (qué trae el perfil `calidad` y cómo quitarlo).
- Cerebro: decisión "el estándar de calidad vive en el perfil `calidad`, heredado por `jarvis`".

### Decisiones tomadas tras la revisión del constructor (llamadas mías, corregibles)

- **Auditoría detectada en cada ejecución**, no en `granja init`: así la reciben los repos que ya tienen `granja.toml`
  sin reinicializar. Se puede apagar con `audit = false` en `granja.toml`.
- **Sin revisor (modo por defecto, una sola IA):** el prompt del implementador incluye una autorrevisión corta
  (diseño, seguridad, duplicación, datos) antes de terminar, y la salida de la auditoría va al informe de la tarea.
  Con revisor, además, la revisión exigente de la capa 4.
- **`catch` vacío con motivo sí se permite:** `catch-vacio` solo bloquea bloques realmente vacíos; un comentario dentro
  (`catch { /* best-effort: … */ }`) lo justifica. Los 4 `catch {}` vacíos que ya tiene este repo
  (`src/guardian/generate.ts`, `src/ui/index.html`) reciben su comentario como parte de este trabajo.

## Verificación

- `npm run check` (typecheck + tests) y `cargo test` de la granja en verde.
- Tests nuevos: cada hierba con casos que bloquean y que no; el perfil `calidad` se hereda vía `jarvis` y aparece en
  el `AGENTS.md` generado; los prompts de la granja nombran el estándar y el revisor incluye diseño y seguridad;
  `detect_project` añade la auditoría solo si la herramienta existe.
- Medir el coste: tokens del bloque siempre activo antes/después (`arnes` ya estima tokens) y reportarlo.

## Lo que queda al constructor

- Redacción exacta de reglas y skills dentro de los límites de arriba.
- Expresiones regulares concretas de cada hierba, afinadas con sus tests.
- Cómo detectar si `cargo audit`/`pip-audit` están instalados (p. ej. probar `--version`).
