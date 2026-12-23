import { $, COLORS, NAMES, TOKEN, api, ask, esc, flash, state } from "./base.js";
import { render } from "./main.js";

/** Lo elegido en el formulario o, si no se tocó, el rol por defecto (granja.toml). "" = nadie. */
export const role = (d, k) => state.form[k] ?? d.roles?.[k] ?? "";

export const COLS = [["porHacer", "Por hacer", "#8d958f"], ["enMarcha", "En marcha", "#e8b54a"], ["qa", "En QA", "#5fc9b0"],
  ["revisar", "Para revisar", "#b5e550"], ["bloqueada", "Bloqueada", "#ef6b5b"], ["hecha", "Hecha", "#6f7a72"]];
export const STEP = { preparar: "preparando", implementa: "programando", verifica: "corriendo tests", QA: "probando", flujo: "probando en el navegador", revisa: "revisando" };

export function agentOf(c, step) {
  const r = { ...state.data.roles, ...(c.roles || {}) };
  const a = step === "QA" ? r.qa : step === "revisa" ? r.revisa : r.implementa || state.data.ias[0];
  return a || "";
}

/** Orden de urgencia: lo que espera al usuario primero, lo hecho al fondo. */
const URGENCY = { revisar: 0, bloqueada: 1, qa: 2, enMarcha: 2, porHacer: 3, hecha: 4 };
const colOf = (id) => COLS.find(([k]) => k === id);
const LOOSE = "Sueltas";

/** Tablero como lista desplegable: desarrollos → tareas → evidencia, como el backlog de DevOps. */
export function boardHtml() {
  const groups = new Map();
  for (const c of state.board) {
    const name = c.dev || LOOSE;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(c);
  }
  const rank = (cards) => Math.min(...cards.map((c) => URGENCY[c.column]));
  const list = [...groups].map(([name, cards]) => [name, cards.sort((a, b) => URGENCY[a.column] - URGENCY[b.column])])
    .filter(([, cards]) => !state.hideDone || rank(cards) < URGENCY.hecha)
    .sort(([na, a], [nb, b]) => rank(a) - rank(b) || (na === LOOSE) - (nb === LOOSE));
  const done = state.board.filter((c) => c.column === "hecha").length;
  const tools = `<div class="ltools"><button class="addcard" data-new>+ Nueva tarea</button><span class="grow"></span>
    ${done ? `<button data-hidedone aria-pressed="${Boolean(state.hideDone)}">${state.hideDone ? "Mostrar" : "Ocultar"} lo hecho (${done})</button>` : ""}</div>`;
  if (!list.length) return `${tools}<p class="empty">${state.board.length ? "Todo lo que hay ya está hecho." : "Aún no hay tareas. Cree la primera con “Nueva tarea”."}</p>`;
  return `${tools}<div class="devs">${list.map(([name, cards]) => devHtml(name, cards, rank(cards))).join("")}</div>`;
}

function devHtml(name, cards, urgency) {
  const open = state.devOpen?.[name] ?? urgency < URGENCY.hecha;
  const counts = COLS.map(([id, label, color]) => [cards.filter((c) => c.column === id).length, label, color]).filter(([n]) => n);
  const tokens = cards.reduce((t, c) => t + (c.tokens || 0), 0);
  const top = colOf(cards[0].column);
  return `<section class="dev" style="--c:${top[2]}">
    <button class="devh" data-dev="${esc(name)}" aria-expanded="${open}">
      <span class="chev" aria-hidden="true">▸</span><i class="dot"></i>
      <span class="dn">${esc(name === LOOSE ? "Sueltas · desde la terminal o el jardín" : name)}</span>
      <span class="sum">${counts.map(([n, label, color]) => `<span style="color:${color}">${n} ${esc(label.toLowerCase())}</span>`).join(" · ")}${tokens ? ` · ${tokens.toLocaleString("es")} tokens` : ""}</span>
    </button>
    ${open ? `<div class="tasks">${cards.map(rowHtml).join("")}</div>` : ""}
  </section>`;
}

function rowHtml(c) {
  const live = c.column === "enMarcha" || c.column === "qa";
  const col = colOf(c.column);
  const a = live ? agentOf(c, c.step) : agentOf(c, "implementa");
  const open = state.openTask === c.id;
  const status = live ? `${col[1]} · ${STEP[c.step] || "arrancando"}` : col[1];
  return `<div class="task ${live ? "live" : ""}" style="--c:${col[2]}">
    <button class="trow" data-row="${esc(c.id)}" aria-expanded="${open}">
      <span class="chev" aria-hidden="true">▸</span><i class="dot"></i>
      <span class="tt">${esc(c.task.split("\n")[0])}</span>
      <span class="st">${esc(status)}</span>
      <span class="ag">${a ? `<span class="av" style="--c:${COLORS[a] || "#b5e550"}">${esc((NAMES[a] || a)[0])}</span>${esc(NAMES[a] || a)}` : ""}</span>
      <span class="tk">${c.tokens ? `${c.tokens.toLocaleString("es")} tok` : ""}</span>
    </button>
    ${open ? `<div class="tdetail">${detailHtml(c)}<div class="df" data-id="${esc(c.id)}">${actsHtml(c)}</div></div>` : ""}
  </div>`;
}

/** Abre o cierra una fila; la evidencia se pide una vez y queda en caché mientras siga abierta. */
export function toggleTask(id) {
  state.openTask = state.openTask === id ? null : id;
  render();
  const c = state.board.find((x) => x.id === id);
  if (state.openTask && c?.runId && state.evidence?.runId !== c.runId) loadEvidence(c.runId);
}

export function toggleDev(name, wasOpen) {
  state.devOpen = { ...state.devOpen, [name]: !wasOpen };
  render();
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
      <label class="wide"><span class="lbl">Desarrollo</span>
        <input id="f-dev" data-form="dev" list="devs" maxlength="120" autocomplete="off" value="${esc(state.form.dev || "")}" placeholder="Elija uno o escriba uno nuevo. Vacío: el título de la tarea.">
        <datalist id="devs">${[...new Set(state.board.map((c) => c.dev).filter(Boolean))].map((n) => `<option value="${esc(n)}">`).join("")}</datalist></label>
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
    const r = await fetch("/api/tablero", { method: "POST", headers: { "x-arnes-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify({ task: f.tareas, roles, start, dev: f.dev || "" }) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error);
    state.form = {};
    $("modal").close();
    flash(start ? "En marcha: la verá moverse por el tablero." : "Guardada en Por hacer.");
    refreshBoard();
  } catch (err) { flash(err.message, "err"); }
}

function actsHtml(c) {
  return {
    porHacer: `<button class="danger" data-act="remove">Borrar</button><span class="grow"></span><button class="primary" data-act="start">Lanzar ahora</button>`,
    revisar: `<button class="danger" data-act="discard">Descartar</button><span class="grow"></span><button class="primary" data-act="merge">Unir a mi código</button>`,
    bloqueada: `<button class="danger" data-act="discard">Descartar</button><span class="grow"></span>${c.external ? "" : '<button class="primary" data-act="start">Reintentar</button>'}`,
  }[c.column] || "<span class='grow muted'>Se actualiza solo mientras trabaja.</span>";
}

/** Ticket completo, rama y evidencia por partes (la evidencia sale de la caché o llega con loadEvidence). */
function detailHtml(c) {
  const cached = c.runId && state.evidence?.runId === c.runId ? state.evidence.html : '<p class="muted">Cargando lo que probó el QA…</p>';
  return `<div class="ticket">${esc(c.task)}</div>
      ${c.branch ? `<p class="muted" style="margin:0">Rama <span class="mono">${esc(c.branch)}</span>${c.attempts ? ` · ${c.attempts} intento(s)` : ""}${c.tokens ? ` · ${c.tokens.toLocaleString("es")} tokens` : ""}${c.costUsd ? ` · $${c.costUsd.toFixed(3)}` : ""}</p>` : ""}
      ${c.reason ? `<p class="${c.column === "bloqueada" ? "skipped" : "muted"}" style="margin:0">${esc(c.reason)}</p>` : ""}
      ${c.runId ? `<div class="report" data-report="${esc(c.runId)}">${cached}</div>` : ""}`;
}

/** Detalle en panel lateral (desde la planta). */
export async function openCard(id) {
  const c = state.board.find((x) => x.id === id);
  if (!c) return;
  const col = colOf(c.column);
  $("drawer").innerHTML = `<div class="dh"><span class="tag" style="color:${col[2]};border-color:${col[2]}">${col[1]}</span><h2 id="drawer-t">Tarea</h2><button data-close aria-label="Cerrar">✕</button></div>
    <div class="db">${detailHtml(c)}</div>
    <div class="df" data-id="${esc(c.id)}">${actsHtml(c)}</div>`;
  if (!$("drawer").open) $("drawer").showModal();
  if (c.runId && state.evidence?.runId !== c.runId) await loadEvidence(c.runId);
}

/** Capturas abiertas (URLs de blobs): se liberan al cargar la evidencia de otra tarea. */
let shotUrls = [];

/** Evidencia de la tarjeta por partes: Funciona (lo probó el QA), Diseño (capturas para usted) y Código (informe). */
async function loadEvidence(runId) {
  const base = `/api/granja/${encodeURIComponent(runId)}`;
  const [md, flows] = await Promise.all([
    api(base).then((r) => r.markdown, (e) => e.message),
    api(`${base}/flujo`).catch(() => []),
  ]);
  const last = flows.at(-1);
  const shots = (last?.pasos ?? []).filter((p) => p.captura);
  const urls = await Promise.all(shots.map((p) => captureUrl(`${base}/capturas/${encodeURIComponent(p.captura)}`)));
  shotUrls.forEach((u) => URL.revokeObjectURL(u));
  shotUrls = urls.filter(Boolean);
  const html = `${functionalHtml(last, flows.length)}${designHtml(shots, urls)}
    <section class="part"><h3>Código</h3><details><summary>Informe de la granja</summary><pre>${esc(md)}</pre></details></section>`;
  state.evidence = { runId, html };
  document.querySelectorAll(".report[data-report]").forEach((el) => { if (el.dataset.report === runId) el.innerHTML = html; });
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
    const next = await api("/api/tablero");
    // Sin cambios no se redibuja: la fila abierta y sus capturas se quedan quietas.
    if (JSON.stringify(next) === JSON.stringify(state.board)) return;
    state.board = next;
    if (state.tab === "tablero") render();
  } catch { /* refresco en segundo plano: el siguiente ciclo lo reintenta */ }
}
