import type { AIProviderConfig, AuditIssue, AuditResult, WebsiteAnalysis } from '../shared/types';
import { sanitizeReportedUrl } from '../crawl/url-utils';
import { ConfigError, getAdapter } from './adapters';
import { dedupeIssues } from './schemas';

interface EvidencePage {
  url: string;
  selectors: Set<string>;
  signals: Set<string>;
}

function buildEvidenceIndex(analysis: WebsiteAnalysis): {
  pages: EvidencePage[];
  inspectedUrls: Set<string>;
  urlBySanitized: Map<string, string>;
  selectorToUrls: Map<string, Set<string>>;
} {
  const pages: EvidencePage[] = analysis.crawledPages?.length
    ? analysis.crawledPages.map((page) => ({
        url: page.page.url,
        selectors: new Set(page.elements.map((element) => element.selector)),
        signals: new Set(page.layoutSignals.map((signal) => signal.selector)),
      }))
    : [
        {
          url: analysis.page.url,
          selectors: new Set(analysis.elements.map((element) => element.selector)),
          signals: new Set(analysis.layoutSignals.map((signal) => signal.selector)),
        },
      ];

  const urlBySanitized = new Map<string, string>();
  for (const page of pages) {
    const clean = sanitizeReportedUrl(page.url);
    if (clean) urlBySanitized.set(clean, clean);
  }

  const selectorToUrls = new Map<string, Set<string>>();
  for (const page of pages) {
    for (const selector of [...page.selectors, ...page.signals]) {
      if (!selector) continue;
      const urls = selectorToUrls.get(selector) ?? new Set<string>();
      urls.add(page.url);
      selectorToUrls.set(selector, urls);
    }
  }

  return {
    pages,
    inspectedUrls: new Set(pages.map((page) => page.url)),
    urlBySanitized,
    selectorToUrls,
  };
}

/**
 * Runs the full AI audit with the user's own provider configuration:
 * validates required fields (naming exactly what is missing — never
 * substituting a default), then delegates to the format adapter.
 * The configured model string is sent verbatim; no fallback exists.
 */
export async function runAudit(
  config: AIProviderConfig,
  analysis: WebsiteAnalysis,
  opts?: { screenshot?: string | null; signal?: AbortSignal },
): Promise<AuditResult> {
  const adapter = getAdapter(config.format);
  const gaps = adapter.validate(config);
  if (gaps.length > 0) throw new ConfigError(gaps);
  const rawAudit = await adapter.analyze(config, analysis, {
    screenshot: opts?.screenshot,
    signal: opts?.signal,
  });
  return normalizeAuditForEvidence(rawAudit, analysis);
}

/**
 * Filters AI output against evidence the scanner actually observed. Selectors
 * and routes that were not in the payload are discarded (or left unmapped)
 * rather than being presented as verified facts.
 */
export function normalizeAuditForEvidence(rawAudit: AuditResult, analysis: WebsiteAnalysis): AuditResult {
  const { inspectedUrls, urlBySanitized, selectorToUrls, pages } = buildEvidenceIndex(analysis);
  const observedSelectors = new Set(selectorToUrls.keys());
  const requestedCategories = analysis.auditCategories?.length ? new Set(analysis.auditCategories) : null;

  const issues = rawAudit.issues
    .filter((issue) => !requestedCategories || requestedCategories.has(issue.category))
    .map((issue) => {
      const selector = issue.selector && observedSelectors.has(issue.selector) ? issue.selector : undefined;

      const providedUrls = (issue.affectedUrls ?? [])
        .map((url) => urlBySanitized.get(sanitizeReportedUrl(url)) ?? (inspectedUrls.has(url) ? url : null))
        .filter((url): url is string => Boolean(url));

      let affectedUrls = [...new Set(providedUrls)];
      if (affectedUrls.length === 0 && selector) {
        affectedUrls = [...(selectorToUrls.get(selector) ?? [])];
      }
      if (affectedUrls.length === 0 && pages.length === 1) {
        affectedUrls = [pages[0].url];
      }

      return {
        ...issue,
        selector,
        affectedUrls: affectedUrls.length ? affectedUrls : undefined,
        occurrenceCount: Math.max(issue.occurrenceCount ?? 1, affectedUrls.length || 1),
      } satisfies AuditIssue;
    });

  const cleanup = requestedCategories && !requestedCategories.has('cleanup')
    ? []
    : rawAudit.potentialCleanup.filter(
        (item, index, all) =>
          all.findIndex((other) => other.element === item.element && other.reason === item.reason) === index,
      );

  return {
    ...rawAudit,
    issues: dedupeIssues(issues),
    potentialCleanup: cleanup,
  };
}
