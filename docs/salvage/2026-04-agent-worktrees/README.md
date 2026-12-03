# Salvaged from the April 2026 agent worktrees

Six agent worktrees under `.claude/worktrees/agent-*` in this repo sat
untouched from 2026-04-13/15. Their committed history was already on `main`
(every one `git cherry`-clean, zero commits ahead), but each carried
UNCOMMITTED files that existed nowhere else on disk. This directory is those
files, preserved before the worktrees are cleared.

Nothing here is placed at its original path. Most of it is an April version of
a document `main` has since rewritten, so restoring it in place would be a
regression, not a rescue. The four files marked **new** are the ones with no
equivalent on `main` at all.

| file | worktree | status |
|---|---|---|
| `README.md` | `agent-a532301b` | differs |
| `docs/architecture/README.md` | `agent-a532301b` | differs |
| `docs/architecture/adr-009-hosting-deployment-model.md` | `agent-a532301b` | differs |
| `docs/runbooks/local-development-and-publishing.md` | `agent-a532301b` | differs |
| `pages/briefings/index.md` | `agent-a631ec1e` | **new** |
| `pages/briefings/essex-middlesex-ma/weekly-pipeline-briefing.md` | `agent-a631ec1e` | **new** |
| `pages/campaigns/index.md` | `agent-aacc73a4` | **new** |
| `pages/campaigns/middlesex-county-ma/spring-seller-signal-q2-2026.md` | `agent-aacc73a4` | **new** |
| `docs/architecture/README.md` | `agent-ab2de132` | differs |
| `docs/integrations/squarespace-integration-patterns.md` | `agent-ab2de132` | **new** |
| `docs/runbooks/local-development-and-publishing.md` | `agent-ab2de132` | differs |
| `docs/architecture/adr-001-start-fresh-no-legacy-migration.md` | `agent-ac084870` | superseded |
| `contracts/publishing/geographic_coverage.v1.schema.json` | `agent-af8fd186` | differs |
| `data/contracts/geographic_coverage/sample.v1.json` | `agent-af8fd186` | differs |

## What the statuses mean

- **new** — no equivalent anywhere on main
- **differs** — an April version of a file main has since rewritten - reference only
- **superseded** — main carries this ADR as docs/architecture/adr-001-start-fresh.md (same decision, same date, same FOR-261, rewritten and longer)

## The two page groups are the substance here

`main`'s `pages/` tree holds only `+layout.svelte`, `index.md` and
`signals-overview.md`. The `pages/briefings/` and `pages/campaigns/` route
groups do not exist there at all - not even their `index.md`. So
`agent-a631ec1e` and `agent-aacc73a4` hold two complete publishing pages plus
the route-group docs that describe how to add more:

- Weekly Pipeline Briefing - Essex and Middlesex Counties
  (`client_pipeline_briefing v1`, clients and operators only)
- Spring Seller Signal - Middlesex County, MA (Q2 2026)

Their supporting SQL and asset-metadata directories ARE on `main`
(`queries/briefing/client_pipeline_briefing.sql`,
`queries/campaign/campaign_snapshot.sql`, `content/assets/briefing/`,
`content/assets/campaign/`), so the pages may well be close to landable.
That has NOT been verified - nothing here was built or rendered. Landing them
is a separate, deliberate change.

