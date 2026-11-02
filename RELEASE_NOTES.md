# Inspectra 2.0.0

- Added Quick, Deep, and Custom scan modes.
- Added same-origin rendered-link crawling with URL normalization, duplicate
  prevention, page/depth limits, and exclusions for logout, destructive, and
  payment routes.
- Crawls use a temporary inactive tab, reject redirects leaving the starting
  origin, and expose pause, stop, and per-page coverage counts.
- Consolidates structured evidence from inspected routes into one AI request
  and adds affected-route details to findings and generated prompts.
- Added evidence-based image, label, accessible-name, heading-order, landmark,
  language, nested-control, and in-page-link signals.
- Added sampled resource timing indicators without collecting resource URLs.
- Added JSON report export and issue-level copy/coding-prompt actions.
- Screenshots are disabled by default for new installs; existing explicit
  screenshot preferences remain unchanged.
- Updated privacy and Chrome Web Store documentation to describe current
  data handling and scanning limitations.

## Known limitations

- Responsive measurements use the actual current browser viewport; the
  extension does not emulate or resize mobile/tablet viewports.
- Deep scans inspect rendered pages and links only. They do not bypass
  authentication, submit forms, or capture screenshots for crawled pages.
- Custom crawl page limits are capped at 10 so every scanned route can be
  represented in the bounded consolidated AI evidence payload.
- Closing the Inspectra panel stops a crawl; the crawl queue is not persisted
  for recovery.
- Automated accessibility results are advisory, not a WCAG conformance claim.
