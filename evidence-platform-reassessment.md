# Evidence reassessment — December 2026

**Reviews:** `client-report-tech-analysis.md` (3 Dec 2026)
**Occasion:** Evidence changed both its technology and its pricing model in August 2026.
**Date:** 3 December 2026. All facts below verified today against primary sources, not recalled.
**Scope:** all four places Evidence touches the business, not only the client-report product.

---

## Verdict

The original assessment's **recommendation survives, but its reasoning needs replacing.** It said
"stay on v40, defer the Core migration, it is coming eventually." That framing is now wrong in a
way that matters: **Core is not a future version of what you run — it is a different architecture,
and for a per-client report it is a regression.** There is no migration to defer. There is a fork
you should decline, deliberately and in writing.

The cost of declining is real and the doc did not price it: **v40 is frozen.** Every
`@evidence-dev` package stopped publishing on 2026-02-06, ten months ago. You are not postponing an
upgrade; you are adopting an unmaintained dependency for a third production workload.

That is still the right call. But it should be a decision with an exit plan, not a deferral.

---

## What actually changed

| Fact | Verified how |
|---|---|
| **Evidence Core** announced 2026-08-26 as the open-source framework behind Evidence Studio | evidence.dev/blog/evidence-core |
| v40 is now referred to as "our previous open-source project", with a CLI `migrate` command | same post |
| **Core uses live queries** — components query the warehouse on interaction; "you no longer need to run a build to refresh the data" | same post |
| **Core self-hosts as a Docker container**, not a static site | docs.evidence.dev/self-host |
| **Core has no static build command.** Full CLI surface is init/dev/launch/link/unlink/query/tables/describe/schema/connectors/models/lineage/validate/docs/auth/version/upgrade/telemetry/**serve** | docs.evidence.dev/cli/commands |
| **Self-hosted Core forces HTTP Basic Auth.** "The server refuses to start on a non-localhost `--host`" without `EVIDENCE_BASIC_USER`/`PASSWORD`. The only bypass, `EVIDENCE_AUTH_DISABLED`, is documented for "trusted private network (VPN, Tailscale, internal VPC)" | docs.evidence.dev/cli/commands, /self-host |
| Self-hosted Core has **no access controls, no row-level security, no embedded analytics, no SQL models** | Evidence's own Self-Host vs Studio table |
| **Studio pricing: Team $2,500/month flat**, unlimited users. Includes page-level access control, Slack bot + MCP, Analytics Agent | evidence.dev/pricing |
| **Row-level access rules and embedding/whitelabelling are Enterprise**, custom-priced | same page |
| **Every `@evidence-dev` npm package last published 2026-02-06.** `@evidence-dev/evidence@40.1.8`, still MIT | registry.npmjs.org |
| The GitHub repo is **very much alive** — MIT, 7,166 stars, pushed 2026-12-02, Core at tag `v2.2.1` — but it ships Core, not v40 | GitHub API |
| Core CLI installs as a **standalone binary** via `curl evidence.studio/install.sh`, outside npm | docs.evidence.dev/cli |
| Core CLI has **telemetry on by default** (anonymous; `DO_NOT_TRACK` or `evidence telemetry disable` opts out; skipped on CI) | docs.evidence.dev/cli |
| Issue #3342 (viewer identity for RLS) — **still open, still no maintainer reply.** Its one comment, 2026-10-08, is a non-maintainer "+1" saying it "blocks us from hosting Evidence Core for internal reporting" | GitHub API |

---

## The one fact that decides it

> **Evidence Core cannot produce a static site.**

Everything in §2 of the original doc — the artifact *is* the security boundary, isolation must be
physical — depends on there being an artifact. Core replaces the artifact with a running server
holding a live warehouse credential.

Hold Core against your own eight requirements:

| Requirement | Core, self-hosted |
|---|---|
| 4. Hosted link per client, **no login** | **Fails.** Basic Auth is mandatory off localhost. The documented bypass is for private networks, not the public internet. |
| 6. Monthly cadence, frozen at close | **Fails by design.** Live queries mean last month's report changes when data is corrected or re-enriched. This is precisely what `mailing_output_freeze.sql` exists to prevent. |
| Isolation | **Much worse.** A v40 artifact physically contains one client's parquet. A Core container holds a credential that can read *every* client's rows; only URL routing separates them. |
| Cost at N clients | N containers running continuously, versus N folders of static files. |

So the trade is not "static convenience versus live freshness." For this workload the live-query
model is **the wrong architecture, the wrong security posture, and the wrong cost curve** — and the
property that makes v40 "legacy" is exactly the property you need.

Studio does not rescue it either. $2,500/month is **$30,000/year** against unit economics of $300
per 100-unit block — a hundred blocks of revenue a year to host reports — and embedding and
row-level rules are Enterprise anyway.

---

## What the original doc got right

Most of it. These all stand, several more firmly than when written:

- **§2, isolation must be physical.** Correct, and the reasoning is now load-bearing for the
  framework choice too, not just the deployment shape.
- **§3B on Core.** Directionally right and now confirmed: container not static site, no tenancy,
  page-level access control is a Studio feature. The doc reached this from the pre-launch material
  and did not overstate it.
- **§4, the freeze pattern.** The most durable insight in the document. It was argued as a
  reporting-correctness point; it turns out to also disqualify an entire product direction.
- **§5, the v40 map situation.** Still accurate, and the documentation drift is now worse than
  described: `docs.evidence.dev` documents **only Core**, and it is written Studio-first. There is
  no longer a live doc site describing what you run. An agent reading the current docs will write
  Core syntax against a v40 project and produce nothing that works. Treat §5 as mandatory context
  in any brief.
- **§3C on Metabase.** Verified: guest embeds are on every plan including open source, locked
  parameters are server-signed into the token, and the "Powered by Metabase" banner is on OSS.
  Row-and-column security and tenants are Pro/Enterprise.
- **§3D on AgencyAnalytics.** Not re-verified (see below), but the disqualifier — public IP on
  Cloud SQL against `DATA_PROTECTION.md` — is a judgment that does not depend on current pricing.
- **§6, the data-model gaps.** Unaffected by any of this. Still the real work.

---

## What is now wrong or missing

**1. "Defer the Core migration. It is coming eventually."** Replace this. Core is not v41. For the
client-report workload it is a direction you should never take, and saying so plainly is more useful
than deferring. For the two existing dashboards there is also nothing to gain: you would trade a
static file on Firebase for a container with a live credential, and lose the hosting model.

**2. "v40 has had one npm publish in twelve months"** understates it. The precise position: the
*entire* `@evidence-dev` scope — framework, SDK, all datasource plugins, `universal-sql` — published
for the last time on **2026-02-06**. The repo is active, but its output is Core.

**3. Studio is unpriced in the doc.** It should be named and dismissed on arithmetic, so the
question does not get reopened every quarter. $2,500/mo Team; RLS and embedding Enterprise-only.

**4. The doc assesses one workload. You have four.** This is the biggest gap. The freeze is not a
client-report question — it is already a production fact for two live properties.

**5. The dependency-freeze risk is unassessed.** Quantified below.

---

## The four workloads

| # | Workload | Stack today | Tenancy | Freeze needed | Call |
|---|---|---|---|---|---|
| 1 | `signals-overview` dashboard | `analytics-platform`, v40, static → Firebase | None (public) | No | **Stay on v40.** Working, refreshed nightly, nothing to gain from Core. |
| 2 | Charter-school technology report | `charter-tech-intel-dashboard`, v40, 14 Evidence packages | None (public) | No | **Stay on v40.** Largest v40 surface you own; pin it hard. |
| 3 | `fortisland.me` marketing proof | Squarespace, links out to #1 via "Click for Interactive View" | None | No | Unaffected. Keep it a link, not an embed. |
| 4 | **Per-client monthly reports** | Nothing yet | **Per-client, physical** | **Yes** | Static build per client. See below. |

Workloads 1–3 are genuinely fine. A frozen framework that emits static files to a CDN is a low-risk
dependency: the output has no server, no credential and no attack surface, and the build is
reproducible from a lockfile. The risk is confined to the day you need to change something.

Workload 4 is where the decision bites, because the build matrix multiplies the frozen toolchain by
the client count.

---

## The v40 freeze, honestly

Measured today on `analytics-platform`:

```
npm audit            → 58 advisories: 11 critical, 21 high, 25 moderate, 1 low
npm audit --omit=dev → identical (the tooling arrives as real deps of the published packages)
```

Four packages report **no fix available**, because no newer version exists:
`@evidence-dev/evidence`, `/sdk`, `/tailwind` (critical) and `/core-components` (high).

**What this does not mean.** Almost none of it reaches a viewer. The root CVEs are Storybook and
Vitest dev-server issues plus a long tail of transitive DoS/ReDoS in `brace-expansion`, `minimatch`,
`js-yaml`, `lodash`, `nanoid`, `devalue`, `browserslist`. The deployed artifact is static HTML and
parquet — no server, no Node runtime, nothing to exploit. Don't let the number panic you.

**What it does mean.** Two things, both real:

1. This repo can never pass a clean `npm audit` again, permanently. If any client, partner or
   future contract asks for a dependency-scan report, that is now a conversation rather than a
   green tick. Decide the answer once and write it down.
2. **The actual risk is a build break, not a breach.** One day a transitive dependency, a Node
   release, or a platform change breaks `evidence build`, and there is no upstream fix coming. That
   is the scenario to be ready for.

**Cheap insurance. All of it is now in place** (done 3 Dec 2026):

| | Status |
|---|---|
| `package-lock.json` tracked in git | Already done (434 KB, committed) |
| CI builds from the lockfile, not a fresh resolve | Already done — `daily-refresh.yml:96` runs `npm ci` |
| Node version pinned in CI | Already done — `setup-node@v4`, `node-version: '20'` |
| `.nvmrc` so local builds match CI | **Added.** `.nvmrc` = `20`. |
| A fallback if the registry changes under you | **Added.** `vendor/evidence-dev/` — 13 tarballs, 8.2 MB. |
| The kit can't silently rot | **Added.** `scripts/validate-vendored-evidence.mjs`, wired into `ci.yml`. |

**The local-vs-CI drift was worse than assumed.** This machine runs **Node v25.6.0**; CI pins
**Node 20**. A toolchain frozen in February 2026 was never tested against Node 25, so a local build
succeeding or failing told you nothing about CI, and vice versa. That is what `.nvmrc` closes.

### The recovery kit

`vendor/evidence-dev/` holds the exact tarballs `package-lock.json` names, for all 13 frozen
packages — `component-utilities`, `core-components`, `csv`, `db-commons`, `duckdb`, `evidence`,
`icons`, `postgres`, `preprocess`, `sdk`, `tailwind`, `telemetry`, `universal-sql`. Each was
downloaded from its `resolved` URL and verified against its `integrity` hash, so they are
byte-identical to what npm served.

Only these 13 are vendored, deliberately. They are the irreplaceable ones: no newer version will
ever exist and the publisher has moved on. The other ~900 packages in the tree are ordinary
maintained libraries, and npm's unpublish policy makes a widely-depended-on package vanishing far
less likely. Vendoring everything would mean 719 MB in git for a much smaller risk reduction.

**To restore, with npm serving none of these packages:**

```
scripts/restore-vendored-evidence.sh
```

Run it from anywhere — it resolves the repo root from its own location. The original two-command
form is kept below, but the script exists because that form silently depended on your working
directory, and a recovery procedure that only works from one directory is a bad procedure. It also
avoids shell glob semantics: zsh treats a glob matching nothing as a hard error (`no matches
found`), bash leaves it unexpanded, and neither is a good failure mode mid-recovery.

Two guards worth knowing about:

- **It refuses to run `npm ci` on the wrong Node major.** `npm ci` deletes `node_modules` before
  rebuilding, so doing that on Node 25 against this Feb-2026 toolchain is how you end up with no
  working tree at all. Run `nvm use` first, which now picks up `.nvmrc`.
- **`--seed-only` is the safe rehearsal.** It seeds the cache and stops before any install, leaving
  `node_modules` untouched. Seeding is Node-independent, so this works on any version.

The equivalent by hand, from the repo root:

```
npm cache add vendor/evidence-dev/*.tgz
npm ci
```

npm resolves cache entries by integrity hash, so seeding the cache satisfies the lockfile without
the registry being involved for those packages at all.

**This was tested, not assumed.** Seeding a *fresh, empty* npm cache with only the 13 tarballs put
all 13 lockfile integrity hashes into it, and `npm ci` against that cache then completed in 7
seconds — exit 0, 865 packages, with `evidence@40.1.8`, `core-components@5.4.2`, `sdk@4.0.2`,
`tailwind@3.1.4` and `universal-sql@3.0.1` all installed at the pinned versions. The single
multi-argument `npm cache add` above was verified separately and seeds all 13 hashes as well.

`npm run validate:vendor` re-checks the kit against the lockfile byte-for-byte and runs in CI
*before* `npm ci`, so a dependency bump cannot leave a stale kit behind. A stale kit is worse than
no kit: it looks like insurance without being it. The validator never deletes anything — orphaned
files are reported as warnings for a human to judge.

**Two more, free:**

- Never run Storybook or Vitest in CI or on a public host — most of the criticals are theirs, and
  nothing here needs them at build time.
- The answer to "the build broke and nobody is fixing it upstream" is now the two commands above,
  and they have been run.

---

## Revised recommendation

**Workloads 1–3: stay on v40 and stop treating it as temporary.** Pin it as above. Do not migrate
to Core — there is no benefit and a clear loss. Revisit only if the build breaks unfixably.

**Workload 4: build static per-client reports from frozen rows, as the doc said — but own the
boundary this time.**

The doc's option A and option E were framed as alternatives, where A wins because Evidence gives
you the templating for free. That pricing has changed: the templating is no longer free, it is paid
for in a permanently frozen dependency, multiplied by every client. The gap between A and E has
narrowed a lot, and a per-client report is a *simple* page — two maps, a handful of counts, a units
ledger — not the component-rich thing `signals-overview` is.

So: **A, but built so that E is a swap and not a rewrite.** Concretely —

- The **frozen period tables and the per-client query set are the asset.** They belong in SQL and in
  the database, not inside Evidence markdown.
- The Evidence project is a **thin renderer** over them. No business logic in the pages.
- Then "Evidence stopped building" costs you a template layer, not the product.

**Set the exit trigger explicitly**, so it is a decision and not a drift: leave v40 for
own-stack static generation when **any** of these fires —
(a) client count passes ~10 and the build matrix is a chore,
(b) the build breaks with no upstream fix,
(c) you need anything v40 cannot render.
The destination is **option E, not Core and not Studio.**

**Metabase (option C) drops to third.** It remains the only option that scales to hundreds of
clients with no marginal work, and its guest-embed story is genuinely free and genuinely tamper-proof.
But it costs the as-code stance, needs a server holding a signing secret, and brands every embed.
Given you already run `fortIslandApi`, option E probably beats it at the point where A runs out.
Reconsider at >20 clients, not before.

---

## Two implementation traps, specific to this repo

**The catch-all rewrite breaks per-client subdirectories.** `firebase.json` currently rewrites
`"source": "**" → /index.html`. Deploy per-client builds into subdirectories of one site and every
request under `/clientA/...` gets served the *root* `index.html`, not that client's. Per-client SPA
routing will not work without a rewrite per client. Separate Firebase **sites** avoid this cleanly,
each with its own config — at the cost of the **36-sites-per-project cap** (confirmed; Firebase's
own advice for more is a separate project). That reframes your §8 question 3: subdirectories are not
simply "uncapped and simpler," they need rewrite work the current config does not have.

**Answering §8 question 6: separate project, yes.** Beyond isolation, the marketing proof pages and
the client reports want opposite cache headers, and a per-client build matrix should not be able to
gate a deploy of the public site. This session already hit two cache-header bugs on the single-site
config; do not compound it.

---

## Claims I did not verify

Stated plainly so they are not mistaken for checked facts:

- **AgencyAnalytics** pricing, connector gating and the 15-IP allowlist — all as the doc reported,
  none re-checked today. The security objection stands regardless.
- **Evidence Core's `migrate` command** — not run, so "handles most of the move" is their claim.
  Irrelevant if you decline the fork.
- Whether any **unreleased static-export** capability exists in Core's `main`. The published command
  surface has none.

---

## Open questions, revised

The doc's §6 data-model gaps and §8 questions 1, 2, 4 and 5 are unchanged — tool choice never
touched them. Questions 3 and 6 are answered above. Added:

1. What is the written answer when someone asks for a clean dependency scan on a v40 repo?
2. Who owns the pinning work for `charter-tech-intel-dashboard`? It has 14 Evidence packages and is
   the more exposed of the two, yet it is the one nobody is currently looking at.
3. Does the per-client report reuse `signals-overview`'s map components, or deliberately not? Reuse
   couples workload 4's exit to workload 1's.
