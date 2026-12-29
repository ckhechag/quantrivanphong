import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Generates a crisp red (#C1272D) rounded-square app icon with white "MW" monogram
 * as both build/icon.png (256x256) and multi-size build/icon.ico (16, 32, 48, 64, 256).
 * Pure Node.js with zero external dependencies.
 */

const OUT_DIR = path.resolve(process.cwd(), 'build');
fs.mkdirSync(OUT_DIR, { recursive: true });

// 13x7 crisp bitmap glyphs for "M" and "W"
const GLYPH_M = [
  '11000011',
  '11100111',
  '11111111',
  '11011011',
  '11000011',
  '11000011',
  '11000011',
];

const GLYPH_W = [
  '11000011',
  '11000011',
  '11000011',
  '11011011',
  '11111111',
  '11100111',
  '11000011',
];

function drawIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const radius = size * 0.21;
  const brandR = 0xc1;
  const brandG = 0x27;
  const brandB = 0x2d;

  const insideRoundedRect = (x, y) => {
    const cx = Math.min(Math.max(x, radius), size - 1 - radius);
    const cy = Math.min(Math.max(y, radius), size - 1 - radius);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= radius * radius;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (insideRoundedRect(x + 0.5, y + 0.5)) {
        // Subtle vertical richness gradient
        const grad = 1 - (y / size) * 0.14;
        buf[idx] = Math.round(brandR * grad);
        buf[idx + 1] = Math.round(brandG * grad);
        buf[idx + 2] = Math.round(brandB * grad);
        buf[idx + 3] = 255;

        // Subtle inner white top highlight rim
        if (y > size * 0.08 && y < size * 0.12 && x > size * 0.2 && x < size * 0.8) {
          buf[idx] = Math.min(255, buf[idx] + 18);
          buf[idx + 1] = Math.min(255, buf[idx + 1] + 12);
          buf[idx + 2] = Math.min(255, buf[idx + 2] + 12);
        }
      } else {
        buf[idx + 3] = 0;
      }
    }
  }

  // Draw crisp "MW" monogram centered
  const glyphW = 8;
  const gap = 2;
  const totalCols = glyphW + gap + glyphW; // 18
  const totalRows = 7;
  const drawWidth = size * 0.72;
  const scale = drawWidth / totalCols;
  const startX = (size - totalCols * scale) / 2;
  const startY = (size - totalRows * scale) / 2;

  const paintGlyph = (glyph, colOffset) => {
    for (let row = 0; row < glyph.length; row++) {
      for (let col = 0; col < glyph[row].length; col++) {
        if (glyph[row][col] !== '1') continue;
        const x0 = Math.floor(startX + (colOffset + col) * scale);
        const x1 = Math.ceil(startX + (colOffset + col + 1) * scale);
        const y0 = Math.floor(startY + row * scale);
        const y1 = Math.ceil(startY + (row + 1) * scale);
        for (let py = Math.max(0, y0); py < Math.min(size, y1); py++) {
          for (let px = Math.max(0, x0); px < Math.min(size, x1); px++) {
            const idx = (py * size + px) * 4;
            if (buf[idx + 3] > 0) {
              buf[idx] = 255;
              buf[idx + 1] = 255;
              buf[idx + 2] = 255;
              buf[idx + 3] = 255;
            }
          }
        }
      }
    }
  };

  paintGlyph(GLYPH_M, 0);
  paintGlyph(GLYPH_W, glyphW + gap);

  // Subtle gold bottom bar accent
  const barY0 = Math.floor(size * 0.77);
  const barY1 = Math.max(barY0 + 1, Math.floor(size * 0.82));
  const barX0 = Math.floor(size * 0.25);
  const barX1 = Math.floor(size * 0.75);
  for (let py = barY0; py < barY1; py++) {
    for (let px = barX0; px < barX1; px++) {
      const idx = (py * size + px) * 4;
      if (buf[idx + 3] > 0) {
        buf[idx] = 251;
        buf[idx + 1] = 191;
        buf[idx + 2] = 36;
        buf[idx + 3] = 255;
      }
    }
  }

  return buf;
}

// Minimal CRC32 for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePNG(size, rgba) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildICO(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const e of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = e.size >= 256 ? 0 : e.size;
    dir[1] = e.size >= 256 ? 0 : e.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(e.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += e.png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

const sizes = [16, 32, 48, 64, 256];
const entries = sizes.map((size) => ({
  size,
  png: encodePNG(size, drawIconRGBA(size)),
}));

const icon256 = entries[entries.length - 1].png;
fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), icon256);
fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), buildICO(entries));
console.log('Generated build/icon.png and build/icon.ico successfully (sizes: ' + sizes.join(', ') + ').');
