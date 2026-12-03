# ADR-001: Start-fresh — do not adapt the legacy Evidence Studio project

**Status:** Accepted
**Date:** 2026-04-14
**Issues:** FOR-261

## Context

An existing Evidence Studio project (legacy dashboard examples) could have been migrated directly into this repo. Those legacy examples query raw source tables directly — `zillow_listings`, `redfin_listings`, `discovery_snapshots`, `property_renovation_scores` — without any curated contract boundary. Migrating them as-is would have imported raw-table reads and page structures built around unstable, source-specific schemas.

## Decision

Start fresh with a new Evidence project and purpose-built publishing contracts rather than migrating the legacy dashboard. The legacy examples are retained as reference material only under `docs/legacy_dashboard_examples/`. No legacy page, query, or component file is promoted into the active template layer.

## Consequences

- Clean contract boundary from day one; no inherited raw-table reads enter the template layer.
- Legacy examples can inform issue scoping and new contract design without polluting the active `pages/`, `queries/`, or `components/` directories.
- All active templates are authored against `publishing_contracts.*` from the outset, making the curated boundary the unambiguous default.
- There is no migration debt or partial-migration state to manage.

## Revisit triggers

- If the legacy table-level views are elevated to curated contracts that satisfy the publishing contract boundary rules (see ADR-003 and `docs/architecture/publishing-contracts.md`), migration of specific views may become viable.
