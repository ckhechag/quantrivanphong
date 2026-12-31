import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * Generates the official MY WORK Windows/Web/Tauri v2 icon suite from
 * build/logo-source.* (or falls back to existing public/logo.png).
 *
 * Priority source lookup:
 *   build/logo-source.{png,jpg,jpeg,webp} -> public/logo.png -> scripts/generate-icon.mjs
 *
 * Outputs:
 *   - build/icon.png               (512x512 RGBA squircle)
 *   - build/tray-icon.png          (64x64 RGBA squircle)
 *   - public/logo.png              (256x256 RGBA squircle)
 *   - build/icon.ico               (7 sizes: 16..256 PNG-in-ICO)
 *   - public/favicon.ico           (7 sizes: 16..256 PNG-in-ICO)
 *   - src-tauri/icons/icon.ico     (7 sizes: 16..256 PNG-in-ICO)
 *   - src-tauri/icons/icon.png     (512x512 RGBA)
 *   - src-tauri/icons/32x32.png    (32x32 RGBA)
 *   - src-tauri/icons/128x128.png  (128x128 RGBA)
 *   - src-tauri/icons/128x128@2x.png (256x256 RGBA)
 *   - public/icons/icon-192.png        (192x192 RGBA rounded white bg)
 *   - public/icons/icon-512.png        (512x512 RGBA rounded white bg)
 *   - public/icons/icon-maskable-512.png (512x512 full-bleed #FFFFFF, logo scaled to 78% safe zone)
 *   - public/icons/apple-touch-icon.png  (180x180 solid #FFFFFF)
 */

const ROOT = process.cwd();
const BUILD_DIR = path.join(ROOT, 'build');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PUBLIC_ICONS_DIR = path.join(PUBLIC_DIR, 'icons');
const TAURI_ICONS_DIR = path.join(ROOT, 'src-tauri', 'icons');

const SOURCE_CANDIDATES = [
  'build/logo-source.png',
  'build/logo-source.jpg',
  'build/logo-source.jpeg',
  'build/logo-source.webp',
  'public/logo.png',
];

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const MASTER_SIZE = 512;
const PADDING_RATIO = 0.04;
const SQUIRCLE_RADIUS_RATIO = 0.18;

const OUT_ICON_PNG = path.join(BUILD_DIR, 'icon.png');
const OUT_TRAY_PNG = path.join(BUILD_DIR, 'tray-icon.png');
const OUT_PUBLIC_LOGO = path.join(PUBLIC_DIR, 'logo.png');
const OUT_ICON_ICO = path.join(BUILD_DIR, 'icon.ico');
const OUT_FAVICON_ICO = path.join(PUBLIC_DIR, 'favicon.ico');

const OUT_TAURI_ICO = path.join(TAURI_ICONS_DIR, 'icon.ico');
const OUT_TAURI_PNG = path.join(TAURI_ICONS_DIR, 'icon.png');
const OUT_TAURI_32 = path.join(TAURI_ICONS_DIR, '32x32.png');
const OUT_TAURI_128 = path.join(TAURI_ICONS_DIR, '128x128.png');
const OUT_TAURI_256 = path.join(TAURI_ICONS_DIR, '128x128@2x.png');

const OUT_PWA_192 = path.join(PUBLIC_ICONS_DIR, 'icon-192.png');
const OUT_PWA_512 = path.join(PUBLIC_ICONS_DIR, 'icon-512.png');
const OUT_PWA_MASKABLE_512 = path.join(PUBLIC_ICONS_DIR, 'icon-maskable-512.png');
const OUT_APPLE_TOUCH = path.join(PUBLIC_ICONS_DIR, 'apple-touch-icon.png');

const LEGACY_GENERATOR = path.join(ROOT, 'scripts', 'generate-icon.mjs');

function findLogoSource() {
  for (const rel of SOURCE_CANDIDATES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).size > 0) {
      return { rel, abs };
    }
  }
  return null;
}

function packPngBuffersToIco(entries) {
  const count = entries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirBuffers = [];
  const imageBuffers = [];

  for (const { size, buffer } of entries) {
    const entry = Buffer.alloc(dirEntrySize);
    const dim = size >= 256 ? 0 : size;
    entry.writeUInt8(dim, 0);
    entry.writeUInt8(dim, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);

    offset += buffer.length;
    dirBuffers.push(entry);
    imageBuffers.push(buffer);
  }

  return Buffer.concat([header, ...dirBuffers, ...imageBuffers]);
}

function validateIcoFile(filePath, minBytes = 5120, expectedSizes = ICO_SIZES) {
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'missing' };
  const buf = fs.readFileSync(filePath);
  if (buf.length < Math.max(22, minBytes)) {
    return { ok: false, reason: `size too small (${buf.length} bytes)` };
  }
  if (buf[0] !== 0x00 || buf[1] !== 0x00 || buf[2] !== 0x01 || buf[3] !== 0x00) {
    return { ok: false, reason: 'invalid ICONDIR magic header' };
  }
  const count = buf.readUInt16LE(4);
  if (count < 1 || buf.length < 6 + count * 16) {
    return { ok: false, reason: `invalid entry count (${count})` };
  }
  const foundSizes = new Set();
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    const w = buf[base] === 0 ? 256 : buf[base];
    const h = buf[base + 1] === 0 ? 256 : buf[base + 1];
    const size = buf.readUInt32LE(base + 8);
    const offset = buf.readUInt32LE(base + 12);
    if (size === 0 || offset + size > buf.length) {
      return { ok: false, reason: `corrupt entry #${i}` };
    }
    if (w === h) foundSizes.add(w);
  }
  if (expectedSizes) {
    for (const req of expectedSizes) {
      if (!foundSizes.has(req)) {
        return { ok: false, reason: `missing required size ${req}x${req}` };
      }
    }
  }
  return { ok: true, bytes: buf.length, count };
}

function createSquircleMaskSvg(size, radiusRatio) {
  const r = Math.round(size * radiusRatio);
  return Buffer.from(
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="0" y="0" width="${size}" height="${size}" rx="${r}" ry="${r}" fill="#FFFFFF"/>` +
      `</svg>`
  );
}

async function generateFromLogoSource(source) {
  let sharp;
  try {
    const sharpModule = await import('sharp');
    sharp = sharpModule.default || sharpModule;
  } catch (err) {
    console.warn(
      '[ensure-icon] Không thể nạp sharp — giữ nguyên các bộ icon hiện có để không gián đoạn build:',
      err instanceof Error ? err.message : err
    );
    await ensurePwaIconsFallback();
    return;
  }

  // Read full source into memory first so overwriting public/logo.png is safe
  const sourceBuf = fs.readFileSync(source.abs);
  const isAlreadyPublicLogo = path.resolve(source.abs) === path.resolve(OUT_PUBLIC_LOGO);

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_ICONS_DIR, { recursive: true });
  fs.mkdirSync(TAURI_ICONS_DIR, { recursive: true });

  const pad = Math.round(MASTER_SIZE * PADDING_RATIO);
  const innerSize = MASTER_SIZE - pad * 2;

  const containedInner = await sharp(sourceBuf)
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
      kernel: sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();

  const squareWhite = await sharp({
    create: {
      width: MASTER_SIZE,
      height: MASTER_SIZE,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: containedInner, top: pad, left: pad }])
    .png()
    .toBuffer();

  const maskSvg = createSquircleMaskSvg(MASTER_SIZE, SQUIRCLE_RADIUS_RATIO);
  const masterBuffer = await sharp(squareWhite)
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .ensureAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();

  const buf32 = await sharp(masterBuffer)
    .resize(32, 32, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const buf64 = await sharp(masterBuffer)
    .resize(64, 64, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const buf128 = await sharp(masterBuffer)
    .resize(128, 128, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const buf256 = await sharp(masterBuffer)
    .resize(256, 256, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();

  fs.writeFileSync(OUT_ICON_PNG, masterBuffer);
  fs.writeFileSync(OUT_TRAY_PNG, buf64);

  // Preserve original public/logo.png if it was the source to avoid quality degradation across repeated builds
  if (!isAlreadyPublicLogo) {
    fs.writeFileSync(OUT_PUBLIC_LOGO, buf256);
  }

  fs.writeFileSync(OUT_TAURI_PNG, masterBuffer);
  fs.writeFileSync(OUT_TAURI_32, buf32);
  fs.writeFileSync(OUT_TAURI_128, buf128);
  fs.writeFileSync(OUT_TAURI_256, buf256);

  const icoEntries = [];
  for (const size of ICO_SIZES) {
    const buf =
      size === 256
        ? buf256
        : size === 128
        ? buf128
        : size === 64
        ? buf64
        : size === 32
        ? buf32
        : await sharp(masterBuffer)
            .resize(size, size, { kernel: sharp.kernel.lanczos3 })
            .png({ compressionLevel: 9 })
            .toBuffer();
    icoEntries.push({ size, buffer: buf });
  }

  const icoBuffer = packPngBuffersToIco(icoEntries);
  fs.writeFileSync(OUT_ICON_ICO, icoBuffer);
  fs.writeFileSync(OUT_FAVICON_ICO, icoBuffer);
  fs.writeFileSync(OUT_TAURI_ICO, icoBuffer);

  const check = validateIcoFile(OUT_TAURI_ICO, 5120, ICO_SIZES);
  if (!check.ok) {
    throw new Error(`Xác thực src-tauri/icons/icon.ico thất bại: ${check.reason}`);
  }

  // PWA icons (192x192 rounded, 512x512 rounded, 512x512 maskable safe-zone 78%, 180x180 solid apple-touch-icon)
  const pwa192Buf = await sharp(masterBuffer)
    .resize(192, 192, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();

  const maskableInnerSize = Math.round(MASTER_SIZE * 0.78);
  const maskableOffset = Math.round((MASTER_SIZE - maskableInnerSize) / 2);
  const maskableInnerBuf = await sharp(sourceBuf)
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize(maskableInnerSize, maskableInnerSize, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
      kernel: sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();
  const pwaMaskable512Buf = await sharp({
    create: {
      width: MASTER_SIZE,
      height: MASTER_SIZE,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: maskableInnerBuf, top: maskableOffset, left: maskableOffset }])
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .png({ compressionLevel: 9 })
    .toBuffer();

  const appleSize = 180;
  const applePad = Math.round(appleSize * 0.08);
  const appleInnerSize = appleSize - applePad * 2;
  const appleInnerBuf = await sharp(sourceBuf)
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize(appleInnerSize, appleInnerSize, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
      kernel: sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();
  const appleTouchBuf = await sharp({
    create: {
      width: appleSize,
      height: appleSize,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: appleInnerBuf, top: applePad, left: applePad }])
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .png({ compressionLevel: 9 })
    .toBuffer();

  fs.writeFileSync(OUT_PWA_192, pwa192Buf);
  fs.writeFileSync(OUT_PWA_512, masterBuffer);
  fs.writeFileSync(OUT_PWA_MASKABLE_512, pwaMaskable512Buf);
  fs.writeFileSync(OUT_APPLE_TOUCH, appleTouchBuf);

  console.log(`Đã sinh bộ icon MY WORK (Web + PWA + Tauri v2) từ ${source.rel}`);
  console.log(`  - src-tauri/icons/icon.ico (${check.bytes} bytes, ${check.count} kích thước)`);
  console.log(`  - src-tauri/icons/icon.png (512x512, ${masterBuffer.length} bytes)`);
  console.log(`  - src-tauri/icons/32x32.png / 128x128.png / 128x128@2x.png`);
  console.log(`  - public/icons/icon-192.png (${pwa192Buf.length} bytes), icon-512.png (${masterBuffer.length} bytes)`);
  console.log(`  - public/icons/icon-maskable-512.png (${pwaMaskable512Buf.length} bytes), apple-touch-icon.png (${appleTouchBuf.length} bytes)`);
  console.log(`  - build/icon.ico, build/icon.png, build/tray-icon.png, public/favicon.ico`);
}

async function ensurePwaIconsFallback() {
  fs.mkdirSync(PUBLIC_ICONS_DIR, { recursive: true });
  const fallbackSrc = fs.existsSync(OUT_ICON_PNG)
    ? OUT_ICON_PNG
    : fs.existsSync(OUT_PUBLIC_LOGO)
    ? OUT_PUBLIC_LOGO
    : null;
  if (!fallbackSrc) return;
  for (const outPath of [OUT_PWA_192, OUT_PWA_512, OUT_PWA_MASKABLE_512, OUT_APPLE_TOUCH]) {
    if (!fs.existsSync(outPath)) {
      fs.copyFileSync(fallbackSrc, outPath);
    }
  }
}

async function runFallbackIfNeeded() {
  fs.mkdirSync(TAURI_ICONS_DIR, { recursive: true });
  const icoCheck = validateIcoFile(OUT_ICON_ICO, 1000, [256]);
  if (!icoCheck.ok || !fs.existsSync(OUT_ICON_PNG)) {
    console.log('Không tìm thấy logo nguồn -> sinh icon dự phòng qua scripts/generate-icon.mjs...');
    execFileSync(process.execPath, [LEGACY_GENERATOR], { stdio: 'inherit', cwd: ROOT });
  }
  if (fs.existsSync(OUT_ICON_ICO)) {
    fs.copyFileSync(OUT_ICON_ICO, OUT_TAURI_ICO);
    fs.copyFileSync(OUT_ICON_ICO, OUT_FAVICON_ICO);
  }
  if (fs.existsSync(OUT_ICON_PNG)) {
    fs.copyFileSync(OUT_ICON_PNG, OUT_TAURI_PNG);
    fs.copyFileSync(OUT_ICON_PNG, OUT_TAURI_32);
    fs.copyFileSync(OUT_ICON_PNG, OUT_TAURI_128);
    fs.copyFileSync(OUT_ICON_PNG, OUT_TAURI_256);
    if (!fs.existsSync(OUT_TRAY_PNG)) fs.copyFileSync(OUT_ICON_PNG, OUT_TRAY_PNG);
    if (!fs.existsSync(OUT_PUBLIC_LOGO)) fs.copyFileSync(OUT_ICON_PNG, OUT_PUBLIC_LOGO);
  }
  await ensurePwaIconsFallback();
}

async function main() {
  const source = findLogoSource();
  if (source) {
    await generateFromLogoSource(source);
  } else {
    await runFallbackIfNeeded();
  }
}

main().catch((err) => {
  console.error('[ensure-icon] Lỗi:', err instanceof Error ? err.message : err);
  process.exit(1);
});
