-- Live client pipeline briefing — Essex + Middlesex, MA.
--
-- Replaces the CSV-backed publishing_contracts.client_pipeline_briefing, which
-- read one hardcoded row frozen at 2026-04-13. The page built on that contract
-- was deleted from main by 10708dd ("Remove all prior sample-data proof/
-- briefing/campaign pages") when live Postgres landed; this is that page's
-- metric set recomputed from the warehouse so it can come back.
--
-- The contract SHAPE is unchanged (same metric keys, all of them registered in
-- contracts/publishing/metric-registry.json), so contract_version stays v1 and
-- a separate source_mode column names what did change.
--
-- Metric definitions, which the CSV never stated and are therefore decided
-- HERE and visible on the page:
--   town_runs_pass_rate        completed / all town runs started in the window.
--                              'partial', 'failed' and 'resumable' all count
--                              against it — a partial run is not a pass.
--   enrichment_completion_rate enrichment_succeeded / enrichment_attempted,
--                              town_runs' own counters. Attempted, not enqueued:
--                              this is completion of work that started, which is
--                              what the original page's caveat described.
--   high_band_candidate_count  distinct properties scored renovation_band 'High'
--                              (>= 70 on the 0-100 v2 scale, per the CHECK in
--                              rsre migration 009) in the window, in scope.
--
-- SCOPING CAVEAT, surfaced on the page too: town_runs is keyed by `geography`,
-- a town name, and carries no county. The only town -> county mapping available
-- is target_regions.city, whose own DDL comment calls it "QA reference only".
-- Property-level metrics below do not depend on target_regions.city either.
-- They USED to scope on properties.county, and that was the defect FOR-1775
-- tracked: migration 014 calls county "a nullable enrichment attribute",
-- filled in by scripts/backfill_county.py, so a property the backfill had not
-- reached failed the predicate and left the count without appearing anywhere.
--
-- That is no longer possible. The high_band CTE below resolves the county AT
-- QUERY TIME from target_regions, so this figure does not depend on a job
-- having run. The reason that matters is not hypothetical: measured on
-- 2026-12-03, the old predicate was returning AT MOST 2 OF 48 real high-band
-- candidates, because every candidate scored that week was a property created
-- in the trailing 30 days -- a cohort that was 100% unenriched. A metric
-- reading zero while 46 candidates exist is not a degraded metric, it is a
-- false one, and no amount of caveat text on the page fixes that.
--
-- properties.county is still indexed (idx_properties_state_county) and still
-- fine for anything wanting a cached county. It is simply out of the path of
-- this page's numbers now. How stale it is gets measured and printed
-- separately by county_scope_coverage_live.sql. See FOR-1775, FOR-1786.
with scope_towns as (
    select distinct city as geography
    from target_regions
    where state = 'MA'
      and county in ('Essex', 'Middlesex')
),
runs as (
    select tr.*
    from town_runs tr
    join scope_towns s on s.geography = tr.geography
    where tr.started_at >= now() - interval '7 days'
),
-- Ungrouped aggregate: this yields exactly one row even when `runs` is empty,
-- so the page always has a row to render instead of failing to a blank.
run_rollup as (
    select
        min(cycle_date) as cycle_start,
        max(cycle_date) as cycle_end,
        count(*) as town_runs_total,
        count(*) filter (where status = 'completed') as town_runs_completed,
        count(*) filter (where status in ('partial', 'failed', 'resumable'))
            as town_runs_unclean,
        coalesce(sum(new_sale_count), 0) as new_sale_events,
        coalesce(sum(late_sale_count), 0) as late_sale_events,
        coalesce(sum(enrichment_attempted), 0) as enrichment_attempted,
        coalesce(sum(enrichment_succeeded), 0) as enrichment_succeeded
    from runs
),
high_band as (
    -- County resolved here, not read from properties.county. Join key is
    -- migration 015's rule R3: (zip_code, state).
    --
    -- The STATE side is normalised deliberately. properties.state is not
    -- normalised on write; target_regions.state is uppercased by the loader.
    -- A raw comparison between them silently drops any property stored as
    -- 'ma' -- demonstrated on a fixture in FOR-1785, where the "obvious"
    -- one-line version of this join lost a legitimate property.
    --
    -- The ZIP side is still compared raw, so a ZIP+4 value matches nothing
    -- and stays out of the count. That gap is shared with the other two
    -- warehouse queries using this key and should be closed in one change,
    -- once its size has been measured on real data.
    select count(distinct r.property_id) as high_band_candidate_count
    from property_renovation_scores r
    join properties p on p.property_id = r.property_id
    join target_regions tr
      on tr.zip_code = p.zip_code
     and tr.state    = upper(trim(coalesce(p.state, '')))
    where r.model_version = 'v2'
      and r.renovation_band = 'High'
      and r.computed_at >= now() - interval '7 days'
      and tr.state = 'MA'
      and tr.county in ('Essex', 'Middlesex')
)
select
    'client_pipeline_briefing' as contract_name,
    'v1' as contract_version,
    'live' as source_mode,
    'essex-middlesex-ma' as market_slug,
    'Essex and Middlesex Counties, MA' as market_name,
    rr.cycle_start,
    rr.cycle_end,
    rr.town_runs_total,
    rr.town_runs_completed,
    case
        when rr.town_runs_total = 0 then null
        else round(rr.town_runs_completed::numeric / rr.town_runs_total, 4)
    end as town_runs_pass_rate,
    rr.new_sale_events,
    rr.late_sale_events,
    case
        when rr.enrichment_attempted = 0 then null
        else round(rr.enrichment_succeeded::numeric / rr.enrichment_attempted, 4)
    end as enrichment_completion_rate,
    hb.high_band_candidate_count,
    case
        when rr.town_runs_total = 0
            then 'No town runs are recorded for these counties in the last 7 days. '
                 || 'Treat every figure on this page as unestablished until that is explained.'
        when rr.town_runs_unclean = 0
            then 'All ' || rr.town_runs_total || ' town runs in this window completed cleanly.'
        else rr.town_runs_unclean || ' of ' || rr.town_runs_total
             || ' town runs ended partial, failed or resumable. Verify shard completion '
             || 'logs before acting on the candidate count.'
    end as operational_note,
    -- Formatted server-side as text on purpose: a date sent as a value is
    -- re-rendered in the viewer's local timezone, which showed every viewer
    -- west of UTC the wrong day. The glance query carries the same note.
    to_char(
        now() at time zone 'America/New_York',
        'FMMonth FMDD, YYYY "at" FMHH12:MI AM'
    ) as data_as_of
from run_rollup rr
cross join high_band hb
