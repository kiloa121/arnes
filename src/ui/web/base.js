

export const TOKEN = document.querySelector('meta[name="arnes-token"]').content;
export const TARGET_NAMES = { claude: "Claude", codex: "Codex", opencode: "OpenCode", cursor: "Cursor", antigravity: "Antigravity", copilot: "Copilot" };
export const FID = { full: ["✓", "completo"], lossy: ["◐", "con pérdida"], skipped: ["✗", "omitido"] };
export const ACTION = { create: "crear", update: "actualizar", delete: "borrar", conflict: "conflicto", orphan: "huérfano", unmerge: "quitar" };
export const state = { scope: "repo", tab: "tablero", sub: "resumen", data: null, board: [], repo: null, repos: [], filter: "", form: {}, jardinTool: "mirar", jardinCut: new Set() };
export const baseName = (p) => String(p).split(/[\\/]/).filter(Boolean).pop();

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const $ = (id) => document.getElementById(id);

export async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { "x-arnes-token": TOKEN } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

/** Notificación flotante (abajo a la derecha). Los errores duran más y se pueden cerrar. */
export function flash(text, kind = "ok") {
  if (!text) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="ti" aria-hidden="true">${kind === "err" ? "!" : "✓"}</span><span class="tx">${esc(text)}</span><button aria-label="Cerrar">✕</button>`;
  el.querySelector("button").onclick = () => el.remove();
  $("msg").append(el);
  setTimeout(() => el.remove(), kind === "err" ? 9000 : 4000);
}

/**
 * Confirmación con el diseño de la app (en vez del diálogo nativo del navegador).
 * ask({ title, body, ok, danger }) → Promise<boolean>
 */
export function ask({ title, body = "", ok = "Aceptar", danger = false }) {
  const d = $("ask");
  d.innerHTML = `<div class="dh"><span class="ai ${danger ? "danger" : ""}" aria-hidden="true">${danger ? "!" : "?"}</span><h2 id="ask-t">${esc(title)}</h2></div>
    ${body ? `<div class="db"><p>${esc(body)}</p></div>` : ""}
    <div class="df"><button data-ans="0">Cancelar</button><button class="${danger ? "primary danger-fill" : "primary"}" data-ans="1">${esc(ok)}</button></div>`;
  return new Promise((done) => {
    const finish = (v) => { d.close(); done(v); };
    d.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); finish(b.dataset.ans === "1"); }));
    d.oncancel = (e) => { e.preventDefault(); finish(false); };
    d.showModal();
    d.querySelector('[data-ans="1"]').focus();
  });
}


export const ICONS = {"planta":"<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M12 3v7M12 14v7M3 12h6M15 12h6\"/></svg>","tablero":"<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"5\" height=\"16\" rx=\"1.5\"/><rect x=\"10\" y=\"4\" width=\"5\" height=\"11\" rx=\"1.5\"/><rect x=\"17\" y=\"4\" width=\"4\" height=\"7\" rx=\"1.5\"/></svg>","jardin":"<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 21v-9\"/><path d=\"M12 12c0-4 3-7 8-7 0 5-3 8-8 7z\"/><path d=\"M12 14c0-3-2.5-5.5-7-5.5 0 4 2.5 6 7 5.5z\"/></svg>","cerebro":"<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3 3h1V4z\"/><path d=\"M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3 3h-1V4z\"/></svg>","ajustes":"<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z\"/></svg>"};
export const TABS = [["tablero", "Tablero"], ["planta", "Planta"], ["jardin", "Jardín"], ["cerebro", "Lo que sabe"], ["ajustes", "Configuración"]];
export const SUBS = [["resumen", "Resumen"], ["pendiente", "Cambios pendientes"], ["contenido", "Qué saben sus IAs"], ["fidelidad", "Compatibilidad"]];
export const NAMES = { claude: "Claude", codex: "Codex", opencode: "OpenCode", cursor: "Cursor", copilot: "Copilot" };
export const COLORS = { claude: "#e8b54a", copilot: "#5fc9b0", cursor: "#c9cfc9", codex: "#9ab0ff", opencode: "#b5e550" };
export const running = () => state.board.filter((c) => c.column === "enMarcha" || c.column === "qa");
