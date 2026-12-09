# Inspectra 2.1.0 testing checklist

## Automated

Run:

```sh
npm test
npm run typecheck
npm run build
npm run package
```

`npm test` covers URL normalization, same-origin enforcement, destructive
route exclusions, and include/exclude patterns. Build and packaging commands
also validate the TypeScript project, generated bundles, manifest, and ZIP.
Packaging rejects ES-module syntax in `content/scanner.js`, which Chrome
injects as a classic script.

## Manual Chrome verification

1. Load `dist/` from `chrome://extensions` with Developer mode enabled.
2. Verify existing AI providers remain present and that the configured key and
   model are unchanged. Configure a provider only if none is already set.
3. On a regular HTTP(S) page, run Quick Scan and confirm evidence, issues,
   issue-level copy actions, prompt copying, and JSON report export.
   Confirm the active page gets a thin red, non-interactive scan outline and
   that it disappears on completion, failure, navigation, or panel close.
4. Run Deep Scan on a small test site with multiple same-origin links. Verify
   route counts, route list, duplicate prevention, excluded routes, and that
   the active tab remains unchanged. When viewing the temporary scan tab,
   verify the red outline follows the route being inspected.
5. Run Custom Scan with a same-origin start URL, page/depth caps (up to 10),
   and include
   and exclude patterns. Confirm external links are not followed.
6. Pause, resume, and stop during a crawl. Confirm stopping removes the
   temporary tab and preserves results already gathered when at least one
   page was scanned.
7. Test a slow or unreachable route and confirm it is counted as failed while
   other pages continue.
8. Test an SPA with rendered internal links and a delayed-render page; verify
   only observed pages appear in the report.
9. Verify the viewport reported is the actual viewport and that no viewport
   resize is performed. Keyboard/focus and WCAG behavior still require
   manual accessibility testing.
10. In Settings, verify screenshots default off for a new store and that an
    existing explicit opt-in remains selected. Quick Scan and autonomous Agent
    screenshots should only be sent when enabled; Deep/Custom scans should not
    capture them. Switch tabs during an opt-in scan and confirm a screenshot
    from the newly active tab is never attached to the original scan.
11. Test restricted browser pages and confirm scans are rejected cleanly.
12. From completed results, use Back and browser history to return home,
    then use New Scan to run another scan without closing Inspectra.
13. Verify the official magnifier-check icon appears in the popup, app header,
    home screen, minimized overlay button, and Chrome toolbar.

The manual items require Chrome, a configured AI provider for AI results, and
test pages with the described behavior. They are not represented as automated
test results.

## Release

Run `npm run package`, verify `inspectra-release.zip` has `manifest.json` at
its root, and upload that ZIP through the Chrome Web Store Developer
Dashboard. Review the permission and privacy declarations in
`STORE_LISTING.md` before submission. This repository does not submit or
publish the extension.
