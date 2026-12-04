-- Properties by county, trailing 30 days, for the /signals-overview AreaMap.
--
-- ── THE JOIN KEY IS THE PAIR (zip_code, state), NORMALISED ─────────────────
--
-- rsre migration 015 states the rule in its own header (R3):
--
--   Join rules for county lookup (R3):
--     - Primary key: normalized zip_code (first 5 digits) + uppercase state
--     - city is stored for QA / audit purposes only; it is NOT the join key
--
-- and the table's only uniqueness constraint is
-- `uq_target_regions_zip_state UNIQUE (zip_code, state)`. One ZIP may
-- legitimately carry two rows for two states; the CSV behind the table covers
-- two today (289 MA, 111 NH). `backfill_county.py` rule R4 and
-- `county_enrichment_audit_v1` (migration 016) both match on the same
-- normalised pair, so this query now agrees with the rest of the system
-- instead of being the one place that guesses.
--
-- This query previously joined on `zip_code` alone. Three things went wrong,
-- all demonstrated on a Postgres fixture loaded with migration 015's DDL
-- (FOR-1785; 8 properties, 5 lookup rows, one ZIP shared across two states):
--
--   1. FAN-OUT. A property at a ZIP present for two states matched BOTH
--      lookup rows and was counted twice, under an invented `MA-Cheshire`
--      bucket as well as its real `MA-Worcester` one. Cheshire is a New
--      Hampshire county; it is not a place a Massachusetts property can be.
--   2. MIS-ATTRIBUTION. A property whose own state disagreed with its ZIP's
--      state landed in the wrong county entirely (`NH-Essex`, also not a
--      place). It should be excluded: nothing in the warehouse can place it.
--   3. A SPLIT BUCKET. `state_county_id` was built from the raw `p.state`, so
--      a property stored as 'ma' produced `ma-Middlesex` as a SEPARATE row
--      from `MA-Middlesex`. Both rows carry county = 'Middlesex', and the
--      page's <AreaMap> keys on `county`, so the two silently collided at
--      render time. The id is now taken from `tr.state`, which the loader has
--      already normalised, so one county yields exactly one row.
--
-- ── WHY NOT THE OBVIOUS ONE-LINE FIX ──────────────────────────────────────
--
-- The tempting repair is `and p.state = tr.state`, and FOR-1785 proposed
-- exactly that as a no-op against today's data. The fixture shows it is NOT a
-- no-op and NOT safe: `properties.state` is not normalised on write, so a row
-- stored as 'ma' fails a raw comparison against the loader's 'MA' and
-- DISAPPEARS from the map. That turns a latent double-count into an immediate
-- undercount. Hence `upper(trim(...))` on the property side, matching R3
-- rather than approximating it.
--
-- ── WHAT IS DELIBERATELY NOT FIXED HERE ───────────────────────────────────
--
-- The ZIP side is still compared raw, so a `properties.zip_code` holding
-- ZIP+4 ('01801-1234') matches nothing and is absent from the map. R3's
-- normalisation would be `left(trim(p.zip_code), 5)` and would ADD those
-- properties to the published counts. That is an inclusion change of
-- unmeasured size on a public page, and this session has no warehouse access
-- to size it, so it is not being made blind. To measure it:
--
--   select count(*) filter (where zip_code <> left(trim(zip_code), 5)) as zip_plus_four,
--          count(*) as total
--   from public.properties
--   where created_at >= now() - interval '30 days';
--
-- If that comes back non-zero, normalising the ZIP side is the next change
-- and it needs its own before/after on real data.
--
-- ── NUMBERS ON THIS PAGE WILL MOVE, AND THAT IS THE POINT ─────────────────
--
-- Two row shapes change today: a property whose state disagrees with its
-- ZIP's state leaves the map (it was in a wrong county), and a property with
-- a non-uppercase state merges into its real county instead of forming a
-- second row. Both are corrections of attribution, not redefinitions of the
-- metric. The magnitude on production data is UNMEASURED — the query above,
-- plus a before/after of this file, should be run on the mac mini before
-- anyone quotes a figure from this page as having changed by some amount.
--
-- An inner join is now written as an inner join. It was a `left join` whose
-- `where tr.county is not null` made it inner in a second place, which is how
-- the missing state predicate managed to look fine for three merges.

select
  tr.state || '-' || tr.county as state_county_id,
  tr.county,
  count(distinct p.property_id) as total_properties
from properties p
join target_regions tr
  on tr.zip_code = p.zip_code
 and tr.state    = upper(trim(coalesce(p.state, '')))
where tr.county != ''
  and p.created_at >= now() - interval '30 days'
group by tr.state || '-' || tr.county, tr.county
order by total_properties desc
