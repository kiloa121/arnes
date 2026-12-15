# Arquitectura

## Flujo

```
 ~/.arnes/profiles/*  ─┐
                       ├─► loader (capas + validación zod) ─► ResolvedHarness
 <repo>/.arnes/       ─┘                                          │
                                         ┌────────────────────────┤
                                         ▼                        ▼
                              adapters/<agente>.ts       budget (avisos de contexto)
                              (archivos + notas de fidelidad)
                                         │
                              engine: dedupe compartidos + overrides
                                         │
                              writer: plan (manifiesto+hash) ─► apply / dry-run
```

| Módulo | Responsabilidad |
| --- | --- |
| `src/core/schema.ts` | Modelo canónico y esquemas de validación |
| `src/core/loader.ts` | Leer capas, resolver `extends`, fusionar con procedencia |
| `src/core/writer.ts` | Plan seguro de escritura, manifiesto, drift, backups, `.gitignore` |
| `src/core/engine.ts` | API pública (`build`, `sync`); la usan la CLI y la futura GUI |
| `src/adapters/*` | Un archivo por agente; funciones puras `ResolvedHarness -> archivos + notas` |
| `src/core/brain.ts` | Cerebro: carga de notas, índice para AGENTS.md, lint |
| `src/guardian/` | Reglas, runtime incrustable y generadores del guardián |
| `src/brain/hook.mjs` | Hook autónomo del cerebro (inicio/cierre de sesión) |
| `builtin/` | Capa integrada (skill `cerebro`), sobrescribible por cualquier capa |
| `src/cli/main.ts` | Interfaz de terminal; no contiene lógica de negocio |

El núcleo no sabe nada de terminal, así que la GUI podrá llamar a `build()`/`sync()` directamente.

## Decisiones

| # | Decisión | Por qué |
| --- | --- | --- |
| D1 | **TypeScript sobre Node 24, sin paso de build** | El cuello de botella es el modelo, no el arnés: Rust no aporta velocidad perceptible. TS itera más rápido, comparte ecosistema con la GUI y con las SDK de agentes. Node 24 ejecuta `.ts` nativo. Binario único después con Node SEA o Deno compile. |
| D2 | **Estándares abiertos como formato interno**: AGENTS.md y Agent Skills | Casi todos los agentes los leen nativamente, así que la mayoría del contenido pasa sin traducción. |
| D3 | **Generar archivos, no symlinks** | Los symlinks fallan en Windows y git los maneja de forma inconsistente. |
| D4 | **Manifiesto con hash**, nunca pisar lo ajeno | Diferencia entre lo que generó arnes y lo que editó una persona o el propio agente. `--force` siempre deja backup. |
| D5 | **Reporte de fidelidad** (full / lossy / skipped) | Nada se pierde en silencio. Hooks y permisos son lo más incompatible entre agentes. |
| D6 | **Herencia con semántica explícita** | Por id; `null`/`disable` para quitar; `deny` acumulativo e imborrable (seguridad). Otras herramientas solo concatenan o usan el global como "fallback". |
| D7 | **Reglas por ruta como punteros** en AGENTS.md | Divulgación progresiva: el agente carga el detalle solo cuando trabaja en esa ruta, sin inflar el contexto base. |
| D8 | **Comandos → skills manuales** fuera de Claude | Codex, Cursor y Copilot ya deprecaron sus formatos de comandos en favor de skills. |
| D9 | **Alias de modelo** (`models:`) | Cada proveedor nombra distinto sus modelos; el subagente declara una intención (`rapido`, `profundo`). |
| D10 | **Profundidad en 6 agentes**, no amplitud en 100 | rulesync soporta ~100 pero con cambios rompientes constantes (v44). |
| D11 | **Overrides por archivo** como vía de escape | Siempre podrás usar una opción nativa que el modelo canónico aún no cubre. |
| D12 | **Cerebro separado por alcance y tipo**, índice en AGENTS.md | Un saco único se vuelve ruido; el índice de una línea por nota da contexto sin gastar el presupuesto. |
| D13 | **Guardián como código determinista** (script autónomo + plugin) | Las reglas en el prompt se pueden ignorar y los permisos nativos son incompatibles entre IAs. |
| D14 | **Scripts generados autónomos** (solo Node, sin arnes instalado) | Los compañeros de equipo sin arnes siguen protegidos y con el cerebro funcionando. |
| D15 | **Global = mismos adaptadores + traducción de rutas**, y archivos compartidos por fusión | No se duplica la lógica de cada IA. En el home los archivos ya son del usuario: JSON/TOML se fusionan con el parche guardado en el manifiesto para poder quitarlo (`unmerge`), y el Markdown va en un bloque delimitado. Siempre con copia previa. |
| D16 | **Granja en Rust, aparte** (`granja/`), sobre los CLI de cada IA | Orquestar procesos no exige reescribir arnes. Los CLI ya traen auth, herramientas y permisos. La verificación determinista y los diffs ahorran tokens. |

## Por qué no construir sobre rulesync o Ruler

Se evaluaron ([informe](INVESTIGACION.md)). rulesync cubre muchos agentes, pero tiene
herencia plana, cambios rompientes frecuentes y no informa la fidelidad. Ruler solo
concatena reglas y no maneja hooks ni permisos. Las mejores ideas se tomaron igual:
el reporte de fidelidad y la reconciliación de agentsync, el bloque gestionado de
`.gitignore` de Ruler y el futuro `import` de rulesync.

## Archivos compartidos entre agentes

`AGENTS.md`, `.agents/skills/` y `.mcp.json` los leen varios agentes. Cada adaptador
los genera con la misma función compartida y el motor exige que el contenido sea
idéntico; si dos adaptadores difieren, `sync` falla con un error en vez de elegir uno.
Consecuencia conocida: varios agentes leen tanto `.claude/skills` como `.agents/skills`,
así que pueden ver un skill dos veces (mismo nombre y contenido).
