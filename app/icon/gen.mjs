// Genera el icono de harnes (sin dependencias): app/icon/icon.ico (16–256 px) y icon-64.rgba (ventana).
// Uso: node app/icon/gen.mjs
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const BG = [0x11, 0x13, 0x12], LIME = [0xb5, 0xe5, 0x50];

// Forma en coordenadas 0..1: 0 = fuera, 1 = fondo, 2 = marca lima.
function shape(x, y) {
  const r = 0.22, cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return 0;
  const stem = (x0, y0) => x >= x0 && x <= x0 + 0.12 && y >= y0 && y <= 0.8;
  const d = Math.hypot(x - 0.47, y - 0.52);
  const arch = y <= 0.52 && d <= 0.21 && d >= 0.09;
  const dot = Math.hypot(x - 0.81, y - 0.74) <= 0.065;
  return stem(0.26, 0.2) || stem(0.56, 0.52) || arch || dot ? 2 : 1;
}

function rgba(size) {
  const out = Buffer.alloc(size * size * 4), S = 4;
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let bg = 0, fg = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const v = shape((px + (sx + 0.5) / S) / size, (py + (sy + 0.5) / S) / size);
      if (v === 1) bg++; else if (v === 2) fg++;
    }
    const n = S * S, a = (bg + fg) / n, t = fg / Math.max(bg + fg, 1), i = (py * size + px) * 4;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(BG[c] * (1 - t) + LIME[c] * t);
    out[i + 3] = Math.round(a * 255);
  }
  return out;
}

function png(size) {
  const raw = rgba(size), rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) raw.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256], pngs = sizes.map(png);
const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e[0] = s % 256; e[1] = s % 256; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12); offset += pngs[i].length;
  return e;
});
const here = new URL(".", import.meta.url);
writeFileSync(new URL("icon.ico", here), Buffer.concat([head, ...dir, ...pngs]));
writeFileSync(new URL("icon-64.rgba", here), rgba(64));
writeFileSync(new URL("icon-256.png", here), pngs.at(-1));
