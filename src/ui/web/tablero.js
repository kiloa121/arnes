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

const shortId = (c) => (c.external ? "CLI" : c.id.slice(0, 4).toUpperCase());
const isLive = (c) => c.column === "enMarcha" || c.column === "qa";

/** Ícono de estado al estilo Linear: el círculo se llena a medida que la tarea avanza. */
export function statusIcon(column) {
  const c = colOf(column)[2];
  const ring = `<circle cx="7" cy="7" r="6" fill="none" stroke="${c}" stroke-width="1.5"/>`;
  const inner = {
    porHacer: `<circle cx="7" cy="7" r="6" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="2.2 2"/>`,
    enMarcha: `${ring}<path d="M7 7V3a4 4 0 0 1 0 8z" fill="${c}"/>`,
    qa: `${ring}<path d="M7 7V3a4 4 0 1 1-4 4z" fill="${c}"/>`,
    revisar: `${ring}<circle cx="7" cy="7" r="4" fill="${c}"/>`,
    bloqueada: `<circle cx="7" cy="7" r="6.5" fill="${c}"/><path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="#111312" stroke-width="1.6" stroke-linecap="round"/>`,
    hecha: `<circle cx="7" cy="7" r="6.5" fill="${c}"/><path d="M4.3 7.2l1.9 1.9 3.6-3.8" fill="none" stroke="#111312" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
  }[column];
  return `<svg class="sicon" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">${inner}</svg>`;
}

/** Tablero al estilo Linear: desarrollos desplegables a la izquierda y la tarea abierta a la derecha. */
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
    ${state.openTask ? '<span class="muted keys">↑↓ o j/k para moverse · Esc cierra</span>' : ""}
    ${done ? `<button data-hidedone aria-pressed="${Boolean(state.hideDone)}">${state.hideDone ? "Mostrar" : "Ocultar"} lo hecho (${done})</button>` : ""}</div>`;
  if (!list.length) return `${tools}<p class="empty">${state.board.length ? "Todo lo que hay ya está hecho." : "Aún no hay tareas. Cree la primera con “Nueva tarea”."}</p>`;
  const devs = `<div class="devs">${list.map(([name, cards]) => devHtml(name, cards, rank(cards))).join("")}</div>`;
  const sel = state.board.find((c) => c.id === state.openTask);
  return sel ? `${tools}<div class="split"><div class="lpane">${devs}</div>${issueHtml(sel)}</div>` : `${tools}${devs}`;
}

function devHtml(name, cards, urgency) {
  const open = state.devOpen?.[name] ?? (urgency < URGENCY.hecha || cards.some((c) => c.id === state.openTask));
  const counts = COLS.map(([id, label, color]) => [cards.filter((c) => c.column === id).length, label, color]).filter(([n]) => n);
  const tokens = cards.reduce((t, c) => t + (c.tokens || 0), 0);
  return `<section class="dev" style="--c:${colOf(cards[0].column)[2]}">
    <button class="devh" data-dev="${esc(name)}" aria-expanded="${open}">
      <span class="chev" aria-hidden="true">▸</span>
      <span class="dn">${esc(name === LOOSE ? "Sueltas · desde la terminal o el jardín" : name)}</span>
      <span class="cnt">${cards.length}</span>
      <span class="sum">${counts.map(([n, label, color]) => `<span style="color:${color}">${n} ${esc(label.toLowerCase())}</span>`).join(" · ")}${tokens ? ` · ${tokens.toLocaleString("es")} tokens` : ""}</span>
    </button>
    ${open ? `<div class="tasks">${cards.map(rowHtml).join("")}</div>` : ""}
  </section>`;
}

function rowHtml(c) {
  const live = isLive(c);
  const col = colOf(c.column);
  const a = live ? agentOf(c, c.step) : agentOf(c, "implementa");
  const status = live ? `${col[1]} · ${STEP[c.step] || "arrancando"}` : col[1];
  return `<div class="task ${live ? "live" : ""}" style="--c:${col[2]}">
    <button class="trow" data-row="${esc(c.id)}" aria-current="${state.openTask === c.id}">
      ${statusIcon(c.column)}<span class="id">${shortId(c)}</span>
      <span class="tt">${esc(c.task.split("\n")[0])}</span>
      <span class="st">${esc(status)}</span>
      <span class="ag">${a ? `<span class="av" style="--c:${COLORS[a] || "#b5e550"}">${esc((NAMES[a] || a)[0])}</span>${esc(NAMES[a] || a)}` : ""}</span>
      <span class="tk">${c.tokens ? `${c.tokens.toLocaleString("es")} tok` : ""}</span>
    </button>
  </div>`;
}

/** Abre una tarea a la derecha (o la cierra si ya estaba abierta). La evidencia se pide una vez y queda en caché. */
export function selectTask(id) {
  state.openTask = id && state.openTask !== id ? id : null;
  render();
  const c = state.board.find((x) => x.id === state.openTask);
  if (c?.runId && state.evidence?.runId !== c.runId) loadEvidence(c.runId);
}

/** Teclado como en Linear: ↑↓ o j/k recorren las tareas visibles; Esc cierra la abierta. */
export function boardKeys(e) {
  if (e.key === "Escape" && state.openTask) return selectTask(null);
  const down = e.key === "ArrowDown" || e.key === "j", up = e.key === "ArrowUp" || e.key === "k";
  if (!down && !up) return;
  const rows = [...document.querySelectorAll(".trow")].map((r) => r.dataset.row);
  if (!rows.length) return;
  e.preventDefault();
  const i = rows.indexOf(state.openTask);
  const next = rows[i < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, i + (down ? 1 : -1)))];
  if (next !== state.openTask) selectTask(next);
  document.querySelector(`.trow[data-row="${CSS.escape(next)}"]`)?.focus();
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
    porHacer: `<button class="danger" data-act="remove">Borrar</button><button class="primary" data-act="start">Lanzar ahora</button>`,
    revisar: `<button class="danger" data-act="discard">Descartar</button><button class="primary" data-act="merge">Unir a mi código</button>`,
    bloqueada: `<button class="danger" data-act="discard">Descartar</button>${c.external ? "" : '<button class="primary" data-act="start">Reintentar</button>'}`,
  }[c.column] || "";
}

/** Hace cuánto, en palabras ("hace 5 minutos"); la fecha exacta va en el title. */
function ago(iso) {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const [n, unit] = Math.abs(s) < 3600 ? [s / 60, "minute"] : Math.abs(s) < 86400 ? [s / 3600, "hour"] : [s / 86400, "day"];
  return `<span title="${esc(new Date(iso).toLocaleString("es"))}">${esc(new Intl.RelativeTimeFormat("es", { numeric: "auto" }).format(Math.round(n), unit))}</span>`;
}

const person = (a, none = "Nadie") => a
  ? `<span class="av" style="--c:${COLORS[a] || "#b5e550"}">${esc((NAMES[a] || a)[0])}</span>${esc(NAMES[a] || a)}`
  : `<span class="muted">${esc(none)}</span>`;

/** Propiedades a la derecha, como en Linear: estado, quién hace qué, rama, coste y fechas. */
function propsHtml(c) {
  const col = colOf(c.column);
  const r = { ...state.data.roles, ...(c.roles || {}) };
  const rows = [
    ["Estado", `${statusIcon(c.column)}<span>${esc(col[1])}${isLive(c) ? ` · ${esc(STEP[c.step] || "arrancando")}` : ""}</span>`],
    ["Desarrollo", esc(c.dev || LOOSE)],
    !c.external && ["Programa", person(r.implementa || state.data.ias[0])],
    !c.external && ["Prueba (QA)", person(r.qa)],
    !c.external && ["Revisa", person(r.revisa, "Nadie: bastan los tests")],
    c.branch && ["Rama", `<span class="mono ell" title="${esc(c.branch)}">${esc(c.branch.replace(/^granja\//, ""))}</span>`],
    c.attempts && ["Intentos", String(c.attempts)],
    c.tokens && ["Tokens", c.tokens.toLocaleString("es")],
    c.costUsd && ["Costo", `$${c.costUsd.toFixed(3)}`],
    c.created && ["Creada", ago(c.created)],
    c.started && ["Lanzada", ago(c.started)],
  ].filter(Boolean);
  return `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

/** La tarea abierta: título, descripción y evidencia en el centro; propiedades a la derecha. */
function issueHtml(c) {
  const [title, ...rest] = c.task.split("\n");
  const body = rest.join("\n").trim();
  const cached = state.evidence?.runId === c.runId ? state.evidence.html : '<p class="muted">Cargando lo que probó el QA…</p>';
  const empty = c.column === "porHacer"
    ? "Aún no se lanzó. Cuando la granja trabaje, aquí verá lo que probó el QA, las capturas y el código."
    : "Trabajando en ella: lo que probó el QA y las capturas aparecen al terminar.";
  return `<article class="issue" aria-label="Tarea ${shortId(c)}">
    <header class="ih" data-id="${esc(c.id)}">
      <span class="crumb2">${esc(c.dev || LOOSE)} <span aria-hidden="true">›</span> <span class="mono">${shortId(c)}</span></span>
      <span class="grow"></span>${actsHtml(c)}<button class="x" data-unselect aria-label="Cerrar (Esc)">✕</button>
    </header>
    <div class="ibody">
      <div class="imain">
        <h2 class="ititle">${esc(title)}</h2>
        ${body ? `<div class="idesc">${esc(body)}</div>` : ""}
        ${c.reason && c.column === "bloqueada" ? `<p class="iwarn">${esc(c.reason)}</p>` : ""}
        ${c.runId ? `<div class="report" data-report="${esc(c.runId)}">${cached}</div>` : `<p class="muted">${empty}</p>`}
      </div>
      <aside class="iprops">${propsHtml(c)}</aside>
    </div>
  </article>`;
}

/** Desde la planta: lleva al tablero con la tarea abierta. */
export function openCard(id) {
  state.tab = "tablero";
  state.openTask = null;
  selectTask(id);
}

/** Capturas abiertas (URLs de blobs): se liberan al cargar la evidencia de otra tarea. */
let shotUrls = [];

/** Evidencia de la tarjeta por partes: Funciona (lo probó el QA), Diseño (capturas para usted) y Código (informe). */
async function loadEvidence(runId) {
  const base = `/api/granja/${encodeURIComponent(runId)}`;
  const [report, flows] = await Promise.all([
    api(base).catch((e) => ({ markdown: e.message, steps: [] })),
    api(`${base}/flujo`).catch(() => []),
  ]);
  const last = flows.at(-1);
  const shots = (last?.pasos ?? []).filter((p) => p.captura);
  const urls = await Promise.all(shots.map((p) => captureUrl(`${base}/capturas/${encodeURIComponent(p.captura)}`)));
  shotUrls.forEach((u) => URL.revokeObjectURL(u));
  shotUrls = urls.filter(Boolean);
  const html = `${functionalHtml(last, flows.length)}${designHtml(shots, urls)}${activityHtml(report.steps || [])}
    <section class="part"><h3>Código</h3><details><summary>Informe de la granja</summary><pre>${esc(report.markdown)}</pre></details></section>`;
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

const DID = { setup: "Preparó la carpeta", implement: "Programó", checks: "Corrió los tests", qa: "QA revisó", review: "Revisó el código", audit: "Auditó", flow: "Probó en el navegador" };

/** Lo que hizo la granja, paso a paso y por intento. */
function activityHtml(steps) {
  if (!steps.length) return "";
  const many = steps.some((s) => s.attempt > 1);
  const items = steps.map((s) => `<li class="${s.ok ? "ok" : "bad"}"><span>${many ? `Intento ${s.attempt} · ` : ""}${esc(DID[s.kind] || s.kind)}${s.ok ? "" : " — falló"}</span>
    <span class="muted">${[s.who, s.seconds ? `${s.seconds} s` : "", s.tokens ? `${s.tokens.toLocaleString("es")} tokens` : ""].filter(Boolean).map(esc).join(" · ")}</span></li>`).join("");
  return `<section class="part"><h3>Actividad</h3><ol class="tl">${items}</ol></section>`;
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
