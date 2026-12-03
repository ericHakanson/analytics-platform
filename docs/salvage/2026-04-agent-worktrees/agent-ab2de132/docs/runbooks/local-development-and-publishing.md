# Local Development and Publishing

This runbook covers the day-to-day workflow for developing analytics assets locally and preparing builds for publishing.

## 1. Prerequisites

Ensure you have a valid `.env` file. Copy `.env.example` and fill in required values. See `docs/runbooks/environment-and-config.md` for required variables and allowed values.

## 2. Starting Local Development

```bash
npm run dev
```

This runs `validate:env` automatically before starting the Evidence dev server. Fix any reported environment errors before proceeding.

## 3. Running With Sample Data

Set `PUBLISHING_DATA_MODE=sample` in your `.env`. Sample data is read from `data/contracts/csv` and requires no production credentials.

```bash
npm run sources
npm run dev
```

## 4. Validating Metadata and Contracts

Run these checks before submitting any asset or metadata change for review:

```bash
npm run validate:metadata
npm run validate:contracts
```

Both must pass green. See `docs/architecture/asset-conventions.md` for metadata requirements and `docs/architecture/publishing-contracts.md` for contract rules.

## 5. Building for Publishing

```bash
npm run build
```

Set `VITE_PUBLIC_SITE_BASE_URL` to the target hosting base URL before building. All asset URLs in the build output are composed from this variable. Do not hardcode deployment URLs in pages or components.

## 6. Squarespace Ownership Boundary

Squarespace is the brand shell. Evidence produces and serves all analytics assets at stable hosted URLs under `VITE_PUBLIC_SITE_BASE_URL`. Squarespace links to or embeds those URLs — it does not host analytics content or own the build pipeline.

For guidance on how to connect Squarespace to Evidence assets (direct links, teaser blocks, selective embeds) and which anti-patterns to avoid, see:

- `docs/integrations/squarespace-integration-patterns.md`

Key rules for local development and publishing in relation to Squarespace:

- Never share localhost or branch-preview URLs with Squarespace editors for use in production pages.
- Stable production URLs are derived from `VITE_PUBLIC_SITE_BASE_URL` and the `route_path` field in asset metadata.
- Briefing pages (`/briefings/`) must not be linked or embedded on the public Squarespace site.
