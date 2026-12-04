-- Live campaign snapshot — Middlesex County, MA, trailing 30 days.
--
-- Replaces the CSV-backed publishing_contracts.campaign_snapshot (one row,
-- frozen 2026-04-13). Same contract shape and the same registered metric keys;
-- source_mode names the change. See client_pipeline_briefing_live.sql for the
-- shared scoping caveat and the timezone reason data_as_of is pre-formatted.
--
-- Metric definitions decided here, because the CSV stated none:
--   sale_events_30d            new_sale_count + late_sale_count summed over
--                              town runs started in the last 30 days.
--   enrichment_completion_rate enrichment_succeeded / enrichment_attempted.
--   source_coverage_share      of properties in scope that have ANY source link,
--                              the share linked to each platform. A property can
--                              be linked to both, so the shares are overlapping
--                              coverage rates and need not sum to 1 — which is
--                              why the sample CSV's 0.88 / 0.12 pair, summing to
--                              exactly 1.00, could not have been measured this
--                              way. Both shares are emitted; neither is implied
--                              by the other.
with scope_towns as (
    select distinct city as geography
    from target_regions
    where state = 'MA'
      and county = 'Middlesex'
),
runs as (
    select tr.*
    from town_runs tr
    join scope_towns s on s.geography = tr.geography
    where tr.started_at >= now() - interval '30 days'
),
run_rollup as (
    select
        min(cycle_date) as period_start,
        max(cycle_date) as period_end,
        count(*) as town_runs_total,
        coalesce(sum(new_sale_count + late_sale_count), 0) as sale_events_30d,
        coalesce(sum(enrichment_attempted), 0) as enrichment_attempted,
        coalesce(sum(enrichment_succeeded), 0) as enrichment_succeeded
    from runs
),
scoped_properties as (
    -- County resolved here rather than read from properties.county, which is
    -- a backfill output and was excluding properties silently (FOR-1775).
    -- Join key is migration 015's R3 pair; the state side is normalised
    -- because properties.state is not normalised on write, and a raw
    -- comparison drops anything stored as 'ma' (FOR-1785).
    --
    -- EVERY property-level figure on the campaign page rests on this CTE --
    -- the property count and all three coverage shares. That is what made the
    -- old version so quiet: a null county pulled numerator and denominator
    -- down together, so the shares stayed plausible while resting on fewer
    -- properties than Middlesex holds.
    select p.property_id
    from properties p
    join target_regions tr
      on tr.zip_code = p.zip_code
     and tr.state    = upper(trim(coalesce(p.state, '')))
    where tr.state = 'MA'
      and tr.county = 'Middlesex'
      and p.created_at >= now() - interval '30 days'
),
source_rollup as (
    select
        count(distinct sp.property_id) as properties_in_scope,
        count(distinct sp.property_id) filter (where l.source = 'zillow')
            as zillow_linked,
        count(distinct sp.property_id) filter (where l.source = 'redfin')
            as redfin_linked,
        count(distinct sp.property_id) filter (where l.source is not null)
            as any_source_linked
    from scoped_properties sp
    left join property_source_links l on l.property_id = sp.property_id
)
select
    'campaign_snapshot' as contract_name,
    'v1' as contract_version,
    'live' as source_mode,
    'middlesex-county-ma' as market_slug,
    'Middlesex County, MA' as market_name,
    rr.period_start,
    rr.period_end,
    rr.town_runs_total,
    rr.sale_events_30d,
    case
        when rr.enrichment_attempted = 0 then null
        else round(rr.enrichment_succeeded::numeric / rr.enrichment_attempted, 4)
    end as enrichment_completion_rate,
    sr.properties_in_scope,
    sr.any_source_linked,
    case
        when sr.any_source_linked = 0 then null
        else round(sr.zillow_linked::numeric / sr.any_source_linked, 4)
    end as zillow_coverage_share,
    case
        when sr.any_source_linked = 0 then null
        else round(sr.redfin_linked::numeric / sr.any_source_linked, 4)
    end as redfin_coverage_share,
    case
        when rr.town_runs_total = 0
            then 'No town runs are recorded for Middlesex County in the last 30 days, '
                 || 'so there is no measured basis for a campaign narrative yet.'
        when rr.sale_events_30d = 0
            then 'Town runs ran but detected no sale events in this window. '
                 || 'Do not build a campaign on this period.'
        else 'Measured from ' || rr.town_runs_total || ' town runs. Review the '
             || 'enrichment rate and source coverage below before committing spend.'
    end as campaign_readiness_note,
    to_char(
        now() at time zone 'America/New_York',
        'FMMonth FMDD, YYYY "at" FMHH12:MI AM'
    ) as data_as_of
from run_rollup rr
cross join source_rollup sr
