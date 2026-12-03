# Squarespace Integration Patterns

## 1. Ownership Boundary

Squarespace is the brand shell and primary discovery surface. Evidence is the analytics publishing layer that produces and serves all analytics assets. The boundary is clear: Squarespace links to or embeds Evidence URLs; Evidence does not push content into Squarespace; analytics logic, data, and visual presentation never move to Squarespace. Squarespace editors author brand copy, navigation, and CTAs — they do not own or reproduce analytics content.

## 2. Integration Patterns

### Pattern A: Direct Link-Out

**When to use:** Proof pages and campaign pages that are meant to stand alone — no visual teaser is needed in the Squarespace section.

**How:** Add a standard hyperlink in Squarespace copy pointing to the full Evidence URL:

```
{VITE_PUBLIC_SITE_BASE_URL}/proof/{market_slug}/{asset_slug}
{VITE_PUBLIC_SITE_BASE_URL}/campaigns/{market_slug}/{asset_slug}
```

**Pros:** Simplest pattern, no cross-domain rendering issues, no iframe sizing concerns.

**Anti-pattern:** Do not link to `localhost` URLs or branch-preview URLs in production Squarespace pages. Links must point to the stable base URL configured via `VITE_PUBLIC_SITE_BASE_URL`.

---

### Pattern B: Teaser Block with Link-Out

**When to use:** When a Squarespace section benefits from a visual teaser — a headline and one or two key metrics — before sending the visitor to the full asset page.

**How:** Author the teaser content in Squarespace manually (it is not auto-generated from the platform). Add a CTA button linking to the full Evidence URL. The teaser lives entirely in Squarespace; the full analytics page lives in Evidence.

**Key rule:** The teaser copy in Squarespace must not contradict the data shown on the Evidence page. When an asset is updated or deprecated, the Squarespace teaser must be refreshed manually. There is no automated sync — the page owner is responsible for keeping teaser and asset aligned.

**Anti-pattern:** Do not compute or re-derive metric values inside the Squarespace teaser block (for example, manually calculating a "High-band candidate rate" figure in a Squarespace text element). If the underlying data changes, the Squarespace copy will silently diverge. All metric logic lives in Evidence.

---

### Pattern C: Selective Embed

**When to use:** Only for proof assets where the full Evidence page is suitable for the website context and the audience is the general public.

**How:** Use an iframe embed in Squarespace pointing to the hosted Evidence URL:

```
{VITE_PUBLIC_SITE_BASE_URL}/proof/{market_slug}/{asset_slug}
```

**Constraints:**
- iframe height must be set explicitly — Evidence pages do not self-size inside an iframe.
- Scrolling iframes create poor mobile UX; use this pattern only when layout and content length make it viable.
- Evidence pages are full pages, not embeddable fragments; scroll and navigation behavior may feel disjointed when embedded.

**Anti-pattern:** Do not embed briefing pages (`/briefings/{market_slug}/{asset_slug}`) via iframe. Briefing assets are for client and operator use only and must not be publicly visible through Squarespace embeds.

---

## 3. Anti-Patterns to Avoid

- **Linking to localhost or staging URLs** from production Squarespace pages. All production links must use the stable `VITE_PUBLIC_SITE_BASE_URL` base.
- **Duplicating metric logic in Squarespace.** Do not manually compute or transcribe computed fields (e.g., "High-band candidate rate") into Squarespace blocks. Metric logic belongs in Evidence.
- **Embedding briefing pages via iframe.** The `/briefings/` route family is for client and operator audiences only and must not surface on the public Squarespace site.
- **Pushing analytics page content into Squarespace blog posts or CMS entries.** Maintaining analytics content in both Evidence and Squarespace CMS in parallel creates a divergence risk and contradicts the ownership boundary.
- **Using Squarespace form or conversion tools as the primary CTA destination.** HubSpot owns conversion forms and attribution. Squarespace CTAs should point to Evidence pages or HubSpot form URLs — not to Squarespace-native form blocks.

---

## 4. URL Stability Guidance

Evidence asset URLs are stable as long as the page slug does not change. The `slug` and `route_path` fields in each asset's metadata file (under `content/assets/`) are the canonical URL references. When authoring or updating Squarespace links:

- Use the `route_path` value from the asset metadata to construct the full URL.
- Do not create Squarespace links using preview, branch, or locally served URLs.
- If an asset slug changes, all Squarespace links pointing to the old URL must be updated manually — there is no redirect automation.

---

## 5. What Squarespace Does NOT Own

- **The analytics data.** Data is sourced upstream and flows through Evidence build pipelines.
- **The Evidence build or deploy pipeline.** Squarespace has no visibility into or control over Evidence builds.
- **CTA forms.** Conversion forms and UTM attribution are owned by HubSpot.
- **The freshness or update cycle of analytics pages.** Page freshness is governed by the `refresh_cadence` and `freshness` fields in asset metadata and by the platform's data pipeline. Squarespace editors do not control when pages are updated.
