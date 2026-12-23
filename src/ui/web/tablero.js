import { $, COLORS, NAMES, TOKEN, api, ask, esc, flash, state } from "./base.js";
import { render } from "./main.js";
import { openAnnotator } from "./anotar.js";

/** Lo elegido en el formulario o, si no se tocó, el rol por defecto (granja.toml). "" = nadie. */
export const role = (d, k) => state.form[k] ?? d.roles?.[k] ?? "";

export const COLS = [["porHacer", "Por hacer", "#8d958f"], ["enMarcha", "En marcha", "#e8b54a"], ["qa", "En QA", "#5fc9b0"],
  ["revisar", "Para revisar", "#b5e550"], ["bloqueada", "Bloqueada", "#ef6b5b"], ["hecha", "Hecha", "#6f7a72"]];
export const STEP = { preparar: "preparando", implementa: "programando", verifica: "corriendo tests", QA: "probando", flujo: "probando en el navegador", revisa: "revisando" };

export function agentOf(c, step) {
  if (c.external) return (c.who || "").split(/[\s(]/)[0];
  const r = { ...state.data.roles, ...(c.roles || {}) };
  const a = step === "QA" ? r.qa : step === "revisa" ? r.revisa : r.implementa || state.data.ias[0];
  return a || "";
}

/** Orden de urgencia: lo que espera al usuario primero, lo hecho al fondo. */
const URGENCY = { revisar: 0, bloqueada: 1, qa: 2, enMarcha: 2, porHacer: 3, hecha: 4 };
const colOf = (id) => COLS.find(([k]) => k === id);
const LOOSE = "Sueltas";

/** Id corto y estable. Los de la CLI se derivan del id de ejecución (que empieza por la hora: no sirve recortarlo). */
const shortId = (c) => {
  if (!c.external) return c.id.slice(0, 4).toUpperCase();
  let h = 0;
  for (const ch of c.runId || c.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h.toString(36).slice(-4).toUpperCase().padStart(4, "0");
};

/** Tarjetas que se muestran: las reales o las del ejemplo. */
const cards = () => (state.boardDemo ? DEMO.cards : state.board);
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
  for (const c of cards()) {
    const name = c.dev || LOOSE;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(c);
  }
  const rank = (cards) => Math.min(...cards.map((c) => URGENCY[c.column]));
  const list = [...groups].map(([name, cards]) => [name, cards.sort((a, b) => URGENCY[a.column] - URGENCY[b.column])])
    .filter(([, cards]) => !state.hideDone || rank(cards) < URGENCY.hecha)
    .sort(([na, a], [nb, b]) => rank(a) - rank(b) || (na === LOOSE) - (nb === LOOSE));
  const done = cards().filter((c) => c.column === "hecha").length;
  // Orden de recorrido con ↑↓ / j/k (el mismo de la lista).
  state.order = list.flatMap(([, cards]) => cards.map((c) => c.id));
  const sel = cards().find((c) => c.id === state.openTask);

  const banner = state.boardDemo ? `<div class="banner demo"><span><b>Ejemplo.</b> Así se ve un desarrollo con sus tareas en cada estado. Nada de esto es real; los botones no hacen nada.</span><button data-boarddemo>Salir del ejemplo</button></div>` : "";
  if (sel) {
    queueMicrotask(() => ensureEvidence([sel]));
    return banner + issueHtml(sel);
  }

  const tools = `${banner}<div class="ltools"><button class="addcard" data-new>+ Nueva tarea</button><span class="grow"></span>
    ${state.boardDemo ? "" : '<button data-boarddemo>Ver un ejemplo</button>'}
    ${done ? `<button data-hidedone aria-pressed="${Boolean(state.hideDone)}">${state.hideDone ? "Mostrar" : "Ocultar"} lo hecho (${done})</button>` : ""}</div>`;
  if (!list.length) return `${tools}<p class="empty">${cards().length ? "Todo lo que hay ya está hecho." : "Aún no hay tareas. Cree la primera con “Nueva tarea”."}</p>`;
  queueMicrotask(() => ensureEvidence(list.flatMap(([name, cards]) => (devIsOpen(name, cards) ? cards : []))));
  return `${tools}<div class="devs">${list.map(([name, cards]) => devPageHtml(name, cards)).join("")}</div>`;
}

const plural = (label, n) => {
  const l = label.toLowerCase();
  return n > 1 && /(bloqueada|hecha)$/.test(l) ? `${l}s` : l;
};

/** Un desarrollo está abierto salvo que el usuario lo plegara o ya esté todo hecho. */
const devIsOpen = (name, list) => state.devOpen?.[name] ?? list.some((c) => c.column !== "hecha");

/** Abre una tarea a la derecha (o la cierra si ya estaba abierta). La evidencia se pide una vez y queda en caché. */
export function selectTask(id) {
  state.openTask = id || null;
  render();
  window.scrollTo({ top: 0 });
}

/** Evidencia de una ejecución (del ejemplo o ya cargada). */
const evOf = (runId) => (state.boardDemo ? DEMO.evidence[runId] : state.ev?.[runId]);
const loading = new Set();

/** Pide la evidencia de las tarjetas que se ven y aún no la tienen (una vez por ejecución). */
function ensureEvidence(list) {
  if (state.boardDemo) return;
  for (const c of list) if (c.runId && !evOf(c.runId) && !loading.has(c.runId)) loadEvidence(c.runId);
}

/** Lo que el usuario va escribiendo en "Su revisión" de cada tarea. */
const rvOf = (id) => {
  state.rv ??= {};
  return (state.rv[id] ??= { parts: [], comment: "", global: false });
};
export const setReviewField = (id, k, v) => {
  const rv = rvOf(id);
  if (k.startsWith("shot:")) { if (rv.shots?.[k.slice(5)]) rv.shots[k.slice(5)].comment = v; }
  else rv[k] = v;
};
const badOf = (rv) => Object.entries(rv.shots ?? {}).filter(([, m]) => m.bad).map(([name, m]) => ({ name, nota: m.nota, comment: m.comment }));

/** Pasa a la tarea anterior o siguiente de la lista (dentro de una tarea abierta). */
export function stepTask(delta) {
  const ids = state.order || [];
  const i = ids.indexOf(state.openTask);
  const next = ids[Math.min(ids.length - 1, Math.max(0, i + delta))];
  if (next && next !== state.openTask) selectTask(next);
}

/** Teclado como en Linear: con una tarea abierta, ↑↓ o j/k pasan a la otra y Esc vuelve a la lista. */
export function boardKeys(e) {
  if (!state.openTask) return;
  if (e.key === "Escape") return selectTask(null);
  const delta = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
  if (!delta) return;
  e.preventDefault();
  stepTask(delta);
}

export function toggleBoardDemo() {
  state.boardDemo = !state.boardDemo;
  state.openTask = null;
  render();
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

/** Botones de arriba. Unir va en "Su revisión" (aceptar = unir). */
function actsHtml(c) {
  return {
    porHacer: `<button class="danger" data-act="remove">Borrar</button><button class="primary" data-act="start">Lanzar ahora</button>`,
    revisar: `<button class="danger" data-act="discard">Descartar</button>${c.external ? '<button class="primary" data-act="merge">Unir a mi código</button>' : ""}`,
    bloqueada: `<button class="danger" data-act="discard">Descartar</button>${c.external ? "" : '<button data-act="start">Reintentar desde cero</button>'}`,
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
    ["Estado", `${statusIcon(c.column)}<span>${esc(col[1])}</span>`],
    ["Desarrollo", `<span class="ell">${esc(c.dev || LOOSE)}</span>`],
    !c.external && ["Programa", person(r.implementa || state.data.ias[0])],
    !c.external && ["QA", person(r.qa)],
    !c.external && ["Revisa", person(r.revisa, "Nadie")],
    c.branch && ["Rama", `<span class="mono ell" title="${esc(c.branch)}">${esc(c.branch.replace(/^granja\//, ""))}</span>`],
    c.attempts && ["Intentos", String(c.attempts)],
    c.tokens && ["Tokens", c.tokens.toLocaleString("es")],
    c.costUsd && ["Costo", `$${c.costUsd.toFixed(3)}`],
    c.created && ["Creada", ago(c.created)],
    c.started && ["Lanzada", ago(c.started)],
  ].filter(Boolean);
  return `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

/** Etapas del avance: en qué va la tarea o dónde se quedó. */
const STAGES = [
  ["programar", "Programar", ["setup", "implement"], ["preparar", "implementa"]],
  ["tests", "Tests", ["checks"], ["verifica"]],
  ["qa", "QA", ["qa", "flow"], ["QA", "flujo"]],
  ["revisar", "Revisión", ["review", "audit"], ["revisa", "audita"]],
  ["usted", "Usted", [], []],
];

/** Estado de cada etapa: ok, bad (falló), now (en curso), skip (sin rol) o todo (pendiente). */
function stageStates(c, steps) {
  const r = { ...state.data.roles, ...(c.roles || {}) };
  const skipped = (id) => !c.external && ((id === "qa" && !r.qa) || (id === "revisar" && !r.revisa));
  if (c.column === "porHacer") return STAGES.map(([id]) => (skipped(id) ? "skip" : "todo"));
  if (isLive(c)) {
    const at = Math.max(0, STAGES.findIndex(([, , , labels]) => labels.includes(c.step)));
    return STAGES.map(([id], i) => (skipped(id) ? "skip" : i < at ? "ok" : i === at ? "now" : "todo"));
  }
  const last = Math.max(1, ...steps.map((s) => s.attempt));
  const mine = steps.filter((s) => s.attempt === last);
  return STAGES.map(([id, , kinds]) => {
    if (id === "usted") return c.column === "hecha" ? "ok" : c.column === "revisar" ? "now" : "todo";
    const done = mine.filter((s) => kinds.includes(s.kind));
    if (done.length) return done.every((s) => s.ok) ? "ok" : "bad";
    return skipped(id) ? "skip" : c.column === "revisar" || c.column === "hecha" ? "ok" : "todo";
  });
}

/** "Cómo va": una línea de etapas y una frase que dice en qué está. */
function progressHtml(c, steps, title = true) {
  const st = stageStates(c, steps);
  const mark = { ok: "✓", bad: "✕", now: "●", skip: "–", todo: "○" };
  const line = STAGES.map(([, label], i) => `<span class="pg ${st[i]}">${mark[st[i]]} ${label}</span>`).join('<span class="pgsep" aria-hidden="true">─</span>');
  const failed = STAGES[st.indexOf("bad")]?.[1];
  const lastReview = c.reviews?.at(-1);
  const who = agentOf(c, c.step);
  const say = {
    porHacer: "Aún no se lanzó.",
    enMarcha: lastReview?.verdict === "rechazo" ? `Corrigiendo lo que usted rechazó: «${lastReview.comment}»` : `${NAMES[who] || who || "La IA"} está ${STEP[c.step] || "arrancando"}.`,
    qa: `${NAMES[who] || who || "El QA"} está ${STEP[c.step] || "probando"}.`,
    revisar: "Pasó todo. Ahora le toca a usted: mire cómo quedó y acéptela o recházela.",
    bloqueada: `Se quedó en ${failed || "el camino"}${c.attempts ? ` tras ${c.attempts} intento(s)` : ""}.`,
    hecha: "Hecha y unida a su código.",
  }[c.column];
  return `<section class="doc">${title ? "<h3>Cómo va</h3>" : ""}<p class="pgline">${line}</p><p class="say">${esc(say)}</p>
    ${c.column === "bloqueada" && c.reason ? `<p class="why">${esc(c.reason)}</p>` : ""}</section>`;
}

/** La tarea abierta ocupa la vista, como en Linear: un documento que baja a la izquierda y propiedades a la derecha. */
function issueHtml(c) {
  const [title, ...rest] = c.task.split("\n");
  const body = rest.join("\n").trim();
  const ev = evOf(c.runId);
  const ids = state.order || [], pos = ids.indexOf(c.id);
  const back = "‹ Tablero";
  const evidence = !c.runId
    ? `<p class="muted">${c.column === "porHacer" ? "Cuando la granja trabaje, aquí verá lo que probó el QA, cómo se ve y lo que hizo." : "Lo que probó el QA y las capturas aparecen al terminar."}</p>`
    : !ev ? '<p class="muted">Cargando lo que probó el QA…</p>'
    : `${functionalHtml(ev.flow, ev.attempts)}${designHtml(c, ev.shots, ev.urls)}${activityHtml(ev.steps, c.reviews)}${reviewHtml(c)}
       <details class="doc"><summary>Informe completo</summary><pre>${esc(ev.markdown)}</pre></details>`;
  return `<article class="issue" aria-label="Tarea ${shortId(c)}">
    <header class="ih" data-id="${esc(c.id)}">
      <button class="back" data-unselect aria-label="Volver (Esc)">${esc(back)}</button>
      <span class="crumb2"><span aria-hidden="true">/</span> ${esc(c.dev || LOOSE)} <span aria-hidden="true">/</span> <span class="mono">${shortId(c)}</span></span>
      <span class="grow"></span>
      ${pos >= 0 ? `<span class="pos muted">${pos + 1} de ${ids.length}</span>
        <button class="nav" data-step="-1" aria-label="Anterior (k)" ${pos === 0 ? "disabled" : ""}>↑</button>
        <button class="nav" data-step="1" aria-label="Siguiente (j)" ${pos === ids.length - 1 ? "disabled" : ""}>↓</button>` : ""}
      ${actsHtml(c)}
    </header>
    <div class="ibody">
      <div class="imain">
        <h2 class="ititle">${esc(title)}</h2>
        ${body ? `<div class="idesc">${esc(body)}</div>` : ""}
        ${progressHtml(c, ev?.steps || [])}
        ${evidence}
      </div>
      <aside class="iprops">${propsHtml(c)}</aside>
    </div>
  </article>`;
}

/** Desde la planta: lleva al tablero con la tarea abierta. */
export function openCard(id) {
  state.tab = "tablero";
  selectTask(id);
}

/** Un desarrollo en la pestaña: cabecera (plegable) y, de corrido, cada tarea con lo que probó el QA,
 *  sus capturas y su revisión; a la derecha, su avance y coste. */
function devPageHtml(name, list) {
  const open = devIsOpen(name, list);
  const n = (col) => list.filter((c) => c.column === col).length;
  const parts = COLS.map(([id, label, color]) => [n(id), label, color]).filter(([k]) => k);
  return `<article class="devblock" aria-label="Desarrollo ${esc(name)}">
    <header class="dbh">
      <button class="devh" data-dev="${esc(name)}" aria-expanded="${open}"><span class="chev" aria-hidden="true">▸</span>
        <span class="dtitle">${esc(name === LOOSE ? "Sueltas · lanzadas desde la terminal" : name)}</span></button>
      <span class="sum">${parts.map(([k, label, color]) => `<span style="color:${color}">${k} ${esc(plural(label, k))}</span>`).join(" · ")}</span>
      <span class="grow"></span>${name === LOOSE ? "" : `<button class="addcard" data-newdev="${esc(name)}">+ Tarea aquí</button>`}
    </header>
    ${open ? `<div class="ibody">
      <div class="imain">${list.map(taskSectionHtml).join("")}</div>
      <aside class="iprops">${devPropsHtml(list)}</aside>
    </div>` : ""}
  </article>`;
}

/** Una tarea dentro de la página del desarrollo: lo esencial; el detalle completo, en su propia página. */
function taskSectionHtml(c) {
  const [title, ...rest] = c.task.split("\n");
  const body = rest.join("\n").trim();
  const col = colOf(c.column);
  const ev = c.runId ? evOf(c.runId) : null;
  const status = isLive(c) ? `${col[1]} · ${STEP[c.step] || "arrancando"}` : col[1];
  return `<section class="tsec ${isLive(c) ? "live" : ""}" data-id="${esc(c.id)}">
    <button class="tsh" data-row="${esc(c.id)}" title="Ver el detalle completo">${statusIcon(c.column)}<span class="tt">${esc(title)}</span>
      <span class="st" style="color:${col[2]}">${esc(status)}</span><span class="mono muted">${shortId(c)}</span></button>
    ${body ? `<div class="idesc">${esc(body)}</div>` : ""}
    ${progressHtml(c, ev?.steps || [], false)}
    ${c.runId && !ev ? '<p class="muted">Cargando lo que probó el QA…</p>' : ""}
    ${ev ? `${functionalHtml(ev.flow, ev.attempts)}${designHtml(c, ev.shots, ev.urls)}${reviewHtml(c)}` : ""}
    ${c.column === "porHacer" ? `<div class="ra" data-id="${esc(c.id)}">${actsHtml(c)}</div>` : ""}
    <button class="more" data-row="${esc(c.id)}">Ver detalle completo ›</button>
  </section>`;
}

/** Propiedades del desarrollo: avance, coste y quién trabaja en él. */
function devPropsHtml(list) {
  const done = list.filter((c) => c.column === "hecha").length;
  const sum = (k) => list.reduce((t, c) => t + (c[k] || 0), 0);
  const ias = [...new Set(list.flatMap((c) => c.external ? [agentOf(c)] : Object.values({ ...state.data.roles, ...(c.roles || {}) })).filter(Boolean))];
  const dates = (k) => list.map((c) => c[k]).filter(Boolean).sort();
  const rows = [
    ["Avance", `<span>${done} de ${list.length} hechas</span>`],
    ["", `<span class="meter"><i style="width:${Math.round((done / list.length) * 100)}%"></i></span>`],
    ["Para usted", String(list.filter((c) => c.column === "revisar").length)],
    sum("tokens") && ["Tokens", sum("tokens").toLocaleString("es")],
    sum("costUsd") && ["Costo", `$${sum("costUsd").toFixed(3)}`],
    ias.length && ["IAs", `<span class="ias">${ias.map((a) => `<span>${person(a)}</span>`).join("")}</span>`],
    dates("created").length && ["Creado", ago(dates("created")[0])],
    dates("started").length && ["Último lanzamiento", ago(dates("started").at(-1))],
  ].filter(Boolean);
  return `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

/** Lo que dejó la granja para esta entrega: flujo del QA con capturas, pasos e informe. */
async function loadEvidence(runId) {
  loading.add(runId);
  const base = `/api/granja/${encodeURIComponent(runId)}`;
  const [report, flows] = await Promise.all([
    api(base).catch((e) => ({ markdown: e.message, steps: [] })),
    api(`${base}/flujo`).catch(() => []),
  ]);
  const flow = flows.at(-1);
  const shots = (flow?.pasos ?? []).filter((p) => p.captura);
  const urls = await Promise.all(shots.map((p) => captureUrl(`${base}/capturas/${encodeURIComponent(p.captura)}`)));
  state.ev = { ...state.ev, [runId]: { runId, flow, attempts: flows.length, shots, urls, steps: report.steps || [], markdown: report.markdown } };
  loading.delete(runId);
  if (state.tab === "tablero") render();
}

async function captureUrl(path) {
  const r = await fetch(path, { headers: { "x-arnes-token": TOKEN } }).catch(() => null);
  return r?.ok ? URL.createObjectURL(await r.blob()) : "";
}

function functionalHtml(flow, attempts) {
  if (!flow) return `<section class="doc"><h3>Lo que probó el QA</h3><p class="muted">No probó un flujo en el navegador: no tenía QA, Orca no estaba abierto o la tarea no tocaba la interfaz.</p></section>`;
  const ok = flow.pasos.every((p) => p.ok);
  const steps = flow.pasos.map((p, i) => `<li class="${p.ok ? "ok" : "bad"}"><span class="mk" aria-hidden="true">${p.ok ? "✓" : "✕"}</span><span>${i + 1}. ${esc(p.nota)}${p.error ? `<pre>${esc(p.error)}</pre>` : ""}</span></li>`).join("");
  return `<section class="doc"><h3>Lo que probó el QA <span class="muted">en ${esc(flow.url)}${attempts > 1 ? ` · intento ${flow.attempt}` : ""}</span></h3>
    <ol class="checks">${steps}</ol><p class="say ${ok ? "full" : "skipped"}">${ok ? "El flujo llegó al final." : "El flujo se detuvo en el paso marcado."}</p></section>`;
}

/** ¿Puede el usuario revisar esta tarea (aceptar, rechazar, marcar capturas)? */
const canReview = (c) => !c.external && (c.column === "revisar" || c.column === "bloqueada");

/** Capturas del flujo. En una tarea por revisar, cada una se marca bien o mal; las malas llevan su motivo. */
function designHtml(c, shots, urls) {
  if (!shots.length) return "";
  const review = canReview(c);
  const rv = review ? rvOf(c.id) : null;
  const items = shots.map((p, i) => {
    const mark = rv?.shots?.[p.captura];
    const pic = mark?.preview || urls[i];
    const inner = pic ? `<img src="${pic}" alt="${esc(p.nota)}">` : `<span class="phbox" aria-hidden="true">Aquí va la captura<br>del paso ${i + 1}</span>`;
    // Por revisar: clic abre el editor (rayar, encerrar, comentar). Si no, solo se amplía.
    const img = review
      ? `<button class="shot ${pic ? "" : "ph"}" data-annot data-name="${esc(p.captura)}" data-nota="${esc(p.nota)}" data-src="${urls[i] || ""}" data-run="${esc(c.runId)}" aria-label="Abrir en grande para marcar: ${esc(p.nota)}">${inner}<span class="zoom" aria-hidden="true">⤢ Ampliar y marcar</span></button>`
      : pic ? `<button class="shot" data-shot aria-label="Ampliar: ${esc(p.nota)}">${inner}</button>` : `<div class="shot ph">${inner}</div>`;
    const marks = review ? `<div class="marks" role="group" aria-label="¿Está bien el paso ${i + 1}?">
        <button type="button" data-shotmark="ok" data-name="${esc(p.captura)}" aria-pressed="${mark?.bad === false}">✓ Bien</button>
        <button type="button" data-shotmark="bad" data-name="${esc(p.captura)}" data-nota="${esc(p.nota)}" aria-pressed="${Boolean(mark?.bad)}">✕ Mal</button></div>
      ${mark?.annot ? `<p class="anote">${esc(mark.comment)}</p>`
        : mark?.bad ? `<textarea data-rv="shot:${esc(p.captura)}" rows="2" maxlength="2000" placeholder="¿Qué está mal aquí? (o ábrala para rayarla)">${esc(mark.comment || "")}</textarea>` : ""}` : "";
    return `<figure class="shotf ${mark?.bad ? "bad" : mark?.bad === false ? "good" : ""}">${img}<figcaption>${i + 1}. ${esc(p.nota)}</figcaption>${marks}</figure>`;
  }).join("");
  const hint = review ? "clic en una para verla en grande y rayar lo que está mal; las que no marque se dan por buenas" : "clic para ampliar";
  return `<section class="doc" data-id="${esc(c.id)}"><h3>Cómo se ve <span class="muted">${hint}</span></h3><div class="shots">${items}</div></section>`;
}

/** Abre una captura en grande para rayarla y comentarla; al guardar queda marcada mal con su texto. */
export function annotateShot(btn) {
  const id = btn.closest("[data-id]").dataset.id;
  const { name, nota, src, run } = btn.dataset;
  const rv = rvOf(id);
  rv.shots ??= {};
  const cur = rv.shots[name];
  openAnnotator({
    src,
    title: nota,
    initial: cur?.annot ? { ...cur.annot, note: cur.annot.note } : cur?.comment ? { strokes: [], pins: [], note: cur.comment, history: [] } : undefined,
    onSave: async ({ blob, url, annot, text }) => {
      if (!state.boardDemo) {
        const r = await fetch(`/api/granja/${encodeURIComponent(run)}/capturas/${encodeURIComponent(name)}`, { method: "POST", headers: { "x-arnes-token": TOKEN }, body: blob });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "no se pudo guardar la imagen marcada");
      }
      if (cur?.preview) URL.revokeObjectURL(cur.preview);
      rv.shots[name] = { bad: true, nota, comment: text, annot, preview: url };
      render();
    },
  });
}

/** Marca una captura bien o mal (otra vez el mismo botón la desmarca). */
export function markShot(btn) {
  const rv = rvOf(btn.closest("[data-id]").dataset.id);
  rv.shots ??= {};
  const { name, nota } = btn.dataset;
  const bad = btn.dataset.shotmark === "bad";
  const cur = rv.shots[name];
  if (cur?.preview && !(cur.bad && bad)) URL.revokeObjectURL(cur.preview); // marcarla bien descarta sus rayas
  if (cur && cur.bad === bad) delete rv.shots[name];
  else rv.shots[name] = { bad, nota: nota ?? cur?.nota ?? "", comment: cur?.comment ?? "" };
  render();
  if (bad && rv.shots[name]) document.querySelector(`textarea[data-rv="shot:${CSS.escape(name)}"]`)?.focus();
}

const DID = { setup: "Preparó la carpeta", implement: "Programó", checks: "Corrió los tests", qa: "QA revisó", review: "Revisó el código", audit: "Auditó", flow: "Probó en el navegador" };

/** Lo que hizo la granja, paso a paso, con las revisiones de usted en su sitio. */
function activityHtml(steps, reviews = []) {
  const mine = (r) => `<li class="${r.verdict === "acepto" ? "ok" : "bad"} you"><span>Usted ${r.verdict === "acepto" ? "la aceptó y la unió" : `rechazó ${esc(r.parts.map((p) => PARTS[p] || p).join(" y "))}`}${r.comment ? `: «${esc(r.comment)}»` : ""}</span><span class="muted">${ago(r.at)}</span></li>`;
  const many = steps.some((s) => s.attempt > 1);
  const items = [
    ...reviews.filter((r) => r.verdict === "rechazo").map(mine),
    ...steps.map((s) => `<li class="${s.ok ? "ok" : "bad"}"><span>${many ? `Intento ${s.attempt} · ` : ""}${esc(DID[s.kind] || s.kind)}${s.ok ? "" : " — falló"}</span>
      <span class="muted">${[s.who, s.seconds ? `${s.seconds} s` : "", s.tokens ? `${s.tokens.toLocaleString("es")} tokens` : ""].filter(Boolean).map(esc).join(" · ")}</span></li>`),
    ...reviews.filter((r) => r.verdict === "acepto").map(mine),
  ];
  return items.length ? `<section class="doc"><h3>Lo que hizo la granja</h3><ol class="tl">${items.join("")}</ol></section>` : "";
}

const PARTS = { funciona: "Funciona", diseno: "Diseño", codigo: "Código" };

/** Su revisión: aceptar (une la rama) o rechazar por partes con un comentario (relanza solo para eso). */
function reviewHtml(c) {
  if (!canReview(c)) return "";
  const rv = rvOf(c.id);
  const bad = badOf(rv);
  return `<section class="doc review" data-id="${esc(c.id)}"><h3>Su revisión</h3>
    <p class="muted" style="margin:0">¿Está bien? Acéptela y se une a su código. Si algo está mal, marque qué parte, diga por qué y la granja corrige solo eso (lo verá en Orca).</p>
    ${bad.length ? `<p class="skipped" style="margin:0">Capturas marcadas mal: ${bad.map((b) => `«${esc(b.nota || b.name)}»`).join(", ")}. Van con su comentario; las demás se dan por buenas.</p>` : ""}
    <div class="chips" role="group" aria-label="Qué está mal">${Object.entries(PARTS).map(([k, l]) => `<button type="button" data-rvpart="${k}" aria-pressed="${rv.parts.includes(k)}">${l}</button>`).join("")}</div>
    <textarea data-rv="comment" rows="3" maxlength="4000" placeholder="${bad.length ? "Algo más que decir (opcional)." : "Ej.: al exportar sin filtros sale un error; o: el código repite la consulta en dos sitios."}">${esc(rv.comment)}</textarea>
    <label class="check"><input type="checkbox" data-rv="global" ${rv.global ? "checked" : ""}> Que no vuelva a pasar en ningún proyecto (queda como regla para todas sus IAs)</label>
    <div class="ra">${c.column === "revisar" ? '<button class="primary" data-review="acepto">✓ Aceptar y unir</button>' : ""}<button class="danger" data-review="rechazo">✕ Rechazar y corregir</button></div>
  </section>`;
}

/** Marca o desmarca una parte del rechazo (sin redibujar: no se pierde lo escrito). */
export function toggleReviewPart(btn) {
  const on = btn.getAttribute("aria-pressed") !== "true";
  btn.setAttribute("aria-pressed", String(on));
  const rv = rvOf(btn.closest("[data-id]").dataset.id);
  const parts = new Set(rv.parts);
  on ? parts.add(btn.dataset.rvpart) : parts.delete(btn.dataset.rvpart);
  rv.parts = [...parts];
}

export async function submitReview(verdict, id, btn) {
  if (state.boardDemo) return flash(verdict === "acepto" ? "Ejemplo: aquí se uniría a su código." : "Ejemplo: aquí la granja volvería a trabajar solo en lo que marcó.");
  const rv = rvOf(id);
  const confirm = verdict === "acepto"
    ? { title: "¿Aceptar y unir a su código?", body: "La rama de esta tarea se une a la rama en la que está ahora (merge).", ok: "Aceptar y unir" }
    : { title: "¿Rechazar y corregir?", body: "La granja vuelve a trabajar sobre esta misma entrega, solo en lo que usted marcó. Gasta tokens.", ok: "Rechazar y corregir" };
  const bad = badOf(rv);
  const missing = bad.find((b) => (b.comment || "").trim().length < 3);
  if (verdict === "rechazo" && missing) return flash(`Diga qué está mal en «${missing.nota || missing.name}».`, "err");
  if (verdict === "rechazo" && !bad.length && !rv.parts.length) return flash("Marque qué parte está mal (Funciona, Diseño o Código) o marque las capturas que están mal.", "err");
  if (verdict === "rechazo" && !bad.length && rv.comment.trim().length < 3) return flash("Escriba qué está mal y por qué.", "err");
  if (verdict === "acepto" && bad.length && !(await ask({ title: "Hay capturas marcadas mal", body: "Si acepta, se une tal cual y esas marcas no se usan. ¿Seguro?", ok: "Aceptar igual", danger: true }))) return;
  if (!(await ask(confirm))) return;
  btn.disabled = true;
  try {
    const r = await api(`/api/tablero/review?id=${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ verdict, parts: rv.parts, comment: rv.comment, global: rv.global, shots: bad }) });
    delete state.rv[id];
    flash(verdict === "acepto" ? `Unida: ${r.merged || ""} ya está en su código.`
      : `Relanzada para corregir: la verá trabajar en Orca.${r.rule ? " Su comentario quedó como regla para todos los proyectos (llega a sus IAs al aplicar la configuración global)." : ""}`);
    refreshBoard();
  } catch (err) { flash(err.message, "err"); btn.disabled = false; }
}

export const CONFIRM = {
  start: { title: "¿Lanzar esta tarea?", body: "La granja empieza a trabajar en una rama aparte. Gasta tokens.", ok: "Lanzar" },
  merge: { title: "¿Unir a su código?", body: "La rama de esta tarea se une a la rama en la que está ahora (merge).", ok: "Unir" },
  discard: { title: "¿Descartar esta tarea?", body: "Se borra su rama y sale del tablero.", ok: "Descartar", danger: true },
  remove: { title: "¿Borrar esta tarea?", body: "Aún no se lanzó; se borra el ticket.", ok: "Borrar", danger: true },
};

export async function act(name, id, btn) {
  if (state.boardDemo) return flash("Es un ejemplo: este botón no hace nada.");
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

// ---------- Ejemplo del tablero: un desarrollo con una tarea en cada estado ----------
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const DEV = "Exportar inspecciones a Excel";
const DEMO = {
  cards: [
    { id: "e1a7", dev: DEV, column: "revisar", runId: "demo-1", branch: "granja/1f3a-boton-exportar", attempts: 1, tokens: 12340, costUsd: 0.041, created: hoursAgo(3), started: hoursAgo(2),
      roles: { implementa: "claude", qa: "codex", revisa: "claude" },
      task: "Botón Exportar en la lista de inspecciones\nEn la lista de inspecciones, un botón \"Exportar\" arriba a la derecha que descargue un Excel con las columnas que se ven en pantalla y los filtros aplicados." },
    { id: "b42c", dev: DEV, column: "enMarcha", step: "implementa", tokens: 5200, attempts: 1, created: hoursAgo(5), started: hoursAgo(0.2),
      roles: { implementa: "claude", qa: "codex", revisa: "" },
      reviews: [{ at: hoursAgo(0.3), verdict: "rechazo", parts: ["diseno"], comment: "Las fechas salen como 12/23/2026; deben ir 23/12/2026" }],
      task: "Fechas y números con formato de Colombia en el Excel\nFechas dd/mm/aaaa y números con punto de miles." },
    { id: "9d0e", dev: DEV, column: "bloqueada", runId: "demo-3", branch: "granja/2b7c-solo-supervisores", attempts: 3, tokens: 30110, costUsd: 0.12, created: hoursAgo(6), started: hoursAgo(4),
      roles: { implementa: "codex", qa: "", revisa: "claude" },
      reason: "no se aprobó tras 3 intento(s); último problema:\nLos tests fallan: PermisosTest.exportar_sin_rol esperaba 403 y recibió 200.",
      task: "Solo los supervisores pueden exportar\nEl botón no se muestra a otros roles y la API responde 403." },
    { id: "77f1", dev: DEV, column: "hecha", runId: "demo-4", branch: "granja/0c9d-mensaje-sin-datos", attempts: 1, tokens: 4100, costUsd: 0.013, created: hoursAgo(26), started: hoursAgo(25),
      roles: { implementa: "claude", qa: "codex", revisa: "" },
      reviews: [{ at: hoursAgo(20), verdict: "acepto", parts: [], comment: "" }],
      task: "Mensaje cuando no hay datos para exportar" },
    { id: "c3b8", dev: DEV, column: "porHacer", created: hoursAgo(1), roles: { implementa: "claude", qa: "codex", revisa: "claude" },
      task: "Probar la exportación con 10 000 filas\nQue no se congele la pantalla y muestre el progreso." },
  ],
  evidence: {
    "demo-1": {
      runId: "demo-1", attempts: 1, urls: [], markdown: "# Informe de la granja\n\nTarea aprobada en 1 intento.\n\n## Cambios\n- src/app/inspecciones/lista.component.html\n- src/app/inspecciones/exportar.service.ts\n- src/app/inspecciones/exportar.service.spec.ts",
      flow: { attempt: 1, url: "http://localhost:4200", pasos: [
        { nota: "Abrir la lista de inspecciones", ok: true, captura: "1" },
        { nota: "Filtrar por el mes de diciembre", ok: true, captura: "2" },
        { nota: "Clic en \"Exportar\"", ok: true, captura: "3" },
        { nota: "Ver \"Archivo descargado: inspecciones.xlsx\"", ok: true, captura: "4" },
      ] },
      steps: [
        { attempt: 1, kind: "setup", who: "npm ci", ok: true, seconds: 41, tokens: 0 },
        { attempt: 1, kind: "implement", who: "claude", ok: true, seconds: 184, tokens: 9100 },
        { attempt: 1, kind: "checks", who: "npm test", ok: true, seconds: 38, tokens: 0 },
        { attempt: 1, kind: "qa", who: "codex", ok: true, seconds: 72, tokens: 2100 },
        { attempt: 1, kind: "flow", who: "navegador de Orca", ok: true, seconds: 29, tokens: 0 },
        { attempt: 1, kind: "review", who: "claude", ok: true, seconds: 55, tokens: 1140 },
      ],
    },
    "demo-3": {
      runId: "demo-3", attempts: 0, urls: [], flow: null, markdown: "# Informe de la granja\n\nNo se aprobó tras 3 intentos.",
      steps: [1, 2, 3].flatMap((a) => [
        { attempt: a, kind: "implement", who: "codex", ok: true, seconds: 120, tokens: 8800 },
        { attempt: a, kind: "checks", who: "dotnet test", ok: false, seconds: 64, tokens: 0 },
      ]),
    },
    "demo-4": {
      runId: "demo-4", attempts: 1, urls: [], markdown: "# Informe de la granja\n\nAprobada en 1 intento.",
      flow: { attempt: 1, url: "http://localhost:4200", pasos: [
        { nota: "Filtrar por un mes sin inspecciones", ok: true, captura: "1" },
        { nota: "Clic en \"Exportar\"", ok: true, captura: "2" },
        { nota: "Ver \"No hay datos para exportar\"", ok: true, captura: "3" },
      ] },
      steps: [
        { attempt: 1, kind: "implement", who: "claude", ok: true, seconds: 61, tokens: 3300 },
        { attempt: 1, kind: "checks", who: "npm test", ok: true, seconds: 35, tokens: 0 },
        { attempt: 1, kind: "qa", who: "codex", ok: true, seconds: 40, tokens: 800 },
      ],
    },
  },
};
for (const e of Object.values(DEMO.evidence)) e.shots = (e.flow?.pasos ?? []).filter((p) => p.captura);
