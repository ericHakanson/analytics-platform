# Architecture Notes

Authoritative architecture decisions and acceptance criteria live in Linear.

Repo-local architecture notes should only explain how the checked-in implementation maps to those Linear decisions. The initial canonical documents are:

- Fort Island Signal Publishing Architecture and Delivery Spec
- Codex QA and Governance Model

Current repo-level implementation conventions include:

- `docs/architecture/asset-conventions.md`
- `docs/architecture/publishing-contracts.md`
- shared layout and content blocks under `components/layout/` and `components/blocks/`

Integration patterns for connecting Evidence to external surfaces are documented in:

- `docs/integrations/squarespace-integration-patterns.md` — ownership boundary, link-out patterns, embed constraints, and anti-patterns for the Squarespace / Evidence boundary
