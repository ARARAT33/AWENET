import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIcon(size, safeScale) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const s = size * safeScale;

  // AWENET geometric "A" mesh emblem vertices inside normalized [-0.5, 0.5]
  const top = [cx, cy - 0.36 * s];
  const bl = [cx - 0.34 * s, cy + 0.32 * s];
  const br = [cx + 0.34 * s, cy + 0.32 * s];
  const midL = [cx - 0.16 * s, cy + 0.06 * s];
  const midR = [cx + 0.16 * s, cy + 0.06 * s];
  const stroke = Math.max(2, 0.082 * s);
  const thin = Math.max(1.5, 0.032 * s);

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      // Subtle radial dark slate background (#0A0F16 -> #152130)
      const d = Math.hypot(x - cx, y - cy) / (size * 0.65);
      const t = Math.min(1, Math.max(0, d));
      let r = Math.round(21 * (1 - t) + 10 * t);
      let g = Math.round(33 * (1 - t) + 15 * t);
      let b = Math.round(48 * (1 - t) + 22 * t);

      // Subtle outer ring
      const ringD = Math.abs(Math.hypot(x - cx, y - cy) - 0.46 * s);
      if (ringD < thin * 0.9) {
        const a = Math.max(0, 1 - ringD / (thin * 0.9)) * 0.38;
        r = Math.round(r * (1 - a) + 78 * a);
        g = Math.round(g * (1 - a) + 196 * a);
        b = Math.round(b * (1 - a) + 159 * a);
      }

      // Main brass "A" strokes (#DFC07A)
      const dLegL = distToSegment(x, y, top[0], top[1], bl[0], bl[1]);
      const dLegR = distToSegment(x, y, top[0], top[1], br[0], br[1]);
      const dBar = distToSegment(x, y, midL[0], midL[1], midR[0], midR[1]);
      const dMin = Math.min(dLegL, dLegR, dBar);
      if (dMin < stroke * 0.6) {
        const a = Math.max(0, Math.min(1, (stroke * 0.6 - dMin) / 1.5));
        r = Math.round(r * (1 - a) + 223 * a);
        g = Math.round(g * (1 - a) + 192 * a);
        b = Math.round(b * (1 - a) + 122 * a);
      }

      // Vertex node dots (#4EC49F)
      const dNode = Math.min(
        Math.hypot(x - top[0], y - top[1]),
        Math.hypot(x - bl[0], y - bl[1]),
        Math.hypot(x - br[0], y - br[1])
      );
      if (dNode < stroke * 0.85) {
        const a = Math.max(0, Math.min(1, (stroke * 0.85 - dNode) / 1.5));
        r = Math.round(r * (1 - a) + 78 * a);
        g = Math.round(g * (1 - a) + 196 * a);
        b = Math.round(b * (1 - a) + 159 * a);
      }

      const off = rowStart + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const outDir = path.resolve("public");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "pwa-192x192.png"), renderIcon(192, 0.92));
fs.writeFileSync(path.join(outDir, "pwa-512x512.png"), renderIcon(512, 0.92));
fs.writeFileSync(path.join(outDir, "pwa-maskable-512x512.png"), renderIcon(512, 0.68));
fs.writeFileSync(path.join(outDir, "apple-touch-icon.png"), renderIcon(180, 0.88));
console.log("Generated PWA PNG icons in public/");
