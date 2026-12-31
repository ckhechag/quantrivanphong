import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const rulesPath = path.resolve(root, 'firestore.rules');
const tsPath = path.resolve(root, 'src/constants/firestoreRules.ts');

if (!fs.existsSync(rulesPath)) {
  console.error('[FAIL] Missing /firestore.rules file.');
  process.exit(1);
}
if (!fs.existsSync(tsPath)) {
  console.error('[FAIL] Missing /src/constants/firestoreRules.ts file.');
  process.exit(1);
}

const rulesText = fs.readFileSync(rulesPath, 'utf8');
const tsText = fs.readFileSync(tsPath, 'utf8');

const match = tsText.match(/export const STANDARD_FIRESTORE_RULES = ("(?:\\.|[^"\\])*");/);
if (!match) {
  console.error('[FAIL] Could not parse STANDARD_FIRESTORE_RULES string literal in firestoreRules.ts.');
  process.exit(1);
}

let embeddedRules = '';
try {
  embeddedRules = JSON.parse(match[1]);
} catch (err) {
  console.error('[FAIL] Failed to decode STANDARD_FIRESTORE_RULES literal:', err.message);
  process.exit(1);
}

if (rulesText !== embeddedRules) {
  console.error('[FAIL] /firestore.rules and STANDARD_FIRESTORE_RULES in src/constants/firestoreRules.ts do NOT match byte-for-byte!');
  process.exit(1);
}

const requiredCollections = [
  'revoked_admins',
  'kpi_accounts',
  'kpi_assignments',
  'kpi_notifications',
  'tasks',
  'official_documents',
  'user_activities',
];
for (const col of requiredCollections) {
  if (!rulesText.includes(`match /${col}/`)) {
    console.error(`[FAIL] firestore.rules missing match rule for collection "${col}".`);
    process.exit(1);
  }
}

if (!rulesText.includes(".get('")) {
  console.error('[FAIL] firestore.rules must use crash-safe .get(field, default) lookups.');
  process.exit(1);
}

console.log(
  `[OK] firestore.rules matches STANDARD_FIRESTORE_RULES byte-for-byte (${rulesText.length} bytes, ${requiredCollections.length} collections verified).`
);
