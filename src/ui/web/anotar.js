// Editor de capturas: la imagen en grande para rayar, encerrar, poner flechas y clavar comentarios numerados.
// Devuelve un PNG con las marcas (al tamaño real de la captura) y el texto de lo que está mal.

import { $, esc, flash } from "./base.js";

const RED = "#ff3b30";
const TOOLS = [["pen", "✎ Rayar"], ["rect", "▭ Encerrar"], ["arrow", "➜ Flecha"], ["pin", "● Comentario"]];

/** Texto para la IA: lo general y lo de cada marca numerada. */
export const annotText = (a) =>
  [a.note.trim(), ...a.pins.map((p, i) => (p.text.trim() ? `marca ${i + 1}: ${p.text.trim()}` : ""))].filter(Boolean).join(". ");

/**
 * Abre el editor.
 * @param {{ src: string, title: string, initial?: { strokes: any[], pins: any[], note: string, history: string[] },
 *           onSave: (r: { blob: Blob, url: string, annot: object, text: string }) => Promise<void> }} o
 */
export function openAnnotator({ src, title, initial, onSave }) {
  const dlg = $("annot");
  const a = structuredClone(initial ?? { strokes: [], pins: [], note: "", history: [] });
  let tool = "pen";
  let drawing = null;

  dlg.innerHTML = `<div class="anh">
      <h2 id="annot-t">${esc(title)}</h2>
      <div class="tools" role="toolbar" aria-label="Herramientas">${TOOLS.map(([k, l]) => `<button type="button" data-atool="${k}" aria-pressed="${k === tool}">${l}</button>`).join("")}</div>
      <button type="button" data-aundo title="Ctrl+Z">↶ Deshacer</button><button type="button" data-aclear>Borrar marcas</button>
      <span class="grow"></span>
      <button type="button" data-acancel>Cancelar</button><button type="button" class="primary" data-asave>Guardar: esto está mal</button>
    </div>
    <div class="anb">
      <div class="stage"><canvas aria-label="Captura: dibuje encima para marcar lo que está mal"></canvas></div>
      <aside class="anside">
        <label class="lbl">¿Qué está mal en esta pantalla?
          <textarea data-anote rows="4" maxlength="1500" placeholder="Ej.: el botón queda pegado al borde y el título se corta.">${esc(a.note)}</textarea></label>
        <div class="lbl">Comentarios en la imagen</div>
        <ol class="pins"></ol>
        <p class="muted hint">Con <b>● Comentario</b> haga clic sobre la imagen: queda un número y aquí escribe qué pasa en ese punto.</p>
      </aside>
    </div>`;

  const canvas = dlg.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const img = new Image();
  const lw = () => Math.max(3, canvas.width / 320);

  function paintBase() {
    if (img.naturalWidth) return ctx.drawImage(img, 0, 0);
    // Sin captura (ejemplo o imagen perdida): un lienzo con el hueco para poder probar las marcas.
    ctx.fillStyle = "#1b1f1c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#3b423e";
    ctx.setLineDash([12, 10]);
    ctx.lineWidth = 3;
    ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
    ctx.setLineDash([]);
    ctx.fillStyle = "#6f7a72";
    ctx.font = "32px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Aquí iría la captura de este paso", canvas.width / 2, canvas.height / 2);
  }

  function paintStroke(s) {
    ctx.strokeStyle = RED;
    ctx.fillStyle = RED;
    ctx.lineWidth = lw();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const [p, q] = [s.points[0], s.points.at(-1)];
    ctx.beginPath();
    if (s.type === "pen") {
      ctx.moveTo(...p);
      for (const pt of s.points.slice(1)) ctx.lineTo(...pt);
      ctx.stroke();
    } else if (s.type === "rect") {
      ctx.strokeRect(p[0], p[1], q[0] - p[0], q[1] - p[1]);
    } else {
      const ang = Math.atan2(q[1] - p[1], q[0] - p[0]), head = lw() * 5;
      ctx.moveTo(...p);
      ctx.lineTo(...q);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(...q);
      ctx.lineTo(q[0] - head * Math.cos(ang - 0.45), q[1] - head * Math.sin(ang - 0.45));
      ctx.lineTo(q[0] - head * Math.cos(ang + 0.45), q[1] - head * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
    }
  }

  function paintPin(p, i) {
    const r = lw() * 4.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = RED;
    ctx.fill();
    ctx.lineWidth = lw() / 2;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = `700 ${Math.round(r * 1.2)}px Segoe UI, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), p.x, p.y + 1);
  }

  function paint() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    paintBase();
    for (const s of a.strokes) paintStroke(s);
    if (drawing) paintStroke(drawing);
    a.pins.forEach(paintPin);
  }

  function renderPins() {
    dlg.querySelector(".pins").innerHTML = a.pins.length
      ? a.pins.map((p, i) => `<li><span class="pn">${i + 1}</span><input data-apin="${i}" maxlength="500" value="${esc(p.text)}" placeholder="¿Qué pasa aquí?" aria-label="Comentario ${i + 1}"><button type="button" data-adel="${i}" aria-label="Quitar comentario ${i + 1}">×</button></li>`).join("")
      : '<li class="muted">Aún no hay comentarios en la imagen.</li>';
  }

  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) * canvas.width) / r.width, ((e.clientY - r.top) * canvas.height) / r.height];
  };

  canvas.onpointerdown = (e) => {
    const [x, y] = at(e);
    if (tool === "pin") {
      a.pins.push({ x, y, text: "" });
      a.history.push("pin");
      renderPins();
      paint();
      dlg.querySelector(`input[data-apin="${a.pins.length - 1}"]`)?.focus();
      return;
    }
    drawing = { type: tool, points: [[x, y]] };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drawing) return;
    const pt = at(e);
    if (drawing.type === "pen") drawing.points.push(pt);
    else drawing.points[1] = pt;
    paint();
  };
  canvas.onpointerup = () => {
    if (drawing?.points.length > 1) {
      a.strokes.push(drawing);
      a.history.push("stroke");
    }
    drawing = null;
    paint();
  };

  function undo() {
    const last = a.history.pop();
    if (last === "pin") a.pins.pop();
    else if (last === "stroke") a.strokes.pop();
    renderPins();
    paint();
  }

  async function save(btn) {
    const text = annotText(a);
    if (text.length < 3) return flash("Escriba qué está mal: en el cuadro de la derecha o en un comentario de la imagen.", "err");
    btn.disabled = true;
    try {
      const blob = await new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("no se pudo crear la imagen"))), "image/png"));
      await onSave({ blob, url: URL.createObjectURL(blob), annot: a, text });
      dlg.close();
    } catch (err) {
      flash(err.message, "err");
      btn.disabled = false;
    }
  }

  dlg.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.atool) {
      tool = b.dataset.atool;
      dlg.querySelectorAll("[data-atool]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      canvas.dataset.tool = tool;
    } else if ("aundo" in b.dataset) undo();
    else if ("aclear" in b.dataset) {
      a.strokes = [];
      a.pins = [];
      a.history = [];
      renderPins();
      paint();
    } else if ("adel" in b.dataset) {
      a.pins.splice(Number(b.dataset.adel), 1);
      a.history.splice(a.history.lastIndexOf("pin"), 1); // queda un "pin" menos que deshacer
      renderPins();
      paint();
    } else if ("acancel" in b.dataset) dlg.close();
    else if ("asave" in b.dataset) save(b);
  };
  dlg.oninput = (e) => {
    if ("anote" in e.target.dataset) a.note = e.target.value;
    if (e.target.dataset.apin !== undefined) a.pins[Number(e.target.dataset.apin)].text = e.target.value;
  };
  dlg.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "z" && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) {
      e.preventDefault();
      undo();
    }
  };

  const start = () => {
    canvas.width = img.naturalWidth || 1280;
    canvas.height = img.naturalHeight || 800;
    canvas.dataset.tool = tool;
    renderPins();
    paint();
  };
  img.onload = start;
  img.onerror = start;
  if (src) img.src = src;
  else start();
  dlg.showModal();
}
