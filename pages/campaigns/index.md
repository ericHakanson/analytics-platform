---
title: Campaign Assets
---

# Campaign Assets

This route group holds campaign-oriented assets with explicit time context, market framing, and CTA handoff. Each page is driven by a live source query rather than raw scrape tables.

## Current assets

| Asset | Route | Window |
|---|---|---|
| Seller Signal — Middlesex County, MA | [/campaigns/middlesex-county-ma/spring-seller-signal-q2-2026](/campaigns/middlesex-county-ma/spring-seller-signal-q2-2026) | rolling 30 days |

The route above keeps a `q2-2026` slug from when the page was a fixed-quarter
snapshot. It now reports a rolling window; renaming it is a separate change.

## Adding new campaign pages

1. Copy `sources/google_cloud_postgresql/campaign_snapshot_live.sql` and change its market scope.
2. Add asset metadata under `content/assets/campaign/<market-slug>/<asset-slug>.json`.
3. Create the page at `pages/campaigns/<market-slug>/<asset-slug>.md`, composing the CTA from asset metadata.
4. Use only `BigValue`, `DataTable` and `Column`, and no `$lib` imports.
5. Run `npm run validate:metadata && npm run validate:contracts`, then a real `evidence build`.
