-- FOR-1775 — how much of each market's scope is INVISIBLE to the pages.
--
-- Both live pages scope their property-level metrics on `properties.county`:
--
--     client_pipeline_briefing_live.sql   county in ('Essex', 'Middlesex')
--     campaign_snapshot_live.sql          county = 'Middlesex'
--
-- `properties.county` is a nullable enrichment attribute (rsre migration 014),
-- populated by scripts/backfill_county.py. A property whose county is null
-- fails those predicates and leaves the metric WITHOUT APPEARING ANYWHERE as
-- missing. On the campaign page the numerator and denominator shrink together,
-- so the coverage shares stay plausible while resting on fewer properties than
-- Middlesex actually holds.
--
-- This query measures that gap so a page can print it. It does NOT change any
-- published metric, and it is deliberately NOT part of either v1 contract:
-- `records.items` in both schemas is `additionalProperties: false`, so adding
-- these fields to the contract payload would make the pages' own "Contract v1"
-- claim false. It is a separate source with its own block on the page.
--
-- ── Why the join is on (zip_code, state) and not zip_code alone ────────────
--
-- Migration 015's header states the rule: "Primary key: normalized zip_code
-- (first 5 digits) + uppercase state", and the table's only uniqueness
-- constraint is `uq_target_regions_zip_state UNIQUE (zip_code, state)`. One
-- ZIP may therefore legitimately carry two rows for two states, and the CSV
-- behind the table covers two today (289 MA rows, 111 NH).
--
-- Joining on zip_code alone fans out: the same property is attributed to two
-- counties at once. `signals_overview_county_map.sql` does exactly that, and
-- on a fixture seeded with one shared ZIP it invented a county bucket that
-- does not exist and double-counted the property. That is a defect in that
-- query rather than here; see FOR-1785. This query joins on the documented key.
--
-- ── What a null county here does NOT mean ──────────────────────────────────
--
-- A property whose ZIP is absent from `target_regions` entirely is excluded
-- from `in_scope_by_zip` rather than counted as missing, and that is correct:
-- nothing in the warehouse can place it in a county, so it is unattributable
-- rather than undercounted. `backfill_county.py`'s eligibility rule (R4) is
-- the same — zip present, state present, and (zip, state) in target_regions —
-- so `county_missing` counts exactly the properties the backfill COULD have
-- resolved and has not.
--
-- Each row names the population it measures, because the two markets measure
-- different ones: the briefing's figure is a 7-day high-band candidate count,
-- the campaign's is a 30-day property count.

with briefing_scope as (
    select
        'essex-middlesex-ma' as market_slug,
        'high-band candidates, trailing 7 days' as population,
        count(distinct r.property_id) as in_scope_by_zip,
        count(distinct r.property_id) filter (where p.county is null)
            as county_missing
    from property_renovation_scores r
    join properties p on p.property_id = r.property_id
    join target_regions tr
      on tr.zip_code = p.zip_code
     and tr.state = p.state
    where r.model_version = 'v2'
      and r.renovation_band = 'High'
      and r.computed_at >= now() - interval '7 days'
      and p.state = 'MA'
      and tr.county in ('Essex', 'Middlesex')
),
campaign_scope as (
    select
        'middlesex-county-ma' as market_slug,
        'properties added, trailing 30 days' as population,
        count(distinct p.property_id) as in_scope_by_zip,
        count(distinct p.property_id) filter (where p.county is null)
            as county_missing
    from properties p
    join target_regions tr
      on tr.zip_code = p.zip_code
     and tr.state = p.state
    where p.state = 'MA'
      and tr.county = 'Middlesex'
      and p.created_at >= now() - interval '30 days'
),
combined as (
    select * from briefing_scope
    union all
    select * from campaign_scope
)
select
    market_slug,
    population,
    in_scope_by_zip,
    county_missing,
    in_scope_by_zip - county_missing as county_present,
    case
        when in_scope_by_zip = 0 then null
        else round(county_missing::numeric / in_scope_by_zip, 4)
    end as county_missing_share,
    to_char(
        now() at time zone 'America/New_York',
        'FMMonth FMDD, YYYY "at" FMHH12:MI AM'
    ) as measured_at
from combined
order by market_slug
