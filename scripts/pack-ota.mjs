import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatWebVersion,
  getUnifiedGitMetadata,
  parseCommitSubject,
} from './git-meta.mjs';

/**
 * Packs the built Vite web bundle (`dist/`) into `ota-dist/my-work-ota-bundle.zip`
 * and generates `ota-dist/ota-manifest.json` using unified Git revision keys
 * (`commitCount`, `commitSha`, `commitTimestamp`, `features[]`).
 */

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OTA_OUT_DIR = path.join(ROOT, 'ota-dist');
const ZIP_FILE_NAME = 'my-work-ota-bundle.zip';
const OTA_TAG = 'ota-latest';

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.error('[pack-ota] Error: dist/index.html not found. Run `npm run build:web` first.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const appVersion = String(pkg.version || '1.0.0').trim();
const minAppVersion = String(
  process.env.OTA_MIN_APP_VERSION || pkg.otaMinAppVersion || appVersion
).trim();

const gitMeta = getUnifiedGitMetadata(ROOT);
const commitCount = gitMeta.commitCount > 0 ? gitMeta.commitCount : 1;
const commitSha = gitMeta.commitSha || 'local';
const commitTimestamp = gitMeta.commitTimestamp;
const otaRepoSlug = gitMeta.otaRepoSlug || 'ckhechag/MY-WORK';

const envChangelog = (process.env.OTA_CHANGELOG || '').trim();
const features = [...gitMeta.features];

// If workflow_dispatch provided a custom changelog message, prepend it as the top feature item
let headline = '';
if (envChangelog) {
  const firstLine = envChangelog.split(/\r?\n/)[0].trim();
  const parsed = parseCommitSubject(firstLine);
  headline = parsed.title;
  if (!features.some((f) => f.sha === commitSha && f.title === parsed.title)) {
    features.unshift({
      sha: commitSha,
      date: new Date(commitTimestamp * 1000).toISOString(),
      title: parsed.title.slice(0, 240),
      category: parsed.category,
    });
  }
} else if (features.length > 0) {
  headline = features[0].title;
} else {
  headline = `Cap nhat tinh nang va toi uu MY WORK Rev #${commitCount}`;
  features.push({
    sha: commitSha,
    date: new Date(commitTimestamp * 1000).toISOString(),
    title: headline,
    category: 'Cải thiện',
  });
}

const changelog = (
  envChangelog ||
  gitMeta.latestSubject ||
  features.map((f) => `- [${f.category}] ${f.title} (${f.sha})`).join('\n')
).slice(0, 4000);

const webVersion = formatWebVersion(appVersion, commitCount, commitSha);

fs.rmSync(OTA_OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OTA_OUT_DIR, { recursive: true });

// Pack dist/ contents directly at zip root so `index.html` is at top level
const zip = new AdmZip();
zip.addLocalFolder(DIST_DIR);

const zipPath = path.join(OTA_OUT_DIR, ZIP_FILE_NAME);
zip.writeZip(zipPath);

const zipBuffer = fs.readFileSync(zipPath);
const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex').toLowerCase();
const sizeBytes = zipBuffer.byteLength;
const releasedAt = new Date().toISOString();
const zipUrl = `https://github.com/${otaRepoSlug}/releases/download/${OTA_TAG}/${ZIP_FILE_NAME}`;

const manifest = {
  appVersion,
  minAppVersion,
  commitCount,
  commitSha,
  commitTimestamp,
  webVersion,
  headline,
  changelog,
  features: features.slice(0, 8),
  zipFileName: ZIP_FILE_NAME,
  zipUrl,
  sha256,
  sizeBytes,
  releasedAt,
};

const manifestPath = path.join(OTA_OUT_DIR, 'ota-manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

const featureBullets = manifest.features.map(
  (f) => `- **${f.category || 'Cập nhật'}**: ${f.title} (\`${f.sha}\`)`
);

const releaseNotesMd = [
  `## MY WORK OTA — ${webVersion}`,
  '',
  `- **Phien ban loi tuong thich toi thieu**: \`v${minAppVersion}\``,
  `- **Revision**: \`#${commitCount}\` (\`${commitSha}\`)`,
  `- **Dung luong goi OTA**: \`${(sizeBytes / (1024 * 1024)).toFixed(2)} MB\``,
  `- **SHA-256**: \`${sha256}\``,
  `- **Phat hanh luc**: \`${releasedAt}\``,
  '',
  '### Danh sach tinh nang & nang cap moi',
  ...featureBullets,
].join('\n');

fs.writeFileSync(path.join(OTA_OUT_DIR, 'release-notes.md'), releaseNotesMd, 'utf-8');

console.log('[pack-ota] Successfully created OTA bundle:');
console.log(`  - File: ${zipPath} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB)`);
console.log(`  - Manifest: ${manifestPath}`);
console.log(`  - Web version: ${webVersion}`);
console.log(`  - Headline: ${headline}`);
console.log(`  - Features: ${manifest.features.length}`);
console.log(`  - SHA-256: ${sha256}`);
console.log(`  - Download URL: ${zipUrl}`);
