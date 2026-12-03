---
title: Client Briefings
---

# Client Briefings

This route group holds client pipeline briefing pages for operational review by active clients and operators. These pages are not intended for public distribution, outbound, or social channels.

## Current assets

- **Weekly Pipeline Briefing — Essex and Middlesex Counties**
  Route: `/briefings/essex-middlesex-ma/weekly-pipeline-briefing`
  Contract: `client_pipeline_briefing v1`, read live from `google_cloud_postgresql`
  Audience: active clients and operators only

## Adding a new briefing page

Briefing pages read a live source query, not a committed CSV. The CSV-backed
`publishing_contracts` sources still exist for contract-shape validation, but a
page that renders them publishes frozen sample numbers — which is why the
earlier generation of these pages was removed in `10708dd`.

1. Copy `sources/google_cloud_postgresql/client_pipeline_briefing_live.sql` and change its market scope. Keep its metric-definition comments accurate; those definitions are the contract.
2. Add asset metadata under `content/assets/briefing/<market-slug>/`. Every `metric_key` must already exist in `contracts/publishing/metric-registry.json`.
3. Create the page at `pages/briefings/<market-slug>/<briefing-slug>.md`, following `essex-middlesex-ma/weekly-pipeline-briefing.md`.
4. Use only components this project already builds with — `BigValue`, `DataTable`, `Column` — and no `$lib` imports; no `$lib` alias is defined here.
5. Run `npm run validate:metadata && npm run validate:contracts`, then a real `evidence build`, which needs warehouse credentials.
