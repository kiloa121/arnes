import { $, NAMES, TOKEN, ask, baseName, esc, flash, state } from "./base.js";
import { cutWeed, focusWeed } from "./jardin.js";
import { openCard, openNewTask, refreshBoard, role } from "./tablero.js";
import { render } from "./main.js";

// ---------- Planta: quién trabaja en qué, en vivo ----------
// Forma y color = tipo de trabajo; etiqueta = qué le pasa; monitor = qué hace exactamente.
// El flujo se lee de izquierda a derecha: ENTRADA → 1 PLANIFICA → 2 INVESTIGA / 3 PROGRAMA → 4 PRUEBA → LISTO.
// El orden de KINDS es el del flujo (también la leyenda).
export const KINDS = {
  dirige: { label: "Planifica", room: "PLANIFICA", n: 1, color: "#e6e9e4" },
  investiga: { label: "Investiga", room: "INVESTIGA", n: 2, color: "#5fc9b0" },
  programa: { label: "Programa", room: "PROGRAMA", n: 3, color: "#b5e550" },
  prueba: { label: "Prueba", room: "PRUEBA", n: 4, color: "#8fb3ff" },
};
// [x, y, ancho, alto] en un plano de 1200×400.
export const ROOMS = { dirige: [190, 10, 270, 340], investiga: [480, 10, 340, 165], programa: [480, 185, 340, 165], prueba: [840, 10, 230, 340] };
export const ENTRADA = [10, 10, 160, 340], SALIDA = [1090, 10, 100, 340];
export const ST_H = 66; // alto de un puesto
export const ST_LABEL = { trabaja: "TRABAJA", pausa: "EL GUARDIÁN LO PARÓ", espera: "ESPERA", libre: "LIBRE" };
/** Nombre visible: la IA, y si es una sesión abierta por usted, se dice. */
export const actorName = (a) => a.parent ? `sub-agente · ${a.name}` : `${NAMES[a.agent] || a.agent}${a.origin === "sesion" ? " · sesión" : ""}`;

/** Silueta de cada tipo: rombo, cuadrado, círculo, triángulo. */
export function shapeSvg(kind, r, { ring = false, spin = false, color = KINDS[kind].color, dim = false } = {}) {
  const op = dim ? ' opacity=".45"' : "";
  const s = r * 0.5;
  const core = {
    dirige: `<rect x="${-s}" y="${-s}" width="${2 * s}" height="${2 * s}" transform="rotate(45)" fill="${color}"/>`,
    programa: `<rect x="${-s}" y="${-s}" width="${2 * s}" height="${2 * s}" rx="${s / 3}" fill="${color}"/>`,
    investiga: `<circle r="${s}" fill="${color}"/>`,
    prueba: `<path d="M0 ${-s * 1.2} L${s * 1.1} ${s * 0.8} H${-s * 1.1} Z" fill="${color}"/>`,
  }[kind];
  if (!ring) return `<g${op}>${core}</g>`;
  const R = r;
  const cls = spin ? ' class="spin"' : "";
  const dash = spin ? ' stroke-dasharray="6 4"' : "";
  const outline = {
    dirige: `<rect${cls} x="${-R * 0.72}" y="${-R * 0.72}" width="${R * 1.44}" height="${R * 1.44}" transform="rotate(45)" fill="none" stroke="${color}" stroke-width="1.5"${dash}/>`,
    programa: `<rect${cls} x="${-R}" y="${-R}" width="${2 * R}" height="${2 * R}" rx="6" fill="none" stroke="${color}" stroke-width="1.5"${dash}/>`,
    investiga: `<circle${cls} r="${R}" fill="none" stroke="${color}" stroke-width="1.5"${dash}/>`,
    prueba: `<path${cls} d="M0 ${-R * 1.1} L${R} ${R * 0.75} H${-R} Z" fill="none" stroke="${color}" stroke-width="1.5"${dash}/>`,
  }[kind];
  return `<g${op}>${outline}${core}</g>`;
}
export const iconSvg = (kind, size = 16) => `<svg width="${size}" height="${size}" viewBox="${-size / 2} ${-size / 2} ${size} ${size}" aria-hidden="true">${shapeSvg(kind, size)}</svg>`;

/** Puesto de trabajo: operario + escritorio con monitor (lo que hace de verdad) + estado. */
export function station(a, x, y, w) {
  const c = KINDS[a.kind].color;
  const paused = a.state === "pausa";
  const quiet = a.state === "espera";
  const lines = (a.lines.length ? a.lines : [a.doing]).slice(-3);
  const radar = a.kind === "investiga" && a.state === "trabaja" ? `<circle r="18" fill="url(#pl-radar)" class="sweep" opacity=".5"/>` : "";
  const ping = paused ? `<circle class="ping" r="12" fill="none" stroke="#e8b54a" stroke-width="1.5"/>` : "";
  const bubble = paused ? `<g class="bob" transform="translate(6 -26)"><rect width="16" height="15" rx="5" fill="#e8b54a"/><text x="8" y="11.5" text-anchor="middle" font-weight="700" font-size="10" fill="#111312">!</text></g>` : "";
  const monitorColor = paused ? "#e8b54a" : c;
  const pill = paused ? ["#2e2614", "#e8b54a", 64, "PARADO"] : quiet ? ["#202422", "#8d958f", 50, "ESPERA"] : ["#1f2a16", "#b5e550", 56, "TRABAJA"];
  const name = actorName(a);
  const chars = Math.floor((w - 48) / 5.9);
  const nameMax = Math.floor((w - 40 - pill[2]) / 6.6);
  // Entra desde quien lo delegó (o desde la entrada) y sale hacia él (o hacia "listo").
  const from = a.parent ? esc(a.parent) : a.origin === "granja" ? "entrada" : "";
  const to = a.parent ? esc(a.parent) : a.origin === "granja" ? "listo" : "";
  return `<g class="station hit" tabindex="0" role="button" data-actor="${esc(a.id)}" data-from="${from}" data-to="${to}" data-color="${c}" aria-label="${esc(`${KINDS[a.kind].label}: ${name}, ${a.doing}`)}" style="transform: translate(${x}px, ${y}px)">
    <title data-part="title">${esc(a.task)}</title><g class="body">
    <g data-part="op" transform="translate(14 36)">${ping}${radar}${shapeSvg(a.kind, 11, { ring: true, spin: a.state === "trabaja", color: paused ? "#e8b54a" : c, dim: quiet })}${bubble}</g>
    <text data-part="nm" class="nm" x="34" y="10" fill="${c}">${esc(name.length > nameMax ? name.slice(0, nameMax - 1) + "…" : name)}</text>
    <g data-part="pill" class="pill" transform="translate(${w - pill[2]} 0)"><rect width="${pill[2]}" height="14" rx="7" fill="${pill[0]}"/><text x="${pill[2] / 2}" y="10.2" text-anchor="middle" fill="${pill[1]}">${pill[3]}</text></g>
    <svg data-part="mon" x="34" y="18" width="${w - 34}" height="44"><rect class="scr" width="${w - 34}" height="44" rx="4"/>
      <g class="mono">${lines.map((l, i) => { const txt = l.length > chars ? l.slice(0, chars - 1) + "…" : l; const last = i === lines.length - 1;
        return `<text ${last ? `class="last" data-full="${esc(txt)}" ` : ""}x="7" y="${14 + i * 12}" fill="${last ? monitorColor : "#7d857f"}">${esc(txt)}</text>`; }).join("")}</g>
      ${a.state === "trabaja" ? `<rect class="shim" y="42" width="48" height="2" rx="1" fill="${c}" style="--w:${w - 34}px"/>` : ""}</svg>
  </g></g>`;
}

export function plantaHtml() {
  const p = state.planta;
  if (!p) return '<p class="empty">Cargando la planta…</p>';
  if (p.error) return `<p class="empty">${esc(p.error)}</p>`;
  const actors = p.actors;
  // Puestos por sala, apilados; si no caben, se indica cuántos quedan fuera.
  const pos = {};
  const extra = {};
  const bykind = {};
  for (const a of actors) (bykind[a.kind] ||= []).push(a);
  for (const [k, list] of Object.entries(bykind)) {
    const [rx, ry, rw, rh] = ROOMS[k];
    const fit = Math.max(1, Math.floor((rh - 30) / (ST_H + 8)));
    list.slice(0, fit).forEach((a, i) => (pos[a.id] = [rx + 12, ry + 30 + i * (ST_H + 8), rw - 24]));
    if (list.length > fit) extra[k] = list.length - fit;
  }
  // Líneas de trabajo (quién delega a quién y el ticket que entra). No se dibujan aquí: las dibuja
  // plantaLoop en cada fotograma siguiendo la posición REAL de cada puesto, para que no se queden
  // atrás mientras un operario se desliza.
  state.plFlows = [
    ...actors.filter((a) => a.parent && pos[a.id] && pos[a.parent]).map((a) => ({ key: a.id, from: a.parent, to: a.id, kind: a.kind })),
    ...actors.filter((a) => !a.parent && pos[a.id] && (a.step === "preparar" || (!a.lines.length && a.step === "implementa"))).map((a) => ({ key: "in:" + a.id, from: "entrada", to: a.id, kind: "dirige" })),
  ];

  const box = ([x, y, w, h], color, busy) => `<rect class="${busy ? "room busy" : "room"}" style="color:${color}" x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${color}" fill-opacity="${busy ? 0.07 : 0.025}" stroke="${busy ? color : "#343a36"}" stroke-opacity="${busy ? 0.55 : 1}" stroke-width="1.5"/>`;
  const title = (x, y, n, text, color) => `${n ? `<circle cx="${x + 8}" cy="${y - 4}" r="8" fill="none" stroke="${color}" stroke-width="1.2"/><text class="room-n" x="${x + 8}" y="${y - 0.5}" text-anchor="middle" fill="${color}">${n}</text>` : ""}<text class="room-t" x="${x + (n ? 22 : 0)}" y="${y}" fill="${color}">${text}</text>`;
  const rooms = Object.entries(ROOMS).map(([k, r]) => {
    const [x, y, w] = r;
    const c = KINDS[k].color;
    const more = extra[k] ? `<text class="sub" x="${x + w - 12}" y="${y + 20}" text-anchor="end">+${extra[k]} más</text>` : "";
    return `${box(r, c, bykind[k]?.length)}${title(x + 12, y + 20, KINDS[k].n, KINDS[k].room, c)}${more}`;
  }).join("");
  // Recorrido en orden: entrada → planifica → investiga ↓ programa → prueba → listo.
  // Las flechas laten en ola, de izquierda a derecha, para que se lea el sentido del recorrido.
  const arrow = (x, y, i) => `<path class="arrow" style="animation-delay:${i * 0.22}s" d="M${x - 5} ${y - 6} L${x + 3} ${y} L${x - 5} ${y + 6}"/>`;
  const down = (x, y, i) => `<path class="arrow" style="animation-delay:${i * 0.22}s" d="M${x - 6} ${y - 4} L${x} ${y + 3} L${x + 6} ${y - 4}"/>`;
  const arrows = arrow(180, 180, 0) + arrow(470, 92, 1) + down(650, 180, 2) + arrow(830, 268, 3) + arrow(1080, 180, 4);

  const seen = state.plSeen;
  const ticket = (q, i, y0, attr, color) => `<g class="hit" tabindex="0" role="button" ${attr}="${esc(q.id)}" transform="translate(${y0[0]} ${y0[1] + i * 40})"><g class="${seen && !seen.has((color ? "done:" : "q:") + q.id) ? "pop" : ""}">
      <title>${esc(q.task)}</title><rect class="desk" width="${y0[2]}" height="32" rx="6" ${color ? `stroke="${color}" stroke-opacity=".5"` : ""}/>
      <text x="10" y="20" font-size="10.5" fill="#c9cfc8" font-family="Segoe UI">${esc(q.task.split("\n")[0].slice(0, y0[3]))}${q.task.length > y0[3] ? "…" : ""}</text></g></g>`;
  const queue = p.queue.slice(0, 7).map((q, i) => ticket(q, i, [20, 40, 140, 22], "data-card-svg")).join("");
  const done = (p.done || []).slice(0, 7).map((q, i) => ticket(q, i, [1098, 54, 84, 12], "data-card-svg", "#b5e550")).join("");
  // Franja de abajo: quién está libre para la próxima tarea.
  const idle = p.idle.map((n, i) => `<g class="hit" tabindex="0" role="button" data-idle="${esc(n)}" transform="translate(${130 + i * 120} 375)">
      <title>Darle una tarea a ${esc(NAMES[n] || n)}</title>
      <circle r="8" fill="none" stroke="#4a524c" stroke-width="1.5"/><circle r="3" fill="#6a736c"/>
      <text class="nm" x="14" y="4" fill="#c9cfc8">${esc(NAMES[n] || n)}</text></g>`).join("");
  const nothing = !actors.length ? `<text class="sub" x="655" y="176" text-anchor="middle">Nada en marcha. Cree una tarea y aquí verá quién la hace.</text>` : "";

  const svg = `<svg viewBox="0 0 1200 400" role="img" aria-label="Plano de la planta: de la entrada a listo para revisar">
    <defs><radialGradient id="pl-radar"><stop offset="0" stop-color="#5fc9b0" stop-opacity=".55"/><stop offset="1" stop-color="#5fc9b0" stop-opacity="0"/></radialGradient></defs>
    <g data-layer="static">
    ${box(ENTRADA, "#8d958f", p.queue.length)}${title(22, 30, 0, "ENTRADA", "#8d958f")}
    ${queue}${p.queue.length > 7 ? `<text class="sub" x="22" y="330">+${p.queue.length - 7} más</text>` : ""}${!p.queue.length ? `<text class="sub" x="22" y="56">Sin tickets.</text>` : ""}
    ${rooms}
    ${box(SALIDA, "#b5e550", p.done?.length)}${title(1100, 30, 0, "LISTO", "#b5e550")}<text class="sub" x="1100" y="44" font-size="8">para revisar</text>
    ${done}
    ${arrows}
    <text class="room-t" x="22" y="379" fill="#8d958f">DISPONIBLES</text>${idle}${!p.idle.length ? `<text class="sub" x="130" y="379">todas ocupadas</text>` : ""}
    ${nothing}</g>
    <g data-layer="flows"></g>
    <g data-layer="fx"></g>
    <g data-layer="stations">${actors.filter((a) => pos[a.id]).map((a) => station(a, ...pos[a.id])).join("")}</g>
  </svg>`;

  const card = (a) => {
    const k = KINDS[a.kind];
    const name = actorName(a);
    const pauses = a.pauses.length ? `<div class="pl-pause">El guardián lo paró${a.pauses.length > 1 ? ` (${a.pauses.length} veces)` : ""}: <code>${esc(a.pauses.at(-1).command.slice(0, 70))}</code></div>` : "";
    return `<button class="pl-c ${a.state === "pausa" ? "wait" : ""}" data-actor="${esc(a.id)}" style="--rc:${k.color}">
      <header>${iconSvg(a.kind)}<div><b>${esc(name)}</b><em>${k.label} · ${esc(a.origin === "sesion" ? "abierta por usted" : a.step || "")}</em></div></header>
      <span class="pl-st ${a.state}">${ST_LABEL[a.state]}</span>
      <div class="doing">${esc(a.doing)}</div>${pauses}
      <div class="task">${esc(a.task.split("\n")[0])}</div></button>`;
  };
  const idleCard = (n) => `<button class="pl-c" data-idle="${esc(n)}" style="--rc:#59615b">
      <header><svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true"><circle r="6" fill="none" stroke="#59615b" stroke-width="1.5"/></svg><div><b style="color:var(--muted)">${esc(NAMES[n] || n)}</b><em>disponible</em></div></header>
      <span class="pl-st libre">LIBRE</span><div class="act" style="color:var(--lime)">+ Darle una tarea</div></button>`;

  const working = actors.filter((a) => a.state === "trabaja").length;
  const waiting = actors.filter((a) => a.state === "pausa").length;
  const quiet = actors.filter((a) => a.state === "espera").length;
  const others = (p.elsewhere || []).map((e) => `${NAMES[e.agent] || e.agent} en ${baseName(e.cwd)}`);
  return `<div class="pl">
    <div class="pl-head" data-layer="head"><p>${state.demo ? '<span class="pl-tag">DEMO</span> ' : ""}<b>${working}</b> trabajando${waiting ? ` · <b style="color:var(--amber)">${waiting}</b> parado por el guardián` : ""}${quiet ? ` · <b>${quiet}</b> esperando` : ""} · <b>${p.queue.length}</b> tickets${others.length ? ` · <span title="${esc(others.join(", "))}">también ${others.length} en otros proyectos</span>` : ""}</p>
      <div class="right"><div class="pl-roles">${Object.entries(KINDS).map(([k, v]) => `<span>${iconSvg(k, 12)}${v.label}</span>`).join("")}</div>
      <button class="pl-demo" data-demo aria-pressed="${!!state.demo}">${state.demo ? "■ Detener demo" : "▶ Ver demo"}</button></div></div>
    <div class="pl-body"><div class="pl-floor">${svg}</div>
    <div class="pl-crew" data-layer="crew">${actors.map(card).join("")}${p.idle.map(idleCard).join("")}</div></div>
  </div>`;
}

/** Tickets ya vistos: los nuevos entran con un "pop" (y lo que llega a listo, con estallido). */
export function rememberTickets() {
  const p = state.planta;
  if (!p || p.error) return;
  state.plSeen = new Set([...(p.queue || []).map((q) => "q:" + q.id), ...(p.done || []).map((q) => "done:" + q.id)]);
}

/**
 * Actualiza la planta tocando solo lo que cambió. Redibujarla entera reiniciaba todas las
 * animaciones cada pocos segundos (se veía a saltos); así los anillos siguen girando, los
 * paquetes siguen su viaje y un operario que cambia de sala se desliza hasta ella.
 */
export function patchPlanta() {
  const root = $("planta-root");
  if (!root) return;
  const oldStations = root.querySelector('[data-layer="stations"]');
  if (!oldStations || !state.planta || state.planta.error) { root.innerHTML = plantaHtml(); return; }
  const before = new Set(state.plSeen || []);
  const next = document.createElement("div");
  next.innerHTML = plantaHtml();
  rememberTickets();
  if ((state.planta.done || []).some((q) => !before.has("done:" + q.id))) burst(1140, 70, "#b5e550", 14);
  for (const layer of ["head", "static", "crew"]) {
    const o = root.querySelector(`[data-layer="${layer}"]`), n = next.querySelector(`[data-layer="${layer}"]`);
    if (o && n && o.innerHTML !== n.innerHTML) o.replaceWith(n);
  }
  syncStations(oldStations, next.querySelector('[data-layer="stations"]'), (o, n) => {
    o.style.transform = n.style.transform;
    o.setAttribute("aria-label", n.getAttribute("aria-label"));
    for (const part of n.querySelectorAll("[data-part]")) {
      const op = o.querySelector(`[data-part="${part.dataset.part}"]`);
      if (!op) (o.querySelector(".body") || o).append(part.cloneNode(true));
      else if (op.outerHTML !== part.outerHTML) op.replaceWith(part.cloneNode(true));
    }
  });
}

// La app anima siempre, sin depender de la opción de animaciones de Windows (decisión del usuario).
export const STILL = false;
/** Posición actual (aunque esté a mitad de un deslizamiento) de la esquina de un puesto. */
export const currentXY = (el) => { const m = new DOMMatrixReadOnly(getComputedStyle(el).transform); return [m.e, m.f]; };
/** Esquina de un puesto cuyo centro queda en el punto dado (el operario está en +14, +36). */
export const cornerFor = ([x, y]) => [x - 14, y - 36];
export const POINTS = { entrada: [170, 60], listo: [1140, 180] };

/** Punto (esquina) desde/hacia donde se anima un puesto: otro puesto, la entrada o "listo". */
export function anchorOf(layer, key) {
  if (POINTS[key]) return cornerFor(POINTS[key]);
  const el = key && [...layer.children].find((x) => x.dataset.actor === key && !x.classList.contains("leaving"));
  return el ? currentXY(el) : null;
}

/** Puestos por clave: los nuevos llegan desde su origen, los que terminan se van hacia su destino. */
export function syncStations(o, n, update) {
  if (!o || !n) return;
  const want = new Map([...n.children].map((c) => [c.dataset.actor, c]));
  for (const c of [...o.children]) {
    if (want.has(c.dataset.actor) || c.classList.contains("leaving")) continue;
    const target = !STILL && anchorOf(o, c.dataset.to);
    c.classList.add("leaving");
    if (target) c.style.transform = `translate(${target[0]}px, ${target[1]}px)`;
    c.style.opacity = "0";
    setTimeout(() => c.remove(), 900);
  }
  for (const [k, c] of want) {
    const old = [...o.children].find((x) => x.dataset.actor === k && !x.classList.contains("leaving"));
    if (old) { update(old, c); continue; }
    const start = !STILL && anchorOf(o, c.dataset.from);
    const target = c.style.transform;
    c.style.transition = "none";
    c.style.opacity = "0";
    if (start) c.style.transform = `translate(${start[0]}px, ${start[1]}px)`;
    o.append(c);
    c.getBoundingClientRect(); // fija el punto de partida antes de animar
    c.style.transition = "";
    c.style.transform = target;
    c.style.opacity = "1";
  }
}

/**
 * Dibuja las líneas de trabajo en cada fotograma desde la posición real de los puestos, con un
 * paquete que viaja del que delega al que recibe. Un solo bucle para toda la app; sin planta, no hace nada.
 */
export const SVG_NS = "http://www.w3.org/2000/svg";
export const fx = []; // partículas vivas: { el, t0, life, update(el, k) }
export function fxLayer() { return document.querySelector('#planta-root [data-layer="fx"]'); }
export function spawn(tag, attrs, life, update) {
  const layer = fxLayer();
  if (!layer || STILL) return;
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  layer.append(el);
  fx.push({ el, t0: performance.now(), life, update });
}
/** Onda que se expande (llegada de un puesto). */
export const ring = (x, y, color) => spawn("circle", { cx: x, cy: y, r: 10, fill: "none", stroke: color, "stroke-width": 2 }, 700,
  (el, k) => { el.setAttribute("r", 10 + k * 26); el.setAttribute("opacity", 1 - k); el.setAttribute("stroke-width", 2 * (1 - k) + 0.3); });
/** Estallido de chispas (algo llegó a "listo"). */
export function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4, v = 22 + Math.random() * 26;
    spawn("rect", { width: 4, height: 4, rx: 1, fill: i % 3 ? color : "#e6e9e4" }, 900, (el, k) => {
      const e = 1 - (1 - k) ** 3;
      el.setAttribute("transform", `translate(${x + Math.cos(a) * v * e - 2} ${y + Math.sin(a) * v * e + k * k * 18 - 2}) rotate(${k * 260})`);
      el.setAttribute("opacity", 1 - k);
    });
  }
  ring(x, y, color);
}

export function plantaLoop(now) {
  requestAnimationFrame(plantaLoop);
  // Partículas: avanzan según su edad y se borran al terminar.
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i], k = (now - f.t0) / f.life;
    if (k >= 1 || !f.el.isConnected) { f.el.remove(); fx.splice(i, 1); continue; }
    f.update(f.el, Math.max(0, k));
  }
  const layer = document.querySelector('#planta-root [data-layer="flows"]');
  const stLayer = document.querySelector('#planta-root [data-layer="stations"]');
  if (!layer || !stLayer) return;
  // Estela mientras un puesto se desliza y onda al llegar a su sitio.
  for (const st of stLayer.children) {
    const [x, y] = currentXY(st), c = st.dataset.color || "#e6e9e4";
    const prev = st.lastXY;
    st.lastXY = [x, y];
    if (!prev) continue;
    const moved = Math.hypot(x - prev[0], y - prev[1]);
    if (moved > 0.8) {
      st.moving = !st.classList.contains("leaving"); // al irse deja estela pero no onda
      spawn("circle", { cx: x + 14, cy: y + 36, r: 5, fill: c }, 520, (el, k) => { el.setAttribute("r", 5 * (1 - k)); el.setAttribute("opacity", 0.55 * (1 - k)); });
    } else if (st.moving) {
      st.moving = false;
      ring(x + 14, y + 36, c);
    }
  }
  // El monitor escribe la línea nueva letra a letra.
  for (const tx of stLayer.querySelectorAll("text.last[data-full]")) {
    tx.t0 ??= now;
    const full = tx.dataset.full, n = STILL ? full.length : Math.floor((now - tx.t0) / 22);
    const shown = n >= full.length ? full : full.slice(0, n) + "▍";
    if (tx.textContent !== shown) tx.textContent = shown;
  }
  const live = new Map([...stLayer.children].filter((x) => !x.classList.contains("leaving")).map((x) => [x.dataset.actor, x]));
  const specs = (state.plFlows || []).filter((f) => live.has(f.to) && (POINTS[f.from] || live.has(f.from)));
  const want = new Set(specs.map((f) => f.key));
  for (const g of [...layer.children]) {
    if (want.has(g.dataset.flow) || g.classList.contains("gone")) continue;
    g.classList.add("gone");
    setTimeout(() => g.remove(), 450);
  }
  const centre = (key) => POINTS[key] || ((p) => [p[0] + 14, p[1] + 36])(currentXY(live.get(key)));
  for (const f of specs) {
    let g = [...layer.children].find((x) => x.dataset.flow === f.key && !x.classList.contains("gone"));
    if (!g) {
      g = document.createElementNS(SVG_NS, "g");
      g.dataset.flow = f.key;
      g.innerHTML = `<path class="flow" stroke="${KINDS[f.kind].color}"/><g class="pk">${shapeSvg(f.kind, 9)}</g>`;
      g.t0 = now;
      layer.append(g);
    }
    const [x1, y1] = centre(f.from), [x2, y2] = centre(f.to);
    const mx = (x1 + x2) / 2;
    const path = g.firstElementChild, pk = g.lastElementChild;
    path.setAttribute("d", `M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`);
    const t = STILL ? 0.5 : ((now - g.t0) / 2200) % 1;
    const pt = path.getPointAtLength(t * path.getTotalLength());
    pk.setAttribute("transform", `translate(${pt.x} ${pt.y})`);
    pk.setAttribute("opacity", STILL ? 1 : Math.min(1, Math.sin(t * Math.PI) * 1.6));
  }
}
requestAnimationFrame(plantaLoop);

// ---------- Demo: una tarea de punta a punta con datos simulados ----------
export const DEMO_T = "Alertas por correo cuando vence una inspección";
export const DEMO_T2 = "Exportar el reporte de incidentes a PDF";
export function demoFrames() {
  const A = (o) => ({ state: "trabaja", lines: [], pauses: [], origin: "granja", task: DEMO_T, step: "implementa", ...o });
  const pause = { rule: "cloud-change", command: "az communication create -n acs-alertas -g rg-sst", text: "EN PAUSA por el guardián de arnes (cloud-change): crear o cambiar recursos en la nube.\nComando: az communication create -n acs-alertas -g rg-sst\nCrear o cambiar recursos en la nube cuesta dinero o afecta servicios en uso. Explica al usuario qué recurso, por qué hace falta, el costo estimado y cómo se deshace." };
  const claude = (o) => A({ id: "d:t1", agent: "claude", name: "claude", ...o });
  const sub = (o) => A({ id: "d:t1:s1", agent: "claude · Explore", name: "buscar envío de correo en Azure", parent: "d:t1", kind: "investiga", ...o });
  const all = ["claude", "cursor", "copilot"];
  const f = (queue, actors, done = []) => ({ queue: queue.map((t, i) => ({ id: "d:q" + i, task: t })), done: done.map((t, i) => ({ id: "d:d" + i, task: t })), actors, idle: all.filter((n) => !actors.some((a) => a.agent === n && !a.parent)), elsewhere: [] });
  return [
    f([DEMO_T, DEMO_T2], []),
    f([DEMO_T2], [claude({ kind: "dirige", step: "preparar", doing: "lee el ticket y prepara la rama", lines: ["$ git worktree add", "$ dotnet restore"] })]),
    f([DEMO_T2], [claude({ kind: "dirige", doing: "ordena el plan", lines: ["◎ Inspeccion.cs", "⌕ VenceEl", "☰ plan"] })]),
    f([DEMO_T2], [claude({ kind: "dirige", doing: "delega «buscar envío de correo en Azure»", lines: ["◎ Inspeccion.cs", "☰ plan", "→ buscar envío de correo"] }),
      sub({ doing: "consulta learn.microsoft.com/azure/communication", lines: ["⌕ learn.microsoft.com/azure/comm…"] })]),
    f([DEMO_T2], [claude({ kind: "programa", doing: "escribe AlertService.cs", lines: ["→ buscar envío de correo", "✎ IAlertService.cs", "✎ AlertService.cs"] }),
      sub({ doing: "lee Program.cs", lines: ["⌕ learn.microsoft.com/azure/comm…", "◎ appsettings.json", "◎ Program.cs"] })]),
    f([DEMO_T2], [claude({ kind: "programa", doing: "escribe VencimientoJob.cs", lines: ["✎ AlertService.cs", "✎ VencimientoJob.cs", "✎ Program.cs"] }),
      sub({ state: "pausa", doing: "el guardián lo paró: az communication create…", lines: ["◎ Program.cs", "$ az communication create -n acs-…"], pause, pauses: [pause] })]),
    f([], [claude({ kind: "prueba", doing: "prueba: dotnet test", lines: ["✎ VencimientoJob.cs", "✎ AlertServiceTests.cs", "▶ dotnet test"], pauses: [pause] }),
      A({ id: "d:t2", agent: "cursor", name: "cursor", task: DEMO_T2, kind: "investiga", doing: "busca IncidenteReport", lines: ["⌕ IncidenteReport", "◎ incidentes.component.ts"] })]),
    f([], [A({ id: "d:t1", agent: "checks", name: "checks", step: "verifica", kind: "prueba", doing: "verifica: dotnet test", lines: ["Passed!  - Failed: 0, Passed: 42"] }),
      A({ id: "d:t2", agent: "cursor", name: "cursor", task: DEMO_T2, kind: "programa", doing: "escribe export-pdf.service.ts", lines: ["◎ incidentes.component.ts", "✎ export-pdf.service.ts"] })]),
    f([], [A({ id: "d:t1", agent: "copilot", name: "copilot", step: "QA", kind: "prueba", doing: "abre /inspecciones y crea una que vence mañana", lines: ["navega /inspecciones", "crea inspección (vence mañana)", "espera el correo…"] }),
      A({ id: "d:t2", agent: "cursor", name: "cursor", task: DEMO_T2, kind: "prueba", doing: "prueba: ng test", lines: ["✎ export-pdf.service.ts", "✎ export-pdf.service.spec.ts", "▶ ng test"] }),
      A({ id: "d:ses", agent: "claude", name: "claude", origin: "sesion", task: "sesión abierta en Orquestador", kind: "investiga", doing: "lee README.md", lines: ["◎ README.md"] })]),
    f([], [A({ id: "d:t2", agent: "cursor", name: "cursor", task: DEMO_T2, kind: "prueba", doing: "prueba: ng test · 18/18 ✓", lines: ["✎ export-pdf.service.spec.ts", "▶ ng test", "18/18 ✓"] }),
      A({ id: "d:ses", agent: "claude", name: "claude", origin: "sesion", task: "sesión abierta en Orquestador", kind: "investiga", doing: "lee README.md", lines: ["◎ README.md"] })], [DEMO_T]),
    f([], [A({ id: "d:ses", agent: "claude", name: "claude", origin: "sesion", task: "sesión abierta en Orquestador", kind: "investiga", state: "espera", doing: "lee README.md · luego quieta", lines: ["◎ README.md"] })], [DEMO_T, DEMO_T2]),
  ];
}

export let demoTimer = null;
export function toggleDemo() {
  if (state.demo) {
    clearInterval(demoTimer);
    state.demo = false;
    state.planta = state.livePlanta ?? state.planta;
  } else {
    state.demo = true;
    state.livePlanta = state.planta;
    const frames = demoFrames();
    let i = 0;
    const step = () => { showPlanta(frames[i % frames.length], true); i++; };
    step();
    demoTimer = setInterval(step, 3400);
  }
  if (state.tab === "planta") render();
}

/** Abre lo que hace un operario: si el guardián lo paró, primero el porqué. */
export async function openActor(id) {
  const a = state.planta?.actors.find((x) => x.id === id);
  if (!a) return;
  const pause = a.pauses.at(-1);
  if (!a.card) {
    // Sesión abierta por usted (terminal, editor): no hay tarjeta; se explica qué hace.
    const body = pause ? pause.text : `${a.doing}\n\nÚltimo: ${a.lines.join(" · ") || "—"}`;
    await ask({ title: `${actorName(a)}: ${pause ? "el guardián la paró" : KINDS[a.kind].label.toLowerCase()}`, body, ok: "Entendido" });
    return;
  }
  if (pause && !(await ask({ title: `El guardián paró a ${a.parent ? "un sub-agente" : NAMES[a.agent] || a.agent}`, body: pause.text, ok: "Ver la tarea" }))) return;
  openCard(a.card);
}

// Canal en vivo con el servidor: cada cambio llega al momento (sin preguntar cada pocos segundos).
export const seenPauses = new Set();
export let liveAbort = null;
export async function startLive() {
  liveAbort?.abort();
  if (!state.repo) return;
  const ctrl = (liveAbort = new AbortController());
  try {
    const res = await fetch("/api/planta/stream", { headers: { "x-arnes-token": TOKEN }, signal: ctrl.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (chunk.startsWith("data: ")) onPlanta(JSON.parse(chunk.slice(6)));
      }
    }
  } catch (e) {
    if (ctrl.signal.aborted) return;
  }
  // Se cortó (el servidor se reinició, cambió de proyecto…): se reintenta en un momento.
  if (liveAbort === ctrl) setTimeout(startLive, 3000);
}

export function onPlanta(p) {
  if (state.demo) { state.livePlanta = p; return; } // la demo no se mezcla con lo real
  showPlanta(p, false);
}

export function showPlanta(p, demo) {
  const prev = state.planta;
  state.planta = p;
  for (const a of p.actors || []) {
    for (const pz of a.pauses) {
      const key = `${a.id}|${pz.rule}|${pz.command}|${pz.text.length}`;
      if (seenPauses.has(key)) continue;
      seenPauses.add(key);
      if (prev) flash(`El guardián paró a ${NAMES[a.agent] || a.agent}: ${pz.command.slice(0, 60)}`, "err");
    }
  }
  if (state.tab === "planta" && $("planta-root")) patchPlanta();
  if (demo) return;
  // Si cambió quién trabaja, el tablero también se pone al día.
  if (prev && JSON.stringify(prev.actors?.map((a) => a.card + a.step)) !== JSON.stringify(p.actors?.map((a) => a.card + a.step))) refreshBoard();
}

// Puestos del plano (son <g> de SVG, no botones): clic y teclado.
export function plantaTarget(e) {
  return e.target.closest?.("g[data-actor], g[data-idle], g[data-card-svg]");
}
export function plantaGo(g) {
  if (g.dataset.actor) openActor(g.dataset.actor);
  else if (g.dataset.idle) { state.form.implementa = g.dataset.idle; openNewTask(); }
  else openCard(g.dataset.cardSvg);
}
document.addEventListener("click", (e) => { const g = plantaTarget(e); if (g) plantaGo(g); });
document.addEventListener("keydown", (e) => {
  const g = plantaTarget(e);
  if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); plantaGo(g); }
  const plot = e.target.closest?.(".plot");
  if (plot && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); state.jardinTool === "rastrillo" && plot.classList.contains("weedc") ? cutWeed(plot.dataset.plot) : focusWeed(plot.dataset.plot); }
});
