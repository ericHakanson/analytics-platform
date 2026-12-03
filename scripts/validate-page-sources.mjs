/**
 * FOR-1776 — the page gate that does not need the warehouse.
 *
 * `ci.yml` has never compiled a page. `evidence build` runs `evidence sources`
 * first, which queries Cloud SQL, so the only thing that exercises page
 * templating is the nightly `daily-refresh` run. A broken page therefore
 * reaches `main` green and fails hours later as a deploy failure instead of a
 * review failure. Granting the `pull_request` workflow warehouse access to
 * typecheck markdown is the wrong trade — on a `pull_request` trigger that is
 * the shape that leaks credentials to fork PRs.
 *
 * This is the cheap half: three assertions that need nothing but files already
 * in the repo.
 *
 *   1. SOURCE REFERENCES. Every ```sql block in pages/ names a source that
 *      exists on disk. Catches a renamed or deleted source, and the class of
 *      typo that `evidence build` would catch and nothing else does.
 *   2. COMPONENTS. Every component a page uses is one the installed
 *      @evidence-dev/core-components actually exports. Catches the `$lib`
 *      class of error — a component copied from the public docs that the
 *      frozen v40 toolchain does not have.
 *   3. GRANT SURFACE. Every table a warehouse source reads appears on the
 *      declared grant list in contracts/warehouse/granted-tables.txt.
 *
 * ── Why assertion 3 exists, and what it is worth ───────────────────────────
 *
 * On 2026-12-03 `campaign_snapshot_live.sql` merged in #13 reading
 * `property_source_links`, the only table in the repo's queries that
 * `signals_dashboard_reader` did not hold. `evidence sources --strict` exits
 * non-zero on any source error, and `daily-refresh.yml` runs sources → build →
 * deploy as three unguarded sequential steps, so that one table would have
 * aborted the whole nightly deploy and left /signals-overview serving the
 * previous snapshot for a day. It was caught by reading a runbook paragraph,
 * hours after the merge.
 *
 * This assertion would have failed the pull request instead: the SQL names a
 * table, the table is not on the list, the check goes red, and the grant is
 * requested before the merge rather than after the deploy dies.
 *
 * IT IS A COMPARISON BETWEEN TWO TEXT FILES. It asks Postgres nothing. So it
 * catches "the query reads something nobody declared" and CANNOT catch "the
 * declaration is a lie" — a table listed as granted that the role does not
 * really hold passes this check and fails the nightly run exactly as before.
 * That asymmetry is the point, not a defect: the direction it does catch is
 * the one that a pull request can introduce, and the other direction needs a
 * credential this workflow must not have. The declaration file carries its own
 * provenance and says the same thing in its header.
 *
 * ── Fail closed, in one direction, deliberately ────────────────────────────
 *
 * Everything this script cannot parse is an ERROR, never a skip:
 *
 *   * A `from` or `join` followed by something the scanner does not recognise
 *     fails the file rather than being passed over. A skipped clause is a
 *     table silently exempted from assertion 3, which is the one sentence this
 *     script must never say by accident.
 *   * A CTE list it cannot walk fails the file. Getting the CTE set WRONG IS
 *     LOOSENING — every name in it is a name excluded from the grant check —
 *     so the state machine refuses rather than guesses.
 *   * Zero pages, zero sources, an empty grant list, or an unreadable
 *     component surface all fail. "Scanned nothing" must not read as "found
 *     nothing wrong"; this repo already refuses that conflation in
 *     validate-publishing-contracts.mjs and the conductor's
 *     assessEffectSurface, and it is the same mistake.
 *
 * ── What it does NOT do ───────────────────────────────────────────────────
 *
 * It is not `evidence build`. It does not check columns, props, formats, SQL
 * validity, or whether a referenced column exists in the source's output. A
 * page can pass all three assertions and still fail to compile.
 *
 * ASSERTION 2 CHECKS EXISTENCE, NOT SHAPE, and the difference has a name in
 * this repo. The installed `PointMap` exports `lat` and `long`; the public
 * Evidence docs say `lng` (architecture doc §8.6). A page writing `lng=` names
 * a component that genuinely exists, passes this check, and fails to render.
 * So "components validated" means the NAME resolves against the installed
 * package — nothing about the props handed to it. Read it as exactly that. Option 2 in
 * FOR-1776 — `evidence build` against a fixture warehouse seeded from the
 * `recently-sold-real-estate` migrations — is the check that would close that,
 * and it is deliberately not this.
 *
 * ── A warning for whoever writes the OTHER half ───────────────────────────
 *
 * The direction this cannot check — is each declared relation really granted —
 * needs a credential and therefore a different workflow, not this one. When it
 * is written, it must NOT filter `pg_class.relkind = 'r'`. A grant can be on a
 * view, and in this database the relation that distinguishes the two reader
 * roles (`recent_sold_v2`) is relkind 'v' despite every document in these
 * repos calling it a table. A check that looked only at ordinary tables would
 * silently skip exactly that one. Nothing in THIS script is affected: it never
 * queries Postgres, and a view and a table are both just names to it.
 *
 * ── How the assertions were shown to fire ─────────────────────────────────
 *
 * A check that passes on a clean tree has proved nothing. On 2026-12-03 this
 * script was mutation-checked: 13 defects introduced one at a time, each
 * required to fail the run AND to name the expected reason, so that a mutation
 * caught by accident did not count. The set included FOR-1781 reconstructed
 * (remove `property_source_links` from the list and the check names it), a
 * source newly reading an undeclared table, an undeclared table reachable only
 * through a join, a schema-qualified one, a page naming a missing source or a
 * missing source directory, an unnamed sql fence, a component the pinned
 * toolchain lacks, and each fail-closed branch.
 *
 * Alongside them 6 CONTROLS had to stay silent, which is the half that proves
 * the check is not simply always red: an undeclared table named only in a
 * comment, one named only inside a string literal, a CTE whose name collides
 * with an undeclared table, a tableless subquery, a set-returning function,
 * and the duckdb source's `read_csv_auto`. One real defect surfaced from this
 * — the quoted-identifier guard sat after the identifier match, where `"` can
 * never reach it, so it was unreachable and the clause fell through to the
 * generic refusal. It now sits before the match.
 *
 * The harness was session-local (it mutates tracked files in place and
 * restores them, which is not a thing to leave in a repo). If a standing test
 * is wanted, it should build copies in a temp tree instead.
 *
 * It also does not check components the repo provides itself under
 * components/: those are accepted by basename, without verifying the page
 * imports them. A local component used without an import fails `evidence
 * build` and passes here.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const repoRoot = process.cwd();
const pagesRoot = path.join(repoRoot, 'pages');
const sourcesRoot = path.join(repoRoot, 'sources');
const componentsRoot = path.join(repoRoot, 'components');
const grantListPath = path.join(repoRoot, 'contracts', 'warehouse', 'granted-tables.txt');
const coreComponentsRoot = path.join(
  repoRoot,
  'node_modules',
  '@evidence-dev',
  'core-components'
);

/** Connection types whose sources read real warehouse tables. */
const WAREHOUSE_TYPES = new Set(['postgres']);

/**
 * Lowercase HTML/SVG element names are never Evidence components, and Svelte's
 * own special elements are not either. Only capitalised tags are checked, so
 * this list only needs the capitalised things Svelte itself provides.
 */
const SVELTE_SPECIAL_TAGS = new Set([
  'svelte:head',
  'svelte:body',
  'svelte:window',
  'svelte:document',
  'svelte:element',
  'svelte:component',
  'svelte:self',
  'svelte:fragment',
  'svelte:options',
  'svelte:boundary'
]);

const errors = [];
const notes = [];

function fail(where, message) {
  errors.push(`${where}: ${message}`);
}

// ───────────────────────── file walking ─────────────────────────

async function walkFiles(root, predicate) {
  const out = [];
  async function rec(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await rec(full);
      else if (predicate(e.name)) out.push(full);
    }
  }
  await rec(root);
  return out.sort();
}

async function isFile(p) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

// ──────────────────── component export surface ────────────────────

/**
 * Resolve an extension-less specifier the way the bundler does.
 *
 * core-components' dist uses directory imports (`export * from './accordion'`)
 * that plain Node refuses, which is why this is a static scan and not an
 * `import()`.
 */
async function resolveSpecifier(spec, fromDir) {
  const base = path.resolve(fromDir, spec);
  for (const candidate of [base, `${base}.js`, path.join(base, 'index.js')]) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

/**
 * Every name core-components re-exports from its entry point.
 *
 * Evidence's preprocessor injects these into every page as globals, so this
 * export surface — not the public documentation, which describes a much newer
 * release — is the set of components a page here may use.
 */
async function readComponentSurface() {
  const entry = path.join(coreComponentsRoot, 'dist', 'index.js');
  if (!(await isFile(entry))) {
    fail(
      'components',
      `cannot read ${path.relative(repoRoot, entry)} — run \`npm ci\` before this check. ` +
        'Refusing to validate components against an unknown surface'
    );
    return null;
  }

  const names = new Set();
  const visited = new Set();
  let unresolved = 0;

  async function visit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      unresolved += 1;
      return;
    }
    const dir = path.dirname(file);

    for (const m of text.matchAll(/export\s+\*\s+from\s+['"]([^'"]+)['"]/g)) {
      const target = await resolveSpecifier(m[1], dir);
      if (target) await visit(target);
      else unresolved += 1;
    }
    for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(',')) {
        const bits = part.trim().split(/\s+as\s+/);
        const name = (bits[bits.length - 1] ?? '').trim();
        if (/^[A-Z][A-Za-z0-9_]*$/.test(name)) names.add(name);
      }
    }
  }

  await visit(entry);

  if (unresolved > 0) {
    fail(
      'components',
      `${unresolved} re-export(s) in core-components could not be followed, so the component ` +
        'surface is incomplete. Refusing to validate against a partial list'
    );
    return null;
  }
  if (names.size === 0) {
    fail('components', 'resolved the core-components entry point but found no exported names');
    return null;
  }
  return names;
}

// ───────────────────────── SQL scanning ─────────────────────────

/**
 * Strip comments and string literals, preserving length-neutral structure.
 *
 * Replaced with spaces rather than removed so that reported offsets still line
 * up with the original text when a construct is refused.
 */
function blankCommentsAndStrings(sql) {
  const out = sql.split('');
  let i = 0;
  const n = sql.length;
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  while (i < n) {
    const two = sql.slice(i, i + 2);
    if (two === '--') {
      let j = sql.indexOf('\n', i);
      if (j === -1) j = n;
      blank(i, j);
      i = j;
      continue;
    }
    if (two === '/*') {
      const j = sql.indexOf('*/', i + 2);
      const end = j === -1 ? n : j + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") j += 2;
          else {
            j += 1;
            break;
          }
        } else j += 1;
      }
      blank(i, j);
      i = j;
      continue;
    }
    i += 1;
  }
  return out.join('');
}

const IDENT = /^[a-z_][a-z0-9_$]*/;

/** Index of the next non-whitespace character at or after `i`. */
function skipSpace(text, i) {
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

/**
 * Names bound by the statement's top-level CTE list.
 *
 * Walks the `with a as (...), b as (...)` list with a paren counter rather
 * than matching `name as (` anywhere, because a loose match also catches
 * `window w as (...)` and `filter (where ...)`-adjacent shapes, and every
 * false CTE name is a table quietly exempted from the grant assertion.
 *
 * Returns null if the list cannot be walked, which fails the file.
 */
function collectCteNames(sql, where) {
  const names = new Set();
  // The `with` that opens the statement: the first one at paren depth 0.
  let depth = 0;
  let withAt = -1;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (
      depth === 0 &&
      (c === 'w' || c === 'W') &&
      /^with\b/i.test(sql.slice(i, i + 5)) &&
      (i === 0 || !/[a-z0-9_$]/i.test(sql[i - 1]))
    ) {
      withAt = i;
      break;
    }
  }
  if (withAt === -1) return names; // no CTEs at all

  let i = skipSpace(sql, withAt + 4);
  if (/^recursive\b/i.test(sql.slice(i))) i = skipSpace(sql, i + 'recursive'.length);

  for (;;) {
    const rest = sql.slice(i);
    const m = IDENT.exec(rest.toLowerCase());
    if (!m) {
      fail(where, `could not read a CTE name at offset ${i} of the stripped SQL`);
      return null;
    }
    const name = m[0];
    i = skipSpace(sql, i + name.length);

    // An optional column list: `name (a, b) as (`
    if (sql[i] === '(') {
      let d = 0;
      do {
        if (sql[i] === '(') d += 1;
        else if (sql[i] === ')') d -= 1;
        i += 1;
      } while (i < sql.length && d > 0);
      i = skipSpace(sql, i);
    }

    if (!/^as\b/i.test(sql.slice(i))) {
      fail(
        where,
        `expected \`as\` after CTE name \`${name}\` at offset ${i}; this statement's ` +
          'WITH clause is beyond this scanner'
      );
      return null;
    }
    i = skipSpace(sql, i + 2);

    // Postgres allows MATERIALIZED / NOT MATERIALIZED here.
    if (/^not\b/i.test(sql.slice(i))) i = skipSpace(sql, i + 3);
    if (/^materialized\b/i.test(sql.slice(i))) i = skipSpace(sql, i + 'materialized'.length);

    if (sql[i] !== '(') {
      fail(where, `expected \`(\` opening CTE \`${name}\` at offset ${i}`);
      return null;
    }
    names.add(name);

    let d = 0;
    do {
      if (sql[i] === '(') d += 1;
      else if (sql[i] === ')') d -= 1;
      i += 1;
    } while (i < sql.length && d > 0);
    if (d !== 0) {
      fail(where, `unbalanced parentheses in CTE \`${name}\``);
      return null;
    }

    i = skipSpace(sql, i);
    if (sql[i] === ',') {
      i = skipSpace(sql, i + 1);
      continue;
    }
    return names;
  }
}

/**
 * Every relation named after a `from` or `join`, minus the CTEs.
 *
 * Returns null when any clause cannot be classified: the alternative is to
 * pass over it, and a passed-over clause is a table exempted from the grant
 * assertion without anyone being told.
 */
function collectTableRefs(sql, cteNames, where) {
  const tables = new Set();
  const lower = sql.toLowerCase();
  const keyword = /\b(from|join)\b/g;
  let m;
  while ((m = keyword.exec(lower)) !== null) {
    let i = skipSpace(sql, m.index + m[0].length);
    const rest = lower.slice(i);

    // A subquery, or a VALUES list.
    if (sql[i] === '(') continue;
    // `from lateral (...)`, `from only t`, `from unnest(...)`
    if (/^lateral\b/.test(rest)) i = skipSpace(sql, i + 'lateral'.length);
    if (/^only\b/.test(lower.slice(i))) i = skipSpace(sql, i + 'only'.length);
    if (sql[i] === '(') continue;

    // A quoted identifier is a shape this repo does not use. Checked BEFORE the
    // identifier match, not after: `"` does not match IDENT, so a check placed
    // afterwards can never fire and the clause falls through to the generic
    // refusal instead. Fails closed either way; this reports it accurately.
    if (sql[i] === '"') {
      fail(where, `quoted identifier after \`${m[0]}\` at offset ${i} is beyond this scanner`);
      return null;
    }

    const idm = IDENT.exec(lower.slice(i));
    if (!idm) {
      fail(
        where,
        `\`${m[0]}\` at offset ${m.index} is followed by something this scanner does not ` +
          `recognise (${JSON.stringify(sql.slice(i, i + 24))}). Refusing to skip it`
      );
      return null;
    }

    let name = idm[0];
    let after = i + name.length;

    // schema.table — and no further, because a.b.c is a cross-database shape
    // this project does not use and should not pass silently.
    if (sql[after] === '.') {
      const nextm = IDENT.exec(lower.slice(after + 1));
      if (!nextm) {
        fail(where, `\`${name}.\` at offset ${i} is not followed by an identifier`);
        return null;
      }
      name = `${name}.${nextm[0]}`;
      after = after + 1 + nextm[0].length;
      if (sql[after] === '.') {
        fail(where, `three-part name at offset ${i} (\`${name}.…\`) is beyond this scanner`);
        return null;
      }
    }

    // A set-returning function call, e.g. `from read_csv_auto(...)` or
    // `from generate_series(...)`. A table can never be followed by `(`.
    if (sql[skipSpace(sql, after)] === '(') continue;

    if (name.startsWith('public.')) name = name.slice('public.'.length);
    if (cteNames.has(name)) continue;
    tables.add(name);
  }
  return tables;
}

// ───────────────────────── assertions ─────────────────────────

async function readGrantList() {
  let text;
  try {
    text = await readFile(grantListPath, 'utf8');
  } catch {
    fail(
      'grants',
      `cannot read ${path.relative(repoRoot, grantListPath)}. Every warehouse table would ` +
        'read as ungranted, so this is an error rather than a pass'
    );
    return null;
  }
  const granted = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (!/^[a-z_][a-z0-9_$]*(\.[a-z_][a-z0-9_$]*)?$/.test(line)) {
      fail('grants', `\`${line}\` is not a bare or schema-qualified lowercase table name`);
      return null;
    }
    granted.add(line.startsWith('public.') ? line.slice('public.'.length) : line);
  }
  if (granted.size === 0) {
    fail('grants', 'the declared grant list is empty; refusing to treat that as "nothing needed"');
    return null;
  }
  return granted;
}

/** Source directories, with the connection type that decides how to read them. */
async function readSourceDirs() {
  let entries;
  try {
    entries = await readdir(sourcesRoot, { withFileTypes: true });
  } catch {
    fail('sources', `cannot read ${path.relative(repoRoot, sourcesRoot)}`);
    return null;
  }
  const dirs = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = path.join(sourcesRoot, e.name);
    const connPath = path.join(dir, 'connection.yaml');
    let conn;
    try {
      conn = await readFile(connPath, 'utf8');
    } catch {
      fail('sources', `${e.name} has no connection.yaml`);
      return null;
    }
    const typeMatch = /^\s*type:\s*(\S+)\s*$/m.exec(conn);
    if (!typeMatch) {
      fail('sources', `${e.name}/connection.yaml declares no \`type:\``);
      return null;
    }
    const queries = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    dirs.push({ name: e.name, dir, type: typeMatch[1], queries });
  }
  if (dirs.length === 0) {
    fail('sources', 'no source directories found');
    return null;
  }
  return dirs;
}

async function checkGrantSurface(sourceDirs, granted) {
  let scanned = 0;
  for (const src of sourceDirs) {
    if (!WAREHOUSE_TYPES.has(src.type)) {
      notes.push(`skipped ${src.name} (type ${src.type}, reads no warehouse table)`);
      continue;
    }
    for (const q of src.queries) {
      const rel = path.relative(repoRoot, path.join(src.dir, q));
      const stripped = blankCommentsAndStrings(await readFile(path.join(src.dir, q), 'utf8'));
      const ctes = collectCteNames(stripped, rel);
      if (ctes === null) continue;
      const tables = collectTableRefs(stripped, ctes, rel);
      if (tables === null) continue;
      scanned += 1;
      for (const t of [...tables].sort()) {
        if (!granted.has(t)) {
          fail(
            rel,
            `reads \`${t}\`, which is not on the declared grant list ` +
              `(${path.relative(repoRoot, grantListPath)}). Either the GRANT has not been ` +
              'applied — ask Eric, never run it from an agent — or it was applied and the ' +
              'list was not updated. Do not edit the list to clear this without a verified grant'
          );
        }
      }
    }
  }
  if (scanned === 0) {
    fail('grants', 'scanned no warehouse queries at all; that is not the same as finding none');
  }
  return scanned;
}

async function checkPages(sourceDirs, componentSurface, localComponents) {
  const pages = await walkFiles(pagesRoot, (n) => n.endsWith('.md'));
  if (pages.length === 0) {
    fail('pages', `no markdown pages found under ${path.relative(repoRoot, pagesRoot)}`);
    return 0;
  }

  const sourceByName = new Map(sourceDirs.map((s) => [s.name, s]));

  for (const file of pages) {
    const rel = path.relative(repoRoot, file);
    const text = await readFile(file, 'utf8');

    // ```sql <block-name>\n ... ```
    const blocks = [...text.matchAll(/```sql\s+([A-Za-z_][A-Za-z0-9_]*)\s*\n([\s\S]*?)```/g)];
    const fenceCount = (text.match(/```sql\b/g) ?? []).length;
    if (fenceCount !== blocks.length) {
      fail(
        rel,
        `${fenceCount} \`\`\`sql fence(s) but ${blocks.length} parsed as a named block. An ` +
          'unnamed or unterminated sql block is a build error'
      );
    }

    for (const [, blockName, body] of blocks) {
      const stripped = blankCommentsAndStrings(body);
      const refs = [...stripped.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_$]*)\.([a-z_][a-z0-9_$]*)/gi)];
      if (refs.length === 0) {
        fail(rel, `sql block \`${blockName}\` names no \`<source>.<query>\` relation`);
        continue;
      }
      for (const [, srcName, queryName] of refs) {
        const src = sourceByName.get(srcName);
        if (!src) {
          fail(
            rel,
            `sql block \`${blockName}\` reads \`${srcName}.${queryName}\`, but there is no ` +
              `sources/${srcName}/ directory`
          );
          continue;
        }
        if (!src.queries.includes(`${queryName}.sql`)) {
          fail(
            rel,
            `sql block \`${blockName}\` reads \`${srcName}.${queryName}\`, but ` +
              `sources/${srcName}/${queryName}.sql does not exist`
          );
        }
      }
    }

    if (componentSurface === null) continue;

    // Capitalised tags only: lowercase tags are HTML, and Svelte's own
    // `svelte:*` elements are lowercase too.
    for (const m of text.matchAll(/<([A-Z][A-Za-z0-9_]*)\b/g)) {
      const tag = m[1];
      if (SVELTE_SPECIAL_TAGS.has(tag.toLowerCase())) continue;
      if (componentSurface.has(tag)) continue;
      if (localComponents.has(tag)) continue;
      fail(
        rel,
        `uses <${tag}>, which the installed @evidence-dev/core-components does not export ` +
          'and components/ does not provide. The public Evidence docs describe a newer ' +
          'release than the pinned v40 toolchain — check the installed package, not the docs'
      );
    }
  }
  return pages.length;
}

// ───────────────────────── run ─────────────────────────

const granted = await readGrantList();
const sourceDirs = await readSourceDirs();
const componentSurface = await readComponentSurface();
const localComponents = new Set(
  (await walkFiles(componentsRoot, (n) => n.endsWith('.svelte'))).map((f) =>
    path.basename(f, '.svelte')
  )
);

let scannedQueries = 0;
let scannedPages = 0;
if (sourceDirs !== null) {
  if (granted !== null) scannedQueries = await checkGrantSurface(sourceDirs, granted);
  scannedPages = await checkPages(sourceDirs, componentSurface, localComponents);
}

const surfaceSize = componentSurface === null ? 'unknown' : String(componentSurface.size);
console.log(
  `validate-page-sources: ${scannedPages} page(s), ${scannedQueries} warehouse query(ies), ` +
    `${granted === null ? 'unknown' : granted.size} declared grant(s), ` +
    `${surfaceSize} component(s) available`
);
for (const n of notes) console.log(`  note: ${n}`);

if (errors.length > 0) {
  console.error(`\n${errors.length} problem(s):\n`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  console.error(
    '\nThis check compares files in this repo. It never asks the warehouse anything, so a\n' +
      'grant-list line that is wrong still passes here and still breaks the nightly deploy.\n'
  );
  process.exit(1);
}
console.log('validate-page-sources: OK');
