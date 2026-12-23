// `arnes ui`: servidor local de la interfaz gráfica. Solo escucha en 127.0.0.1 y exige un token
// por sesión en cada llamada a la API (otra web abierta en el navegador no puede usarla).

import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sync } from "../core/engine.ts";
import { initRepo } from "../core/init.ts";
import { knownRepos, rememberRepo } from "../core/repos.ts";
import { planta } from "./planta.ts";
import { granjaCapture, granjaEvidence, granjaReport, granjaSteps, MAX_ANNOTATED, saveAnnotated, launchGranja, type GranjaLaunch } from "../core/granja.ts";
import { arrancar } from "../core/jardin.ts";
import { addCard, board, discardCard, mergeCard, moveCard, parseColumn, removeCard, reviewCard, startCard, type CardRoles, type ReviewInput } from "../core/tablero.ts";
import { apply, applyOne, identify, pickFolder, fileDiff, jardinView, overview, type Scope } from "./api.ts";

const PAGE = fileURLToPath(new URL("./index.html", import.meta.url));
const WEB = fileURLToPath(new URL("./web/", import.meta.url));
/** Módulos de la página que se sirven: solo los que hay en src/ui/web (nada de rutas libres). */
const MODULES = new Set(readdirSync(WEB).filter((f) => /^[a-z]+\.js$/.test(f)));

export interface UiOptions {
  /** Raíz del repo con .arnes/, si la hay. */
  repo?: string;
  port?: number;
}

export interface UiServer {
  server: Server;
  url: string;
  token: string;
}

export function startUi(initial: UiOptions): Promise<UiServer> {
  const token = randomBytes(16).toString("hex");
  // Copia propia: el repo actual cambia al elegir otro en la interfaz.
  const opts: Opts = { ...initial, first: initial.repo };
  const server = createServer((req, res) => {
    Promise.resolve()
      .then(() => handle(req, res, opts, token, server))
      .catch((e: unknown) => {
        const { status, error } = httpError(e);
        if (!res.headersSent) send(res, status, { error });
        else res.end();
      });
  });
  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      ok({ server, url: `http://127.0.0.1:${port}/`, token });
    });
  });
}

/** Estado de la sesión: repo actual, el de arranque y la carpeta elegida pendiente de preparar. */
type Opts = UiOptions & { first?: string; pendingInit?: string };

/** Lo que recibe cada ruta. `repo()` falla con un mensaje claro si aún no hay proyecto. */
interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  opts: Opts;
  scope: Scope;
  param: (name: string) => string;
  repo: () => string;
}

/** Respuesta ya enviada por la propia ruta (streams). */
const SENT = Symbol("sent");
type Route = (c: Ctx) => unknown;

/** Traduce cualquier error a una respuesta: lo nuestro (mensajes para el usuario) es 400; lo del sistema, 500 sin detalles. */
export function httpError(e: unknown): { status: number; error: string } {
  if (e instanceof Error && !("code" in e)) return { status: 400, error: e.message };
  console.error("arnes ui:", e);
  return { status: 500, error: "error interno: revise la terminal donde corre arnes ui" };
}

const ROUTES: Record<string, Route> = {
  "GET /api/scopes": ({ opts }) => ({ repo: opts.repo ?? null, repos: repoChoices(opts) }),
  "POST /api/repo": ({ opts, param }) => {
    const want = resolve(param("path"));
    // Solo repos conocidos (donde se hizo `arnes sync`) o el de arranque: nada de rutas arbitrarias.
    if (!repoChoices(opts).includes(want)) return reply(403, "ese repo no está entre los conocidos");
    opts.repo = want;
    return { repo: want };
  },
  // Elegir carpeta con el diálogo nativo: la ruta la decide el usuario en su PC, no la página.
  "POST /api/pick": async ({ opts }) => {
    const dir = await pickFolder();
    if (!dir) return { cancelled: true };
    const found = identify(dir);
    if ("repo" in found) {
      rememberRepo(found.repo);
      opts.repo = found.repo;
    } else opts.pendingInit = found.needsInit;
    return found;
  },
  // Preparar (arnes init + sync) solo la carpeta que el usuario acaba de elegir.
  "POST /api/init": ({ opts }) => {
    const dir = opts.pendingInit;
    if (!dir) throw new Error("primero elija la carpeta");
    initRepo(dir);
    sync(dir);
    rememberRepo(dir);
    opts.repo = dir;
    opts.pendingInit = undefined;
    return { repo: dir };
  },
  "GET /api/overview": ({ scope, opts }) => overview(scope, opts.repo),
  "POST /api/sync": ({ scope, opts }) => apply(scope, opts.repo),
  "GET /api/diff": ({ scope, opts, param }) => fileDiff(scope, opts.repo, param("path")),
  "POST /api/apply-one": ({ scope, opts, param }) => applyOne(scope, opts.repo, param("path")),
  "GET /api/jardin": ({ repo }) => jardinView(repo()),
  "POST /api/jardin/arrancar": ({ repo, param }) => arrancar(repo(), param("id")),
  "GET /api/planta": ({ repo }) => planta(repo()),
  "GET /api/planta/stream": plantaStream,
  // Tablero: tickets y estado de cada tarea de la granja.
  "GET /api/tablero": ({ repo }) => board(repo()),
  "POST /api/tablero": async ({ req, repo }) => {
    const r = repo();
    const body = (await readJson(req)) as { task?: string; roles?: CardRoles; start?: boolean; dev?: string };
    const card = addCard(r, body.task ?? "", body.roles, body.dev);
    if (body.start) startCard(r, card.id);
    return card;
  },
  "POST /api/tablero/start": ({ repo, param }) => startCard(repo(), param("id")),
  "POST /api/tablero/merge": ({ repo, param }) => mergeCard(repo(), param("id")),
  "POST /api/tablero/discard": ({ repo, param }) => (discardCard(repo(), param("id")), {}),
  "POST /api/tablero/remove": ({ repo, param }) => (removeCard(repo(), param("id")), {}),
  "POST /api/tablero/review": async ({ req, repo, param }) => reviewCard(repo(), param("id"), (await readJson(req)) as ReviewInput),
  "POST /api/tablero/move": ({ repo, param }) => moveCard(repo(), param("id"), parseColumn(param("to"))),
  "POST /api/granja/run": async ({ req, repo }) => {
    const r = repo();
    return launchGranja(r, (await readJson(req)) as GranjaLaunch);
  },
};

/** Respuesta con otro código que no es un error del usuario (p. ej. 403, 404). */
class Reply {
  status: number;
  error: string;
  constructor(status: number, error: string) {
    this.status = status;
    this.error = error;
  }
}
const reply = (status: number, error: string) => new Reply(status, error);

async function handle(req: IncomingMessage, res: ServerResponse, opts: Opts, token: string, server: Server): Promise<void> {
  const port = (server.address() as { port: number }).port;
  // Defensa contra DNS rebinding: solo se responde a nuestro propio host.
  if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) {
    return send(res, 403, { error: "host no permitido" });
  }
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  if (url.pathname === "/" && req.method === "GET") {
    const html = readFileSync(PAGE, "utf8").replace("__TOKEN__", token);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    return void res.end(html);
  }
  const mod = url.pathname.match(/^\/ui\/([a-z]+\.js)$/)?.[1];
  if (mod && MODULES.has(mod) && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    return void res.end(readFileSync(`${WEB}${mod}`, "utf8"));
  }
  if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "no existe" });
  if (req.headers["x-arnes-token"] !== token) return send(res, 401, { error: "token inválido" });

  const ctx: Ctx = {
    req,
    res,
    url,
    opts,
    scope: url.searchParams.get("scope") === "global" ? "global" : "repo",
    param: (name) => url.searchParams.get(name) ?? "",
    repo: () => {
      if (!opts.repo) throw new Error("elija primero un proyecto");
      return opts.repo;
    },
  };
  const route = ROUTES[`${req.method} ${url.pathname}`] ?? reportRoute(url, req.method);
  if (!route) return send(res, 404, { error: "no existe" });
  const out = await route(ctx);
  if (out === SENT) return;
  if (out instanceof Reply) return send(res, out.status, { error: out.error });
  send(res, 200, out);
}

/** GET /api/granja/<id>[/flujo | /capturas/<n>.png]: informe, evidencia del QA y sus capturas.
 *  POST /api/granja/<id>/capturas/<n>.png (cuerpo PNG): la captura con las marcas del usuario. */
function reportRoute(url: URL, method: string | undefined): Route | undefined {
  const m = url.pathname.match(/^\/api\/granja\/([^/]+)(?:\/(flujo)|\/capturas\/([^/]+))?$/);
  if (!m || (method !== "GET" && !(method === "POST" && m[3]))) return undefined;
  const id = decodeURIComponent(m[1]!);
  if (method === "POST") {
    const name = decodeURIComponent(m[3]!);
    return async ({ req, repo }) => (saveAnnotated(repo(), id, name, await readBody(req, MAX_ANNOTATED)), {});
  }
  if (m[2]) return ({ repo }) => granjaEvidence(repo(), id);
  if (m[3]) {
    const name = decodeURIComponent(m[3]);
    return ({ repo, res }) => {
      const png = granjaCapture(repo(), id, name);
      if (!png) return reply(404, "captura no encontrada");
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      res.end(png);
      return SENT;
    };
  }
  return ({ repo }) => {
    const markdown = granjaReport(repo(), id);
    return markdown === undefined ? reply(404, "informe no encontrado") : { markdown, steps: granjaSteps(repo(), id) };
  };
}

/** Planta en vivo: empuja cada cambio al momento (revisando cada segundo) para que la página no pregunte. */
function plantaStream({ req, res, repo }: Ctx): typeof SENT {
  const r = repo();
  const read = () => {
    try {
      return JSON.stringify(planta(r));
    } catch (e) {
      return JSON.stringify({ error: httpError(e).error });
    }
  };
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  let last = "";
  const tick = () => {
    const now = read();
    res.write(now !== last ? `data: ${now}\n\n` : ": ping\n\n");
    last = now;
  };
  tick();
  const timer = setInterval(tick, 1000);
  req.on("close", () => clearInterval(timer));
  return SENT;
}

function repoChoices(opts: Opts): string[] {
  const first = opts.first ? [resolve(opts.first)] : [];
  return [...new Set([...first, ...knownRepos()])];
}

/** Cuerpo binario con tope (para no llenar la memoria con una petición enorme). */
function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        fail(new Error("la imagen es demasiado grande"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => ok(Buffer.concat(chunks)));
    req.on("error", fail);
  });
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((ok, fail) => {
    let data = "";
    req.on("data", (chunk: Buffer) => {
      data += chunk;
      if (data.length > 65536) {
        fail(new Error("petición demasiado grande"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        ok(JSON.parse(data || "{}"));
      } catch {
        fail(new Error("JSON inválido"));
      }
    });
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
