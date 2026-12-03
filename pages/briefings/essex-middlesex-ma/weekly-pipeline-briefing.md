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

<BigValue data={coverage} value="county_missing" title="In Scope by ZIP, No County Recorded" fmt="num0" />

## This cycle

{briefing[0].operational_note}

## Why these three numbers

- **Town-run pass rate** is pipeline health across every scheduled shard. A high rate means event data arrived cleanly and enrichment had a full working set. A run that ended `partial`, `failed` or `resumable` counts against it — a partial run is not a pass.
- **New and late sale events** are the commercial signal volume actually ingested this cycle. These drive candidate scoring; they are not raw listing counts.
- **High-band candidate count** turns pipeline activity into a decision-ready output: properties scored `High` on the v2 model's 0–100 scale, meaning 70 or above.

## What these figures do not say

- Enrichment completion is `enrichment_succeeded / enrichment_attempted` — completion of work that started, not coverage of total market inventory.
- Run-level figures are scoped to these counties through `target_regions.city`, the only town-to-county mapping the warehouse has; its own schema comment calls that column "QA reference only".
- The property-level figure (high-band candidates) is scoped by `properties.county` instead, which is a different weakness rather than a stronger one: that column is filled in by a backfill job, so a property the backfill has not reached is left out of the count. **That is now measured rather than merely warned about:** of the {coverage[0].in_scope_by_zip} high-band candidates whose ZIP and state place them in Essex or Middlesex, **{coverage[0].county_missing}** carry no county and are missing from the figure above. Read it as a floor, not a total. A non-zero number there is fixed by re-running the county backfill in `recently-sold-real-estate`, not by changing this page.
- A blank window or a zero town-run count means no runs were recorded, not that the pipeline was quiet. The note above says which.

[Book a review call](mailto:eric@fortisland.me)
