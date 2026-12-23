import { $, COLORS, NAMES, TOKEN, api, ask, esc, flash, state } from "./base.js";
import { render } from "./main.js";

/** Lo elegido en el formulario o, si no se tocó, el rol por defecto (granja.toml). "" = nadie. */
export const role = (d, k) => state.form[k] ?? d.roles?.[k] ?? "";

export const COLS = [["porHacer", "Por hacer", "#8d958f"], ["enMarcha", "En marcha", "#e8b54a"], ["qa", "En QA", "#5fc9b0"],
  ["revisar", "Para revisar", "#b5e550"], ["bloqueada", "Bloqueada", "#ef6b5b"], ["hecha", "Hecha", "#6f7a72"]];
export const COL_EMPTY = { porHacer: "Escriba lo que quiere hacer.", enMarcha: "Nada trabajando ahora.", qa: "Nada en pruebas.",
  revisar: "Aquí llega lo que salió bien.", bloqueada: "Nada bloqueado.", hecha: "Lo que ya unió a su código." };
export const STEP = { preparar: "preparando", implementa: "programando", verifica: "corriendo tests", QA: "probando", flujo: "probando en el navegador", revisa: "revisando" };

export function agentOf(c, step) {
  const r = { ...state.data.roles, ...(c.roles || {}) };
  const a = step === "QA" ? r.qa : step === "revisa" ? r.revisa : r.implementa || state.data.ias[0];
  return a || "";
}

export function cardHtml(c) {
  const live = c.column === "enMarcha" || c.column === "qa";
  const a = live ? agentOf(c, c.step) : agentOf(c, "implementa");
  const who = a ? `<span class="who"><span class="av" style="--c:${COLORS[a] || "#b5e550"}">${esc((NAMES[a] || a)[0])}</span>${esc(NAMES[a] || a)}${live ? " · " + esc(STEP[c.step] || "arrancando") : ""}</span>` : "";
  const meta = [c.attempts ? `${c.attempts} intento(s)` : "", c.tokens ? `${c.tokens.toLocaleString("es")} tokens` : "", c.external ? "desde la CLI" : ""].filter(Boolean);
  return `<button class="tcard ${live ? "live" : ""}" data-card="${esc(c.id)}" ${live ? "" : 'draggable="true"'} style="--c:${live ? COLS.find(([id]) => id === c.column)[2] : "var(--line)"}">
    <span class="tt">${esc(c.task.split("\n")[0])}</span>
    ${live ? '<span class="bar"><i></i></span>' : ""}
    ${c.column === "bloqueada" && c.reason ? `<span class="meta">${esc(c.reason.slice(0, 110))}</span>` : ""}
    ${who}${meta.length ? `<span class="meta">${meta.map(esc).join(" · ")}</span>` : ""}
  </button>`;
}

/** Diálogo "Nueva tarea": el ticket y quién hace cada paso (preseleccionado de granja.toml). */
export function openNewTask() {
  const d = state.data;
  // Botones de selección en vez de <select>: el desplegable nativo no se puede estilizar y se abría al tocar el nombre.
  const chips = (key, label, extra) => `<div class="choice"><span class="lbl" id="lbl-${key}">${label}</span>
    <div class="chips" role="radiogroup" aria-labelledby="lbl-${key}">${[...extra, ...d.ias.map((a) => [a, NAMES[a] || a])]
      .map(([v, l]) => `<button type="button" role="radio" aria-checked="${role(d, key) === v}" data-rk="${key}" data-rv="${esc(v)}">${v ? `<i style="--c:${COLORS[v] || "#8d958f"}"></i>` : ""}${esc(l)}</button>`).join("")}</div></div>`;
  $("modal").innerHTML = `<form class="form" id="newform" onsubmit="return false">
    <div class="dh"><h2 id="modal-t">Nueva tarea</h2><button type="button" data-dismiss aria-label="Cerrar">✕</button></div>
    <div class="db">
      <label class="wide"><span class="big">¿Qué quiere hacer?</span>
        <textarea id="f-tareas" data-form="tareas" rows="8" required placeholder="Pegue aquí el ticket o describa la tarea. Ej.: En el registro, validar que el email tenga formato correcto y mostrar el error debajo del campo.">${esc(state.form.tareas || "")}</textarea></label>
      ${chips("implementa", "Programa", [])}
      ${chips("qa", "Prueba (QA)", [["", "Nadie"]])}
      ${chips("revisa", "Revisa", [["", "Nadie: bastan los tests"]])}
      <p class="muted" style="margin:0;font-size:12px">Todo pasa en una rama aparte: su código no se toca hasta que usted la una.</p>
    </div>
    <div class="df"><button type="button" data-dismiss>Cancelar</button><button type="button" data-save="later">Guardar en "Por hacer"</button><button type="button" class="primary" data-save="now">Guardar y lanzar</button></div>
  </form>`;
  $("modal").showModal();
  $("f-tareas").focus();
}

export async function saveTask(start) {
  const d = state.data, f = state.form;
  if (!(f.tareas || "").trim()) return $("f-tareas").reportValidity();
  const roles = { implementa: role(d, "implementa") || d.ias[0], qa: role(d, "qa"), revisa: role(d, "revisa") };
  try {
    const r = await fetch("/api/tablero", { method: "POST", headers: { "x-arnes-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify({ task: f.tareas, roles, start }) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error);
    state.form = {};
    $("modal").close();
    flash(start ? "En marcha: la verá moverse por el tablero." : "Guardada en Por hacer.");
    refreshBoard();
  } catch (err) { flash(err.message, "err"); }
}

/** Detalle de una tarjeta: ticket completo, informe y acciones según su columna. */
export async function openCard(id) {
  const c = state.board.find((x) => x.id === id);
  if (!c) return;
  const col = COLS.find(([k]) => k === c.column);
  const acts = {
    porHacer: `<button class="danger" data-act="remove">Borrar</button><span class="grow"></span><button class="primary" data-act="start">Lanzar ahora</button>`,
    revisar: `<button class="danger" data-act="discard">Descartar</button><span class="grow"></span><button class="primary" data-act="merge">Unir a mi código</button>`,
    bloqueada: `<button class="danger" data-act="discard">Descartar</button><span class="grow"></span>${c.external ? "" : '<button class="primary" data-act="start">Reintentar</button>'}`,
  }[c.column] || "<span class='grow muted'>Se actualiza solo mientras trabaja.</span>";
  $("drawer").innerHTML = `<div class="dh"><span class="tag" style="color:${col[2]};border-color:${col[2]}">${col[1]}</span><h2 id="drawer-t">Tarea</h2><button data-close aria-label="Cerrar">✕</button></div>
    <div class="db">
      <div class="ticket">${esc(c.task)}</div>
      ${c.branch ? `<p class="muted" style="margin:0">Rama <span class="mono">${esc(c.branch)}</span>${c.attempts ? ` · ${c.attempts} intento(s)` : ""}${c.tokens ? ` · ${c.tokens.toLocaleString("es")} tokens` : ""}${c.costUsd ? ` · $${c.costUsd.toFixed(3)}` : ""}</p>` : ""}
      ${c.reason ? `<p class="${c.column === "bloqueada" ? "skipped" : "muted"}" style="margin:0">${esc(c.reason)}</p>` : ""}
      <div id="dreport">${c.runId ? '<p class="muted">Cargando informe…</p>' : ""}</div>
    </div>
    <div class="df" data-id="${esc(c.id)}">${acts}</div>`;
  if (!$("drawer").open) $("drawer").showModal();
  if (c.runId) await loadEvidence(c.runId);
}

/** Capturas abiertas (URLs de blobs): se liberan al abrir otra tarjeta. */
let shotUrls = [];

/** Evidencia de la tarjeta por partes: Funciona (lo probó el QA), Diseño (capturas para usted) y Código (informe). */
async function loadEvidence(runId) {
  const base = `/api/granja/${encodeURIComponent(runId)}`;
  const [md, flows] = await Promise.all([
    api(base).then((r) => r.markdown, (e) => e.message),
    api(`${base}/flujo`).catch(() => []),
  ]);
  const last = flows.at(-1);
  shotUrls.forEach((u) => URL.revokeObjectURL(u));
  shotUrls = [];
  const shots = (last?.pasos ?? []).filter((p) => p.captura);
  const urls = await Promise.all(shots.map((p) => captureUrl(`${base}/capturas/${encodeURIComponent(p.captura)}`)));
  shotUrls = urls.filter(Boolean);
  if (!$("dreport")) return;
  $("dreport").innerHTML = `${functionalHtml(last, flows.length)}${designHtml(shots, urls)}
    <section class="part"><h3>Código</h3><details><summary>Informe de la granja</summary><pre>${esc(md)}</pre></details></section>`;
}

async function captureUrl(path) {
  const r = await fetch(path, { headers: { "x-arnes-token": TOKEN } }).catch(() => null);
  return r?.ok ? URL.createObjectURL(await r.blob()) : "";
}

function functionalHtml(flow, attempts) {
  if (!flow) return `<section class="part"><h3>Funciona</h3><p class="muted">El QA no probó un flujo en el navegador: no tenía QA, Orca no estaba abierto o la tarea no tocaba la interfaz.</p></section>`;
  const ok = flow.pasos.every((p) => p.ok);
  const steps = flow.pasos.map((p) => `<li class="${p.ok ? "full" : "skipped"}"><span aria-hidden="true">${p.ok ? "✓" : "✗"}</span> ${esc(p.nota)}${p.error ? `<pre>${esc(p.error)}</pre>` : ""}</li>`).join("");
  const note = attempts > 1 ? ` · intento ${flow.attempt}` : "";
  return `<section class="part"><h3>Funciona <span class="muted">lo probó el QA en ${esc(flow.url)}${note}</span></h3>
    <p class="${ok ? "full" : "skipped"}" style="margin:0">${ok ? "El flujo llegó al final." : "El flujo se detuvo en un paso."}</p><ol class="steps">${steps}</ol></section>`;
}

function designHtml(shots, urls) {
  if (!shots.length) return "";
  const items = shots.map((p, i) => urls[i]
    ? `<button class="shot" data-shot aria-label="Ampliar: ${esc(p.nota)}"><img src="${urls[i]}" alt="${esc(p.nota)}"><span>${i + 1}. ${esc(p.nota)}</span></button>`
    : `<p class="muted">${i + 1}. ${esc(p.nota)}: captura no disponible.</p>`).join("");
  return `<section class="part"><h3>Diseño <span class="muted">lo revisa usted</span></h3><div class="shots">${items}</div></section>`;
}

export const CONFIRM = {
  start: { title: "¿Lanzar esta tarea?", body: "La granja empieza a trabajar en una rama aparte. Gasta tokens.", ok: "Lanzar" },
  merge: { title: "¿Unir a su código?", body: "La rama de esta tarea se une a la rama en la que está ahora (merge).", ok: "Unir" },
  discard: { title: "¿Descartar esta tarea?", body: "Se borra su rama y sale del tablero.", ok: "Descartar", danger: true },
  remove: { title: "¿Borrar esta tarea?", body: "Aún no se lanzó; se borra el ticket.", ok: "Borrar", danger: true },
};

export async function act(name, id, btn) {
  if (CONFIRM[name] && !(await ask(CONFIRM[name]))) return;
  if (btn) btn.disabled = true;
  try {
    const r = await api(`/api/tablero/${name}?id=${encodeURIComponent(id)}`, { method: "POST" });
    $("drawer").close();
    flash({ start: "En marcha.", merge: `Unida: ${r.merged || ""} ya está en su código.`, discard: "Descartada.", remove: "Borrada." }[name]);
    refreshBoard();
  } catch (err) { flash(err.message, "err"); if (btn) btn.disabled = false; }
}

export async function refreshBoard() {
  try {
    state.board = await api("/api/tablero");
    if (state.tab === "tablero") render();
  } catch { /* refresco en segundo plano: el siguiente ciclo lo reintenta */ }
}

// Arrastrar entre columnas, como en DevOps. Las reglas vienen del servidor (MOVES en src/core/tablero.ts).
export const canMove = (key) => Boolean(state.data?.moves?.[key]);
export const MOVE_CONFIRM = {
  "porHacer>enMarcha": { title: "¿Lanzar esta tarea?", body: "La granja empieza a trabajar en una rama aparte. Gasta tokens.", ok: "Lanzar" },
  "bloqueada>enMarcha": { title: "¿Reintentar esta tarea?", body: "La granja vuelve a empezar desde cero en una rama nueva. Gasta tokens.", ok: "Reintentar" },
  "revisar>hecha": { title: "¿Unir a su código?", body: "La rama de esta tarea se une a la rama en la que está ahora (merge).", ok: "Unir" },
  "bloqueada>hecha": { title: "¿Cerrar sin unir?", body: "La tarea pasa a Hecha sin tocar su código.", ok: "Cerrar" },
};
export const clearDrag = () => document.querySelectorAll(".col.drop, .col.nodrop, .tcard.dragging").forEach((x) => x.classList.remove("drop", "nodrop", "dragging"));
document.addEventListener("dragstart", (e) => {
  const c = e.target.closest?.(".tcard[draggable='true']");
  if (!c) return;
  const card = state.board.find((x) => x.id === c.dataset.card);
  state.drag = card && { id: card.id, from: card.column };
  e.dataTransfer.setData("text/plain", c.dataset.card);
  e.dataTransfer.effectAllowed = "move";
  c.classList.add("dragging");
  // Se atenúan las columnas a las que no se puede llevar.
  document.querySelectorAll(".col").forEach((col) => {
    if (col.dataset.col !== state.drag?.from && !canMove(`${state.drag?.from}>${col.dataset.col}`)) col.classList.add("nodrop");
  });
});
document.addEventListener("dragover", (e) => {
  const col = e.target.closest?.(".col");
  document.querySelectorAll(".col.drop").forEach((x) => x !== col && x.classList.remove("drop"));
  if (col && state.drag && canMove(`${state.drag.from}>${col.dataset.col}`)) { e.preventDefault(); col.classList.add("drop"); }
});
document.addEventListener("dragend", () => { clearDrag(); state.drag = null; });
document.addEventListener("drop", async (e) => {
  const col = e.target.closest?.(".col");
  const drag = state.drag;
  clearDrag(); state.drag = null;
  if (!col || !drag) return;
  const key = `${drag.from}>${col.dataset.col}`;
  if (!canMove(key)) return;
  e.preventDefault();
  if (MOVE_CONFIRM[key] && !(await ask(MOVE_CONFIRM[key]))) return;
  try {
    const r = await api(`/api/tablero/move?id=${encodeURIComponent(drag.id)}&to=${col.dataset.col}`, { method: "POST" });
    flash({ lanzar: "En marcha.", reintentar: "Reintentando.", devolver: "Devuelta a Por hacer.", unir: `Unida: ${r.merged || ""} ya está en su código.`, cerrar: "Cerrada." }[r.action] || "Movida.");
  } catch (err) { flash(err.message, "err"); }
  refreshBoard();
});
