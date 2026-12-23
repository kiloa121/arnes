import { $, baseName, esc, state } from "./base.js";
import { STILL, ring } from "./planta.js";

// ---------- Cerebro: grafo vivo de lo que sus IAs saben ----------
// Proyecto en el centro; alrededor, reglas, skills, decisiones, lecciones, áreas del mapa y tareas.
// Las lecciones se unen al área del código a la que aplican (por sus globs). Canvas: fluido con cientos de nodos.
export const BRAIN_HUBS = {
  mapa: { label: "Mapa del código", color: "#b5e550" },
  reglas: { label: "Reglas", color: "#e6e9e4" },
  skills: { label: "Skills", color: "#8fb3ff" },
  decisiones: { label: "Decisiones", color: "#e8b54a" },
  lecciones: { label: "Lecciones", color: "#5fc9b0" },
  tareas: { label: "Tareas", color: "#9aa39c" },
  jardin: { label: "Malas prácticas", color: "#ef6b5b" },
};

export function brainData(d) {
  const nodes = [], links = [];
  const add = (n) => (nodes.push(n), n);
  const root = add({ id: "root", label: baseName(state.repo), kind: "root", color: "#e6e9e4", r: 13 });
  const hub = (k, count) => {
    if (!count) return null;
    const h = add({ id: "hub:" + k, label: `${BRAIN_HUBS[k].label} · ${count}`, kind: "hub", hub: k, color: BRAIN_HUBS[k].color, r: 8 });
    links.push([root, h]);
    return h;
  };
  const leaf = (h, k, id, label, detail) => { const n = add({ id, label, detail, kind: "leaf", hub: k, color: BRAIN_HUBS[k].color, r: 3.6 }); links.push([h, n]); return n; };
  const b = d.brain?.present ? d.brain : null;
  // Áreas del mapa: líneas "- `ruta` — qué hay".
  const areas = (b?.map || "").split("\n").map((l) => /^\s*-\s*`([^`]+)`\s*[—-]\s*(.*)$/.exec(l)).filter(Boolean);
  const hm = hub("mapa", areas.length);
  const areaNodes = areas.map(([, path, desc]) => ({ path: path.replace(/\/$/, ""), node: leaf(hm, "mapa", "area:" + path, path, desc) }));
  const rules = d.items.filter((i) => i.kind === "rule"), skills = d.items.filter((i) => i.kind === "skill");
  const hr = hub("reglas", rules.length); rules.forEach((i) => leaf(hr, "reglas", "r:" + i.id, i.id, i.description));
  const hs = hub("skills", skills.length); skills.forEach((i) => leaf(hs, "skills", "s:" + i.id, i.id, i.description));
  const notes = (k) => (b?.notes || []).filter((n) => n.kind === k);
  const hd = hub("decisiones", notes("decision").length); notes("decision").forEach((n) => leaf(hd, "decisiones", "d:" + n.id, n.title, n.summary));
  const hl = hub("lecciones", notes("leccion").length);
  notes("leccion").forEach((n) => {
    const node = leaf(hl, "lecciones", "l:" + n.id, n.title, n.summary);
    // Cruce: la lección toca las áreas cuyo camino coincide con sus globs.
    for (const g of n.globs || []) {
      const base = g.split("*")[0].replace(/\/$/, "");
      for (const a of areaNodes) if (base && (a.path.startsWith(base) || base.startsWith(a.path))) links.push([node, a.node, true]);
    }
  });
  const open = (b?.tasks || []).filter((t) => t.status !== "done");
  const ht = hub("tareas", open.length); open.forEach((t) => leaf(ht, "tareas", "t:" + t.title, t.title, t.status));
  hub("jardin", d.weeds);
  return { nodes, links };
}

export let brainRun = 0;
/**
 * El cerebro como mapa navegable: rueda = acercar (hacia el cursor), arrastrar el fondo = moverse,
 * arrastrar un nodo = recolocarlo (un grupo se lleva sus notas), doble clic = encuadrar todo.
 * El diseño es radial y fijo (grupos en círculo, notas en abanico) con una sola pasada que separa
 * lo que se pisa: no hay simulación corriendo, así que nada tiembla ni se va a los bordes.
 */
export function brainGraph(d) {
  const canvas = $("brain-c");
  if (!canvas) return;
  const run = ++brainRun;
  const { nodes, links } = brainData(d);
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0;
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  // --- Diseño en coordenadas de mundo (independiente del tamaño del lienzo) ---
  const hubs = nodes.filter((n) => n.kind === "hub");
  const R = 150 + hubs.length * 14;
  const root = nodes[0];
  root.x = 0; root.y = 0;
  nodes.forEach((n) => { n.phase = Math.random() * 6.28; n.born = n.kind === "root" ? 0 : n.kind === "hub" ? 0.15 : 0.35 + Math.random() * 0.45; });
  hubs.forEach((h, i) => {
    h.angle = (i / hubs.length) * Math.PI * 2 - Math.PI / 2;
    h.x = Math.cos(h.angle) * R * 1.35; h.y = Math.sin(h.angle) * R;
    h.kids = nodes.filter((n) => n.kind === "leaf" && n.hub === h.hub);
    const per = 9; // notas por anillo
    h.kids.forEach((k, j) => {
      const ring = Math.floor(j / per), inRing = Math.min(per, h.kids.length - ring * per), idx = j % per;
      const spread = Math.min(Math.PI * 0.9, 0.24 * inRing);
      const a = h.angle + (inRing > 1 ? (idx / (inRing - 1) - 0.5) * spread : 0);
      const r = 70 + ring * 34;
      k.x = h.x + Math.cos(a) * r; k.y = h.y + Math.sin(a) * r;
    });
  });
  // Una pasada que separa nodos que se pisan (determinista, sin animación).
  for (let it = 0; it < 80; it++) {
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      const min = a.kind === "leaf" && b.kind === "leaf" ? 20 : 46;
      const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy) || 0.1;
      if (dist >= min) continue;
      const push = (min - dist) / 2, ux = dx / dist, uy = dy / dist;
      if (a.kind !== "root") { a.x -= ux * push; a.y -= uy * push; }
      if (b.kind !== "root") { b.x += ux * push; b.y += uy * push; }
    }
  }

  // --- Cámara ---
  const cam = { x: 0, y: 0, k: 1 };
  const target = { x: 0, y: 0, k: 1 };
  const fit = () => {
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    target.k = Math.min(2, Math.min((W - 80) / (x1 - x0 || 1), (H - 80) / (y1 - y0 || 1)));
    target.x = (x0 + x1) / 2; target.y = (y0 + y1) / 2;
  };
  fit();
  Object.assign(cam, target, { k: target.k * 0.6 }); // entra acercándose
  const toWorld = (sx, sy) => [(sx - W / 2) / cam.k + cam.x, (sy - H / 2) / cam.k + cam.y];
  const toScreen = (x, y) => [(x - cam.x) * cam.k + W / 2, (y - cam.y) * cam.k + H / 2];

  const nb = new Map(nodes.map((n) => [n, new Set()]));
  for (const [a, b] of links) { nb.get(a).add(b); nb.get(b).add(a); }
  $("brain-legend").innerHTML = Object.entries(BRAIN_HUBS).filter(([k]) => nodes.some((n) => n.hub === k)).map(([, h]) => `<span><i style="background:${h.color}"></i>${h.label}</span>`).join("") +
    '<span class="hint">rueda: acercar · arrastrar: mover · doble clic: encuadrar</span>';

  let hover = null, drag = null, pan = null, t0 = performance.now();
  const pulses = [];
  const tip = $("brain-tip");
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const pick = (sx, sy) => { const [x, y] = toWorld(sx, sy); return nodes.find((n) => (n.x - x) ** 2 + (n.y - y) ** 2 < ((n.r + 6) / Math.min(1, cam.k)) ** 2); };
  canvas.onpointerdown = (e) => {
    const [sx, sy] = at(e);
    const n = pick(sx, sy);
    canvas.setPointerCapture(e.pointerId);
    if (n) drag = { n, last: toWorld(sx, sy) };
    else pan = { sx, sy, x: target.x, y: target.y };
    canvas.style.cursor = "grabbing";
  };
  canvas.onpointermove = (e) => {
    const [sx, sy] = at(e);
    if (drag) {
      const [x, y] = toWorld(sx, sy), dx = x - drag.last[0], dy = y - drag.last[1];
      drag.last = [x, y];
      for (const m of [drag.n, ...(drag.n.kids || [])]) { m.x += dx; m.y += dy; }
      return;
    }
    if (pan) { target.x = pan.x - (sx - pan.sx) / cam.k; target.y = pan.y - (sy - pan.sy) / cam.k; cam.x = target.x; cam.y = target.y; return; }
    hover = pick(sx, sy) || null;
    canvas.style.cursor = hover ? "pointer" : "grab";
    if (hover && hover.kind === "leaf" && hover.detail) {
      tip.hidden = false;
      tip.innerHTML = `<b style="color:${hover.color}">${esc(hover.label)}</b>${hover.detail ? `<span>${esc(hover.detail)}</span>` : ""}`;
      tip.style.left = Math.min(sx + 14, W - 280) + "px"; tip.style.top = Math.min(sy + 14, H - 80) + "px";
    } else tip.hidden = true;
  };
  canvas.onpointerup = () => { drag = null; pan = null; canvas.style.cursor = hover ? "pointer" : "grab"; };
  canvas.onpointerleave = () => { hover = null; tip.hidden = true; };
  canvas.onwheel = (e) => {
    e.preventDefault();
    const [sx, sy] = at(e);
    const [wx, wy] = toWorld(sx, sy);
    const k = Math.max(0.25, Math.min(4, target.k * Math.exp(-e.deltaY * 0.0015)));
    // Acercar hacia el cursor: el punto bajo el ratón se queda quieto.
    target.k = k;
    target.x = wx - (sx - W / 2) / k;
    target.y = wy - (sy - H / 2) / k;
  };
  canvas.ondblclick = () => fit();
  const onResize = () => { resize(); };
  window.addEventListener("resize", onResize);

  function tick(now) {
    if (run !== brainRun || !canvas.isConnected) { window.removeEventListener("resize", onResize); return; }
    const t = (now - t0) / 1000;
    // La cámara se acerca a su objetivo con suavidad (zoom y encuadre sin saltos).
    const ease = STILL ? 1 : 0.14;
    cam.k += (target.k - cam.k) * ease; cam.x += (target.x - cam.x) * ease; cam.y += (target.y - cam.y) * ease;
    const grow = (n) => STILL ? 1 : Math.min(1, Math.max(0, (t - n.born) / 0.45));
    // Posición en pantalla + un vaivén lento de 1–2 px (solo dibujo).
    const P = new Map(nodes.map((n) => {
      const [x, y] = toScreen(n.x, n.y);
      return [n, STILL || n.kind === "root" ? [x, y] : [x + Math.sin(t * 0.6 + n.phase) * 1.4, y + Math.cos(t * 0.5 + n.phase) * 1.4]];
    }));
    if (!STILL && t > 1 && Math.random() < 0.12 && links.length) { const l = links[(Math.random() * links.length) | 0]; pulses.push({ a: l[0], b: l[1], p: 0, c: l[1].color }); }

    ctx.clearRect(0, 0, W, H);
    const focus = hover ? nb.get(hover) : null;
    const lit = (n) => !hover || n === hover || focus.has(n);
    const zr = Math.max(0.7, Math.min(1.6, cam.k)); // los nodos crecen algo al acercar, sin exagerar
    for (const [a, b, cross] of links) {
      const on = hover && (a === hover || b === hover);
      ctx.strokeStyle = on ? b.color : cross ? "rgba(95,201,176,.22)" : "rgba(141,149,143,.2)";
      ctx.globalAlpha = (hover && !on ? 0.25 : 1) * Math.min(grow(a), grow(b));
      ctx.lineWidth = on ? 1.6 : 1;
      ctx.setLineDash(cross ? [3, 4] : []);
      const [ax, ay] = P.get(a), [bx, by] = P.get(b);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let i = pulses.length - 1; i >= 0; i--) {
      const q = pulses[i];
      q.p += 0.02;
      if (q.p >= 1) { pulses.splice(i, 1); continue; }
      const [ax, ay] = P.get(q.a), [bx, by] = P.get(q.b);
      ctx.globalAlpha = Math.sin(q.p * Math.PI);
      ctx.shadowColor = q.c; ctx.shadowBlur = 10; ctx.fillStyle = q.c;
      ctx.beginPath(); ctx.arc(ax + (bx - ax) * q.p, ay + (by - ay) * q.p, 2.2, 0, 6.29); ctx.fill();
    }
    for (const n of nodes) {
      const [x, y] = P.get(n), g = grow(n);
      ctx.globalAlpha = (lit(n) ? 1 : 0.2) * g;
      const pulse = n.kind === "hub" && !STILL ? Math.sin(t * 1.6 + n.phase) * 0.8 : 0;
      ctx.shadowColor = n.color; ctx.shadowBlur = n.kind === "leaf" ? 6 : 18;
      ctx.fillStyle = n.color;
      ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, (n.r * zr + (n === hover ? 2 : 0) + pulse) * g), 0, 6.29); ctx.fill();
      if (n.kind === "root") { ctx.shadowBlur = 0; ctx.strokeStyle = n.color; ctx.globalAlpha = 0.35 * g; ctx.beginPath(); ctx.arc(x, y, n.r * zr + 8 + (STILL ? 0 : Math.sin(t * 1.2) * 2.5), 0, 6.29); ctx.stroke(); }
    }
    ctx.shadowBlur = 0;
    // Nombres: centro y grupos siempre; notas al acercar (o al pasar por encima).
    ctx.textAlign = "center";
    for (const n of nodes) {
      const near = hover && (n === hover || focus.has(n));
      if (n.kind === "leaf" && !near && cam.k < 1.5) continue;
      ctx.globalAlpha = (lit(n) ? 1 : 0.25) * grow(n);
      ctx.font = n.kind === "root" ? "600 13px Bahnschrift, sans-serif" : n.kind === "hub" ? "600 11px Bahnschrift, sans-serif" : "10px 'Cascadia Code', monospace";
      ctx.fillStyle = n.kind === "leaf" ? "#c9cfc8" : n.color;
      const label = n.label.length > 34 ? n.label.slice(0, 33) + "…" : n.label;
      const [x, y] = P.get(n);
      ctx.fillText(label, x, y - n.r * zr - 7);
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
