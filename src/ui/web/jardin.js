import { $, api, ask, esc, flash, state } from "./base.js";
import { role } from "./tablero.js";
import { render } from "./main.js";

/** Demo del jardín: las mismas zonas y prácticas, con malas hierbas inventadas para ver cómo se ve. */
export function jardinDemo(v) {
  const counts = [4, 0, 11, 1, 6, 0, 2];
  const areas = v.areas.map((a) => ({ ...a, weeds: {} }));
  const weeds = v.weeds.map((w, i) => {
    const count = counts[i % counts.length];
    if (count && areas.length) {
      const first = areas[(i * 3 + 1) % areas.length], second = areas[(i * 3 + 2) % areas.length];
      const big = second === first ? count : Math.ceil(count * 0.7);
      first.weeds[w.id] = big;
      if (count - big) second.weeds[w.id] = count - big;
    }
    const hits = Array.from({ length: Math.min(count, 3) }, (_, k) => ({ file: `${areas[(i * 3 + 1) % Math.max(1, areas.length)]?.path ?? "src"}/ejemplo-${k + 1}.ts`, line: 12 + k * 17, text: "(ejemplo de la demo)" }));
    return { ...w, count, hits };
  });
  return { weeds, areas };
}

/** Número pseudoaleatorio estable por texto: las plantas no cambian de forma entre visitas. */
export function seeded(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** Hortalizas del huerto: una por práctica, en ciclo. Base en (0,0), hacia arriba. */
export const CROPS = {
  repollo: () => `<ellipse cx="0" cy="-2" rx="26" ry="6" fill="#3a2412" opacity=".25"/>
    <circle cx="-14" cy="-13" r="13" fill="#4f9a3a"/><circle cx="14" cy="-13" r="13" fill="#4f9a3a"/>
    <circle cx="0" cy="-19" r="16" fill="#8fd06a"/><circle cx="0" cy="-20" r="9" fill="#bfe995"/>
    <path d="M0 -33 q-5 10 0 22" stroke="#6fb04f" stroke-width="2" fill="none"/>`,
  tomate: () => `<ellipse cx="0" cy="-2" rx="22" ry="5" fill="#3a2412" opacity=".25"/>
    <circle cx="-11" cy="-20" r="12" fill="#3f8a34"/><circle cx="11" cy="-23" r="12" fill="#3f8a34"/><circle cx="0" cy="-36" r="13" fill="#4a9a3c"/><circle cx="-3" cy="-11" r="10" fill="#3a7f30"/>
    <circle cx="-10" cy="-17" r="6.5" fill="#e5463a"/><circle cx="10" cy="-30" r="6.5" fill="#e5463a"/><circle cx="5" cy="-13" r="6" fill="#d93b30"/>
    <circle cx="-12" cy="-19" r="2" fill="#ff9a8a"/><circle cx="8" cy="-32" r="2" fill="#ff9a8a"/>`,
  zanahoria: () => `<path d="M-8 0 Q0 -7 8 0 L0 14z" fill="#f08a2c"/>
    <path d="M0 -3 L-11 -32 M0 -3 L0 -40 M0 -3 L11 -31" stroke="#4fa83a" stroke-width="3" stroke-linecap="round"/>
    <circle cx="-11" cy="-32" r="4" fill="#5cbc44"/><circle cx="0" cy="-40" r="4.5" fill="#5cbc44"/><circle cx="11" cy="-31" r="4" fill="#5cbc44"/>
    <circle cx="-6" cy="-18" r="3" fill="#5cbc44"/><circle cx="6" cy="-20" r="3" fill="#5cbc44"/>`,
  lechuga: () => `<ellipse cx="0" cy="-2" rx="24" ry="6" fill="#3a2412" opacity=".25"/>
    ${Array.from({ length: 10 }, (_, k) => { const a = (k / 10) * 6.283; return `<circle cx="${(Math.cos(a) * 15).toFixed(1)}" cy="${(-17 + Math.sin(a) * 11).toFixed(1)}" r="8" fill="#8cc951"/>`; }).join("")}
    <circle cx="0" cy="-18" r="12" fill="#a9dd6a"/><circle cx="0" cy="-19" r="6" fill="#c9ef93"/>`,
  fresa: () => `<ellipse cx="0" cy="-2" rx="22" ry="5" fill="#3a2412" opacity=".25"/>
    <ellipse cx="-12" cy="-16" rx="11" ry="7" fill="#3f8a34" transform="rotate(-25 -12 -16)"/><ellipse cx="12" cy="-16" rx="11" ry="7" fill="#3f8a34" transform="rotate(25 12 -16)"/><ellipse cx="0" cy="-26" rx="8" ry="11" fill="#4a9a3c"/>
    ${[[-9, -9], [8, -10], [0, -16]].map(([x, y]) => `<path d="M${x - 5} ${y - 4} q5 -3 10 0 q0 8 -5 11 q-5 -3 -5 -11z" fill="#e23b4a"/><circle cx="${x - 1.5}" cy="${y - 1}" r=".9" fill="#ffd9a0"/><circle cx="${x + 1.5}" cy="${y + 2}" r=".9" fill="#ffd9a0"/>`).join("")}`,
  pimiento: () => `<ellipse cx="0" cy="-2" rx="20" ry="5" fill="#3a2412" opacity=".25"/>
    <path d="M0 0 L0 -40" stroke="#3f8a34" stroke-width="3"/>
    <ellipse cx="-10" cy="-30" rx="10" ry="6" fill="#4a9a3c" transform="rotate(-30 -10 -30)"/><ellipse cx="10" cy="-36" rx="10" ry="6" fill="#4a9a3c" transform="rotate(30 10 -36)"/><ellipse cx="-9" cy="-12" rx="9" ry="5" fill="#3f8a34" transform="rotate(-20 -9 -12)"/>
    <path d="M5 -28 q8 1 6 15 q-4 7 -7 -2 q-2 -9 1 -13z" fill="#d83a2e"/><path d="M-7 -22 q-7 2 -5 14 q4 6 6 -2 q1 -8 -1 -12z" fill="#e0492f"/>`,
};
export const CROP_KINDS = Object.keys(CROPS);

/** Color de la flor de cada mala hierba, para distinguirlas en el huerto. */
export const WEED_COLORS = ["#b06ad0", "#f0a53a", "#ef6b9b", "#5fa8e8", "#ef5b4b", "#5fc9b0"];
export const weedColor = (i) => WEED_COLORS[i % WEED_COLORS.length];

/** Mata de mala hierba: hojas en punta, espinas y cabezas de cardo; más sitios, más grande. */
export function weedClump(x, y, count, rnd, color = "#a05cc0") {
  const h = 26 + Math.min(30, 10 * Math.log2(count + 1));
  const blades = Array.from({ length: 7 }, (_, b) => {
    const sp = (b / 6 - 0.5) * 2, tx = x + sp * (16 + rnd() * 8), ty = y - h * (1 - Math.abs(sp) * 0.35);
    const c = ["#6b7d2a", "#556b22", "#7d8a34"][b % 3];
    return `<path d="M${x} ${y} Q${(x + sp * 4).toFixed(1)} ${(y - h * 0.5).toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}" stroke="${c}" stroke-width="3" fill="none" stroke-linecap="round"/>
      <path d="M${((x + tx) / 2).toFixed(1)} ${((y + ty) / 2).toFixed(1)} l${sp >= 0 ? 6 : -6} -3" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`;
  }).join("");
  const heads = [-1, 1].map((sd) => { const hx = x + sd * 7, hy = y - h - 2; return `<path d="M${hx} ${hy + 6} l0 -4" stroke="#556b22" stroke-width="2"/><circle cx="${hx}" cy="${hy}" r="5" fill="${color}"/><path d="M${hx - 4} ${hy - 3} l-3 -3 M${hx} ${hy - 4.5} l0 -4 M${hx + 4} ${hy - 3} l3 -3" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/>`; }).join("");
  return `<g class="sprout"><g class="bristle" style="--t:${(1.1 + rnd() * 0.8).toFixed(2)}s">${blades}${heads}</g></g>
    <circle class="spore" cx="${x}" cy="${(y - h).toFixed(1)}" r="2" fill="#e9dcf0" style="--sx:${((rnd() - 0.5) * 34).toFixed(0)}px;--d:${(rnd() * 2.4).toFixed(2)}s"/>`;
}

/** Cartel de madera clavado en el césped. */
export const sign = (x, y, w, text, extra = "") => `<g class="sign"><path d="M${x} ${y + 8} L${x} ${y + 26}" stroke="#8a5a2c" stroke-width="4"/>
  <rect x="${x - w / 2}" y="${y - 10}" width="${w}" height="20" rx="3" fill="#e8c48a" stroke="#8a5a2c" stroke-width="2"/>
  <text class="sign-t" x="${x}" y="${y + 4}">${esc(text)}</text>${extra}</g>`;

export const GICONS = {
  mirar: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  rastrillo: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 3 9 15"/><path d="M3 12l9 9"/><path d="M4.5 13.5l-2 2M7 16l-2 2M9.5 18.5l-2 2"/></svg>',
  pala: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 4l-8 8"/><path d="M18 2l4 4"/><path d="M12 12l-2-2-6 6a3 3 0 0 0 4 4l6-6z"/></svg>',
};
export const TOOL_HINT = {
  mirar: "Toque una mala hierba o un cartel para ver los detalles.",
  rastrillo: "Toque una mala hierba para cortarla: un agente la quitará del código.",
};

/** El huerto: un solo campo grande, con un cartel por carpeta y sus plantas detrás; las malas hierbas brotan entre ellas. */
export function garden(j, areas) {
  const W = 1200, X0 = 22, Y0 = 18, PER = 13, SW = (W - X0 * 2 - 24) / PER, RH = 80;
  const idx = new Map(j.map((w, i) => [w.id, i]));
  const items = [];
  areas.forEach((a, ai) => {
    const r = seeded(a.path), ids = Object.keys(a.weeds).sort((p, q) => a.weeds[q] - a.weeds[p]);
    const total = ids.reduce((t, id) => t + a.weeds[id], 0);
    if (items.length % PER === PER - 1) items.push({ type: "gap" }); // el cartel ocupa dos huecos de la misma fila
    items.push({ type: "sign", a, total }, { type: "gap" });
    const chunk = [];
    for (const id of ids) for (let m = 0; m < Math.min(3, a.weeds[id]); m++) chunk.push({ type: "weed", id, count: a.weeds[id], a });
    const crops = Math.max(3, Math.min(8, Math.round(Math.log2(a.files + 1) * 2)));
    for (let m = 0; m < crops; m++) chunk.push({ type: "crop", kind: CROP_KINDS[ai % CROP_KINDS.length], wilt: total > 0, ai });
    for (let k = chunk.length - 1; k > 0; k--) { const m = Math.floor(r() * (k + 1)); [chunk[k], chunk[m]] = [chunk[m], chunk[k]]; }
    items.push(...chunk);
  });
  const rows = Math.max(1, Math.ceil(items.length / PER)), H = Y0 + rows * RH + 34;
  const rnd = seeded(areas.map((a) => a.path).join());
  const pos = (k) => [X0 + 12 + (k % PER + 0.5) * SW, Y0 + 62 + Math.floor(k / PER) * RH];
  const furrows = Array.from({ length: rows }, (_, row) => `<rect x="${X0 + 10}" y="${Y0 + 30 + row * RH}" width="${W - X0 * 2 - 20}" height="46" rx="14" fill="#93603a"/>`).join("");
  const clods = Array.from({ length: rows * 26 }, () => `<ellipse cx="${(X0 + 16 + rnd() * (W - X0 * 2 - 32)).toFixed(0)}" cy="${(Y0 + 18 + rnd() * rows * RH).toFixed(0)}" rx="${(2 + rnd() * 3).toFixed(1)}" ry="1.6" fill="#5e3720" opacity=".55"/>`).join("");
  const border = Array.from({ length: Math.round((W + H) / 18) }, (_, i) => {
    const t = rnd(), onX = i % 2 === 0, x = onX ? t * W : (rnd() < 0.5 ? 8 : W - 8), y = onX ? (rnd() < 0.5 ? 8 : H - 6) : t * H, c = rnd() < 0.5 ? "#4f9534" : "#78bb4c";
    return `<path d="M${x.toFixed(0)} ${y.toFixed(0)} l-3 -8 M${x.toFixed(0)} ${y.toFixed(0)} l0 -10 M${x.toFixed(0)} ${y.toFixed(0)} l3 -8" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`;
  }).join("");
  const out = items.map((it, k) => {
    const [x0, y] = pos(k), x = x0 + (it.type === "sign" ? SW / 2 : (rnd() - 0.5) * 14), d = (Math.floor(k / PER) * 0.12 + (k % PER) * 0.03).toFixed(2);
    if (it.type === "gap") return "";
    if (it.type === "sign") {
      const label = it.a.path.length > 22 ? it.a.path.slice(0, 21) + "…" : it.a.path, sw = Math.min(SW * 2 - 12, label.length * 6.8 + 22);
      const badge = it.total ? `<circle cx="${x + sw / 2 + 2}" cy="${y - 30}" r="10" fill="#ef5b4b" stroke="#fff" stroke-width="1.5"/><text class="sign-n" x="${x + sw / 2 + 2}" y="${y - 26}" fill="#fff">${it.total > 99 ? "99+" : it.total}</text>` : "";
      const first = Object.keys(it.a.weeds)[0];
      return `<g class="stake${first ? " plot" : ""}" ${first ? `data-plot="${esc(first)}" tabindex="0" role="button"` : ""}><title>${esc(it.a.path)} · ${it.a.files} archivo(s)${it.total ? ` · ${it.total} mala(s) hierba(s)` : " · limpio"}</title>${sign(x, y - 30, sw, label, badge)}</g>`;
    }
    if (it.type === "crop") return `<g transform="translate(${x.toFixed(1)} ${y}) scale(1.12)"><g class="${it.wilt ? "wilt" : ""}"><g class="sprout" style="--d:${d}s"><g class="sway">${CROPS[it.kind]()}</g></g></g></g>`;
    const wi = idx.get(it.id) ?? 0, w = j[wi], r = seeded(it.id + it.a.path + k);
    return `<g class="plot weedc${state.jardinCut.has(it.id) ? " cut" : ""}" data-plot="${esc(it.id)}" tabindex="0" role="button" aria-label="${esc(w?.title ?? it.id)}: ${it.count} en ${esc(it.a.path)}" style="--d:${d}s">
      <title>${esc(w?.title ?? it.id)} · ${it.count} en ${esc(it.a.path)}</title>${weedClump(x, y, it.count, r, weedColor(wi))}</g>`;
  }).join("");
  const fly = (i, x, yy, c, t) => `<g class="fly" style="--t:${t}s;--d:${-i * 3}s"><g transform="translate(${x} ${yy})">
    <ellipse class="wing l" cx="-5" cy="0" rx="6" ry="8" fill="${c}"/><ellipse class="wing r" cx="5" cy="0" rx="6" ry="8" fill="${c}"/><rect x="-1" y="-6" width="2" height="12" rx="1" fill="#3a2412"/></g></g>`;
  return `<div class="garden tool-${state.jardinTool}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="El código como huerto">
    <defs><linearGradient id="g-grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#69ad42"/><stop offset="1" stop-color="#4f9435"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#g-grass)"/>${border}
    <rect x="${X0}" y="${Y0}" width="${W - X0 * 2}" height="${H - Y0 - 16}" rx="26" fill="#7a4628"/>${furrows}${clods}
    ${out}
    ${fly(0, 160, 30, "#ffd24a", 14)}${fly(1, 620, H / 2, "#f59ac0", 17)}${fly(2, 900, 24, "#9fd3ff", 19)}
  </svg></div>`;
}

/** Corta (visualmente) todas las matas de una mala hierba, con hojas que salen volando. */
export function snip(id) {
  state.jardinCut.add(id);
  document.querySelectorAll(`.weedc[data-plot="${CSS.escape(id)}"]`).forEach((g) => {
    const svg = g.ownerSVGElement, b = g.getBBox();
    for (let k = 0; k < 9; k++) {
      const e = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
      e.setAttribute("cx", String(b.x + Math.random() * b.width)); e.setAttribute("cy", String(b.y + b.height * (0.2 + Math.random() * 0.6)));
      e.setAttribute("rx", "4"); e.setAttribute("ry", "2"); e.setAttribute("fill", ["#6b7d2a", "#7d8a34", "#556b22"][k % 3]);
      e.setAttribute("class", "leaf");
      e.style.cssText = `--dx:${(Math.random() - 0.5) * 90}px;--dy:${-20 - Math.random() * 50}px;--r:${(Math.random() - 0.5) * 540}deg;transform-box:fill-box;transform-origin:center`;
      svg.appendChild(e);
      setTimeout(() => e.remove(), 1000);
    }
    g.classList.add("cut");
  });
}

/** Rastrillo: corta una mala hierba y lanza un agente que la quita de todo el código. */
export async function cutWeed(id) {
  if (state.jardinCut.has(id)) return;
  if (state.jardinDemo) { snip(id); return flash("Demo: así se corta. En su código, un agente de la granja la quitaría."); }
  if (!(await ask({ title: "¿Cortar esta mala hierba?", body: `Un agente de la granja quitará "${id}" de todo el código, en una rama aparte, y la verá en el tablero. Gasta tokens.`, ok: "Cortar" }))) return;
  snip(id);
  try {
    await api(`/api/jardin/arrancar?id=${encodeURIComponent(id)}`, { method: "POST" });
    flash("Un agente la está arrancando: sígalo en el tablero o en la planta.");
  } catch (err) {
    state.jardinCut.delete(id);
    document.querySelectorAll(`.weedc[data-plot="${CSS.escape(id)}"]`).forEach((g) => g.classList.remove("cut"));
    flash(err.message, "err");
  }
}

/** Pala: corta todas las malas hierbas a la vez (un agente por cada una). */
export async function shovel() {
  const v = state.jardinDemo ? jardinDemo(state.jardin) : state.jardin;
  const ids = v.weeds.filter((w) => w.count && !state.jardinCut.has(w.id)).map((w) => w.id);
  if (!ids.length) return flash("No queda nada por cortar.");
  if (state.jardinDemo) { ids.forEach((id, i) => setTimeout(() => snip(id), i * 250)); return flash("Demo: así se limpia todo. En su código, un agente por cada mala hierba."); }
  if (!(await ask({ title: "¿Limpiar todo el huerto?", body: `Se lanzará un agente de la granja por cada mala hierba (${ids.length}), cada uno en su rama. Gasta tokens.`, ok: "Limpiar todo", danger: true }))) return;
  for (const id of ids) {
    snip(id);
    try { await api(`/api/jardin/arrancar?id=${encodeURIComponent(id)}`, { method: "POST" }); }
    catch (err) { flash(`${id}: ${err.message}`, "err"); }
  }
  flash(`${ids.length} agente(s) limpiando: sígalos en el tablero.`);
}

/** Ir a la tarjeta de una parcela y marcarla un momento. */
export function focusWeed(id) {
  const card = document.getElementById("weed-" + id);
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
}

export async function loadJardin() {
  state.jardin = null;
  try { state.jardin = await api("/api/jardin"); } catch (e) { state.jardin = { error: e.message }; }
  if (state.tab === "jardin") render();
}
