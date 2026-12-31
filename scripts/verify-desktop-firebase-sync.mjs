import fs from 'node:fs';
import path from 'node:path';

function readFallbackFirebaseConfig() {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch {
    return {};
  }
}

function cleanEnv(val) {
  return typeof val === 'string' ? val.replace(/[\r\n]+/g, '').trim() : '';
}

const fallback = readFallbackFirebaseConfig();
const desktopClientId = cleanEnv(process.env.GOOGLE_DESKTOP_CLIENT_ID);
const senderId =
  cleanEnv(process.env.VITE_FIREBASE_MESSAGING_SENDER_ID) ||
  cleanEnv(fallback.messagingSenderId);
const projectId =
  cleanEnv(process.env.VITE_FIREBASE_PROJECT_ID) ||
  cleanEnv(fallback.projectId) ||
  'quantrivanphong-2d3d5';

if (!desktopClientId) {
  console.log(
    '[INFO] Chưa có biến môi trường GOOGLE_DESKTOP_CLIENT_ID trong môi trường hiện tại — bỏ qua kiểm tra đối chiếu Client ID ↔ Firebase Project Number.'
  );
  console.log(
    `       (Trên GitHub Actions build .exe, biến này sẽ được đối chiếu với Firebase Project "${projectId}" #${senderId || 'N/A'}).`
  );
  process.exit(0);
}

const prefixMatch = desktopClientId.match(/^(\d+)-/);
const desktopProjectNumber = prefixMatch ? prefixMatch[1] : '';

if (!senderId) {
  console.warn(
    `[WARN] Thiếu VITE_FIREBASE_MESSAGING_SENDER_ID — không thể xác minh GOOGLE_DESKTOP_CLIENT_ID (${desktopClientId}).`
  );
  process.exit(0);
}

if (desktopProjectNumber && desktopProjectNumber === senderId) {
  console.log(
    `\x1b[32m[OK] GOOGLE_DESKTOP_CLIENT_ID thuộc cùng dự án Firebase (${senderId}) — Đồng bộ 100% Web & Desktop!\x1b[0m`
  );
  process.exit(0);
}

console.warn('\x1b[33m========================================================================\x1b[0m');
console.warn(
  `\x1b[33m[CẢNH BÁO] GOOGLE_DESKTOP_CLIENT_ID (#${desktopProjectNumber || 'không rõ'}) KHÁC dự án Firebase (${projectId} / #${senderId})!\x1b[0m`
);
console.warn(
  'Nếu không cấp phép trước, Desktop App sẽ gặp lỗi auth/invalid-credential (audience mismatch).'
);
console.warn('Cách xử lý (chỉ làm 1 lần):');
console.warn(
  `  1. Mở: https://console.firebase.google.com/project/${projectId}/authentication/providers`
);
console.warn('  2. Bấm vào Google -> mở mục "Safelist client IDs from external projects"');
console.warn(`  3. Dán Client ID: ${desktopClientId}`);
console.warn('  4. Bấm Add -> Save');
console.warn('\x1b[33m========================================================================\x1b[0m');
process.exit(0);
