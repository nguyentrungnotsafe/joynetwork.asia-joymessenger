import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdEllipse(x, y, cx, cy, rx, ry) {
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  return (Math.hypot(nx, ny) - 1) * Math.min(rx, ry);
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdSmileArc(x, y, cx, cy, radius, halfAngleRad, thickness) {
  const dx = x - cx;
  const dy = y - cy;
  const angle = Math.atan2(dx, dy); // 0 is straight down (+y)
  if (Math.abs(angle) <= halfAngleRad) {
    return Math.abs(Math.hypot(dx, dy) - radius) - thickness;
  }
  const ex = Math.sin(halfAngleRad) * radius;
  const ey = Math.cos(halfAngleRad) * radius;
  const d1 = Math.hypot(dx - ex, dy - ey);
  const d2 = Math.hypot(dx + ex, dy - ey);
  return Math.min(d1, d2) - thickness;
}

function sampleJoyIcon(u, v, maskable) {
  // Normalized [0, 1] -> virtual 512x512 coordinates
  // For maskable, scale logo down into central safe zone (0.72 scale) and use solid square background
  const scale = maskable ? 0.72 : 1.0;
  const px = ((u - 0.5) / scale + 0.5) * 512;
  const py = ((v - 0.5) / scale + 0.5) * 512;

  const bgR = 10, bgG = 10, bgB = 10;
  const fgR = 245, fgG = 245, fgB = 245;

  // Outer card alpha (transparent rounded corners for standard icon, full bleed for maskable)
  let cardAlpha = 1;
  if (!maskable) {
    const dCard = sdRoundedRect(u * 512, v * 512, 256, 256, 256, 256, 112);
    cardAlpha = Math.max(0, Math.min(1, 0.5 - dCard * 0.5));
  }

  // Speech bubble: main ellipse + bottom-left tail
  const dBubble = sdEllipse(px, py, 256, 248, 160, 140);
  // Tail triangle approximated by thick rounded segments
  const dTail1 = sdSegment(px, py, 166, 336, 138, 404) - 18;
  const dTail2 = sdSegment(px, py, 138, 404, 212, 372) - 14;
  const dTail3 = sdSegment(px, py, 166, 336, 212, 372) - 24;
  const dOuter = Math.min(dBubble, dTail1, dTail2, dTail3);

  // Negative-space smile (minimal curved smile inside the bubble, no clutter)
  const dSmile = sdSmileArc(px, py, 256, 224, 72, 0.88, 11.5);
  // Two subtle eye dots? Prompt says: "One possible direction is a rounded speech bubble with a small smile formed by negative space."
  // Let's keep just the crisp smile curve in negative space for clean scalability at 16px-512px!
  const dShape = Math.max(dOuter, -dSmile);
  const fgCoverage = Math.max(0, Math.min(1, 0.5 - dShape * 0.6));

  const r = Math.round(bgR * (1 - fgCoverage) + fgR * fgCoverage);
  const g = Math.round(bgG * (1 - fgCoverage) + fgG * fgCoverage);
  const b = Math.round(bgB * (1 - fgCoverage) + fgB * fgCoverage);
  const a = Math.round(cardAlpha * 255);
  return [r, g, b, a];
}

function renderIcon(size, maskable) {
  const rgba = Buffer.alloc(size * size * 4);
  const sub = 3; // 3x3 supersampling
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const u = (x + (sx + 0.5) / sub) / size;
          const v = (y + (sy + 0.5) / sub) / size;
          const [sr, sg, sb, sa] = sampleJoyIcon(u, v, maskable);
          r += sr; g += sg; b += sb; a += sa;
        }
      }
      const n = sub * sub;
      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(r / n);
      rgba[idx + 1] = Math.round(g / n);
      rgba[idx + 2] = Math.round(b / n);
      rgba[idx + 3] = Math.round(a / n);
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = path.resolve('public');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'pwa-192x192.png'), renderIcon(192, false));
fs.writeFileSync(path.join(outDir, 'pwa-512x512.png'), renderIcon(512, false));
fs.writeFileSync(path.join(outDir, 'pwa-maskable-512x512.png'), renderIcon(512, true));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), renderIcon(180, true));
console.log('Generated PWA icons in public/');
