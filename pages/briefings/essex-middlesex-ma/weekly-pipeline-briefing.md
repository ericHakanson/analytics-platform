---
title: Weekly Pipeline Briefing — Essex and Middlesex Counties
---

```sql briefing
select * from google_cloud_postgresql.client_pipeline_briefing_live
```

```sql coverage
select * from google_cloud_postgresql.county_scope_coverage_live
where market_slug = 'essex-middlesex-ma'
```

**Window:** {briefing[0].cycle_start} – {briefing[0].cycle_end} · **Data as of:** {briefing[0].data_as_of} ET

Contract `client_pipeline_briefing` `v1`, read live from the warehouse. Audience: active clients and operators only — this page is not for public distribution, website publication, or outbound or social channels.

## Pipeline health

<BigValue data={briefing} value="town_runs_pass_rate" title="Town-Run Pass Rate" fmt="pct1" />

<BigValue data={briefing} value="town_runs_total" title="Town Runs (7 Days)" fmt="num0" />

<BigValue data={briefing} value="enrichment_completion_rate" title="Enrichment Completion" fmt="pct1" />

## Commercial signal

<BigValue data={briefing} value="new_sale_events" title="New Sale Events" fmt="num0" />

<BigValue data={briefing} value="late_sale_events" title="Late Sale Events" fmt="num0" />

<BigValue data={briefing} value="high_band_candidate_count" title="High-Band Candidates" fmt="num0" />

<BigValue data={coverage} value="county_missing" title="County Column Not Yet Backfilled" fmt="num0" />

## This cycle

{briefing[0].operational_note}

## Why these three numbers

- **Town-run pass rate** is pipeline health across every scheduled shard. A high rate means event data arrived cleanly and enrichment had a full working set. A run that ended `partial`, `failed` or `resumable` counts against it — a partial run is not a pass.
- **New and late sale events** are the commercial signal volume actually ingested this cycle. These drive candidate scoring; they are not raw listing counts.
- **High-band candidate count** turns pipeline activity into a decision-ready output: properties scored `High` on the v2 model's 0–100 scale, meaning 70 or above.

## What these figures do not say

- Enrichment completion is `enrichment_succeeded / enrichment_attempted` — completion of work that started, not coverage of total market inventory.
- Run-level figures are scoped to these counties through `target_regions.city`, the only town-to-county mapping the warehouse has; its own schema comment calls that column "QA reference only".
- The property-level figure (high-band candidates) **no longer uses `properties.county` at all.** It resolves the county when the query runs, joining `target_regions` on the documented `(zip_code, state)` key, so a candidate the county backfill has not reached is still counted. This used to be able to read zero while real candidates existed, and on 2026-12-03 it was doing exactly that — at most 2 of 48. Read it as a total now, with one deliberate exclusion: a property whose ZIP is absent from `target_regions` cannot be placed in a county by anything in the warehouse, so it is left out rather than guessed at.
- **County Column Not Yet Backfilled** is a data-quality reading, not a gap in the figure above — those {coverage[0].county_missing} of {coverage[0].in_scope_by_zip} properties **are** included in the candidate count. It is here because a non-zero value means the county backfill in `recently-sold-real-estate` is behind, which still affects anything else reading that column.
- A blank window or a zero town-run count means no runs were recorded, not that the pipeline was quiet. The note above says which.

[Book a review call](mailto:eric@fortisland.me)
