import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Guard the vendored copies of the frozen `@evidence-dev` packages.
 *
 * Every `@evidence-dev` package stopped publishing to npm on 2026-02-06.
 * `@evidence-dev/evidence@40.1.8` is the last release there will ever be: the
 * upstream project moved to Evidence Core, which is a different architecture
 * (live queries, Docker, no static build) and is deliberately NOT a migration
 * target for this repo — see `evidence-platform-reassessment.md`.
 *
 * So this repo depends, permanently, on 13 packages that nobody maintains and
 * that no newer version can replace. If any of them is ever unpublished, or
 * npm becomes unavailable, `npm ci` can no longer reconstruct the build. The
 * mitigation is `vendor/evidence-dev/` — the exact tarballs named by
 * `package-lock.json`, byte-identical to what npm served, 8.2 MB in total.
 *
 * To restore from them, use `scripts/restore-vendored-evidence.sh` — it runs
 * from any working directory and refuses to `npm ci` on the wrong Node major.
 * By hand, from the repo root (no registry involved for these packages,
 * because npm resolves cache entries by integrity hash):
 *
 *     npm cache add vendor/evidence-dev/*.tgz
 *     npm ci
 *
 * This validator asserts the vendored set still matches the lockfile, so a
 * dependency bump cannot silently leave the recovery kit stale — which would
 * be worse than having none, since it would look like insurance and not be.
 *
 * It verifies bytes, not just filenames: each tarball is hashed and compared
 * against the `integrity` field in `package-lock.json`. It has no npm
 * dependencies and needs no `node_modules`, so it can run before install.
 *
 * It never deletes anything. Orphans are reported as warnings for a human to
 * act on. Run via `npm run validate:vendor`.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const lockPath = path.join(repoRoot, 'package-lock.json');
const vendorDir = path.join(repoRoot, 'vendor', 'evidence-dev');

const problems = [];
const warnings = [];

if (!existsSync(lockPath)) {
  console.error('FAIL: package-lock.json not found at repo root.');
  process.exit(1);
}

const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

/**
 * Collect the distinct @evidence-dev packages the lockfile resolves from the
 * registry. Lockfile v3 keys are paths, so a nested dedupe entry looks like
 * `node_modules/@evidence-dev/sdk/node_modules/vitest` — the package name is
 * whatever follows the LAST `node_modules/`, which is how `vitest` is kept out
 * of this set even though it sits under an @evidence-dev path.
 */
const expected = new Map();
for (const [key, entry] of Object.entries(lock.packages ?? {})) {
  if (!entry?.resolved || !entry?.integrity) continue;
  const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
  if (!name.startsWith('@evidence-dev/')) continue;
  const short = name.slice('@evidence-dev/'.length);
  expected.set(`${short}-${entry.version}.tgz`, { name, version: entry.version, integrity: entry.integrity });
}

if (expected.size === 0) {
  console.error('FAIL: no @evidence-dev packages found in package-lock.json. Has the dependency set changed?');
  process.exit(1);
}

if (!existsSync(vendorDir)) {
  console.error(`FAIL: ${path.relative(repoRoot, vendorDir)} is missing, but the lockfile names ${expected.size} frozen @evidence-dev packages.`);
  console.error('       Recreate it, or drop this validator if the dependency is genuinely gone.');
  process.exit(1);
}

for (const [filename, { name, version, integrity }] of [...expected].sort()) {
  const file = path.join(vendorDir, filename);
  if (!existsSync(file)) {
    problems.push(`missing tarball for ${name}@${version} (expected vendor/evidence-dev/${filename})`);
    continue;
  }
  const [algorithm, encoded] = integrity.split('-', 2);
  const actual = createHash(algorithm).update(readFileSync(file)).digest('base64');
  if (actual !== encoded) {
    problems.push(`integrity mismatch for ${name}@${version} — vendor/evidence-dev/${filename} is not the tarball the lockfile names`);
  }
}

const onDisk = readdirSync(vendorDir).filter((f) => f.endsWith('.tgz'));
for (const f of onDisk) {
  if (!expected.has(f)) warnings.push(`vendor/evidence-dev/${f} is not referenced by package-lock.json (stale after a version change?)`);
}

for (const w of warnings) console.warn(`warn: ${w}`);

if (problems.length > 0) {
  console.error(`\nFAIL: the vendored Evidence recovery kit does not match package-lock.json (${problems.length} problem(s)):`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error('\nRefresh it by re-downloading the `resolved` URLs in package-lock.json into vendor/evidence-dev/.');
  process.exit(1);
}

console.log(`ok: ${expected.size} vendored @evidence-dev tarballs match package-lock.json byte-for-byte.`);
if (warnings.length > 0) console.log(`   (${warnings.length} unreferenced file(s) noted above — nothing was deleted.)`);
