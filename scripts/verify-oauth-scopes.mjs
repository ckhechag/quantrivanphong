import fs from 'node:fs';
import path from 'node:path';

/**
 * Automated Zero-Sensitive-Scope Gate for MY WORK (Web/PWA + Rust/Tauri v2).
 *
 * Fails with exit code 1 if any sensitive or restricted Google OAuth scope is
 * found anywhere in src/ or src-tauri/, or if include_granted_scopes is enabled.
 *
 * Permitted scopes:
 *   - openid, email, profile (base sign-in, zero warning)
 *   - https://www.googleapis.com/auth/drive.file (non-sensitive, on-demand only)
 */

const ROOT = process.cwd();
const SCAN_DIRS = ['src', 'src-tauri'];
const ALLOWED_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.rs']);
const IGNORE_DIRS = new Set(['node_modules', 'target', 'dist', '.git']);

const FORBIDDEN_PATTERNS = [
  {
    name: 'Google Calendar OAuth scope (sensitive)',
    regex: /googleapis\.com\/auth\/calendar(?:[.\w-]*)?/gi,
  },
  {
    name: 'Broad or restricted Google Drive OAuth scope',
    regex: /googleapis\.com\/auth\/drive(?!\.file\b)(?:[.\w-]*)?/gi,
  },
  {
    name: 'include_granted_scopes enabled (may pull back old sensitive scopes)',
    regex: /include_granted_scopes["']?\s*[,:=]\s*["']true["']/gi,
  },
];

function walkFiles(dirPath, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, out);
    } else if (ALLOWED_EXTS.has(path.extname(entry.name))) {
      out.push(fullPath);
    }
  }
  return out;
}

function main() {
  const files = SCAN_DIRS.flatMap((dir) => walkFiles(path.join(ROOT, dir)));
  const violations = [];

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      for (const rule of FORBIDDEN_PATTERNS) {
        rule.regex.lastIndex = 0;
        const match = rule.regex.exec(line);
        if (match) {
          violations.push({
            file: rel,
            line: idx + 1,
            rule: rule.name,
            snippet: match[0],
          });
        }
      }
    });
  }

  console.log('=== KIỂM ĐỊNH QUYỀN OAUTH PHI NHẠY CẢM (MY WORK) ===');
  console.log(`Đã quét ${files.length} tệp trong ${SCAN_DIRS.join(', ')}.`);

  if (violations.length > 0) {
    console.error(`\n[FAIL] Phát hiện ${violations.length} vi phạm quyền OAuth nhạy cảm/hạn chế:\n`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} -> "${v.snippet}" (${v.rule})`);
    }
    console.error('\nChỉ cho phép: openid, email, profile và https://www.googleapis.com/auth/drive.file');
    process.exit(1);
  }

  console.log('[PASS] 100% ZERO SENSITIVE SCOPES — không có quyền nhạy cảm hoặc include_granted_scopes=true.');
}

main();
