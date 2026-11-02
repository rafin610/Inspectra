# Chrome Web Store Submission Guide: Inspectra

This document contains all verified metadata, descriptions, permissions justifications, and privacy declarations required to submit Inspectra to the Chrome Web Store Developer Dashboard.

---

## 1. Extension Information

| Field | Value | Notes |
| :--- | :--- | :--- |
| **Extension Name** | `Inspectra: Website UI & Frontend Auditor` | 40 chars (max 75) |
| **Short Name** | `Inspectra` | 9 chars (max 12) |
| **Version** | `2.0.0` | Matches manifest.json |
| **Primary Category** | `Developer Tools` | CWS standard category |
| **Secondary Category** | `Workflow & Planning` | Optional secondary |
| **Supported Language** | `English` | |

---

## 2. Short Description (Manifest Description)

> AI website UI auditor: find frontend layout, responsive and accessibility issues; get actionable coding prompts.

*(Length: 112 characters — strictly under Chrome Web Store's 132-character manifest limit).*

---

## 3. Detailed Store Listing Description

```markdown
Inspectra is an AI website UI auditor and frontend QA assistant for developers. It analyzes rendered DOM and computed-style evidence on the active page or crawls a bounded set of same-origin routes, finding layout, responsive design, visual, and accessibility issues before generating evidence-based findings and coding prompts for your configured AI provider.

Unlike traditional linters or code analyzers, Inspectra evaluates the actual rendered DOM in real time — detecting overflow, overlapping components, misaligned sibling elements, poor tap targets, and accessibility contrast gaps.

Key Features:

🕸️ Bounded same-origin crawl
Quick Scan inspects the current page. Deep Scan follows same-origin rendered links with a five-page limit and depth two. Custom Scan supports a start URL, limits, and include/exclude patterns. Logout, destructive, payment, and external routes are excluded. A temporary inactive tab is used; the active page is not navigated.

📐 Honest viewport and accessibility evidence
Responsive findings describe the actual viewport inspected; Inspectra does not claim unmeasured viewport sizes. Automated accessibility findings are advisory and do not certify WCAG conformance.

🎯 Non-Destructive In-Page Overlay
Inspectra floats unobtrusively inside your webpage. Minimize it to a compact button while testing, or close it anytime with zero leftover DOM traces.

🔒 Direct BYOK provider requests
Inspectra has no Inspectra-operated backend or analytics. When a user starts AI analysis, structured page evidence is sent directly to the provider configured in Settings. Obvious emails, phone numbers, bearer tokens, and API-key patterns are redacted from text snippets; this cannot guarantee all personal information is removed. Screenshots are off by default for new installs and only included in Quick Scan or autonomous Agent scans when explicitly enabled.

📋 Copy-Ready AI Fix Prompt
Instantly copy a meticulously structured, implementation-focused prompt that gives your coding assistant the exact context, selectors, root causes, and CSS fix recommendations needed to resolve findings.

Privacy & Safety:
- Form values, cookies, browser storage, and auth headers are not collected. Short visible text snippets may include personal content; review the target page and provider privacy terms.
- Form submissions and destructive actions are strictly blocked during autonomous exploration.
- Zero analytics, zero tracking, zero remote scripts.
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
