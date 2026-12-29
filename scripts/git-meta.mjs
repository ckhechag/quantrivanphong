import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Shared Git revision & feature metadata extractor for both
 * `scripts/build-electron.mjs` and `scripts/pack-ota.mjs`.
 * Ensures bundled `.exe` and OTA feature bundles share the exact same
 * commitCount / commitSha / commitTimestamp comparison keys.
 */

const REPO_SLUG_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function runGitSafe(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export function cleanRepoSlug(raw) {
  const cleaned = String(raw || '').replace(/[\r\n]+/g, '').trim();
  return REPO_SLUG_REGEX.test(cleaned) ? cleaned : '';
}

export function resolveSourceRepoSlug(cwd = process.cwd()) {
  const fromEnv = cleanRepoSlug(process.env.GITHUB_REPOSITORY);
  if (fromEnv) return fromEnv;

  try {
    const pkgPath = path.join(cwd, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      const publishList = Array.isArray(pkg?.build?.publish)
        ? pkg.build.publish
        : pkg?.build?.publish
        ? [pkg.build.publish]
        : [];
      const gh = publishList.find((p) => p && p.provider === 'github');
      if (gh?.owner && gh?.repo && !String(gh.owner).startsWith('REPLACE_')) {
        const slug = cleanRepoSlug(`${String(gh.owner).trim()}/${String(gh.repo).trim()}`);
        if (slug) return slug;
      }
      const repoField = pkg?.repository;
      const rawUrl = typeof repoField === 'string' ? repoField : repoField?.url || '';
      const match = String(rawUrl).match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
      if (match?.[1]) {
        const slug = cleanRepoSlug(match[1]);
        if (slug) return slug;
      }
    }
  } catch {
    // ignore unreadable package.json
  }
  return '';
}

export function resolveOtaRepoSlug(cwd = process.cwd()) {
  // Priority 1: Explicit public release repo override (supports private source repo + public OTA repo)
  const releaseRepo = cleanRepoSlug(process.env.OTA_RELEASE_REPO);
  if (releaseRepo) return releaseRepo;
  // Priority 2: GITHUB_REPOSITORY or package.json
  return resolveSourceRepoSlug(cwd);
}

/**
 * Parses conventional commit prefixes (e.g. `feat(task):`, `fix:`, `style:`)
 * into clean Vietnamese feature category & title.
 */
export function parseCommitSubject(rawSubject) {
  const subject = String(rawSubject || '').replace(/\s+/g, ' ').trim();
  if (!subject) {
    return { title: 'Cập nhật cải thiện ứng dụng', category: 'Cải thiện' };
  }

  const convMatch = subject.match(/^([a-zA-Z]+)(?:\([^)]*\))?!?\s*:\s*(.+)$/);
  if (!convMatch) {
    const lower = subject.toLowerCase();
    if (lower.includes('sửa') || lower.includes('lỗi') || lower.includes('fix')) {
      return { title: subject, category: 'Sửa lỗi' };
    }
    if (lower.includes('giao diện') || lower.includes('ui') || lower.includes('nút') || lower.includes('tab')) {
      return { title: subject, category: 'Giao diện' };
    }
    if (lower.includes('thêm') || lower.includes('tính năng') || lower.includes('tích hợp') || lower.includes('xây dựng')) {
      return { title: subject, category: 'Tính năng mới' };
    }
    return { title: subject, category: 'Cải thiện' };
  }

  const type = convMatch[1].toLowerCase();
  const body = convMatch[2].trim();
  const normalizedTitle = body ? body.charAt(0).toUpperCase() + body.slice(1) : subject;

  if (type === 'feat' || type === 'feature') {
    return { title: normalizedTitle, category: 'Tính năng mới' };
  }
  if (type === 'fix' || type === 'hotfix' || type === 'bugfix') {
    return { title: normalizedTitle, category: 'Sửa lỗi' };
  }
  if (type === 'style' || type === 'ui' || type === 'ux' || type === 'design') {
    return { title: normalizedTitle, category: 'Giao diện' };
  }
  return { title: normalizedTitle, category: 'Cải thiện' };
}

export function extractGitFeatures(cwd = process.cwd(), limit = 8) {
  const raw = runGitSafe(cwd, ['log', `-n`, String(limit), '--pretty=format:%h||%cI||%s']);
  if (!raw) return [];

  const features = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('||');
    if (parts.length < 3) continue;
    const sha = parts[0].trim().slice(0, 7);
    const date = parts[1].trim();
    const subject = parts.slice(2).join('||').trim();

    // Skip noisy merge/automated release bump commits
    if (/^merge (pull request|branch)/i.test(subject)) continue;

    const { title, category } = parseCommitSubject(subject);
    features.push({
      sha,
      date,
      title: title.slice(0, 240),
      category,
    });
  }
  return features;
}

export function formatWebVersion(appVersion, commitCount, commitSha) {
  const cleanVer = String(appVersion || '1.0.0').replace(/^v/i, '');
  if (commitCount > 0 && commitSha) {
    return `v${cleanVer} · Rev #${commitCount} (${commitSha})`;
  }
  if (commitCount > 0) {
    return `v${cleanVer} · Rev #${commitCount}`;
  }
  if (commitSha) {
    return `v${cleanVer} (${commitSha})`;
  }
  return `v${cleanVer} (Gốc)`;
}

export function getUnifiedGitMetadata(cwd = process.cwd()) {
  const envCount = Number(process.env.OTA_COMMIT_COUNT || 0);
  const gitCount = Number(runGitSafe(cwd, ['rev-list', '--count', 'HEAD']) || 0);
  const commitCount =
    Number.isFinite(envCount) && envCount > 0
      ? Math.floor(envCount)
      : Number.isFinite(gitCount) && gitCount > 0
      ? Math.floor(gitCount)
      : 0;

  const envSha = String(process.env.OTA_COMMIT_SHA || process.env.GITHUB_SHA || '').trim();
  const gitSha = runGitSafe(cwd, ['rev-parse', '--short=7', 'HEAD']);
  const commitSha = (envSha ? envSha.slice(0, 7) : gitSha ? gitSha.slice(0, 7) : '').trim();

  const envTs = Number(process.env.OTA_COMMIT_TIMESTAMP || 0);
  const gitTs = Number(runGitSafe(cwd, ['show', '-s', '--format=%ct', 'HEAD']) || 0);
  const commitTimestamp =
    Number.isFinite(envTs) && envTs > 0
      ? Math.floor(envTs)
      : Number.isFinite(gitTs) && gitTs > 0
      ? Math.floor(gitTs)
      : Math.floor(Date.now() / 1000);

  const features = extractGitFeatures(cwd, 8);
  const latestSubject = runGitSafe(cwd, ['log', '-1', '--pretty=%B']);
  const otaRepoSlug = resolveOtaRepoSlug(cwd);
  const sourceRepoSlug = resolveSourceRepoSlug(cwd);

  return {
    commitCount,
    commitSha,
    commitTimestamp,
    features,
    latestSubject,
    otaRepoSlug,
    sourceRepoSlug,
  };
}
