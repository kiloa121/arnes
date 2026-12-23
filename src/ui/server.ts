// `arnes ui`: servidor local de la interfaz gráfica. Solo escucha en 127.0.0.1 y exige un token
// por sesión en cada llamada a la API (otra web abierta en el navegador no puede usarla).

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sync } from "../core/engine.ts";
import { initRepo } from "../core/init.ts";
import { knownRepos, rememberRepo } from "../core/repos.ts";
import { planta } from "./planta.ts";
import { granjaReport, launchGranja, type GranjaLaunch } from "../core/granja.ts";
import { arrancar } from "../core/jardin.ts";
import { addCard, board, discardCard, mergeCard, moveCard, removeCard, startCard, type CardRoles, type Column } from "../core/tablero.ts";
import { apply, applyOne, identify, pickFolder, fileDiff, jardinView, overview, type Scope } from "./api.ts";

const PAGE = fileURLToPath(new URL("./index.html", import.meta.url));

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
    try {
      handle(req, res, opts, token, server);
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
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

function handle(req: IncomingMessage, res: ServerResponse, opts: Opts, token: string, server: Server): void {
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
  if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "no existe" });
  if (req.headers["x-arnes-token"] !== token) return send(res, 401, { error: "token inválido" });

  const scope: Scope = url.searchParams.get("scope") === "global" ? "global" : "repo";
  if (url.pathname === "/api/scopes" && req.method === "GET") {
    return send(res, 200, { repo: opts.repo ?? null, repos: repoChoices(opts) });
  }
  if (url.pathname === "/api/repo" && req.method === "POST") {
    const want = resolve(url.searchParams.get("path") ?? "");
    // Solo repos conocidos (donde se hizo `arnes sync`) o el de arranque: nada de rutas arbitrarias.
    if (!repoChoices(opts).includes(want)) return send(res, 403, { error: "ese repo no está entre los conocidos" });
    opts.repo = want;
    return send(res, 200, { repo: want });
  }
  // Elegir carpeta con el diálogo nativo: la ruta la decide el usuario en su PC, no la página.
  if (url.pathname === "/api/pick" && req.method === "POST") {
    return void pickFolder().then(
      (dir) => {
        if (!dir) return send(res, 200, { cancelled: true });
        const found = identify(dir);
        if ("repo" in found) {
          rememberRepo(found.repo);
          opts.repo = found.repo;
        } else opts.pendingInit = found.needsInit;
        send(res, 200, found);
      },
      (e: Error) => send(res, 400, { error: e.message }),
    );
  }
  // Preparar (arnes init + sync) solo la carpeta que el usuario acaba de elegir.
  if (url.pathname === "/api/init" && req.method === "POST") {
    const dir = opts.pendingInit;
    if (!dir) return send(res, 400, { error: "primero elija la carpeta" });
    initRepo(dir);
    sync(dir);
    rememberRepo(dir);
    opts.repo = dir;
    opts.pendingInit = undefined;
    return send(res, 200, { repo: dir });
  }
  if (url.pathname === "/api/overview" && req.method === "GET") {
    return send(res, 200, overview(scope, opts.repo));
  }
  if (url.pathname === "/api/sync" && req.method === "POST") {
    return send(res, 200, apply(scope, opts.repo));
  }
  const path = url.searchParams.get("path") ?? "";
  if (url.pathname === "/api/diff" && req.method === "GET") {
    return send(res, 200, fileDiff(scope, opts.repo, path));
  }
  if (url.pathname === "/api/apply-one" && req.method === "POST") {
    return send(res, 200, applyOne(scope, opts.repo, path));
  }
  if (url.pathname === "/api/jardin" && req.method === "GET") {
    if (!opts.repo) return send(res, 400, { error: "abre arnes ui dentro de un repo" });
    return send(res, 200, jardinView(opts.repo));
  }
  if (url.pathname === "/api/jardin/arrancar" && req.method === "POST") {
    if (!opts.repo) return send(res, 400, { error: "abre arnes ui dentro de un repo" });
    try {
      return send(res, 200, arrancar(opts.repo, url.searchParams.get("id") ?? ""));
    } catch (e) {
      return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  // Planta: quién trabaja en qué. `/stream` empuja cada cambio al momento (un evento por cambio,
  // revisando cada segundo en el servidor) para que la página no tenga que preguntar.
  if (url.pathname === "/api/planta" || url.pathname === "/api/planta/stream") {
    if (!opts.repo) return send(res, 400, { error: "elija primero un proyecto" });
    const repo = opts.repo;
    const read = () => {
      try {
        return JSON.stringify(planta(repo));
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
      }
    };
    if (url.pathname === "/api/planta") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      return void res.end(read());
    }
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
    let last = "";
    const tick = () => {
      const now = read();
      if (now !== last) res.write(`data: ${now}\n\n`);
      else res.write(": ping\n\n");
      last = now;
    };
    tick();
    const timer = setInterval(tick, 1000);
    req.on("close", () => clearInterval(timer));
    return;
  }
  // Tablero: tickets y estado de cada tarea de la granja.
  if (url.pathname.startsWith("/api/tablero")) {
    if (!opts.repo) return send(res, 400, { error: "elija primero un proyecto" });
    const repo = opts.repo;
    const fail = (e: unknown) => send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    if (url.pathname === "/api/tablero" && req.method === "GET") return send(res, 200, board(repo));
    if (url.pathname === "/api/tablero" && req.method === "POST") {
      return void readJson(req)
        .then((b) => {
          const body = b as { task?: string; roles?: CardRoles; start?: boolean };
          const card = addCard(repo, body.task ?? "", body.roles);
          if (body.start) startCard(repo, card.id);
          return card;
        })
        .then((card) => send(res, 200, card), fail);
    }
    const id = url.searchParams.get("id") ?? "";
    const actions: Record<string, () => unknown> = {
      "/api/tablero/start": () => startCard(repo, id),
      "/api/tablero/merge": () => mergeCard(repo, id),
      "/api/tablero/discard": () => (discardCard(repo, id), {}),
      "/api/tablero/remove": () => (removeCard(repo, id), {}),
      "/api/tablero/move": () => moveCard(repo, id, url.searchParams.get("to") as Column),
    };
    const act = actions[url.pathname];
    if (act && req.method === "POST") {
      try {
        return send(res, 200, act());
      } catch (e) {
        return fail(e);
      }
    }
  }
  if (url.pathname === "/api/granja/run" && req.method === "POST") {
    if (!opts.repo) return send(res, 400, { error: "abre arnes ui dentro de un repo para usar la granja" });
    const repo = opts.repo;
    // Encadenado: un error al validar o lanzar también responde (antes dejaba la petición colgada).
    return void readJson(req)
      .then((body) => launchGranja(repo, body as GranjaLaunch))
      .then(
        (out) => send(res, 200, out),
        (e: Error) => send(res, 400, { error: e.message }),
      );
  }
  const m = url.pathname.match(/^\/api\/granja\/([^/]+)$/);
  if (m && req.method === "GET" && opts.repo) {
    const md = granjaReport(opts.repo, decodeURIComponent(m[1]!));
    return md === undefined ? send(res, 404, { error: "informe no encontrado" }) : send(res, 200, { markdown: md });
  }
  send(res, 404, { error: "no existe" });
}

function repoChoices(opts: Opts): string[] {
  const first = opts.first ? [resolve(opts.first)] : [];
  return [...new Set([...first, ...knownRepos()])];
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
