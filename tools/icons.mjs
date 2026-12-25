// Original PulseRead optical reticle + square-wave pulse icon generator.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function mix(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function renderIcon(size) {
  const bg0 = [0x14, 0x26, 0x20];
  const bg1 = [0x22, 0x45, 0x38];
  const frameCol = [0x8c, 0xc7, 0xae];
  const waveCol = [0xf5, 0xf3, 0xec];
  const ledCol = [0xf0, 0x9f, 0x32];

  // Square-wave pulse polyline in normalized [0..1] coords
  const pts = [
    [0.18, 0.62],
    [0.32, 0.62],
    [0.32, 0.36],
    [0.46, 0.36],
    [0.46, 0.62],
    [0.58, 0.62],
    [0.58, 0.30],
    [0.70, 0.30],
    [0.70, 0.62],
    [0.82, 0.62]
  ];

  const rowStride = size * 3 + 1;
  const raw = Buffer.alloc(rowStride * size);

  for (let y = 0; y < size; y++) {
    raw[y * rowStride] = 0;
    const ny = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;
      const g = Math.max(0, Math.min(1, (nx * 0.4 + ny * 0.8) - 0.1));
      let r = mix(bg0[0], bg1[0], g);
      let gr = mix(bg0[1], bg1[1], g);
      let b = mix(bg0[2], bg1[2], g);

      // Subtle corner reticle brackets
      const margin = 0.17;
      const arm = 0.14;
      const stroke = 0.032;
      const inH = Math.abs(ny - margin) < stroke / 2 || Math.abs(ny - (1 - margin)) < stroke / 2;
      const inV = Math.abs(nx - margin) < stroke / 2 || Math.abs(nx - (1 - margin)) < stroke / 2;
      const nearCornerX = (nx >= margin - stroke / 2 && nx <= margin + arm) || (nx <= 1 - margin + stroke / 2 && nx >= 1 - margin - arm);
      const nearCornerY = (ny >= margin - stroke / 2 && ny <= margin + arm) || (ny <= 1 - margin + stroke / 2 && ny >= 1 - margin - arm);
      if ((inH && nearCornerX) || (inV && nearCornerY)) {
        r = mix(r, frameCol[0], 0.85);
        gr = mix(gr, frameCol[1], 0.85);
        b = mix(b, frameCol[2], 0.85);
      }

      // Square-wave pulse line
      let minDist = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = distToSegment(nx, ny, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (d < minDist) minDist = d;
      }
      const lineW = 0.038;
      if (minDist < lineW + 0.012) {
        const alpha = Math.max(0, Math.min(1, (lineW + 0.008 - minDist) / 0.016));
        r = mix(r, waveCol[0], alpha);
        gr = mix(gr, waveCol[1], alpha);
        b = mix(b, waveCol[2], alpha);
      }

      // Top-right amber LED dot
      const dotDist = Math.hypot(nx - 0.72, ny - 0.28);
      if (dotDist < 0.11) {
        const glow = Math.max(0, 1 - dotDist / 0.11) * 0.35;
        r = mix(r, ledCol[0], glow);
        gr = mix(gr, ledCol[1], glow);
        b = mix(b, ledCol[2], glow);
      }
      if (dotDist < 0.048) {
        const alpha = Math.max(0, Math.min(1, (0.048 - dotDist) / 0.012));
        r = mix(r, ledCol[0], alpha);
        gr = mix(gr, ledCol[1], alpha);
        b = mix(b, ledCol[2], alpha);
      }

      const off = y * rowStride + 1 + x * 3;
      raw[off] = r;
      raw[off + 1] = gr;
      raw[off + 2] = b;
    }
  }

  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const size of [180, 192, 512]) {
  writeFileSync(`icons/app-${size}.png`, renderIcon(size));
}
console.log('Generated PulseRead icons: 180, 192, 512');
