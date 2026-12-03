---
title: Seller Signal — Middlesex County, MA
---

```sql campaign
select * from google_cloud_postgresql.campaign_snapshot_live
```

```sql coverage
select * from google_cloud_postgresql.county_scope_coverage_live
where market_slug = 'middlesex-county-ma'
```

**Window:** {campaign[0].period_start} – {campaign[0].period_end} · **Data as of:** {campaign[0].data_as_of} ET

Contract `campaign_snapshot` `v1`, read live from the warehouse.

> **This route still carries a Q2-2026 slug.** The page was originally a fixed Q2 2026 campaign snapshot built from a sample CSV. It now reports a rolling 30-day window, so the `spring-seller-signal-q2-2026` path no longer describes what it shows. Renaming the route and its asset metadata is a separate change.

## Market activity

<BigValue data={campaign} value="sale_events_30d" title="Sale Events (30 Days)" fmt="num0" />

<BigValue data={campaign} value="town_runs_total" title="Town Runs (30 Days)" fmt="num0" />

<BigValue data={campaign} value="enrichment_completion_rate" title="Enrichment Completion" fmt="pct1" />

## Source coverage

<BigValue data={campaign} value="zillow_coverage_share" title="Linked to Zillow" fmt="pct1" />

<BigValue data={campaign} value="redfin_coverage_share" title="Linked to Redfin" fmt="pct1" />

<BigValue data={campaign} value="properties_in_scope" title="Properties in Scope" fmt="num0" />

<BigValue data={coverage} value="county_missing" title="In Middlesex by ZIP, No County Recorded" fmt="num0" />

These two shares are **overlapping coverage rates**, not a split: a property can be linked to both platforms, so they need not sum to 1. Each is measured against the properties in scope that carry any source link at all ({campaign[0].any_source_linked} of {campaign[0].properties_in_scope}).

## Readiness

{campaign[0].campaign_readiness_note}

## What these figures do not say

- Sale events are summed from town-run counters, scoped to Middlesex through `target_regions.city` — the only town-to-county mapping available, and one its own schema comment calls "QA reference only".
- The property-level figures use `properties.county`, which is filled in by a backfill job rather than guaranteed. A property the backfill has not reached is excluded, which pulls the property count and every coverage share above down together — so the shares stay plausible while resting on fewer properties than Middlesex actually holds. **That exclusion is no longer invisible:** of the {coverage[0].in_scope_by_zip} properties whose ZIP and state place them in Middlesex, **{coverage[0].county_missing}** carry no county and are therefore absent from every figure above. Read those as a floor, not a total. If that number is not zero, the remedy is to re-run the county backfill in `recently-sold-real-estate`, not to change anything here.
- Enrichment completion is `enrichment_succeeded / enrichment_attempted`: completion of work that started, not coverage of the market.
- Coverage share says a property was matched to a platform's listing, not that the platform's data is complete or current for it.

[Book a review call](mailto:eric@fortisland.me)
