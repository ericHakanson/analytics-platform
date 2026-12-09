# Signals Overview — end-to-end data flow

Read-only documentation of how data reaches
`https://fort-island-signals.web.app/signals-overview`
(custom domain `https://signals.fortisland.me/signals-overview`).

- **Written:** 2026-11-16
- **Updated:** 2026-12-03 — §8 added (Evidence platform position); §7's open item on
  Evidence licensing closed; Finding 1 marked resolved.
- **Method:** every table, query file, workflow, script and identity below was read
  from a file in this repo or in
  `/Users/erichakanson/projects/recently-sold-real-estate` (rsre), or from the
  GitHub API. Anything inferred rather than read is marked
  **[unverified]**.
- **Scope:** documentation only *as originally written*. No pipeline, workflow, dashboard or
  database was changed on 2026-11-16, and no `daily-refresh` / `workflow_dispatch` run was
  triggered then (FOR-512 / `DATA_PROTECTION.md`). Later sessions did act on Findings 1–4
  with explicit approval; each is marked where it was fixed.

> **Headline (2026-11-16):** the dashboard is not broken — it is **frozen**. The last
> successful build was **2026-08-26**, and the `daily-refresh` workflow has been
> in GitHub state `disabled_inactivity` ever since. See
> [Finding 1](#finding-1--the-nightly-refresh-is-not-running-root-cause-confirmed).
>
> **Status 2026-12-03 — resolved.** `daily-refresh` is `active` again and the last four
> scheduled runs all succeeded, most recently **2026-12-03T05:08:38Z**. The freeze is
> history; the diagnosis below is kept because the *failure mode* is not — a scheduled
> workflow that is disabled rather than failing still raises no alert.

---

## 1. The flow

```mermaid
flowchart TD
    subgraph MINI["Mac Mini — launchd, 8 shards A–H, one every 3h"]
        SH["run_ema_shard.sh → run_ema_shard_batch.py<br/>→ run_town_batch.py"]
        TC["run_town_cycle.py<br/>(one town cycle)"]
        SCRAPE["scrape_zillow_sold.py<br/>construct_zillow_url() → https://www.zillow.com/{zip}/sold/<br/>(Bright Data fetch)"]
        DISC["discover_zillow_sold.py :: run_sold_discovery()<br/>+ discover_zillow_for_sale.py"]
        PARSE["parse_zillow_listings.py"]
        LOAD["load_zillow_listings.py"]
        SIG["signal-detection engine<br/>NEW_LISTING / NEW_SALE / LATE_SALE / NO_CHANGE"]
        ENQ["enqueue_enrichment_jobs.py"]
        ENR["scrape_zillow_detail.py → parse_zillow_detail.py<br/>→ load_property_details.py"]
        SCORE["score_renovation_candidates.py"]
        ARCH["gcs_archiver.py"]
        SH --> TC --> SCRAPE --> DISC --> PARSE --> LOAD --> SIG --> ENQ --> ENR --> SCORE
        TC --> ARCH
    end

    subgraph SQL["Cloud SQL Postgres — recently-sold-real-estate:us-east1:recently-sold-postgres, db 'real_estate'"]
        T1["discovery_runs / discovery_snapshots"]
        T2["properties · sales · zillow_listings"]
        T3["property_state · property_events · enrichment_jobs"]
        T4["property_detail_snapshots · property_price_history"]
        T5["property_renovation_scores"]
        T6["town_runs (stage + counter rollup)"]
        T7["target_regions (ZIP → county/town)"]
    end

    GCS["GCS raw-HTML archive<br/>gs://real_estate_recently_sold_zillow_raw"]

    subgraph GHA["GitHub Actions — .github/workflows/daily-refresh.yml"]
        WIF["google-github-actions/auth@v2 (WIF, no stored key)<br/>SA analytics-refresh@fort-island-signals.iam.gserviceaccount.com"]
        PROXY["Cloud SQL Auth Proxy v2.14.1 on 127.0.0.1:5432<br/>--quota-project recently-sold-real-estate"]
        SRC["npm run sources:strict → evidence sources<br/>pg user signals_dashboard_reader (SELECT-only)"]
        BUILD["NODE_ENV=production npx evidence build<br/>(DuckDB/parquet materialisation → ./build)"]
        DEP["npx firebase-tools@13 deploy --only hosting<br/>--project fort-island-signals"]
        WIF --> PROXY --> SRC --> BUILD --> DEP
    end

    HOST["Firebase Hosting 'fort-island-signals'<br/>static files from ./build<br/>route /signals-overview"]

    DISC --> T1
    LOAD --> T2
    SIG --> T3
    ENR --> T4
    SCORE --> T5
    TC --> T6
    ARCH --> GCS

    T2 --> SRC
    T4 --> SRC
    T5 --> SRC
    T6 --> SRC
    T7 --> SRC
    DEP --> HOST
```

### 1.1 Producer side (rsre, on the Mac Mini)

Scheduling is `launchd` on a local Mac Mini — **not** GitHub Actions. Per
`docs/EVIDENCE_ANALYTICS_BRIEFING.md`, 88 scheduled municipalities (Essex 34 +
Middlesex 54) are split into 8 non-overlapping shards `A`–`H`, one every three
hours from 12:00 AM ET. **[unverified: shard count/coverage is as the briefing
stated on 2026-04-13; the Mini's live `launchd` state could not be read from this
machine — this checkout is on `Erics-MacBook-Air.local`, not the Mini.]**

Each town is run by `scripts/run_town_cycle.py`, which tracks eight stages
(`scripts/town_run_tracker.py :: PIPELINE_STAGES`):

| # | Stage | Required for `completed`? |
|---|---|---|
| 1 | `listing_discovery` | no |
| 2 | `sold_discovery` | **yes** |
| 3 | `for_sale_discovery` | no (best-effort) |
| 4 | `state_transition` | **yes** |
| 5 | `enrichment_enqueue` | **yes** |
| 6 | `enrichment_execute` | **yes** |
| 7 | `gcs_archive` | no (best-effort) |
| 8 | `scoring` | **yes** |

Stage statuses and aggregate counters land in one `town_runs` row per town per
cycle (`sql/migrations/018_create_town_runs.sql`), including
`for_sale_obs_count`, `new_listing_count`, `new_sale_count`, `late_sale_count`,
`no_change_count`, and the enrichment/scoring counters. **Those four counters are
what the dashboard's "Market Activity" tiles read.**

Signal semantics (briefing + `docs/decisions/ADR-001-signal-detection-engine.md`
in rsre): durable per-property memory lives in `property_state`; transitions are
emitted to `property_events` as `NEW_LISTING`, `NEW_SALE`, `LATE_SALE`,
`NO_CHANGE`. Only `NEW_SALE` and `LATE_SALE` trigger enrichment, one enrichment
job per `(property_key, sale_event_version)`. Identity is `zpid` first,
normalised address as fallback.

Redfin (`scrape_redfin_sold.py`, `load_redfin_listings.py`, …) exists as a
business-continuity second source and is **not** on the scheduled production
path. Nothing on `signals-overview` is source-aware, so Redfin rows — if any were
loaded — would be indistinguishable in these metrics.

**Naming correction:** `real_estate_recently_sold_zillow_raw` is a **GCS bucket**
(raw HTML archive, path convention
`gs://<bucket>/<source>/<location_slug>/<run_id>/<filename>`), not a Cloud SQL
table. Verified in `scripts/run_town_cycle.py:730`, `scripts/gcs_archiver.py`
usage and `docs/GCS_ARCHIVAL.md`. The dashboard never reads GCS.

### 1.2 Consumer side (this repo)

`evidence sources` executes each `.sql` file under `sources/<source>/` against
that source's connection and materialises the result to parquet. `evidence build`
then renders the pages statically; DuckDB is the query engine over those parquet
files (at build time and in the browser), which is why Firebase can serve the
whole site as static files with no server-side compute. The page is a **snapshot
taken at build time** — it never queries Cloud SQL from a visitor's browser.

At runtime the page fetches a small `all-queries.json` manifest at a stable URL,
then one content-hashed `.arrow` file per query from `/api/prerendered_queries/`.
That split is what makes [Finding 4](#finding-4--a-stale-query-manifest-renders-a-chart-silently-blank)
possible: the manifest is cacheable and the file names are not stable.

Routing: `pages/index.md` is a client-side redirect to `/signals-overview`, so
`/signals-overview` is effectively the entire site. `firebase.json` sets
`public: build`, `cleanUrls: true`, a catch-all rewrite to `/index.html`, 1-hour
cache with `stale-while-revalidate` for pages and 1-year immutable for
`/_evidence/**`. `X-Frame-Options` is deliberately absent so Squarespace can
iframe the page.

---

## 2. The actual tables and queries behind `/signals-overview`

The page is `pages/signals-overview.md`. It contains **three** SQL blocks, all
against the `google_cloud_postgresql` source and nothing else:

| Page block | Source query file | Rendered by |
|---|---|---|
| `glance` | `sources/google_cloud_postgresql/signals_overview_glance.sql` | 9 × `<BigValue>` + the `built_at` "Last refreshed" line at the top of the page |
| `state_map_data` | `sources/google_cloud_postgresql/signals_overview_state_map.sql` | `<AreaMap>` ("Properties by State (All Time)") + its `<DataTable>` |
| `county_map_data` | `sources/google_cloud_postgresql/signals_overview_county_map.sql` | `<AreaMap>` ("Properties by County") |
| `funnel` | `sources/google_cloud_postgresql/signals_overview_funnel.sql` | `<FunnelChart>` ("Property → Candidate Funnel") |

The nationwide map (added 2026-11-16) reads `properties` only, so it needed no
new `GRANT` — see the grant note below. It is **all-time on purpose**: scheduled
collection is Essex + Middlesex MA, so a trailing-30-day national map would be
Massachusetts and bare canvas. It is keyed on USPS two-letter codes against
`static/geo/us-states.geojson`, which carries a `state` property added for that
purpose; a row whose `state` is not a two-letter code never joins and is
excluded by the query too, so map and table agree.

### 2.1 Tables read

Exactly five tables, all in schema `public` of database `real_estate`:

| Table | Used by | For |
|---|---|---|
| `properties` | glance, county_map, funnel | portfolio totals, states covered, funnel base, county grouping |
| `town_runs` | glance | municipalities covered, for-sale observed, new listings, sales detected (30d) |
| `property_detail_snapshots` | glance, funnel | properties scraped (30d), funnel stage 2 |
| `property_renovation_scores` | glance, funnel | properties scored / candidates (`model_version = 'v2'`), funnel stages 3–4 |
| `target_regions` | county_map | ZIP → county lookup |

All five are granted to **`signals_dashboard_reader`**, the dashboard's own role from
FOR-589 — *not* to `recent_sales_reader`, which the runbook named as CI's user until
`ed6a432` (#16) and which held SELECT on **none** of them. Read from `pg_class.relacl` and
`information_schema.role_table_grants` on 2026-12-03: the two roles' grants did not
overlap at all, and `recent_sales_reader` has no role memberships, so there was no
inheritance path either. `sql/roles/recent_sales_reader.sql` in `recently-sold-real-estate`
describes `recent_sales_reader` accurately and was never the file governing this set;
`signals_dashboard_reader` has no definition file anywhere (FOR-1782).

`property_source_links` became a **sixth** granted table on 2026-12-03, for the campaign
query (§3.5). CI is SELECT-only on those six, so **adding a table to any file in
`sources/google_cloud_postgresql/` fails the nightly build with `permission denied` until
Eric runs an additive `GRANT SELECT`.** That fired for real on 2026-12-03 — see §3.5.
Never an agent (FOR-512).

### 2.2 Metric definitions, as written

`signals_overview_glance.sql` — one row, ten scalar subqueries:

| Tile | Definition |
|---|---|
| Total Properties | `count(distinct property_id) from properties` — **all time, all states** |
| States Covered | `count(distinct state) from properties where state is not null` — all time |
| Municipalities Covered | `count(distinct geography) from town_runs` where `started_at >= now() - 30d` |
| For-Sale Observed | `sum(for_sale_obs_count)` from `town_runs`, 30d |
| New Listings | `sum(new_listing_count)` from `town_runs`, 30d |
| Sales Detected | `sum(new_sale_count + late_sale_count)` from `town_runs`, 30d |
| Properties Scraped | `count(distinct property_id) from property_detail_snapshots where scraped_at >= now() - 30d` |
| Properties Scored | same, `property_renovation_scores`, `model_version='v2'`, `computed_at` 30d |
| Renovation Candidates | as above `and is_renovation_candidate = true` |
| `built_at` | `current_date` — **Postgres' date at build time**, i.e. the freshness stamp |

`signals_overview_county_map.sql` — `properties p LEFT JOIN target_regions tr ON
p.zip_code = tr.zip_code`, filtered to `tr.county is not null and tr.county != ''`
and `p.created_at >= now() - interval '30 days'`, grouped by county. Joined to
`static/geo/ma-counties.geojson` on `NAME`. (The `LEFT JOIN` is immediately made
inner by the `where`; a ZIP absent from `target_regions` silently drops out of the
map.)

`signals_overview_funnel.sql` — four strictly-nested CTEs, each stage a guaranteed
subset of the previous:

| Step | Stage label | Population |
|---|---|---|
| 1 | `MA Properties` | `properties` with `created_at >= now() - 30d` |
| 2 | `Detail Snapshot` | …of those, `exists` a `property_detail_snapshots` row with `scraped_at` in 30d |
| 3 | `Scored (v2 Model)` | …of those, `exists` a v2 score with `computed_at` in 30d |
| 4 | `Renovation Candidate` | …of those, `is_renovation_candidate = true` |

### 2.3 `content/assets/proof/massachusetts/signals-overview.json` is a different thing

That file is **asset metadata**, not a query. It describes a planned
contract-backed proof page at route `/proof/massachusetts/signals-overview`,
declares `contract: {name: signals_overview, version: v1}`, carries a hard-coded
date range of 2026-03-15 → 2026-04-14, `refresh_cadence: weekly`, and
`status: "draft"`.

**No such page exists** — `pages/` contains only `index.md` and
`signals-overview.md`. The live route `/signals-overview` does not read this file,
does not use that contract, and does not use the `content/assets/` metadata or the
`.svelte` blocks under `components/blocks/`. The `queries/` directory
(`queries/proof/signals_overview.sql` and siblings) is likewise referenced by no
page. All of it is scaffolding for the contract-backed publishing layer that was
designed but not built.

---

## 3. Refresh mechanics

Workflow: `.github/workflows/daily-refresh.yml` (live since 2026-06-11, FOR-543).

### 3.1 Cadence and the dual-cron dedup guard

Two crons, both targeting ≈ midnight America/New_York, at an off-peak minute
because GitHub delays top-of-the-hour crons most:

- `23 4 * * *` — 04:23 UTC ≈ midnight EDT
- `23 5 * * *` — 05:23 UTC ≈ midnight EST

Both fire year-round; only one should deploy. The `guard` job (needs
`actions: read`) decides:

1. If `github.event_name != "schedule"` → `proceed=true` immediately (manual runs
   always deploy).
2. Otherwise it lists this workflow's `event=schedule` runs created in the last
   **6 hours** and inspects each run's **`refresh` job** conclusion — not the run
   conclusion, because a guard-skipped run also concludes `success`.
3. If any other scheduled run's `refresh` job already succeeded in that window →
   `proceed=false` (dedup skip). Otherwise `proceed=true`.

The in-file comments record why it is shaped this way: a 2026-06-10 incident where
both crons started ~4 hours late and an hour-equality guard skipped the deploy
entirely. The 6-hour window is deliberately narrow enough that a late deploy one
night cannot suppress the next night's run. `concurrency: {group: daily-refresh,
cancel-in-progress: false}` serialises any overlap. Steady state is one deploy per
night — visible in the run history as a ~2-minute run followed by a ~10-second
guard-skip.

### 3.2 Manual path

`workflow_dispatch: {}` — Actions tab → `daily-refresh` → Run workflow (branch
`main`), or `gh workflow run daily-refresh --ref main`. It bypasses the guard
entirely and always deploys; it does not suppress that night's scheduled run,
because the guard only dedups against `schedule`-event runs.
*(Not exercised by this task — read-only.)*

### 3.3 Identity: Workload Identity Federation

`permissions:` on the workflow is `contents: read`, `id-token: write`
(the OIDC token WIF needs), `actions: read` (guard's own run-history query).

Authentication is `google-github-actions/auth@v2` with **no stored service
account key**:

| Role | Value |
|---|---|
| WIF provider | secret `GCP_WORKLOAD_IDENTITY_PROVIDER`, resource name `projects/865507417479/.../github-provider` (as recorded in `docs/runbooks/firebase-deployment.md`) |
| Service account impersonated | secret `GCP_SERVICE_ACCOUNT` = **`analytics-refresh@fort-island-signals.iam.gserviceaccount.com`** |
| Cloud SQL instance | repo **variable** `CLOUDSQL_INSTANCE_CONNECTION_NAME` = `recently-sold-real-estate:us-east1:recently-sold-postgres` |
| DB role used by Evidence | `signals_dashboard_reader` (FOR-589) — SELECT on exactly six relations: the five tables above plus `property_source_links`, granted 2026-12-03 (§3.5). "Exactly" is **enumerated, not sampled** — all **39** relations in `public` were checked at **2026-12-03 18:52 UTC**, and these six are the entire surface; `recent_sales_reader`'s entire surface is two, `property_source_links` and the `recent_sold_v2` view. The runbook named `recent_sales_reader` here and was wrong until `ed6a432` (#16) (FOR-1782). Owner role `real_estate_app` deliberately excluded from CI |

Secret values were not read and are not reproduced here. The DB host/user/password
reach the build as `secrets.EVIDENCE_CONNECTION_OPTIONS_YAML`, written **verbatim**
to the gitignored `sources/google_cloud_postgresql/connection.options.yaml`
(every value is base64-encoded and Evidence decodes it, so the file must not be
parsed or re-serialised in CI). The checked-in
`sources/google_cloud_postgresql/connection.yaml` is a 45-byte stub holding only
the source name and type.

### 3.4 Step sequence and the FOR-591 fail-fast

checkout → `setup-node@20` → `npm ci` → write `.env` → write
`connection.options.yaml` → **WIF auth** → Cloud SQL Auth Proxy v2.14.1 on
`127.0.0.1:5432` with `--quota-project recently-sold-real-estate` → `npm run
sources:strict` → re-apply the dark/light favicon patch to
`node_modules/@evidence-dev/evidence/template/src/app.html` → `evidence build` →
`firebase deploy --only hosting --project fort-island-signals`.

Two FOR-591 hardenings matter for diagnosis:

- `EVIDENCE_SOURCE__google_cloud_postgresql__options: '-c statement_timeout=15000'`
  bounds every source query server-side, so a hung query fails in ~15s instead of
  running into the job's `timeout-minutes: 20`.
- `sources:strict` makes a source-query error exit non-zero rather than
  continuing with a stale/empty manifest (the FOR-589 `permission denied for
  table properties` signature).

On `failure()` **or** `cancelled()` the workflow files a Linear issue via the API
(`cancelled()` is included because a `timeout-minutes` kill concludes as
*cancelled*, not *failed* — the gap that let FOR-589 run ~2 days silently).
GitHub's native failed-workflow email to eric@fortisland.me is the backstop.

**Both alert paths only fire when a run executes and ends badly. Neither fires
when no run happens at all** — which is exactly what has been happening since
August. See Finding 1.

### 3.5 Since `5ddc512`, this dashboard's nightly deploy is shared

Recorded 2026-12-03, the day it became true. `5ddc512` merged four pages — `pages/briefings/**` and
`pages/campaigns/**` — plus two warehouse queries, `client_pipeline_briefing_live.sql` and
`campaign_snapshot_live.sql`. Those pages are **outside this document's scope**; it covers
`/signals-overview`. One property of them is not.

`daily-refresh` builds and deploys the **whole project**, not one page:

| Step | Line | Scope |
|---|---|---|
| `npm run sources:strict` | `daily-refresh.yml:148` | every source, including the two new ones |
| `npx evidence build` | `:170` | every page |
| `firebase deploy --only hosting` | `:173` | the whole site, and only if the build succeeded |

So a page or source that fails to compile now stops `/signals-overview` from being refreshed, and
the dashboard silently keeps serving the previous snapshot — the exact failure this document was
written about.

This is not hypothetical, for one specific reason: **`ci.yml` does not build pages.** It runs the
vendored-tarball guard and the fail-fast validator and nothing else, so a green check on a pull
request is not evidence that the pages in it compile. `evidence build` cannot run in CI at all —
`evidence sources` queries Cloud SQL first, and pull-request CI holds no warehouse credential. The
first compile of anything merged therefore happens in the nightly run, unattended.

Two consequences worth keeping:

- After any merge that adds or edits a page or source, **the next `daily-refresh` run is the test**.
  Watch it rather than assume it.
- This is the practical face of §8.4: SQL verified against a local Postgres and a page that compiles
  are two separate claims, and only the nightly job tests the second one.

#### The first instance, same day

This stopped being hypothetical within the hour. `campaign_snapshot_live.sql`, added by `5ddc512`,
reads **`property_source_links`** — the only reference to that table anywhere on `main`. It is not
one of the five tables `signals_dashboard_reader` can read (§2.1). Left alone, that produces:

```
sources:strict → permission denied for table property_source_links
   → job aborts; build and deploy never run
   → /signals-overview keeps serving the previous day's snapshot
```

The step order makes this unconditional: `sources:strict` (`:148`), `evidence build` (`:169`) and
`firebase deploy` (`:173`) are sequential with **no `if` guards**, so a source failure takes the
deploy with it. Only the alert step is conditional (`if: cancelled() || failure()`, `:184`) — which
is the good news: this failure *is* loud, unlike the absent-run case in Finding 1.

The other query added by the same commit, `client_pipeline_briefing_live.sql`, is clean — it reads
`properties`, `property_renovation_scores`, `target_regions` and `town_runs`, all four already read
nightly. **One table, one query, one grant.**

**Resolved — but only on the second attempt, and the first one is the lesson.** A grant
went in the same afternoon and was confirmed with
`has_table_privilege('recent_sales_reader', 'public.property_source_links', 'SELECT')`
returning `t`, the tracking issue was closed, and `4e6376c` (#15) wrote a six-table list
into the runbook on that basis. All three steps took the runbook at its word that CI
connects as `recent_sales_reader`. It does not (§2.1), so the privilege landed on a role
the nightly job never opens a connection with and the build was still going to fail.

Eric then ran it against the right role:

```sql
GRANT SELECT ON public.property_source_links TO signals_dashboard_reader;
```

Confirmed from two sides: `information_schema.role_table_grants` lists
`signals_dashboard_reader` on all six tables, and
`has_table_privilege('signals_dashboard_reader', 'public.property_source_links', 'SELECT')`
returns `t`. `recent_sales_reader` was left holding a stray, unused read on that one
table. No agent revoked it and none should: a `REVOKE` is Eric's call under FOR-512
regardless of how small its blast radius looks. As of **2026-12-03 18:47 UTC** it was still
in place, with a revoke prepared for him. Nothing in this document depends on which way
that went — see §5 for the part that is true either way.

The way the first attempt passed review is the part worth keeping. `has_table_privilege` answers the
question it is asked, and the question named the principal — so a verification that looked
exactly like proof returned `t` while testing a role nothing uses. One unchecked sentence
about CI's identity propagated into this document, the runbook, and two issues, and the
check designed to catch it inherited the same assumption. A privilege test is only as good
as the role name in it, and that name has to come from the connection, not from prose.

Two things this illustrates beyond the specific fix:

1. **The runbook called it in advance**, down to the remedy and who may apply it. The grant note in
   §2.1 is not boilerplate — it is a live constraint that a merge can trip, and it did.
2. A page nobody has looked at can now stop this dashboard refreshing. That is the coupling this
   section exists to record, and the cost of it is a day of staleness per unvalidated merge.

The fix is an additive `GRANT SELECT` on one table, **which only Eric runs** (FOR-512 /
`DATA_PROTECTION.md`); reverting the campaign half of `5ddc512` is the alternative. Neither is an
agent's call. Tracked as FOR-1781.

---

## 4. What `publishing_contracts` is, and whether `signals-overview` uses it

**It is a second Evidence source, and `signals-overview` does not touch it.**

`sources/publishing_contracts/connection.yaml`:

```yaml
name: publishing_contracts
type: duckdb
options:
  filename: ":memory:"
```

Its nine `.sql` files are DuckDB `read_csv_auto('${contract_root}/<name>.csv')`
reads over static fixture CSVs in `data/contracts/csv/`, resolved from
`EVIDENCE_VAR__contract_root` (`./data/contracts/csv` in both `.env.example` and
the workflow). It queries no database and reaches no network.

The intent is documented in `docs/architecture/publishing-contracts.md` and
ADR-003: Evidence pages should consume **curated, versioned publishing
contracts** rather than source-native tables, with JSON schemas in
`contracts/publishing/*.v1.schema.json` and a central
`contracts/publishing/metric-registry.json`. `PUBLISHING_DATA_MODE` (validated by
`scripts/validate-environment.mjs` to `sample` | `curated_export`) selects whether
those contracts are fed by sample fixtures or a real curated export. The nightly
workflow runs `PUBLISHING_DATA_MODE: sample`.

Dependency answer, precisely:

- `pages/signals-overview.md` references `google_cloud_postgresql.*` three times
  and `publishing_contracts` zero times. **No dependency.**
- The contract source is nevertheless built every night (`evidence sources` builds
  all sources), and `validate:env` requires all nine fixture CSVs to exist — so a
  missing fixture would fail the nightly build of a page that does not use them.
- The fixture values are frozen sample data (e.g. `signals_overview.csv`:
  `sale_events_30d=284`, `high_band_candidate_count=127`, `data_as_of=2026-04-14`,
  `model_version=v1`). They are **not** live numbers and must never be presented
  as such. The runbook used to call this a "known limitation (by design)" — only the Cloud
  SQL-backed Signals Overview family and `built_at` refreshing nightly. `4e6376c` (#15)
  deleted that paragraph, and rightly: with no page reading these CSVs, every page that
  exists *does* refresh nightly, so the limitation had no page left to apply to. It is the
  fixtures that are frozen, not any published number.
- **How frozen:** the CSVs carry `data_as_of` of **2026-04-13** or **2026-04-14**, and
  `data/contracts/csv/` has not been touched in git since **`e755f3f` (2026-04-15)**. Any page
  rendering a `publishing_contracts` source publishes eight-month-old sample numbers with no
  visual signal that they are samples.
- **Their shape, which is easy to mis-state:** six of the nine CSVs hold a single row
  (`campaign_snapshot`, `client_pipeline_briefing`, `market_proof_overview`,
  `market_sale_activity`, `signals_overview`); the other three are small breakdowns —
  `signals_overview_county` and `geographic_coverage` 14 rows each,
  `market_sale_activity_weekly` 12, `market_sale_activity_geography` 6. They are
  contract-*shape* fixtures: enough rows to exercise a template, never enough to be evidence.

### 4.1 Why no page consumes them any more

The pages these fixtures were built for existed and were deliberately deleted. Commit
**`10708dd`** (2026-04-15) is the cleanest statement of the sample-data-to-live transition in this
repo's history, and it says so in its own words:

> - Build pages/signals-overview.md backed by live postgres data
> - **Remove all prior sample-data proof/briefing/campaign pages**
> - Redirect root to /signals-overview

It removed ten pages in one commit — all four under `pages/briefings/` and `pages/campaigns/`, and
all six under `pages/proof/` — in the same change that registered `@evidence-dev/postgres` and added
`sources/google_cloud_postgresql/`.

The sequence that day is worth keeping, because it reads as a decision rather than a cleanup:
`e755f3f` at **10:20** expanded the contract schemas and *added* geography breakdown pages;
`10708dd` at **16:00**, five hours and forty minutes later, deleted every page that fed from them and
pointed the site at live Postgres instead.

Consequence for anyone restoring those pages: the fixtures they were written against are still in
the repo and still resolve, so a restored page **will build and will render numbers** — it simply
renders April's samples. Rebuilding such a page on live warehouse data is a rewrite of its queries,
not a revert of this commit.

That rewrite has since happened. `5ddc512` (2026-12-03) put all four briefing and campaign pages
back on `google_cloud_postgresql`, on two new source queries rather than the fixtures — the right
way round. See §3.5 for the one way that now touches this dashboard.

---

## 5. Recent change note — rsre geo-scoping fix (FOR-1014)

> **Read this section with Finding 5.** FOR-1014 repaired the per-ZIP URL and
> re-enabled zip mode; it is *not* what stopped the out-of-state writes. That
> was FOR-786/FOR-793 on 2026-08-01/02, eighteen days earlier, as the
> `properties` timestamps show.

- **Commit `79bd3a7`**, PR
  [ericHakanson/recently-sold-real-estate#21](https://github.com/ericHakanson/recently-sold-real-estate/pull/21),
  authored 2026-08-19, **merged 2026-08-20T00:34Z**. It is the current tip of
  rsre `main`.
  **Correction to the brief:** this landed ~3 months ago, not this week.
- **What changed:** `construct_zillow_url()` in `scripts/scrape_zillow_sold.py`
  now returns a plain `https://www.zillow.com/{zip}/sold/` for ZIP searches. The
  `_rb` suffix was dropped (per-ZIP `_rb/sold/` was 404ing) and the
  `?searchQueryState=` sort machinery was removed entirely — Zillow blocks it, and
  the plain `/sold/` path is already newest-first. `sort` survives as a validated
  no-op: `None` or `"newest"` pass, anything else raises `ValueError`.
  `_build_sold_search_targets()` in `discover_zillow_sold.py` never appends
  `searchQueryState` to a URL it constructs; an explicit operator `--url`
  override is passed through untouched and fail-closed downstream by the FOR-793
  geo-sanity gate. Merge evidence on the PR: `verify_sold_url --zip 02139,02143
  --state MA` → PASS 41/41 in-state MA.
- **`SOLD_DISCOVERY_MODE`:** the in-repo default is **`town`**
  (`DEFAULT_SOLD_DISCOVERY_MODE = SOLD_DISCOVERY_MODE_TOWN`, set by FOR-786 in
  `4da9f10`). In `zip` mode, a town fans out to one plain `/{zip}/sold/` search
  per `target_regions` ZIP under a single `discovery_run`, deduplicated within the
  run. **[unverified: the brief states the Mini's `.env` was flipped to `zip`. That
  could not be confirmed from this machine (not the Mini), and it contradicts the
  FOR-792 and FOR-793 runbooks, which both tell the operator that
  `SOLD_DISCOVERY_MODE` "should be `town`". Worth reconciling — the runbooks are the
  triage instructions an alert will send Eric to.]** A related docstring in
  `run_sold_discovery()` still calls `zip` "the default", which is stale text from
  FOR-691.
- **Expected effect on this dashboard:** deeper per-ZIP sold coverage in dense
  towns should produce a one-time in-state MA `LATE_SALE` backfill wave as
  previously-missed sales are seen for the first time. That lifts
  `town_runs.late_sale_count`, hence the **Sales Detected** tile, and lifts the
  `property_detail_snapshots` / `property_renovation_scores` tiles as enrichment
  follows.
  **But it cannot show up on the dashboard while the nightly refresh is
  disabled.** The dashboard's numbers are a snapshot from 2026-08-26 — six days
  after this merge — so most of any backfill wave is already invisible behind the
  freeze rather than pending. Re-enabling the refresh (Finding 1) is what will
  surface it, and the step-change will appear all at once, not gradually.

### `fortisland_operations` is out of scope — confirmed

The `fortIslandOperations` money-path database (`fortisland_operations`) **does not
feed this dashboard.** Verified: a repo-wide grep of `analytics-platform` for
`fortisland_operations` / `fortIslandOperations` across `.yaml`, `.yml`, `.sql`,
`.md`, `.mjs` and `.json` returns **zero** matches outside `node_modules`.
`sources/` contains exactly two sources — `google_cloud_postgresql` (Cloud SQL
instance `recently-sold-real-estate:…:recently-sold-postgres`, database
`real_estate`) and `publishing_contracts` (in-memory DuckDB over local CSVs).
There is no third connection, no cross-database query, and no credential for the
operations DB anywhere in this repo.

---

## 6. Findings — what is broken, and why

### Finding 1 — the nightly refresh is not running (root cause confirmed)

> **Resolved 2026-12-03.** The workflow was re-enabled with Eric's explicit approval and the
> schedule has held: `daily-refresh` reports state `active`, and the last four scheduled runs
> all succeeded (most recent **2026-12-03T05:08:38Z**). Everything below is the original
> 2026-11-16 diagnosis, kept because the gap it identifies — **no alert can fire for a
> workflow that never starts** — is still open. See [§7](#7-open-items-this-document-could-not-verify).

| Evidence | Value |
|---|---|
| Workflow state (GitHub API) | **`disabled_inactivity`** |
| Last `daily-refresh` run | **2026-08-26T04:59:39Z**, `success`, 2m16s |
| Last push to `main` | **2026-06-26T16:30:18Z** |
| `built_at` in the served HTML | **`Wed Aug 26 2026 00:00:00 GMT+0000`** |

GitHub disables scheduled workflows in a repository with no commit activity for
60 days. Last push 2026-06-26 + ~61 days = the last run on 2026-08-26. The other
two workflows (`ci`, `data-delete-guardrail`) are still `active` — they are
event-triggered, so the inactivity rule does not reach them.

**`active` is not the same as working, and `data-delete-guardrail` proved it six days
running.** From **2026-12-03 to 2026-12-09** all 28 of its runs ended in `startup_failure`.
GitHub enforced a new default Actions policy on **2026-12-02** that blocks
`pull_request_target` in **public** repositories; this repository is public, and the workflow
file had been untouched since 2026-06-26, so the cause was entirely outside it. A policy
block kills the run before any job is created, which means it published **no check-run at
all** — no red X, no annotation, no log — and a PR rollup that read green while being one row
short. Fixed 2026-12-09 by a repository Actions event policy (id `28198`) allowing the six
triggers these three workflows actually use (FOR-1822).

This is the third instance of the failure mode the bullets below name, and the sharpest: the
`daily-refresh` outage was a workflow that never started, and this was a workflow that
started and then had no jobs to report. Both are absences, and neither of the two alert paths
can see an absence. `active` in the GitHub API answers "is this workflow enabled" — not "can
it run", and not "did it do anything.

Consequences:

- The dashboard has been serving an 2026-08-26 snapshot for ~82 days. Nothing is
  "stale by three months" in the data itself; the build simply stopped.
- **No alert fired, and none could.** Both alert paths (the Linear issue on
  `failure() || cancelled()`, and GitHub's failed-workflow email) are triggered by
  a run that ends badly. A workflow that never starts produces neither. This is
  the one failure mode FOR-591's hardening does not cover: it made failures loud,
  not absences.
- Re-enabling is a UI/API action in the repo's Actions tab (or any push to
  `main`). **Not done in the 2026-11-16 session** — out of scope for a read-only task, and
  it would immediately trigger a deploy. It was done later, on request; see the note above.

Worth noting for whatever replaces this: the freeze is a property of *GitHub cron*
plus *repo inactivity*, not of Evidence or Firebase. A refresh driven from the
Mini (where the pipeline already runs on `launchd`) or from Cloud Scheduler would
not have this failure mode. A liveness check — "alert if no successful deploy in
36 hours" — is the missing control regardless of host.

### Finding 2 — the CARTO basemap: there is no Fort Island API key to expire

The "API KEY REQUIRED / carto.com/basemaps/apikey" watermarks are CARTO's own
tiles telling us the request is unauthenticated.

`pages/signals-overview.md` passes no `basemap` prop to `<AreaMap>`, so Evidence
falls back to its built-in default
(`node_modules/@evidence-dev/core-components/dist/unsorted/viz/map/BaseMap.svelte:84`):

```
https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png
```

That URL carries no key, and **a repo-wide search finds no CARTO key, token or
account reference anywhere** in this project. So this is not an expired Fort
Island credential: CARTO began gating that formerly-open basemap endpoint, and
Evidence's hard-coded default now returns watermark tiles for everyone.

Two independent fixes, both one-line:

1. Pass a keyless tile source, or
2. Get a CARTO account and append its key to the default URL.

**Resolved 2026-11-16** by option 1: the page passes a `basemap` of
`https://tile.openstreetmap.org/{z}/{x}/{y}.png` with the required
`attribution`. If this page's traffic ever grows beyond light use, OSM's tile
usage policy expects a move to a paid or self-hosted tile source — option 2 is
the obvious successor.

> **Gotcha, learned the hard way.** A Leaflet tile template contains
> `{z}/{x}/{y}`, and inline `{...}` in an Evidence **markdown** page is parsed as
> a Svelte expression — passing the URL as a plain inline prop fails the build
> with `'z' is not defined` at `.evidence/template/src/pages/signals-overview/+page.md`.
> (Evidence's own default never hits this because it lives in a `.svelte` file.)
> Define the URL in a `<script>` block at the top of the page and pass it by
> name. Note this breaks the **build**, not the site: `evidence build` fails
> before the Firebase deploy step, so the previous good build keeps serving.

The choropleth itself — the county polygons and their values — is drawn from
`static/geo/ma-counties.geojson` and the query, and is unaffected by the basemap.
Only the underlying imagery is broken.

### Finding 3 — the funnel: three separate issues, only one of them a bug

**(a) 74,734 vs 4,595 is not an inconsistency.** The "Total Properties" tile is
`count(distinct property_id) from properties` with **no date filter at all** —
all-time portfolio. The funnel's first stage is `properties` with `created_at >=
now() - 30 days`. Different populations by design. The page says activity stats
are trailing-30-day but presents the all-time portfolio tiles in the same block,
which is what makes it read as a contradiction.

**(b) Four stages, not five, is intentional.** Commit `68d5798` ("Fix funnel SQL:
consistent cohort, strict subset stages", 2026-04-15) rewrote the funnel as
nested CTEs and removed the `With Sale Record` stage on the grounds that "a sale
is an outcome, not a pipeline step". The earlier five-stage version measured a
different population at every stage (stages 4–5 had no `properties` join at all,
so no state filter), which is why the old 52,840 base and 29.7% yield are not
comparable with today's numbers. Commit `341f238` then dropped the `state = 'MA'`
filter from the base "now covers all states" — **but left the stage labelled
`MA Properties`.** That label is simply wrong now and should be renamed; it is
cosmetic, but it is on a customer-facing proof page.

**(c) Stage 1 → stage 2 at 100% is the real anomaly, and here is the mechanism to
check first.** `properties.created_at` is **not a creation timestamp.**
`scripts/load_zillow_listings.py:291` upserts with:

```sql
ON CONFLICT (street_address, COALESCE(unit, ''), city, state, zip_code)
DO UPDATE SET county = COALESCE(EXCLUDED.county, properties.county),
              created_at = EXCLUDED.created_at   -- "Update timestamp to track last seen"
```

So every re-observation by the Zillow **listing** loader resets `created_at` to
`now()`. The detail loader is the opposite —
`scripts/load_property_details.py:386` does `DO UPDATE SET created_at =
public.properties.created_at`, preserving it.

That means the funnel base and the county map are both really **"properties last
seen in the last 30 days"**, not "new properties". Two consequences:

- The funnel is not the acquisition funnel its prose describes ("Properties enter
  the funnel when first observed"). It is a *recently-touched* cohort.
- A 4,595 → 4,595 (100%) first transition says every property touched in that
  window also had a detail snapshot in that window. Since enrichment is
  explicitly *targeted, not universal*, that should be impossible — unless the
  listing-load path contributed nothing in that window, leaving only
  enrichment-path rows in the cohort. That is precisely the signature of the sold
  discovery regression FOR-1014 fixed on 2026-08-20, six days before the last
  build. **[unverified — this is a hypothesis, not a measurement. Confirming it
  needs read-only `SELECT`s against `real_estate`, which this task did not run:
  the credentials live in secrets/`connection.options.yaml` and reading them was
  out of bounds.]** The three queries that would settle it: count
  `properties` by `created_at` day over that window; the same split by whether a
  `property_detail_snapshots` row exists; and `town_runs` stage statuses and
  `new_listing_count` for August.

> **Update, 2026-11-16 — structural, not the regression.** The refresh was
> re-enabled and a `workflow_dispatch` build deployed the same day. On fresh
> data the funnel reads **1,545 → 1,545 → 1,545 → 295 (19.09%)** — now *three*
> identical stages, so this was never a symptom of the pre-FOR-1014 scraping
> regression. The same build's "Properties Scraped" tile is **1,695**, which is
> *larger* than the funnel's own base of 1,545. The base therefore cannot be
> "properties observed in a listing feed" as the page's prose claimed: rows
> reach `properties` as they are **enriched**, which makes stages 1–3
> tautological by construction and leaves the stage-4 candidate rate as the only
> informative number. The stage label and the page prose were corrected the same
> day; the underlying query semantics were left alone, since redefining the
> funnel's base is a product decision, not a labelling fix.
>
> The same build also shows **States Covered = 47** against a page whose map is a
> Massachusetts choropleth — either substantial out-of-region history in
> `properties` or an address-parsing problem, and the funnel counts all of it.
> **Resolved 2026-11-16: it is real out-of-region history, not an address-parsing
> problem.** See Finding 5.

**(d) Minor, but it caused the confusion in the first place:** the freshness line
rendered `built_at` as a raw JavaScript `Date`. The build produced the Postgres
`date` `2026-08-26`, which the served HTML showed as
`Wed Aug 26 2026 00:00:00 GMT+0000`; a browser in Eastern time re-rendered that
same instant as **Tue Aug 25 2026**, one day earlier than the actual build — so
the displayed date was systematically a day behind for any viewer west of UTC.

**Fixed 2026-11-16.** `built_at` is now formatted server-side as text
(`to_char(now() at time zone 'America/New_York', …)`), which leaves the client no
timezone to shift, and the result is surfaced as a **"Last refreshed" line at the
top of the page** rather than buried in the caveat blockquote. Anything added
later that wants a date on this page should follow the same rule: format in SQL,
never interpolate a bare `Date` into Evidence markdown.

### Finding 4 — a stale query manifest renders a chart silently blank

Found on 2026-11-16 while verifying a deploy, and **not fixed**. This one matters
more than it looks, because its failure mode is invisible: no error, no empty
state, just a chart that isn't there.

How the page gets its numbers at runtime:

| Request | URL shape | Stable across deploys? |
|---|---|---|
| Query manifest | `/api/<route-hash>/<hash>/all-queries.json` | **yes** — same URL every deploy |
| Query results | `/api/prerendered_queries/<content-hash>.arrow` | **no** — the name changes whenever the data changes |

The manifest is a tiny JSON mapping each page query to its current Arrow file:

```json
{"glance_data":"922fefb1…","county_map_data_data":"394ed014…","funnel_data":"e7b3bd06…"}
```

`firebase.json` gives everything outside `/_evidence/**` —
**including `/api/**`** — `public, max-age=3600, stale-while-revalidate=86400`.
So for an hour after a deploy (and up to a day under `stale-while-revalidate`), a
returning visitor can hold a **stale manifest** naming an Arrow file the new
deploy no longer contains.

What happens then is the nasty part. `firebase.json` also rewrites `**` to
`/index.html`, so the missing Arrow file does **not** 404 — it returns the
page's own HTML with **HTTP 200** and `content-type: text/html`. The client
cannot tell the file is missing; it just fails to parse and the component renders
empty.

Observed concretely on this page: before the 2026-11-16 label change
`funnel_data` was `c230caf00caebff272415f13c20c3f68`; after it, `e7b3bd06…`.
A browser holding the pre-deploy manifest requested the `c230caf0…` file, got
8,272 bytes of `<!doctype html>` back with a 200, and the Renovation Funnel
rendered as blank space under its own heading and prose. The glance tiles and the
map were unaffected, because their Arrow files happened not to change that deploy
— so the page looked *partly* fine, which makes it harder to spot.

Consequences worth weighing before this page is linked from the marketing site:

- Any deploy that changes a number — i.e. **every nightly refresh** — can leave
  recent visitors with a silently blank chart for up to an hour.
- A Squarespace iframe embed inherits the same behaviour.
- Nothing alerts on it. The build is green, the deploy is green, and the page
  returns 200.

**Fixed 2026-11-16** by adding a `/api/**` headers entry with
`Cache-Control: no-cache`, so the manifest is revalidated on every load. The
files involved are a few hundred bytes to a few KB and revalidation is a cheap
`304`, so the cost is negligible.

> **That first fix was incomplete, and the gap bit within the hour.** There are
> **two** stable-URL manifests, not one. `/api/.../all-queries.json` maps page
> queries to Arrow files; **`/data/manifest.json`** lists the source tables the
> in-browser DuckDB registers in its catalog. Only the first was covered.
>
> When the nationwide state map shipped later the same day, a browser holding a
> stale `/data/manifest.json` had no `signals_overview_state_map` in its catalog,
> so the page rendered
> `Catalog Error: Table with name signals_overview_state_map does not exist!`
> in place of the map **and** its table, and fell back to stale data elsewhere —
> the brand-new "Last refreshed" line rendered in the *old* raw-`Date` format
> because the fallback ran against the previous build's parquet. The deployed
> site was correct throughout: `evidence sources` logged
> `signals_overview_state_map ✔ Finished, wrote 47 rows` and the deployed
> manifest listed the table. Only the cached pointer was stale.
>
> Note this failure is *louder* than the original: a missing Arrow file renders
> blank, a missing catalog entry renders a red error box. Both are caused by the
> same stale pointer.
>
> `/data/manifest.json` now carries `no-cache` as well. The parquet files beneath
> it are content-addressed (`/data/<source>/<table>/<hash>/<table>.parquet`) and
> keep the default cache — only the manifest is a mutable pointer.
>
> **The lesson worth keeping:** when a deploy changes content-addressed file
> names, *every* stable URL that points at them has to be revalidated. Find them
> all before declaring this class of bug closed — the way to enumerate them is to
> load the page with a cold cache and list the requests that are not
> content-hashed.

Two caveats recorded deliberately:

- **Firebase does not document header precedence for overlapping `source`
  globs.** `full-config` says only that "Matching rules are applied in the order
  they are defined"; the explicit *first-rule-wins* language covers redirects and
  rewrites, not headers, and nothing states what happens when two matching
  entries set the same header name. So `/api/**` overriding `/**` is **verified
  empirically against the deployed site**, not assumed — if you restructure this
  block, re-check with `curl -I` rather than trusting the ordering.
  **Measured 2026-11-16 after deploy:** `/api/pagesManifest.json` and
  `/api/prerendered_queries/<hash>.arrow` both return `cache-control: no-cache`,
  while `/signals-overview` still returns
  `public, max-age=3600, stale-while-revalidate=86400`. The later, more specific
  entry does win — but that is an observation about current behaviour, not a
  documented guarantee.
- The `/_evidence/**` entry above it is **dead**: no such path is served. The
  content-hashed assets actually live under `/_app/immutable/**`, which therefore
  gets the one-hour rule rather than the intended immutable one. Harmless but
  wasteful, and left alone here to keep this change to the correctness fix.

Still outstanding: a missing data file continues to return the SPA fallback with
**HTTP 200** rather than a 404, because of the `**` rewrite. The caching fix
removes the common way to *reach* that state, but not the state itself. A
`404.html` or a narrower rewrite would convert a silent blank chart into a
visible, debuggable failure, and is worth doing on its own merits.

---

### Finding 5 — the 12,003 out-of-state rows are real, and the fix credited with stopping them didn't

**Measured 2026-11-16** with read-only `SELECT`s against `real_estate`
(`SET default_transaction_read_only = on` plus `BEGIN READ ONLY`, as
`signals_dashboard_reader` — the dashboard's own read-only role, holding the grants on
`properties` that `recent_sales_reader` does not, while `recent_sales_reader` holds
`recent_sold_v2`, which this role does not. **Neither set is a subset of the other** —
which is precisely what the word "narrower" got wrong, and what made the wrong role name
look plausible for as long as it did).

| | rows |
|---|---|
| `properties`, all time | 79,688 |
| Massachusetts | 67,685 |
| 46 other states | 12,003 (15.1%) |

47 distinct `state` values with no NULL or blank ones, so `States Covered = 47`
is counting real two-letter states and the nationwide map hides nothing.

**It is not an address-parsing problem.** In a 25-row random sample of non-MA
rows, every row carries a ZIP belonging to its state — DE 19802, TN 37203,
NJ 07726, CA 92335/90034/92869/96003, NY 11784/14623, NC 27527/27520/27020,
PA 19083/19601, KS 66061, VA 23069, OH 44055. Not one MA ZIP on a non-MA row.
`address_utils.py` is doing its job; these describe genuinely out-of-state
properties that Zillow returned.

They arrive in bursts, which is the signature of a whole-region result set rather
than scattered mis-hits: every Manalapan/Englishtown NJ 07726 row in the sample
landed inside a four-minute window on 2026-03-02.

#### What actually stopped it — and it was not FOR-1014

`max(created_at)` per state is a **last-seen** timestamp on the listing path
(see Finding 3(c) and `load_zillow_listings.py:291`), so it dates the last time
the scraper wrote that row. 44 of the 46 out-of-state states were last seen on or
before **2026-08-02**; the other 42 stop in July. The complete set touched in
August or later is:

| non-MA state | last seen (UTC) |
|---|---|
| TX | 2026-08-02 20:41 |
| AL | 2026-08-02 20:43 |
| NH | 2026-08-20 10:10 |
| FL | 2026-09-25 02:31 |

FOR-1014 is routinely credited with ending the out-of-state writes, and §5 of
this document repeats that. **It did not.** Three rsre commits land on exactly
the observed cutoff, eighteen days earlier:

| commit | date | what it did |
|---|---|---|
| `4da9f10` | 2026-08-01 | FOR-786: make **town** the default sold-discovery mode, retiring per-ZIP |
| `99eb1b8` | 2026-08-02 | FOR-793: geo-sanity **pre-write gate** — blocks wrong-region SOLD batches at the door |
| `ceca06a` | 2026-08-02 | FOR-792: NEW_SALE signal-floor alarm |

So the real sequence is: through 2026-07-31 the scraper ran per-ZIP against the
region-less Zillow URL, which served fallback metro regions, and wrote genuine
out-of-state cards — the 12,003 rows, March to July. On 08-01 FOR-786 switched
the default to town-scoped URLs, which do not hit fallback regions. On 08-02
FOR-793 added a pre-write gate that rejects wrong-region batches regardless of
mode. The TX and AL rows at 20:41 and 20:43 on 08-02 are the last batch through
the door. FOR-1014 (`79bd3a7`, 2026-08-19 20:34 ET = **2026-08-20 00:34 UTC**)
came later and did something different: it repaired the per-ZIP URL so zip mode
could be safely re-enabled for roughly 6× dense-town depth, and flipped the Mini
back to zip. An improvement, not the stopper.

Splitting FOR-786 from FOR-793 as the proximate cause needs the Mini's `.env`
and deploy history, which is not readable from here. The gate is the surer
mechanism, since it blocks writes irrespective of mode and merged on the exact
stop date.

#### The two post-fix groups, and a real gap in the gate

Neither is a continuing region leak, but one of them exposes a structural blind
spot:

- **Three rows in Plaistow, NH 03865**, at 10:10:46, :49 and :53 UTC on
  2026-08-20 — a single seven-second batch, and note that this is **9.5 hours
  after** FOR-1014 flipped the Mini back to zip mode, not before it. Plaistow
  abuts Haverhill, in Essex County, which is monitored. Real NH addresses with a
  correct NH ZIP. This is **border bleed** from a zip-bounds search of a border
  town — a different mechanism from fallback-region substitution, and not a
  regression of the old bug.
- **One row, `Shearwater Parkway`, `Saint augustine`, FL 32092**, 2026-09-25. No
  house number, city cased as `Saint augustine` where every other sampled row is
  title-cased, and `latitude`, `longitude`, `property_type` and `county` all
  NULL — created by the listing loader and never enriched. A community or
  new-construction listing that slipped through once in two months.

Both slip past FOR-793 for the same reason: **the gate asserts on a batch-level
in-state fraction, not per property.** Three border properties inside an
otherwise-Massachusetts batch pass the fraction test, and so does a lone
out-of-state straggler. FOR-1014's own `GEO-VERIFY-EVIDENCE` has the same shape —
it asserts *towns* ("41/41 in-state"), so property-level bleed cannot trip it
either. A per-property assertion would catch both classes. Low priority on the
evidence: four rows in three months.

All four rows have `county` NULL, so none of them can reach the county map, which
joins `target_regions`.

#### Collateral finding: collection never stopped

The Massachusetts rows' `max(created_at)` was **2026-11-16 23:26 UTC**, minutes
before this query ran. The Mini has been writing to Cloud SQL continuously
throughout the dashboard's three-month staleness. That independently confirms
Finding 1 from the data side: the outage was entirely publish-side, and no
collected data was lost — the first run after the unfreeze had about three months of
accumulated Massachusetts data waiting for it.

#### What can and cannot be scoped by county

The four NULL-county rows above are not an anomaly; they are the designed behaviour showing
through. Read from rsre's own migrations:

| | |
|---|---|
| `properties.county` | **The sound path.** Migration `014_add_county_to_properties.sql` adds it as "a nullable enrichment attribute derived from `public.target_regions`", indexed as `idx_properties_state_county (state, county)` explicitly for "dashboard filters and county-level rollups". It is **not** part of the property identity key. |
| How it gets populated | `scripts/load_target_regions.py` then `scripts/backfill_county.py`. Because it is a backfill rather than a constraint, **coverage is never guaranteed** — exactly like `latitude`/`longitude`. |
| The join underneath it | `(zip_code, state)` → `target_regions`, carrying `uq_target_regions_zip_state` and its own index. ZIP is the key, **paired with state**. Worth noting that the live `signals_overview_county_map.sql` joins on `p.zip_code = tr.zip_code` alone, dropping the second half of the declared key (§2.2). Harmless while `target_regions` is Massachusetts-only and ZIPs do not in practice straddle states — but it is the declared key half-used, in a table that now holds 12,003 out-of-state rows. One mitigation is accidental rather than designed: the select emits `p.state \|\| '-' \|\| tr.county`, pairing the *property's* state with the *join's* county, so a genuine mismatch would surface as a malformed id such as `NH-Essex` rather than quietly merging into the right bucket. |
| `target_regions.city` | **Not a join key, and the schema says so twice.** Migration 015's header: "city is stored for QA / audit purposes only; it is NOT the join key." The column comment: "city name from CSV (QA reference only)." |
| `town_runs` | **No county column at all** — 34 columns in migration `018_create_town_runs.sql`, not one of them county. Its geographic grain is `geography`, a town name. |

So the two families of metric are not equally scopable, and the difference is structural:

- **Property-level metrics** (anything counted from `properties`, `sales`,
  `property_renovation_scores`) can be rolled up by county soundly, subject to a coverage caveat
  that bites in **two different places by two different mechanisms.** They are easy to conflate —
  an earlier draft of this section did:

  | Where | Mechanism | Symptom |
  |---|---|---|
  | Anything reading `properties.county` | The backfill never ran, or ran before the ZIP was added to `TARGET_REGIONS.csv`, so the column is NULL. | The row fails any `county in (...)` predicate silently and drops out of the metric. Numerator and denominator often move together, so shares stay plausible while being wrong. |
  | `signals_overview_county_map.sql` | The column is **never read at all.** County is recomputed per query: `left join target_regions tr on p.zip_code = tr.zip_code`, then filtered on `tr.county is not null and tr.county != ''`. | A property whose ZIP is absent from `target_regions` drops out of the map while remaining in the headline counts. |

  Same root cause — a ZIP missing from `TARGET_REGIONS.csv` — and they fail independently.

- **So the repo derives county two ways, and nothing reconciles them.** The map recomputes it at
  query time; everything reading `properties.county` uses whatever the last `backfill_county.py` run
  wrote. Edit `TARGET_REGIONS.csv` and the two diverge until the backfill is re-run, and no page
  would show the divergence. Neither derivation is wrong on its own. Worth settling deliberately:
  one derivation, or an explicit check that the two agree.
- **Run-level metrics** (anything from `town_runs` — pass rates, stage counters, `late_sale_count`)
  **cannot**, not without mapping town → county through the one column the schema declares unfit for
  joining. Any county-scoped claim about pipeline health therefore rests on a join the DDL
  disclaims. State the grain, or don't make the claim.

---

## 7. Open items this document could not verify

| Item | Why | How to close it |
|---|---|---|
| Whether the Mini is still scraping at all, and in which `SOLD_DISCOVERY_MODE` | This checkout is on a MacBook Air; no `launchd` jobs, and the local `.env` has no `SOLD_DISCOVERY_MODE` | Check `launchctl list` and `.env` on the Mini; read `logs/town_batches/` and recent `town_runs` rows |
| Actual row counts behind the funnel's 100% first transition | The 2026-11-16 read-only session covered `properties` only, not the funnel's stage tables | Read-only `SELECT`s as `signals_dashboard_reader` against `property_detail_snapshots` and `property_renovation_scores` |
| Whether FOR-786 (town default) or FOR-793 (pre-write gate) was the proximate stop on 2026-08-02 | Needs the Mini's `.env` and deploy history; not readable from this machine | Compare the Mini's deployed `SOLD_DISCOVERY_MODE` and deploy timestamps against the two commit dates (Finding 5) |
| Current shard coverage (88 municipalities, Essex + Middlesex) | Stated by the briefing as of 2026-04-13 | `scripts/ema_shards.py` on the Mini + recent `town_runs.geography` distinct values |
| Whether the Aug-20 → Aug-26 window already shows the FOR-1014 `LATE_SALE` lift | Same DB access gap | `town_runs.late_sale_count` by `cycle_date` across August |
| ~~Evidence.dev licensing/pricing position~~ | **Closed 2026-12-03** | Answered in [§8](#8-platform-position--the-evidence-framework-underneath) and in `evidence-platform-reassessment.md`: v40 is MIT and unpublished since 2026-02-06; Studio Team is $2,500/mo; Core is declined, not deferred |

---

## 8. Platform position — the Evidence framework underneath

Added 2026-12-03. The full workup, covering all four places Evidence touches the business, is
[`evidence-platform-reassessment.md`](../../evidence-platform-reassessment.md). This section records
only what bears on `/signals-overview`.

> **A word about "frozen."** The headline at the top of this document uses it for the dashboard's
> **data**, which was stale and is now refreshing again. This section uses it for the **framework**,
> which is no longer published upstream. Two unrelated problems: the first is fixed, the second is
> permanent and accepted.

### 8.1 The position, in one line

This dashboard is built on Evidence **v40** (`@evidence-dev/evidence@40.1.8`), which is no longer
published upstream and never will be again. **Staying on it is a decision, not a deferral** — there
is no migration pending and none is planned.

### 8.2 What changed upstream

| Fact | Verified against |
|---|---|
| The **entire `@evidence-dev` npm scope** — framework, SDK, every datasource plugin, `universal-sql` — last published **2026-02-06** | registry.npmjs.org |
| `@evidence-dev/evidence@40.1.8`, still MIT-licensed | same |
| **Evidence Core** announced **2026-08-26** as the open-source framework behind Evidence Studio; v40 is now described upstream as "our previous open-source project" | evidence.dev/blog/evidence-core |
| The GitHub repo is active — pushed 2026-12-02, Core at tag `v2.2.1` — but what it ships is Core, not v40 | GitHub API |
| **Core queries the warehouse live**, self-hosts as a **Docker container**, and has **no static build command** (`serve`, not `build`) | docs.evidence.dev/self-host, /cli/commands |
| **Self-hosted Core forces HTTP Basic Auth** — the server refuses to start on a non-localhost `--host` without credentials, and the documented bypass is for private networks (VPN, Tailscale, internal VPC) | docs.evidence.dev/cli/commands |
| Self-hosted Core has no access controls, no row-level security, no embedded analytics | Evidence's own Self-Host vs Studio table |
| Studio Team is **$2,500/month** flat; row-level rules and embedding are Enterprise, custom-priced | evidence.dev/pricing |

### 8.3 Why Core is not this dashboard's upgrade path

Everything in [§3](#3-refresh-mechanics) depends on the build producing a **static artifact**:
`npm ci` → `evidence build` → `firebase deploy`, leaving HTML and parquet on a CDN. The only
database credential involved lives in a GitHub secret and is used for the length of one nightly run.
Nothing holds a credential at rest and there is no server to attack.

Core replaces that with a long-running container holding a live warehouse credential, and then
requires Basic Auth in front of it — which a public, no-login dashboard cannot have. For this
workload Core is not a newer version of what runs here. It is a different architecture that costs
the hosting model and the security posture and returns nothing this page needs.

**Declined deliberately.** Not deferred.

### 8.4 What the freeze actually risks

Measured on this repo, 2026-12-03:

```
npm audit            → 58 advisories: 11 critical, 21 high, 25 moderate, 1 low
npm audit --omit=dev → identical
```

Four `@evidence-dev` packages report **no fix available**, because no newer version exists.

**This is not a breach risk.** The root CVEs are Storybook and Vitest dev-server issues plus a long
tail of transitive DoS/ReDoS in `brace-expansion`, `minimatch`, `js-yaml`, `lodash`, `nanoid`,
`devalue` and `browserslist`. What gets deployed is static HTML and parquet — no server, no Node
runtime at request time, nothing listening.

**The real risk is a build break with no upstream fix**: one day a transitive dependency, a Node
release or a platform change stops `evidence build` from working, and nobody is shipping a v40 patch.

**And verifying SQL is not verifying a page.** The two halves of this stack fail independently, and
only one of them can be checked without warehouse credentials. A query can be proved correct against
a local Postgres loaded with rsre's own migrations — columns, joins, semantics all exercised against
real DDL — while the page that renders it has never been compiled, because `evidence build` runs
`evidence sources` first and the nightly run is the first place that happens.

Be careful about what "compiled" buys, though: measured under FOR-1784 (table below), compiling a
page does **not** exercise its query references or its component props. Those resolve at render
time. So the page half is not "unverified until the build" — for those classes it is unverified
full stop, by anything automated. §8.6 is the list of ways that second
half fails silently, and a frozen toolchain is why nobody upstream will make those failures louder.
Treat "the SQL is verified" and "the page builds" as two separate claims; do not let the first stand
in for the second. And since FOR-1784 there is a third, narrower claim worth keeping distinct from
both: **"the SQL executes against the real schema."** A local Postgres loaded from rsre's migrations
can establish that one without warehouse credentials. It is the only one of the three a fixture
turned out to be able to prove.

**What a pull request proves, and what it still doesn't.** `scripts/validate-page-sources.mjs`
(`npm run validate:pages`, wired into `ci.yml` by
[#20](https://github.com/ericHakanson/analytics-platform/pull/20), FOR-1776) moved three
assertions onto the PR path, all of them credential-free:

| Checked on a PR | Not checked on a PR |
|---|---|
| Every fenced `sql` block in a page names a source that exists | Columns — a query selecting a column that isn't there |
| Every component a page uses is exported by the installed `core-components` (121 names, read statically out of `node_modules`) | Props — a component that exists but is passed something it doesn't take, e.g. `lng` where v40 wants `long` (§8.6) |
| Every table a `postgres`-type source reads appears on `contracts/warehouse/granted-tables.txt` | Formats, template syntax, and whether the SQL is valid SQL at all |

**That right-hand column used to be headed "still unchecked until `evidence build` runs",
which was wrong, and wrong in the dangerous direction.** It implied the nightly build is a
later net that catches those three. It is not. Measured 2026-12-04 under FOR-1784, by breaking
each one deliberately on a page and running a real `evidence build` against a fixture Postgres
loaded from rsre's own migrations:

| deliberate defect | `validate:pages` | real `evidence build` |
|---|---|---|
| `BigValue value=` names a column no source returns | passes | **passes** |
| `<Column id=>` names a column that does not exist | passes | **passes** |
| `AreaMap areaCol=` names a column that does not exist | passes | **passes** |
| an `AreaMap` prop renamed (`startingLong` → `startingLng`) — the `lng`/`long` class | passes | **passes** |
| `BigValue fmt=` names a format that is not registered | passes | **passes** |
| a source query naming a column that does not exist | passes | **fails, exit 1** |

Evidence resolves component props and column references **at render time**, against whatever
the data happens to contain. A missing column yields a blank cell, not an error. So five of
those six classes are not caught by anything in this pipeline — not the PR check, not the
nightly build, not the deploy. They are caught by a person looking at the page.

Only the last row is a build-time failure, and it fails at `evidence sources`, not at the page
compile. The deploy failure mode §8.4 worries about is therefore real but narrower than it
looks: it is **a query that will not execute**, which is the one thing a nightly run genuinely
does catch first.

**So option 3 — the nightly run being the first thing that compiles a page — is the
deliberate standing position for the compile half, not an undeclared gap, and as of
2026-12-04 it is a measured position rather than a judgement.** Option 2, a fixture Postgres
in CI, was built far enough to measure and then rejected (FOR-1784, closed Won't Do). Two
findings decided it. First, the table above: a fixture build catches none of the five
page-shape classes it was supposed to catch. Second, the cost — the six relations the sources
read need **nine** rsre migration files applied in a strict order, including
`017_create_signal_detection_schema.sql` for a `discovery_runs` table nothing here reads, and
`019_add_inline_enrichment_stage_to_town_runs.sql` for the `enrichment_attempted` /
`enrichment_succeeded` columns both page queries sum. Vendoring nine files across a repo
boundary, where a fixture quietly behind production converts a green check into false
assurance, buys one narrow assertion. Reopen it if rsre ever grows a consolidated schema file,
which would collapse nine files to one; not before.

The PR workflow runs `validate:vendor`, `npm ci`, `validate:refresh`, `validate:pages` and
`test:strict-options`. It does not run `evidence build`, and it cannot: that would need the
warehouse.

What the nightly run is therefore the first to find is narrower than this section used to
claim. It is not "a page that fails to compile" in general — per the table above, the
page-shape defects do not fail a compile at all, so there is nothing for the nightly run to
find first. What it finds first is a **source query that will not execute**: a renamed or
missing column, or SQL that is not valid against the real schema. That is a genuine
unattended-23:23-EST-discovers-it exposure, and it is the whole of it.

Two incidental facts from that measurement, worth not rediscovering. A source returning **zero
rows** writes a 0-byte file that DuckDB rejects outright (`too small to be a Parquet file`), so
"correct DDL, no data" is not a usable fixture shape. And the seed needed to build this site
green is **two rows** — one `target_regions`, one `properties` — because only two of the seven
sources group at top level; the rest are ungrouped aggregates that return a row against empty
tables.

**The grant assertion is one-directional, and this is the part worth reading twice.** It
compares two text files in this repo — the tables the source queries name, against the lines
in `granted-tables.txt`. The validator imports `node:fs/promises` and `node:path` and nothing
else: no client, no credentials, no network. It therefore catches a query reading a table the
list doesn't declare (which is exactly FOR-1781), and **cannot** catch the opposite — a line
on that list the role does not actually hold. A wrong line passes CI silently and breaks the
nightly `sources --strict` run precisely as it would have with no check at all.

What makes that tolerable today rather than merely hoped for: the six declared lines were
**enumerated, not sampled** — all 39 relations in `public` read at
**2026-12-03 18:52 UTC**, and `signals_dashboard_reader` holds SELECT on exactly those six
and nothing else (appendix). The exposure is therefore *drift after that timestamp* — a
`REVOKE`, a role change, or an optimistic edit to the file — not an error sitting in it now.
Re-read the database before trusting the list again; do not add a line to make a red check
go green.

Two standing consequences worth writing down rather than rediscovering:

1. This repo can never pass a clean `npm audit` again. If a client, partner or contract asks for a
   dependency-scan report, that is a conversation, not a green tick.
2. Never run Storybook or Vitest in CI or on a public host — most of the criticals are theirs, and
   nothing here needs them at build time.

### 8.5 The pinning now in place

All on `main` as of 2026-12-03:

| Guard | Where |
|---|---|
| Lockfile tracked in git | `package-lock.json` (424 KB) |
| CI installs from the lockfile, never a fresh resolve | `.github/workflows/daily-refresh.yml:96` — `npm ci` |
| Node pinned in CI | `setup-node@v4`, `node-version: '20'` |
| Node pinned locally, so local builds match CI | `.nvmrc` → `20` |
| The 13 irreplaceable tarballs held in-repo | `vendor/evidence-dev/` (8.2 MB), each verified against its lockfile `integrity` hash |
| The kit cannot silently rot | `scripts/validate-vendored-evidence.mjs`, run by `.github/workflows/ci.yml:38` **before** `npm ci` |
| Restore procedure, cwd-independent | `scripts/restore-vendored-evidence.sh` — `--seed-only` rehearses it without touching `node_modules` |

Only those 13 `@evidence-dev` packages are vendored, deliberately: they are the ones for which no
newer version will ever exist and the publisher has moved on. The other ~900 packages in the tree
are ordinary maintained libraries, and vendoring them all would put 719 MB in git for a much smaller
risk reduction.

**Tested, not assumed.** Seeding a fresh, empty npm cache with only the 13 tarballs put all 13
lockfile integrity hashes in place, and `npm ci` against that cache then completed in 7 seconds —
exit 0, 865 packages, with `evidence@40.1.8`, `core-components@5.4.2`, `sdk@4.0.2`,
`tailwind@3.1.4` and `universal-sql@3.0.1` all installed at their pinned versions.

**Local/CI drift was worse than assumed.** The machine this was written on runs **Node v25.6.0**;
CI pins **Node 20**. A toolchain last published in February 2026 was never tested against Node 25,
so a local build succeeding or failing told you nothing about CI, and vice versa. That is what
`.nvmrc` closes. Note that `scripts/restore-vendored-evidence.sh` refuses to run `npm ci` on the
wrong Node major for exactly this reason — `npm ci` deletes `node_modules` before rebuilding.

### 8.6 The documentation trap — read this before editing `pages/signals-overview.md`

`docs.evidence.dev` now documents **only Core**, and is written Studio-first. There is no longer a
live documentation site describing the version this repo runs.

Verified today against the installed `@evidence-dev/core-components@5.4.2`:

| | This repo (v40) | Current docs (Core) |
|---|---|---|
| Map syntax | Svelte components — `<AreaMap/>`, `<PointMap/>`. This repo uses `AreaMap` only, twice (`pages/signals-overview.md:59` and `:89`); no page uses `PointMap`. | Markdoc — `{% point_layer %}` nested in `{% map %}` |
| Engine | Leaflet for `PointMap` / `AreaMap` / `BubbleMap`; ECharts with bundled GeoJSON for `USMap` | Mapbox GL / MapLibre |
| Longitude prop | **`long`** — `PointMap.svelte` exports `lat` and `long`; the `AreaMap` this repo actually uses takes **`startingLat`** / **`startingLong`**. `lng` appears nowhere in either component. | `lng` |

Anyone, human or agent, who reads the current documentation and writes code for this repo will
produce something that silently renders nothing. This is the most likely way to break this page.

**"Silently" is measured, not inferred, and the live form of this trap is `startingLong`.** Under
FOR-1784 the `startingLong` prop on the `AreaMap` at line 59 was renamed to `startingLng` and the
page was put through `validate:pages` and a real `evidence build` against a fixture Postgres. Both
passed. Nothing in this pipeline fails on it — see §8.4's table for the other four classes that
behave the same way. The map just stops being positioned where it should be, and the first thing
that notices is a person looking at the page. So the `PointMap` row above is a prospective trap
(that component is unused here), while the `AreaMap` row is a live one.

Two constraints in the same family, both verified on `main` and both easy to get wrong from
general SvelteKit knowledge:

- **There is no `$lib` alias.** `svelte.config.js` defines exactly one alias — `$content` →
  `content/`. Components live in `components/layout/` and `components/blocks/`. An import written
  as `$lib/...` will not resolve.
- **The components this page is proven to build with** are `BigValue`, `DataTable`, `Column`,
  `AreaMap` and `FunnelChart`. Anything beyond that set is untested in this project.

### 8.7 The exit trigger

Stay on v40 here. Revisit only if **the build breaks with no upstream fix**. The destination in that
case is own-stack static generation — **not** Core and not Studio.

The per-client report product has a different and more demanding version of this question
(per-client isolation, monthly freeze, a build matrix that multiplies the frozen toolchain). That is
assessed in [`client-report-tech-analysis.md`](../../client-report-tech-analysis.md) and
[`evidence-platform-reassessment.md`](../../evidence-platform-reassessment.md), not here.

---

## Appendix — file map

**This repo (`analytics-platform`)**

| Path | Role |
|---|---|
| `.firebaserc` | Firebase project `fort-island-signals` |
| `firebase.json` | static hosting from `build/`, cleanUrls, cache headers, no `X-Frame-Options` |
| `evidence.config.yaml` | title, Fort Island palette, datasource plugins (csv, duckdb, postgres) |
| `pages/index.md` | client-side redirect → `/signals-overview` |
| `pages/signals-overview.md` | the page this document covers; three SQL blocks |
| `sources/google_cloud_postgresql/connection.yaml` | 45-byte stub (name + type); credentials live in gitignored `connection.options.yaml` |
| `sources/google_cloud_postgresql/signals_overview_{glance,state_map,county_map,funnel}.sql` | the four queries behind `/signals-overview` (the directory holds six since `5ddc512`; see §3.5) |
| `static/geo/us-states.geojson` | state polygons for the nationwide AreaMap; normalised to carry `name`, `state` (USPS) and `fips` |
| `sources/publishing_contracts/` | in-memory DuckDB over `data/contracts/csv/*.csv` — read by no page on `main` (§4.1) |
| `static/geo/ma-counties.geojson` | county polygons for the AreaMap |
| `.github/workflows/daily-refresh.yml` | nightly rebuild + deploy (currently `disabled_inactivity`) |
| `docs/runbooks/firebase-deployment.md` | deploy/CI runbook; secrets & variables table; troubleshooting |
| `docs/EVIDENCE_ANALYTICS_BRIEFING.md` | cross-repo map into rsre |
| `docs/architecture/publishing-contracts.md` | the curated-contract stance |
| `queries/`, `components/blocks/`, `content/assets/` | scaffolding for the unbuilt contract-backed pages |
| `.nvmrc` | `20` — pins local Node to match CI (§8.5) |
| `vendor/evidence-dev/` | the 13 frozen `@evidence-dev` tarballs named by `package-lock.json`, verified against their `integrity` hashes (§8.5) |
| `scripts/validate-vendored-evidence.mjs` | re-checks the vendored kit against the lockfile; runs in `ci.yml` before `npm ci`, zero npm deps |
| `scripts/restore-vendored-evidence.sh` | cwd-independent restore from `vendor/`; `--seed-only` rehearses without touching `node_modules` |
| `.github/workflows/ci.yml` | lint/validate workflow; carries the vendored-tarball guard |
| `evidence-platform-reassessment.md` | Dec-2026 reassessment of Evidence across all four workloads (source for §8) |
| `client-report-tech-analysis.md` | per-client monthly report technology assessment (workload 4) |

**Producer repo (`recently-sold-real-estate`, tip `79bd3a7` on `main`)**

| Path | Role |
|---|---|
| `scripts/run_ema_shard.sh`, `run_ema_shard_batch.py`, `run_town_batch.py` | shard/batch wrappers (launchd entry points) |
| `scripts/run_town_cycle.py` | canonical per-town orchestrator; GCS bucket default at line 730 |
| `scripts/town_run_tracker.py` | `PIPELINE_STAGES`, `REQUIRED_STAGES`, `town_runs` writes |
| `scripts/scrape_zillow_sold.py` | `construct_zillow_url()` — the FOR-1014 URL shape |
| `scripts/discover_zillow_sold.py` | `run_sold_discovery()`, `_build_sold_search_targets()`, `SOLD_DISCOVERY_MODE` |
| `scripts/parse_zillow_listings.py`, `load_zillow_listings.py` | parse → `properties` / `sales` / `zillow_listings` |
| `scripts/enqueue_enrichment_jobs.py`, `enrich_property_details.py`, `load_property_details.py` | enrichment queue → `property_detail_snapshots`, `property_price_history` |
| `scripts/score_renovation_candidates.py` | → `property_renovation_scores` |
| `scripts/gcs_archiver.py` | → `gs://real_estate_recently_sold_zillow_raw` |
| `scripts/geo_sanity_gate.py` | FOR-793 pre-write wrong-region block |
| `sql/migrations/schema.sql` | `properties` DDL + `uq_properties_address` |
| `sql/migrations/017_create_signal_detection_schema.sql` | `discovery_runs`, `discovery_snapshots`, `property_state`, `property_events`, `enrichment_jobs` |
| `sql/migrations/018_create_town_runs.sql` | `town_runs` stage columns and counters |
