# Privacy Policy for Inspectra — Website UI & Frontend Auditor

**Effective Date:** November 2, 2026 · **Last Updated:** November 2, 2026

Inspectra ("we", "our", or "the extension") is a developer productivity Chrome Extension designed to analyze rendered webpage frontends and generate implementation-ready prompts for coding AIs.

We are committed to user privacy and data minimization. Inspectra operates entirely client-side on your device. We do not operate any tracking servers, analytics services, or proprietary backend APIs.

---

### 1. Information Handled by Inspectra

Inspectra injects its page scripts only after you click the toolbar action and processes page evidence only when you explicitly request a scan:

1. **Rendered Frontend Elements & Layout Geometry:**
   - Tag names, computed CSS style properties, bounding box dimensions, semantic roles, and short text snippets of visible webpage elements (up to ~220 elements for a quick scan).
   - Geometric layout signals (e.g., detected overflow, element overlaps, contrast ratios, and touch target sizes).
   - Aggregate performance indicators from a bounded sample of resource timing entries (counts, known transfer bytes, and slow-resource counts); resource URLs are not sent.
   - Page URLs and document titles for inspected routes. Deep scans visit same-origin routes in a temporary inactive tab.
   - Obvious email, phone, bearer-token, and API-key patterns in text snippets are redacted before AI analysis. This heuristic cannot guarantee that all personal information is removed; only scan content you are comfortable sending to your configured provider.

2. **Visual Screenshot Evidence (Optional):**
   - Screenshots are disabled by default for new installs. If explicitly enabled in Settings, Quick Scan and the autonomous Agent scan can capture a downscaled JPEG of the active viewport and send it directly to the configured AI provider. A screenshot may include visible personal information. Deep and Custom crawl scans do not capture screenshots.

3. **AI Provider Credentials & Settings:**
   - Your API format choice, base endpoint, selected model, and API key.
   - These credentials are stored strictly on your local machine using Chrome's secure storage (`chrome.storage.local`). They are never synchronized to any cloud server operated by Inspectra.

---

### 2. Information Inspectra NEVER Collects

- **No Form Values:** Form controls' entered values are not collected. Visible page text is sampled for layout context and may contain personal information; the extension applies limited pattern-based redaction before an AI request.
- **No Cookies or Authentication Tokens:** Cookies, session storage, authorization headers, and credential cookies are never inspected, accessed, or transmitted.
- **No Browsing History:** Inspectra does not collect general browsing history, search queries, or activity in unrelated tabs. The URLs of pages in a user-started crawl are held in memory only for that scan and discarded when the panel closes.
- **No Analytics or Telemetry:** There are no analytics libraries, crash reporters, or tracking pixels bundled in Inspectra.

---

### 3. How Data is Transmitted

Inspectra has **no backend server**.

When you trigger a scan:
- Webpage analysis evidence is packaged into a structured prompt. Deep scans include evidence from each route actually inspected; they do not upload full HTML.
- The prompt (and optional user-enabled downscaled screenshot from a Quick Scan or autonomous Agent scan) is sent directly from your browser to your configured AI endpoint (such as Google Generative AI, OpenAI, OpenRouter, or your own local/custom LLM server). Use HTTPS for remote providers; local/custom endpoints may use a different protocol.
- Your API key is used strictly for authentication directly with your chosen provider.

---

### 4. Data Retention and Storage

- All user settings and provider API keys are stored solely on your local device via `chrome.storage.local`.
- Inspectra does not retain scan history. Once you close or reload the extension panel, audit results are discarded from browser memory.
- A Deep/Custom scan uses one temporary inactive tab and is stopped if the Inspectra panel closes. The queue is not persisted for recovery.
- You can remove your API keys or delete configured providers at any time directly in Settings.

---

### 5. Third-Party Services

When you use Inspectra with a third-party AI provider (such as Google Gemini or OpenAI), the transmission of audit prompts to that provider is governed by their respective privacy policies and terms of service:
- Google Generative AI / Gemini API Privacy Policy
- OpenAI API Data Privacy Policy

---

### 6. Chrome Web Store Compliance

Inspectra is designed to follow the Chrome Web Store Developer Program Policies, including the Single Purpose Policy and Limited Use Requirements:
- Inspectra does not sell user data.
- Inspectra does not use user data for advertising, credit scoring, or data brokering.
- The existing manifest requests `activeTab`, `scripting`, `storage`, and HTTP(S) host access to scan user-selected websites and connect to configured AI endpoints. This broad access is used only for scans initiated in Inspectra; users should review the permission prompt before installing.

---

### 7. Contact & Support

If you have questions regarding this Privacy Policy or Inspectra, please open an issue on the project GitHub repository:  
https://github.com/rafin610/Inspectra
