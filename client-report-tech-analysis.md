# Monthly Client Report — Technology Analysis

**Scope:** per-client monthly report for direct-mail customers (landscapers et al.) of the homeowner-detection service.
**Status:** analysis only. No code written, no schema changed.
**Date:** 3 December 2026

---

## 1. The requirement, as decided

| # | Requirement | Decision |
|---|---|---|
| 1 | Where were there sales | Map + town/ZIP rollup |
| 2 | Where did we send | Map + town/ZIP rollup |
| 3 | How many were sent | Count, month and cumulative |
| 4 | Delivery | **Hosted link per client**, unguessable URL, no login |
| 5 | Form factor | Mobile-first (read on a phone, in a truck) |
| 6 | Cadence | Monthly |
| 7 | QR scan results | **Prominent** — the response metric, not a footnote |
| 8 | Units | **Used and remaining** against the prepaid 100 |

Standing constraints carried over: as-code / git, open source preferred, MCP-reachable.

---

## 2. The constraint that decides everything

A per-client link with no login means **the artifact is the security boundary**. There is no session, no identity, nothing to filter on at request time. Two consequences:

1. **Anything in the deployed bundle is readable by whoever holds the link.** Not just what the page displays — everything it *could* display.
2. **Therefore isolation must be physical, not logical.** Client A's report must be built from client A's rows only. Row-level security is not available to you at any price you want to pay, and it would be the wrong mechanism anyway.

This is the good news: physical separation is *stronger* than RLS, and it is free. It just means one build per client, not one build filtered per viewer.

### Why this rules out the obvious shortcut

Your current `analytics-platform` is a single Evidence v40 project with `firebase.json` configured as one site and a catch-all SPA rewrite (`"source": "**" → /index.html`). Evidence v40 uses Universal SQL: sources are cached as **parquet files shipped to the browser**, queried by an in-browser DuckDB WASM instance. So:

> If you add per-client pages to the existing project, every client can download every other client's parquet. The page you route them to is irrelevant.

Do **not** solve this with dynamic/templated routes in one build. That is the single most expensive mistake available here, and it looks like the right answer.

---

## 3. Options assessed

### A. Evidence v40, one build per client — **recommended baseline**

| | |
|---|---|
| Cost | $0 licence; Firebase Hosting pennies |
| Isolation | Physical and total — other clients' data is not in the artifact |
| Maps | Already installed and capable (see §5) |
| As-code | Maximal; it is your existing repo |
| MCP | Yes — Claude Code reads the repo directly |
| Mobile | Evidence output is responsive; needs testing, not building |

**Mechanics:** parameterise the build by `contractor_id`, run it N times, deploy each output to its own path or site. Firebase allows **36 Hosting sites per project**; deploying N builds into subdirectories of one site has no such cap and is simpler. Config is a `hosting` array with targets, `firebase target:apply` and `firebase deploy --only hosting:TARGET`.

**Cost of the approach:** a build matrix you own forever. Pleasant at 5 clients, a chore at 30.

### B. Evidence Core — **worse for this, specifically**

Core is a genuine improvement in general and the wrong move here. It "connects directly to your data warehouse" and components "query the underlying database" on interaction — so the deploy artifact is a **Docker container, not a static site**. That means leaving Firebase Hosting. And it does not buy you tenancy: Evidence's own docs state that **"per-report access and row-level security are not enforced when self-hosting."** Self-hosted Core ships basic auth only; page-level access control is a Studio feature, RLS is Studio Enterprise.

[Issue #3342](https://github.com/evidence-dev/evidence/issues/3342) (opened 29 Sep 2026) asks for viewer identity to be forwarded so an underlying semantic layer could enforce RLS. As of this writing it is **open, unlabelled, unassigned, with no maintainer reply**. The requester's own note on the workaround: one deployment per tenant "works today, but multiplies deployments."

So Core costs you a map rewrite (§5) and a hosting migration, and still lands you on one-deployment-per-client.

### C. Metabase OSS + guest embeds — **the strongest non-Evidence option**

Genuinely good, and it is the one option that scales to 300 clients with zero marginal work:

- Guest embeds are "available on every Metabase plan," OSS included.
- Per-client scoping via **locked parameters**: your server signs the client id into a JWT, and Metabase "rejects a value for a locked parameter that comes from the page (like initial-parameters, a widget, or the URL) instead of the token." Tamper-proof.
- "Guest viewers don't sign in to Metabase, so they don't count as users, and you aren't billed for them."
- Best free MCP in BI.
- Has pin maps and region maps with custom GeoJSON.

**Why it still loses here:** it is GUI-authored with content in its own application database — against your as-code stance — it needs a server holding the signing secret (so not a static page), and the free tier stamps a Metabase banner on every embed. Removing that banner needs Pro/Enterprise.

**One trap to record:** do *not* use Metabase **public links** for this. The docs warn that "row and column security permissions don't apply to public questions or public dashboards" and that whoever finds the URL "can remove the parameters from the URL to view the original question or dashboard." A parameterised public link per client is a data leak dressed as a tenancy model.

### D. AgencyAnalytics — **right shape, three hard blockers**

Purpose-built for precisely your business (agency → small local business, monthly, white-label), and the economics are attractive: **$20 USD per client per month** on annual billing, clients billed per business relationship, unlimited reports/dashboards/staff, custom domain, client branding, MCP access, and "a report or dashboard shared as a link opens read-only with no sign-in."

It fails on three counts, all verified on their own pages:

1. **Database connectors are gated to volume pricing.** They appear only under "Managing 25+ clients? Get discounted per-client pricing, dedicated onboarding, database connectors, and priority support." At one client you cannot buy the Postgres connector at any advertised price.
2. **No map widget is documented for database connectors.** The PostgreSQL integration page lists "line graphs, bar charts, pie charts, sparklines, and more." Maps are half your report.
3. **Connection model is a security regression.** It wants Host/Port/User/Password and asks you to allowlist **15 of their IPs** — no SSL requirement, SSH tunnel, or private-IP option documented. On Cloud SQL that means putting a public IP on the instance. Given your `DATA_PROTECTION.md` posture, this is the real disqualifier.

### E. Generate the report in your own stack

Render a static HTML report per client per month from `fortIslandApi` or `fortIslandOperations`, write it to Firebase/GCS at an unguessable path. Total control of mobile layout, map precision, and privacy; no vendor; no tenancy question. Costs you a templating layer Evidence already gives you — which is why **A** beats it unless Evidence's output proves unworkable on a phone.

---

## 4. Your own architecture already answered the buy/build question

`sql/schema/mailing_output_freeze.sql` states its design principles explicitly:

> - Explicit > implicit: Nothing mailed unless explicitly frozen
> - Immutability: Reviewed outputs cannot change retroactively
> - **SQL as Ops layer: No Airtable, no SaaS, no UI dependency**
> - Append-only (never updated or deleted); Historical freezes remain queryable forever

Two things follow. First, "no SaaS, no UI dependency" rules out options C and D on stated principle, not just on features. Second — and more useful — **the freeze pattern is the correct model for a monthly report.**

A monthly report must be **frozen at period close**. If it live-queries, last month's report silently changes as data is corrected, backfilled, or re-enriched, and a client who screenshots it in December and reopens it in March sees different numbers. That destroys the document's value as a receipt. You already built this pattern once for mailing output; the report layer should reuse it:

**Freeze the period, then render from the frozen rows.** Never render a historical month from live tables.

---

## 5. The v40 map situation — important and non-obvious

Your installed `@evidence-dev/core-components@5.4.2` ships, and you already have:

- `PointMap.svelte`, `AreaMap.svelte`, `BubbleMap.svelte` — **Leaflet**-based, with a `tileLayer` and a `basemap` prop
- `USMap.svelte` — **ECharts**-based, using `registerMap` with bundled GeoJSON, **no tile server**

So maps for both "where" questions are available today with no new dependency. Note the `USMap`/ECharts path needs no third-party tiles at all, which matters if you'd rather not have client browsers hitting a tile CDN from a report containing recent-buyer locations.

**The trap:** the live documentation at docs.evidence.dev **no longer describes the version you run.** Current docs show Markdoc-style `{% point_layer %}` nested in `{% map %}`, built on Mapbox GL / MapLibre with an OpenFreeMap basemap. Your v40 uses Svelte component syntax (`<PointMap/>`) on Leaflet, and the prop is **`long`, not `lng`**. Anyone — human or agent — who reads the current docs and writes code for your repo will produce something that silently fails or renders nothing.

This is worth stating loudly in any architect brief.

A privacy note while here: pin-level maps of recently-sold homes plus pin-level maps of where you mailed is, combined, a scrapeable prospect list if a link leaks. Consider aggregating to street or town level unless pin precision is itself the product.

---

## 6. Data-model gaps no tool choice fixes

These are build items regardless of which option wins.

1. **No prepaid-unit ledger.** You sell 100 units for $300. The schema models per-campaign cost (`dm_campaigns.projected_piece_count`, `actual_piece_count`, `actual_total_cost`) and per-service unit pricing (`dm_pricing.unit_cost`), but nothing represents *a block of 100 purchased units drawn down over time*. "Units used and remaining" cannot be computed today. Needs an entitlement/balance table keyed to `contractor_id`.

2. **The legacy send path cannot be attributed to a client.** `mailing_sends` / `mailing_send_batches` have **no `contractor_id`**, and `mailing_sends_summary_v1` groups only by city/state. Per-client reporting must be built on `dm_mail_jobs` / `dm_campaigns`, which do carry `contractor_id`. `dm_generate_weekly_campaign.py` writes both paths, so confirm that every billable send lands in `dm_mail_jobs` — any send that only hits `mailing_sends` is invisible to a client report and unbillable.

3. **`properties.latitude` / `longitude` are nullable.** Map coverage is therefore unknown. Decide the fallback before designing the page: drop null-coordinate rows from maps but keep them in counts, or aggregate to ZIP centroid. Never let a map count disagree with the headline count.

4. **"Sent" needs one definition, written down.** `dm_mail_jobs.status` runs `draft → submitted → processed → mailed → delivered → returned / failed / cancelled`. A client should almost certainly be charged on `mailed`, with `returned` and `failed` shown separately and credited back to the balance. This is a billing decision disguised as a reporting one, and it must match whatever the prepaid ledger decrements on.

---

## 7. Recommendation

**Stay in Evidence v40. Build one static report per client per month, from frozen period rows, deployed to unguessable paths on Firebase.** It satisfies every requirement at $0, uses maps you already have installed, keeps your "no SaaS" principle intact, and is the only option where the isolation story is airtight by construction rather than by configuration.

Revisit only if (a) client count passes ~20, at which point Metabase guest embeds become worth the as-code sacrifice, or (b) Evidence's mobile output proves genuinely bad on a phone, which should be tested before anything is built.

Defer the Core migration. It is coming eventually — v40 has had one npm publish in twelve months — but doing it *now* would mean rewriting the maps and leaving Firebase in the same change as standing up client reporting. Separate those.

---

## 8. Open questions for the architect

1. Does the prepaid-unit ledger belong in `recently-sold-real-estate` (next to `dm_*`) or in `fortIslandApi`? It is commercial state, not signal data.
2. Monthly freeze trigger — scheduled job, or a deliberate human-in-the-loop step mirroring `mailing_output_freeze`?
3. Per-client builds: separate Firebase sites (36 cap, own subdomain each) or subdirectories of one site (uncapped, one domain)?
4. URL scheme and rotation policy for the unguessable paths. What happens when a client churns?
5. Does the client see only the current month, or a month picker over all frozen periods?
6. Is `fortisland.me` marketing proof the *same* Evidence project (public pages alongside per-client builds) or a separate one? Isolation argues for separate.
