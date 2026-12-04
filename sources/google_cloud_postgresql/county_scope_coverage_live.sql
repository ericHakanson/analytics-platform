-- FOR-1775 / FOR-1786 — how much of `properties.county` is UNPOPULATED.
--
-- ── WHAT THIS MEASURES HAS CHANGED MEANING. READ THIS BEFORE QUOTING IT ───
--
-- Both live pages used to scope their property-level metrics on
-- `properties.county`, and this query existed to print how much of each market
-- that predicate was hiding. The pages now resolve county at query time
-- instead, so NONE of the properties counted here are missing from the figures
-- printed beside them. They are all included.
--
-- What the number means now: `properties.county` is a nullable enrichment
-- attribute (rsre migration 014) that scripts/backfill_county.py is supposed
-- to keep populated, and `county_missing` is how many in-scope properties it
-- has not resolved. That is a DATA-QUALITY reading on one column, not an
-- undercount of any figure on these pages.
--
-- ── IT COUNTS NULLS, NOT WRONG VALUES. THE NAME "COVERAGE" IS LITERAL ────
--
-- `county_missing` is `p.county is null`. A property whose county column holds
-- a WRONG value counts toward `county_present`, because the column is in fact
-- populated. Demonstrated on the FOR-1775 fixture: a property at a Middlesex
-- ZIP whose county column reads 'Suffolk' is reported as present. So a column
-- that had been filled entirely with garbage would read 0% missing here.
--
-- This is a floor on how bad the column is, never a ceiling. The authoritative
-- answer already exists and is not this query: `county_enrichment_audit_v1`
-- (rsre migration 016) classifies each row and has a `county_stale` class for
-- exactly this case. It needs warehouse access, so it is not what a page can
-- read -- see FOR-1786, where that view is the instrument of record. Measured
-- there on 2026-12-03, county_stale was 0 in the high-band population, which
-- is why this query's null count was a usable proxy that day. Nothing
-- guarantees it stays 0.
--
-- It still matters. Anything else reading properties.county is still exposed,
-- and FOR-1786 exists because the number was 15,290 across both counties with
-- the trailing 30 days sitting at 100% unenriched. A page is a reasonable
-- place to notice that, as long as it does not claim the properties are
-- missing from its own counts -- which they no longer are.
--
-- It does NOT change any published metric, and it is deliberately NOT part of
-- either v1 contract:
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
-- query rather than here, and it was fixed in a09b606 (FOR-1785). That work
-- also turned up something this file got wrong: the STATE side of the key has
-- to be normalised, because properties.state is not normalised on write while
-- target_regions.state is uppercased by the loader. This query compared them
-- raw when it was written and would have dropped any property stored as 'ma'.
-- Corrected below.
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
     and tr.state    = upper(trim(coalesce(p.state, '')))
    where r.model_version = 'v2'
      and r.renovation_band = 'High'
      and r.computed_at >= now() - interval '7 days'
      and tr.state = 'MA'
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
     and tr.state    = upper(trim(coalesce(p.state, '')))
    where tr.state = 'MA'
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
