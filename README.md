# Inspectra — AI Website UI & Frontend Auditor (2.0)

Inspectra is a Manifest V3 Chrome extension for website UI audits and frontend
QA. It inspects rendered layout, responsive behavior, accessibility signals,
and visual issues; it can optionally crawl same-origin routes and generate
evidence-based findings and AI coding prompts using your configured provider.

> Frontend only. No backend auditing, no database, no security scanning,
> no source-code analysis, no accounts.

## Flow

```text
Open a website → Open Inspectra → Quick / Deep / Custom Scan
  → rendered-page evidence → consolidated AI findings
  → report / coding prompt → copy or export
```

## Install (developer mode)

1. `npm install`
2. `npm run build` — outputs the loadable extension to `dist/`
3. Open `chrome://extensions`, enable **Developer mode**
4. **Load unpacked** → select the `dist/` folder
5. Pin Inspectra, open any website, click the toolbar icon → **Open Auditor**
6. In Inspectra: **Settings** → select or add your provider → save, then run
   a Quick, Deep, or Custom scan.

## Configuration

- **You bring your own provider.** Add any number of AI providers, each with
  a name, API format (`OpenAI Compatible`, `Gemini Native`, `Custom`),
  endpoint, API key, and model. The active provider is selectable per scan.
- **No default models.** Inspectra never substitutes a model. If the model
  (or endpoint/key) is missing, the scan is blocked with a message naming
  exactly what to configure.
- **Test Connection** verifies reachability, key acceptance, and model
  availability before you scan. **Fetch Models** optionally lists server
  models; manual entry always works.
- Keys are stored only in `chrome.storage.local` on your device and sent
  directly to your configured endpoint. There is no backend.
- V1 single-provider settings migrate automatically on first run.

## Scan modes

- **Quick:** inspects the active page at its current viewport.
- **Deep:** follows rendered same-origin links with a five-page limit and
  depth two by default. It excludes common logout, destructive, and payment
  routes and reports discovered, scanned, skipped, and failed pages.
- **Custom:** supports a same-origin start URL, page/depth limits, and optional
  include/exclude URL patterns (`*` wildcard; one pattern per line or comma).
  Inspection categories can be selected. Limits are capped at 10 pages and
  depth five.
- Crawl pages load in a temporary inactive tab. The user's active tab is not
  navigated or resized. Redirects leaving the starting origin are rejected.
- Responsive evidence records the actual viewport only. Inspectra does not
  resize the browser or claim that unmeasured mobile/tablet sizes were tested.
- Automated accessibility signals are advisory and do not establish WCAG
  conformance. Keyboard and focus behavior still require manual review.
- Interaction testing is a separate safe audit on the current page; route
  crawls do not click controls or submit forms.
- The scan queue lives in the open Inspectra UI context. Closing the panel
  stops the scan and closes its temporary tab; a crawl is not recovered after
  that context is closed.

## Project structure

```text
src/
  background/   service-worker.ts, message-handler.ts
  content/      scanner.ts (orchestrator) + dom/element/style/layout/
                responsive/visibility scanners + screenshot-manager.ts
  ai/           adapters.ts (OpenAI-compatible, Gemini-native, custom
                registry + structured errors), analyzer.ts (prompt
                construction + adapter dispatch), schemas.ts,
                prompt-generator.ts
  sidepanel/    App.tsx, hooks/useScan.ts, components/
  popup/        toolbar entry point
  settings/     Settings.tsx (provider list + add/edit form), storage.ts
                (multi-provider store + V1 migration), options page
  shared/       types.ts, constants.ts, messages.ts
  styles/       globals.css (Tailwind v4)
```

## Key design decisions

- **Compact evidence, not HTML dumps.** At most ~220 visible, relevant
  elements with rects + a narrow computed-style subset + geometric signals
  (overflow, overlap, clipping, misalignment, contrast, tap targets…).
  Form values, cookies, and browser storage are not collected. Obvious email,
  phone, bearer-token, and API-key patterns in text snippets are redacted
  before AI analysis; page text can still contain personal information.
- **Non-destructive scanning.** The page is never resized or mutated; the
  scanner waits for SPA stability via a short mutation-quiet window.
- **Evidence-driven AI.** The system prompt forces structured JSON only,
  bans hallucinations, and separates *Actual Problem / Design Improvement /
  Potential Cleanup*. Malformed replies are parsed defensively (fences,
  prose wrappers) and validated item-by-item.
- **On-demand content scripts.** The toolbar action injects the overlay, and
  the scanner is injected only after the user starts a scan. The bundled
  scanner is a classic script with no runtime imports.
- **Screenshots are optional.** New installs keep screenshots disabled.
  Existing saved opt-in settings are preserved. When explicitly enabled, a
  screenshot may be attached to Quick Scan or autonomous Agent scans and may
  contain visible page content. Crawl scans never capture screenshots.

## Restricted pages

`chrome://`, `edge://`, `about:`, extension pages, etc. cannot be touched by
extensions — the UI says so instead of hanging.

## Scripts

| Command          | What it does                              |
| ---------------- | ----------------------------------------- |
| `npm run build`  | Typecheck + UI and standalone classic-scanner builds + copy manifest to `dist/` |
| `npm run typecheck` | `tsc --noEmit`                         |
| `npm test`       | URL normalization and crawl-safety tests |
| `npm run package` | Build and create `inspectra-release.zip` |
| `npm run dev`    | Vite dev server (UI preview only)         |

## Privacy

- Form values, cookies, browser storage, and auth headers are not collected.
- Structured evidence is sent only to the user's configured AI endpoint when
  they start an audit; rendered snippets may still include personal content.
- No scan history stored, no analytics, no remote servers.
- The only network calls are the direct AI audit requests you trigger.
