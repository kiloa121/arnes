import { $, ACTION, FID, ICONS, SUBS, TABS, TARGET_NAMES, api, ask, baseName, esc, flash, running, state } from "./base.js";
import { brainGraph } from "./cerebro.js";
import { GICONS, TOOL_HINT, cutWeed, focusWeed, garden, jardinDemo, loadJardin, shovel, weedColor } from "./jardin.js";
import { act, boardHtml, boardKeys, openNewTask, refreshBoard, role, saveTask, selectTask, stepTask, annotateShot, markShot, setReviewField, submitReview, toggleBoardDemo, toggleDev, toggleReviewPart } from "./tablero.js";
import { openActor, plantaHtml, rememberTickets, startLive, toggleDemo } from "./planta.js";

export async function load() {
  state.planta = null;
  startLive();
  if (!state.repo) { state.data = null; return render(); }
  $("view").innerHTML = '<p class="empty">Cargando…</p>';
  try {
    [state.data, state.board] = await Promise.all([api("/api/overview?scope=repo"), api("/api/tablero").catch(() => [])]);
    render();
  } catch (e) {
    state.data = null;
    $("view").innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
}

export function render() {
  const d = state.data;
  $("pname").textContent = state.repo ? baseName(state.repo) : "Elegir proyecto";
  $("root").textContent = state.repo || "";
  $("project").title = state.repo || "";
  if (!d) {
    $("tabs").innerHTML = ""; $("pending").innerHTML = "";
    $("crumb").innerHTML = ""; $("newtask").hidden = true;
    $("view").innerHTML = welcome();
    return;
  }
  const badge = { tablero: running().length, planta: state.planta?.actors?.filter((a) => a.state === "pausa").length || 0, ajustes: d.pending.length };
  $("tabs").innerHTML = TABS.map(([id, label]) =>
    `<button role="tab" aria-selected="${id === state.tab}" data-tab="${id}"><span class="ico" aria-hidden="true">${ICONS[id]}</span>${label}${badge[id] ? `<span class="count">${badge[id]}</span>` : ""}</button>`).join("");
  const label = TABS.find(([id]) => id === state.tab)?.[1] || "";
  $("crumb").innerHTML = `${esc(baseName(state.repo))} › <b>${label}</b>`;
  $("newtask").hidden = (state.tab !== "tablero" && state.tab !== "planta") || !d.ias.length;
  // Solo se avisa cuando hay algo que aplicar; si todo está al día no hace falta ningún botón.
  $("pending").innerHTML = d.pending.length && !(state.tab === "ajustes" && state.sub === "pendiente")
    ? `<div class="banner"><span>Hay ${d.pending.length} cambio(s) de configuración sin aplicar a sus IAs.</span><button data-go="pendiente">Ver</button><button class="primary" id="sync">Aplicar</button></div>` : "";
  // La entrada animada solo al cambiar de pestaña: abrir una fila o refrescar no debe hacer saltar la vista.
  const view = $("view"), sameTab = view.dataset.tab === `${state.tab}/${state.sub}`;
  view.classList.toggle("enter", !sameTab);
  view.dataset.tab = `${state.tab}/${state.sub}`;
  view.innerHTML = state.tab === "ajustes" ? ajustes(d) : VIEWS[state.tab](d);
  if (state.tab === "cerebro") brainGraph(d);
  const f = $("filter");
  if (f) { f.value = state.filter; f.oninput = () => { state.filter = f.value; $("rows").innerHTML = contentRows(state.data); }; }
}

export function ajustes(d) {
  const sub = SUBS.map(([id, label]) => `<button data-sub="${id}" aria-pressed="${id === state.sub}">${label}${id === "pendiente" && d.pending.length ? `<span class="count">${d.pending.length}</span>` : ""}</button>`).join("");
  const sync = state.sub === "pendiente" && d.pending.length ? ` <button class="primary" id="sync">Aplicar todo (${d.pending.length})</button>` : "";
  return `<div class="sub" role="group" aria-label="Sección">${sub}</div>${sync ? `<p>${sync}</p>` : ""}${VIEWS[state.sub](d)}`;
}

export function welcome() {
  const list = state.repos.map((p) => `<button data-repo="${esc(p)}"><strong>${esc(baseName(p))}</strong><small>${esc(p)}</small></button>`).join("");
  return `<section class="welcome">
    <h2>¿En qué proyecto trabajamos?</h2>
    <p class="muted">Elija la carpeta del proyecto. Si aún no usa harnes, se prepara en un momento (no se toca su código).</p>
    <p><button class="primary" data-pick>Elegir carpeta…</button></p>
    ${list ? `<h2 class="muted" style="font-size:13px;text-transform:uppercase">Recientes</h2><div class="list">${list}</div>` : ""}
  </section>`;
}

export function projectMenu() {
  const items = state.repos.map((p) => `<button data-repo="${esc(p)}" aria-current="${p === state.repo}"><strong>${esc(baseName(p))}</strong><small>${esc(p)}</small></button>`).join("");
  $("plist").innerHTML = `${items}${items ? "<hr>" : ""}<button data-pick><strong>Abrir otra carpeta…</strong></button>`;
}

export async function refreshScopes() {
  const sc = await api("/api/scopes");
  state.repo = sc.repo; state.repos = sc.repos;
}

export async function pickProject() {
  try {
    const r = await api("/api/pick", { method: "POST" });
    if (r.cancelled) return;
    if (r.needsInit) {
      if (!(await ask({ title: "¿Preparar este proyecto?", body: `${r.needsInit}\n\nAún no usa harnes. Se crea .arnes/ (memoria y reglas) y las instrucciones para sus IAs. Su código no se toca.`, ok: "Prepararlo" }))) return;
      await api("/api/init", { method: "POST" });
      flash(`${baseName(r.needsInit)} listo para usar.`);
    }
    await refreshScopes(); state.tab = "tablero"; load();
  } catch (e) { flash(e.message, "err"); }
}

export const VIEWS = {
  resumen(d) {
    const kinds = (k) => d.items.filter((i) => i.kind === k).length;
    const lossy = d.notes.filter((n) => n.fidelity !== "full").length;
    const card = (n, label) => `<div class="card"><b>${n}</b><small>${label}</small></div>`;
    return `
      <div class="grid">
        ${card(d.pending.length, d.pending.length ? "cambios pendientes" : "todo sincronizado")}
        ${card(d.files, "archivos generados")}
        ${card(kinds("rule"), "reglas")}${card(kinds("skill"), "skills")}${card(kinds("agent"), "agentes")}
        ${card(d.mcp.length, "servidores MCP")}
        ${card(lossy, "traducciones con pérdida")}
        ${card(d.guardian.enabled ? d.guardian.rules : "off", "reglas del guardián")}
      </div>
      <h2>Capas (de general a específica)</h2>
      <div class="chain">${d.layers.map((l) => `<span class="tag">${esc(l)}</span>`).join('<span class="muted">→</span>')}</div>
      <h2>IAs destino</h2>
      <div class="chain">${d.targets.map((t) => `<span class="tag">${esc(TARGET_NAMES[t] || t)}</span>`).join("")}</div>
      <h2>Permisos</h2>
      <table><tr><th>Tipo</th><th>Patrones</th></tr>
        ${["deny", "ask", "allow"].map((k) => `<tr><td>${k}</td><td class="mono">${d.permissions[k].map(esc).join("<br>") || '<span class="muted">—</span>'}</td></tr>`).join("")}
      </table>`;
  },
  pendiente(d) {
    if (!d.pending.length) return '<p class="empty">Todo sincronizado. Nada que escribir.</p>';
    const risky = (a) => a === "conflict" || a === "drift";
    return `<table><tr><th>Acción</th><th>Archivo</th><th>Motivo</th><th></th></tr>
      ${d.pending.map((c) => `<tr><td class="${risky(c.action) ? "lossy" : ""}">${esc(ACTION[c.action] || c.action)}</td><td class="mono">${esc(c.path)}</td><td class="muted">${esc(c.reason)}</td>
        <td class="actions"><button data-diff="${esc(c.path)}">Ver cambio</button>${c.action === "orphan" ? "" : `<button data-one="${esc(c.path)}" data-risky="${risky(c.action)}">${risky(c.action) ? "Reemplazar (con copia)" : "Aplicar este"}</button>`}</td></tr>`).join("")}
    </table>
    <p class="muted">"Sincronizar" nunca pisa archivos editados a mano: los deja como conflicto. Para esos, mira el cambio y usa "Reemplazar": guarda antes una copia en <span class="mono">.state/backups</span>.</p>
    <div id="diff"></div>`;
  },
  fidelidad(d) {
    const rows = new Map();
    for (const n of d.notes) {
      const key = `${n.feature}/${n.item}`;
      if (!rows.has(key)) rows.set(key, {});
      rows.get(key)[n.target] = n;
    }
    const targets = d.targets;
    const cell = (n) => n ? `<td class="${n.fidelity}" title="${esc(FID[n.fidelity][1] + (n.reason ? ": " + n.reason : ""))}">${FID[n.fidelity][0]} <span class="muted">${n.fidelity === "full" ? "" : esc(FID[n.fidelity][1])}</span></td>` : '<td class="muted">—</td>';
    return `<div class="legend"><span class="full">✓ completo</span><span class="lossy">◐ con pérdida</span><span class="skipped">✗ omitido</span><span>Pasa el cursor para ver el motivo.</span></div>
      <table><tr><th>Elemento</th>${targets.map((t) => `<th>${esc(TARGET_NAMES[t] || t)}</th>`).join("")}</tr>
      ${[...rows].sort(([a], [b]) => a.localeCompare(b)).map(([k, by]) => `<tr><td class="mono">${esc(k)}</td>${targets.map((t) => cell(by[t])).join("")}</tr>`).join("")}
      </table>`;
  },
  contenido(d) {
    return `<input type="search" id="filter" placeholder="Filtrar por nombre, capa o descripción" aria-label="Filtrar">
      <table><thead><tr><th>Tipo</th><th>Nombre</th><th>Capa</th><th title="Tokens aproximados que ocupa siempre en contexto">Tokens</th><th>Descripción</th></tr></thead>
      <tbody id="rows">${contentRows(d)}</tbody></table>
      <p class="muted">Tokens: de las skills cuenta solo la descripción (el resto se carga al usarla); de reglas y agentes, el texto entero.</p>`;
  },
  cerebro(d) {
    // Todo lo que sus IAs saben de este proyecto: reglas y skills (lo que leen), memoria (lo que aprendieron)
    // y malas prácticas (lo que no pueden escribir).
    const b = d.brain;
    const rules = d.items.filter((i) => i.kind === "rule"), skills = d.items.filter((i) => i.kind === "skill");
    const kn = (items) => items.length ? `<table>${items.map((i) => `<tr><td class="mono">${esc(i.id)}</td><td class="muted">${esc(i.description)}</td><td class="mono muted">${i.tokens}</td></tr>`).join("")}</table>` : '<p class="muted">Ninguna.</p>';
    const head = `<section class="brain"><canvas id="brain-c" aria-label="Mapa del cerebro del proyecto: lo que sus IAs saben y cómo se conecta"></canvas>
        <div class="brain-tip" id="brain-tip" hidden></div>
        <div class="brain-legend" id="brain-legend"></div></section>
      <div class="grid">
        <div class="card"><b>${rules.length}</b><small>reglas que siguen</small></div>
        <div class="card"><b>${skills.length}</b><small>skills que saben usar</small></div>
        <div class="card"><b>${b?.present ? b.notes.length : 0}</b><small>decisiones y lecciones</small></div>
        <button class="card" data-tab="jardin" style="text-align:left"><b>${d.weeds}</b><small>malas prácticas bloqueadas →</small></button>
      </div>
      <h2>Reglas</h2>${kn(rules)}
      <h2>Skills</h2>${kn(skills)}`;
    if (!b || !b.present) return head + '<h2>Memoria</h2><p class="empty">Este repo no tiene cerebro. Créalo con <span class="mono">arnes brain init</span>.</p>';
    const open = b.tasks.filter((t) => t.status !== "done");
    const notes = (kind) => b.notes.filter((n) => n.kind === kind);
    const list = (ns) => ns.length ? `<table>${ns.map((n) => `<tr><td class="mono muted">${esc(n.date || "")}</td><td>${esc(n.title)}${n.summary ? `<br><span class="muted">${esc(n.summary)}</span>` : ""}</td><td><span class="tag">${esc(n.layer)}</span></td></tr>`).join("")}</table>` : '<p class="muted">Nada aún.</p>';
    return `${head}
      <h2>Memoria <span class="muted" style="font-size:13px;font-weight:400">· ${open.length} tareas abiertas · ${b.qaCount} dudas resueltas</span></h2>
      <h3>Tareas</h3>
      ${b.tasks.length ? `<table>${b.tasks.map((t) => `<tr><td><span class="tag">${esc(t.status)}</span></td><td>${esc(t.title)}</td></tr>`).join("")}</table>` : '<p class="muted">Sin tareas.</p>'}
      <h3>Decisiones</h3>${list(notes("decision"))}
      <h3>Lecciones</h3>${list(notes("leccion"))}`;
  },
  tablero(d) {
    if (!d.ias.length) return '<p class="empty">No encuentro ninguna IA instalada (claude, cursor-agent o copilot) en el PATH.</p>';
    return boardHtml();
  },
  jardin() {
    const v = state.jardin;
    if (!v) return '<p class="empty">Buscando malas hierbas en el repo…</p>';
    if (v.error) return `<p class="empty">${esc(v.error)}</p>`;
    if (!v.weeds.length) return '<p class="empty">Sin malas hierbas definidas. Cuando una IA arregle un error causado por una mala práctica, la registrará en <span class="mono">.arnes/jardin/</span> (skill <span class="mono">jardin</span>).</p>';
    const { weeds: j, areas } = state.jardinDemo ? jardinDemo(v) : v;
    const dirty = j.filter((w) => w.count).length;
    return `<div class="garden-head"><p class="muted grow">Su código es el huerto; cada cartel es una carpeta. Si una práctica prohibida aparece, su mala hierba brota ahí y marchita lo de alrededor. Con el rastrillo la corta: un agente la quita del código.</p>
        <b class="${dirty ? "lossy" : "full"}">${dirty ? `✗ ${dirty} con malas hierbas` : "✓ todo limpio"}</b>
        <button class="pl-demo" data-jdemo aria-pressed="${!!state.jardinDemo}">${state.jardinDemo ? "■ Ver el real" : "▶ Ver con malas hierbas"}</button></div>
      <div class="wlegend">${j.map((w, i) => `<button data-wfocus="${esc(w.id)}" title="${esc(w.title)}"><i style="background:${weedColor(i)}"></i>${esc(w.id)}${w.count ? ` · ${w.count}` : " ✓"}</button>`).join("")}</div>
      <div class="gtools" role="toolbar" aria-label="Herramientas del huerto">
        <button data-jtool="mirar" aria-pressed="${state.jardinTool === "mirar"}">${GICONS.mirar} Mirar</button>
        <button data-jtool="rastrillo" aria-pressed="${state.jardinTool === "rastrillo"}">${GICONS.rastrillo} Rastrillo</button>
        <button data-jpala ${dirty ? "" : "disabled"}>${GICONS.pala} Limpiar todo con la pala</button>
        <p class="hint muted" id="gtool-hint">${TOOL_HINT[state.jardinTool]}</p></div>
      ${garden(j, areas)}
      ${j.map((w) => `<section class="card weed" id="weed-${esc(w.id)}">
        <div class="row"><b class="${w.count ? "lossy" : "full"}">${w.count ? "✗ " + w.count + " sitio(s)" : "✓ limpio"}</b>
          <span class="grow"><strong>${esc(w.title)}</strong> <span class="tag">${esc(w.id)}</span> <span class="tag">${esc(w.layer)}</span></span>
          ${w.count && !state.jardinDemo ? `<button class="primary" data-arrancar="${esc(w.id)}">Arrancar con la granja</button>` : ""}</div>
        <p class="muted">Forma correcta: ${esc(w.fix)}${w.globs.length ? " · aplica a " + w.globs.map(esc).join(", ") : ""}</p>
        ${w.hits.length ? `<div class="diff">${w.hits.map((h) => `<div class="d-del">${esc(h.file)}:${h.line}  ${esc(h.text)}</div>`).join("")}${w.count > w.hits.length ? `<div class="d-skip">… y ${w.count - w.hits.length} más (arnes jardin -v)</div>` : ""}</div>` : ""}
      </section>`).join("")}`;
  },
};

VIEWS.planta = () => { const html = plantaHtml(); rememberTickets(); return `<div id="planta-root">${html}</div>`; };
export function contentRows(d) {
  const q = state.filter.toLowerCase();
  const KIND = { rule: "regla", skill: "skill", agent: "agente" };
  const rows = d.items.filter((i) => !q || `${i.id} ${i.layer} ${i.description}`.toLowerCase().includes(q));
  if (!rows.length) return '<tr><td colspan="5" class="muted">Sin resultados.</td></tr>';
  return rows.map((i) => `<tr><td>${KIND[i.kind]}</td><td class="mono" title="${esc(i.file)}">${esc(i.id)}</td><td><span class="tag">${esc(i.layer)}</span></td><td class="mono">${i.tokens}</td><td class="muted">${esc(i.description)}</td></tr>`).join("");
}

// Acciones de clic: el atributo data-* del botón (o su #id) dice qué hace. Una entrada por acción.
const CLICK = {
  "#newtask": () => openNewTask(),
  new: () => openNewTask(),
  dismiss: () => $("modal").close(),
  rk: (t) => {
    state.form[t.dataset.rk] = t.dataset.rv;
    t.parentElement.querySelectorAll("[role=radio]").forEach((b) => b.setAttribute("aria-checked", String(b === t)));
  },
  save: (t) => saveTask(t.dataset.save === "now"),
  jtool: (t) => {
    state.jardinTool = t.dataset.jtool;
    document.querySelectorAll("[data-jtool]").forEach((b) => b.setAttribute("aria-pressed", String(b === t)));
    const g = document.querySelector(".garden"); if (g) g.className = "garden tool-" + state.jardinTool;
    $("gtool-hint").textContent = TOOL_HINT[state.jardinTool];
  },
  jpala: () => shovel(),
  wfocus: (t) => focusWeed(t.dataset.wfocus),
  jdemo: () => {
    // Lo cortado en la demo no cuenta; lo cortado de verdad se conserva al volver.
    if (!state.jardinDemo) state.realCut = state.jardinCut;
    state.jardinDemo = !state.jardinDemo;
    state.jardinCut = state.jardinDemo ? new Set() : (state.realCut ?? new Set());
    render();
  },
  demo: () => toggleDemo(),
  actor: (t) => openActor(t.dataset.actor),
  idle: (t) => { state.form.implementa = t.dataset.idle; openNewTask(); },
  shot: (t) => (t.closest(".shotf") ?? t).classList.toggle("big"),
  shotmark: (t) => markShot(t),
  annot: (t) => annotateShot(t),
  row: (t) => selectTask(t.dataset.row),
  unselect: () => selectTask(null),
  step: (t) => stepTask(Number(t.dataset.step)),
  rvpart: (t) => toggleReviewPart(t),
  boarddemo: () => toggleBoardDemo(),
  newdev: (t) => { state.form.dev = t.dataset.newdev; openNewTask(); },
  review: (t) => submitReview(t.dataset.review, t.closest("[data-id]").dataset.id, t),
  dev: (t) => toggleDev(t.dataset.dev, t.getAttribute("aria-expanded") === "true"),
  hidedone: () => { state.hideDone = !state.hideDone; render(); },
  act: (t) => act(t.dataset.act, t.closest("[data-id]").dataset.id, t),
  close: () => $("drawer").close(),
  "#project": (t, menu) => { projectMenu(); menu.hidden = !menu.hidden; t.setAttribute("aria-expanded", String(!menu.hidden)); },
  pick: (t, menu) => { menu.hidden = true; pickProject(); },
  repo: async (t, menu) => {
    menu.hidden = true;
    try {
      state.repo = (await api(`/api/repo?path=${encodeURIComponent(t.dataset.repo)}`, { method: "POST" })).repo;
      flash(""); load();
    } catch (err) { flash(err.message, "err"); }
  },
  sub: (t) => { state.sub = t.dataset.sub; render(); },
  go: (t) => { state.tab = "ajustes"; state.sub = t.dataset.go; render(); },
  tab: (t) => {
    if (state.demo && t.dataset.tab !== "planta") toggleDemo(); // la demo es solo para mirar la planta
    state.tab = t.dataset.tab; render();
    if (state.tab === "jardin") loadJardin();
  },
  arrancar: async (t) => {
    if (!(await ask({ title: "¿Arrancar esta mala hierba?", body: `La granja corregirá "${t.dataset.arrancar}" en todo el repo, en una rama aparte. Gasta tokens.`, ok: "Arrancar" }))) return;
    t.disabled = true;
    try {
      await api(`/api/jardin/arrancar?id=${encodeURIComponent(t.dataset.arrancar)}`, { method: "POST" });
      flash("Lanzado: aparece en el tablero.");
    } catch (err) { flash(err.message, "err"); t.disabled = false; }
  },
  report: async (t) => {
    const r = await api(`/api/granja/${encodeURIComponent(t.dataset.report)}`).catch((err) => ({ markdown: err.message }));
    $("report").innerHTML = `<h2>Informe</h2><pre>${esc(r.markdown)}</pre>`;
  },
  diff: async (t) => {
    const q = `scope=${state.scope}&path=${encodeURIComponent(t.dataset.diff)}`;
    try {
      const r = await api(`/api/diff?${q}`);
      const body = r.lines.map((l) => l.t === "…" ? `<div class="d-skip">${esc(l.s || "⋯")}</div>` : `<div class="d-${l.t === "+" ? "add" : l.t === "-" ? "del" : "eq"}">${l.t} ${esc(l.s)}</div>`).join("");
      $("diff").innerHTML = `<h2>${esc(r.path)}</h2><div class="diff">${body || '<div class="d-skip">sin diferencias de contenido</div>'}</div>`;
      $("diff").scrollIntoView({ behavior: "smooth" });
    } catch (err) { flash(err.message, "err"); }
  },
  one: async (t) => {
    if (t.dataset.risky === "true" && !(await ask({ title: "¿Reemplazar este archivo?", body: `${t.dataset.one} tiene cambios hechos a mano. Se guarda una copia antes.`, ok: "Reemplazar", danger: true }))) return;
    t.disabled = true;
    try {
      const r = await api(`/api/apply-one?scope=${state.scope}&path=${encodeURIComponent(t.dataset.one)}`, { method: "POST" });
      if (r.skipped.length) flash(`${t.dataset.one}: ${r.skipped[0].reason}`, "err");
      else flash(`${t.dataset.one} aplicado${r.backups ? " (copia guardada en .state/backups)" : ""}.`);
    } catch (err) { flash(err.message, "err"); }
    load();
  },
  "#sync": async (t) => {
    t.disabled = true; t.textContent = "Sincronizando…";
    try {
      const r = await api("/api/sync?scope=repo", { method: "POST" });
      const skipped = r.skipped.filter((s) => s.reason);
      flash(`${r.written} escrito(s), ${r.deleted} borrado(s)` + (skipped.length ? `, ${skipped.length} omitido(s): ${skipped.map((s) => s.path).join(", ")}` : "."), skipped.length ? "err" : "ok");
    } catch (err) { flash(err.message, "err"); }
    load();
  },
};

/** Qué acción toca a un botón: primero su #id, luego su primer data-* con acción. */
const actionOf = (t) => (t.id && CLICK[`#${t.id}`] ? `#${t.id}` : Object.keys(t.dataset).find((k) => Object.hasOwn(CLICK, k)));

document.addEventListener("click", async (e) => {
  const t = e.target.closest("button");
  const menu = $("plist");
  if (!t || (t.id !== "project" && !menu.contains(t))) { menu.hidden = true; $("project").setAttribute("aria-expanded", "false"); }
  const plot = e.target.closest?.(".plot");
  if (plot) return state.jardinTool === "rastrillo" && plot.classList.contains("weedc") ? cutWeed(plot.dataset.plot) : focusWeed(plot.dataset.plot);
  if (!t) return;
  const key = actionOf(t);
  if (key) await CLICK[key](t, menu);
});

(async () => {
  try { await refreshScopes(); } catch (e) { flash(e.message, "err"); }
  load();
})();

// Lo escrito se guarda en el estado al teclear: cerrar el diálogo o un refresco del tablero no lo borra.
document.addEventListener("input", (e) => {
  const { form, rv } = e.target.dataset ?? {};
  const v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  if (form) state.form[form] = v;
  const id = rv && e.target.closest("[data-id]")?.dataset.id;
  if (id) setReviewField(id, rv, v);
});
document.addEventListener("keydown", (e) => {
  if (state.tab !== "tablero" || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  boardKeys(e);
});

document.addEventListener("change", (e) => {
  const k = e.target.dataset?.form;
  if (k) state.form[k] = e.target.value;
});

// Mientras algo trabaja, el tablero se actualiza solo cada 4 s (y al volver a la ventana).
setInterval(() => { if (state.repo && running().length && !$("modal").open) refreshBoard(); }, 4000);
window.addEventListener("focus", () => { if (state.repo && !$("modal").open) refreshBoard(); });
