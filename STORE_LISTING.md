# Chrome Web Store Submission Guide: Inspectra

This document contains all verified metadata, descriptions, permissions justifications, and privacy declarations required to submit Inspectra to the Chrome Web Store Developer Dashboard.

---

## 1. Extension Information

| Field | Value | Notes |
| :--- | :--- | :--- |
| **Extension Name** | `Inspectra: Website UI & Frontend Auditor` | 40 chars (max 75) |
| **Short Name** | `Inspectra` | 9 chars (max 12) |
| **Version** | `2.1.0` | Matches manifest.json |
| **Primary Category** | `Developer Tools` | CWS standard category |
| **Secondary Category** | `Workflow & Planning` | Optional secondary |
| **Supported Language** | `English` | |

---

## 2. Short Description (Manifest Description)

> Hybrid website UI auditor: run local layout, responsive & accessibility scans - plus optional AI insights and coding prompts.

*(Length: 125 characters — strictly under Chrome Web Store's 132-character manifest limit).*

---

## 3. Detailed Store Listing Description

```text
Inspectra is a local-first website UI auditor and frontend QA assistant built for developers, designers, and QA engineers. Inspect live rendered DOM geometry and computed styles directly inside any webpage—no external API key required—to catch real visual, layout, responsive design, accessibility, UX, and observable frontend performance defects in seconds.

Unlike static linters that only read source code, Inspectra evaluates what actually rendered on screen: overflow, clipped content, overlapping containers, fixed/sticky header conflicts, missing accessible labels, low contrast text, inconsistent button sizing, and layout-shift risks.

STANDARD ANALYSIS — 100% LOCAL & API-FREE

Run Quick, Deep, or Custom scans completely offline in your browser with zero automatic external requests:
- Quick Scan: Instant single-page audit at your current browser viewport.
- Deep Scan: Crawls up to 5 same-origin routes (depth 2) in a temporary background tab without navigating your active page.
- Custom Scan: Configure start URL, max pages/depth, wildcard include/exclude URL filters, and specific audit categories.

Every Standard Analysis produces:
- Transparent 0-100 Audit Score (Grade A-F) across Layout, Responsive, Accessibility, UX & Visual, and Performance.
- Confirmed vs. Heuristic findings grouped by systemic pattern, with CSS selectors, measured evidence, impact explanation, and actionable fix guidance.
- Interactive on-page element markers to highlight and focus findings directly in the inspected page.

OPTIONAL AI-POWERED INSIGHTS (BYOK)

Connect Google Gemini, OpenAI, OpenRouter, or a custom OpenAI-compatible provider anytime in Settings. AI never runs automatically during standard scans:
- Run AI Analysis (User-Triggered): Synthesizes local scan evidence into Contextual Quality Summaries, Root-Cause Themes, Layout & Responsive Context, and AI-Prioritized Recommended Fixes.
- Safe Interaction Audit (AI Agent): An optional autonomous exploration mode that safely tests clicks and scrolls across UI states while strictly blocking form submissions, logins, and destructive routes.

DEVELOPER-READY EXPORTS & PRIVACY

- Copy-Ready Coding AI Prompt & structured JSON report export separating Standard Scan telemetry, Local Analysis, AI Insights, and Recommended Fixes.
- Zero Inspectra backend, zero analytics, zero tracking. Form values, cookies, and auth headers are never collected.
- Honest reporting: responsive checks describe only the measured browser viewport, and automated accessibility/performance indicators are advisory.
```

---

## 4. Permissions Justification (For CWS Reviewers)

| Permission | Justification for Reviewer |
| :--- | :--- |
| `storage` | Required to save user-configured AI provider settings (provider name, API format, endpoint URL, model selection, and API key) locally on the user's device via `chrome.storage.local`. Credentials are sent only to the user's configured AI provider when a request is made. |
| `activeTab` | Required to access the active tab when the user clicks the Inspectra toolbar action or interacts with the overlay. |
| `scripting` | Required to programmatically inject the floating UI overlay (`content/overlay.js`) and scanner (`content/scanner.js`) into open web tabs when invoked. |
| `host_permissions` (`http://*/*`, `https://*/*`) | Existing broad HTTP(S) access enables the content scanner on user-selected sites, navigation/inspection of same-origin routes in a temporary tab, and direct requests to user-configured AI endpoints. Screenshots are captured only for Quick Scan or autonomous Agent scans when explicitly enabled in Settings. |

---

## 5. Chrome Web Store Privacy Disclosures

When completing the **Privacy** tab in the Developer Dashboard, declare the following:

### Single Purpose
- **Description:** "Audits live rendered frontend web pages for UI, UX, and responsive defects and generates structured implementation prompts for developer coding AIs."

### Permissions & Data Usage
- **Does the extension collect or transmit user data?**
  - **Yes, but strictly user-initiated to user-configured endpoints.**
- **Select the data types handled:**
  - ☑ **Website content:** The extension reads rendered DOM element tags, short text snippets, computed styles, and geometry from pages the user chooses to scan. It sends structured evidence to the selected AI provider.
  - ☐ **User activity / Browsing history:** NO.
  - **Potential personal information:** visible text snippets are included for UI context and may contain personal content despite limited pattern-based redaction. Form values are not read.
  - ☐ **Authentication credentials / Financial info:** NO.
  - ☐ **Location info:** NO.

### Policy Certifications (Confirm each checkbox)
- ☑ The extension does not sell or transfer user data to third parties outside the approved use cases.
- ☑ The extension does not use or transfer user data for creditworthiness or lending purposes.
- ☑ The extension does not use or transfer user data for targeted advertising.

---

## 6. Release Package

- **File:** `inspectra-release.zip` (Generated via `npm run package`)
- **Package Location:** Root project directory
- **Zip Verification:**
  - `manifest.json` is located at the root of the ZIP.
  - Contains only production compiled assets.
  - No `node_modules`, `.git`, `.env`, or development files.
  - Verify current size after running `npm run package`.
