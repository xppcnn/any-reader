#!/usr/bin/env node
/** Generates the PWA raster icons without any external image dependency. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, pixel) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      const i = row + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function inRoundedRect(nx, ny, x0, y0, x1, y1, radius) {
  if (nx < x0 || nx > x1 || ny < y0 || ny > y1) return false;
  const dx = Math.max(x0 + radius - nx, 0, nx - (x1 - radius));
  const dy = Math.max(y0 + radius - ny, 0, ny - (y1 - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function drawIcon(size, { maskable = false, rounded = true } = {}) {
  const bg = [44, 82, 130, 255]; // --color-accent (Paper)
  const paper = [250, 249, 245, 255];
  const rim = [232, 238, 246, 255];
  const glyph = maskable
    ? { left: [0.4, 0.38, 0.494, 0.62], right: [0.506, 0.38, 0.6, 0.62] }
    : { left: [0.24, 0.29, 0.488, 0.71], right: [0.512, 0.29, 0.76, 0.71] };
  return encodePng(size, size, (px, py) => {
    const nx = (px + 0.5) / size;
    const ny = (py + 0.5) / size;
    if (rounded && !maskable) {
      const r = 0.22;
      const inside =
        nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1
          ? (() => {
              const cx = Math.min(Math.max(nx, r), 1 - r);
              const cy = Math.min(Math.max(ny, r), 1 - r);
              const dx = nx - cx;
              const dy = ny - cy;
              return dx * dx + dy * dy <= r * r;
            })()
          : false;
      if (!inside) return [0, 0, 0, 0];
    }
    if (inRoundedRect(nx, ny, ...glyph.left, 0.025) || inRoundedRect(nx, ny, ...glyph.right, 0.025)) {
      // leave a subtle centre fold line
      if (Math.abs(nx - 0.5) < 0.004) return rim;
      return paper;
    }
    return bg;
  });
}

const icons = [
  ['icon-192.png', 192, {}],
  ['icon-512.png', 512, {}],
  ['maskable-512.png', 512, { maskable: true, rounded: false }],
  ['apple-touch-icon.png', 180, { rounded: false }],
];
for (const [name, size, options] of icons) {
  writeFileSync(join(outDir, name), drawIcon(size, options));
}
console.log(`Generated ${icons.length} icons in ${outDir}`);
